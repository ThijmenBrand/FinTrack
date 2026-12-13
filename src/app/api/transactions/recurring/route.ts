import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-errors";
import { db } from "@/db";
import { transactions, recurringTransactions } from "@/db/schema";
import { eq, and, isNull } from "drizzle-orm";
import { withUser } from "@/lib/auth";
import { requireAccountAccess } from "@/lib/account-access";
import { setRecurringLink } from "@/lib/recurring-link";
import { logDataEvent } from "@/lib/audit";
import { invalidateWrappedForTransactions } from "@/lib/wrapped/invalidate";

// PUT /api/transactions/recurring — link or unlink a transaction to a recurring plan.
// Pass `recurringTransactionId: null` to clear the link. What a link remembers
// and what it teaches the plan is setRecurringLink's (src/lib/recurring-link.ts).
// The response names the rule the plan learned and the rows it linked, so the
// client can offer to undo exactly that (POST /api/recurring/[id]/undo-learned-rule).
export async function PUT(request: NextRequest) {
  return withUser(async (userId) => {
    const body = await request.json();
    const { transactionId, recurringTransactionId } = body as {
      transactionId?: string;
      recurringTransactionId?: string | null;
    };

    if (!transactionId) {
      return NextResponse.json(
        { error: "transactionId is required" },
        { status: 400 }
      );
    }

    const [tx] = await db
      .select({
        accountId: transactions.accountId,
        userId: transactions.userId,
        name: transactions.name,
        description: transactions.description,
        categoryId: transactions.categoryId,
        isSplitParent: transactions.isSplitParent,
        recurringTransactionId: transactions.recurringTransactionId,
        recurringExcludedPlanId: transactions.recurringExcludedPlanId,
      })
      .from(transactions)
      .where(eq(transactions.id, transactionId));
    if (!tx) {
      return apiError("api.transactionNotFound", 404);
    }
    const access = await requireAccountAccess(userId, tx.accountId, "write");
    const ownerId = access.account.userId;

    let plan:
      | { id: string; accountId: string; matchPattern: string | null; categoryId: string | null }
      | undefined;
    if (recurringTransactionId) {
      [plan] = await db
        .select({
          id: recurringTransactions.id,
          accountId: recurringTransactions.accountId,
          matchPattern: recurringTransactions.matchPattern,
          categoryId: recurringTransactions.categoryId,
        })
        .from(recurringTransactions)
        .where(
          and(
            eq(recurringTransactions.id, recurringTransactionId),
            eq(recurringTransactions.userId, ownerId)
          )
        );
      if (!plan) {
        return apiError("api.recurringNotFound", 404);
      }
    }

    const { learnedPattern, alsoLinkedIds } = await setRecurringLink({
      actorId: userId,
      ownerId,
      row: { id: transactionId, ...tx },
      plan: plan ?? null,
    });

    // Categorizing a row into a plan's category IS linking it, and the
    // categorize endpoint refuses a link whose plan disagrees with the
    // category being set. Linking from this side left the row uncategorized,
    // so the two could end up saying different things about the same row.
    // Fill the gap — but only the gap: a category the user chose stays, and an
    // unlink leaves the category alone rather than taking one away.
    //
    // Only this row, never the ones `setRecurringLink`'s backfill linked
    // alongside it: undo-learned-rule unlinks those again and does not touch
    // categories, so filling theirs would leave them recategorized with no
    // link and nothing to undo it.
    //
    // A split parent is skipped: its slices carry the categories, the row
    // shows a split badge where a category would go, and the uncategorized
    // filter already passes it over — an empty category there is the right
    // answer, not a gap.
    const inherited =
      plan && plan.categoryId && !tx.categoryId && !tx.isSplitParent
        ? { categoryId: plan.categoryId, planId: plan.id }
        : null;
    // Best effort: the link (and any rule it taught) is already committed, so
    // a failed fill must not turn into a 500 that drops the undo info below.
    if (inherited) try {
      const result = await db
        .update(transactions)
        .set({
          categoryId: inherited.categoryId,
          // The link is the user's own act, so what it implies is theirs too:
          // "Recalculate All" must not wipe this the way it wipes rule hits.
          categorySource: "manual",
          // The row has a live category again; retire any deleted-category label.
          categoryLabel: null,
          modifiedBy: userId,
        })
        .where(
          and(
            eq(transactions.id, transactionId),
            eq(transactions.userId, ownerId),
            // Recheck at write time: a category set (or a split) since the read wins.
            isNull(transactions.categoryId),
            eq(transactions.isSplitParent, false),
          ),
        );

      if (result.rowsAffected > 0) logDataEvent({
        userId,
        action: "transaction_categorize",
        targetId: transactionId,
        targetType: "transaction",
        details: {
          categoryId: inherited.categoryId,
          // Says where it came from, so the log explains a category the user
          // never picked by hand.
          viaRecurringTransactionId: inherited.planId,
          ...(ownerId !== userId ? { accountOwnerId: ownerId } : {}),
        },
      });
    } catch (err) {
      console.error("Inheriting the plan's category failed:", err);
    }

    // Which plan a row belongs to is the whole "quietly, every month" slide,
    // and linking one row can carry others with it.
    await invalidateWrappedForTransactions(
      [transactionId, ...alsoLinkedIds],
      [userId, ownerId],
    );

    return NextResponse.json({ success: true, learnedPattern, alsoLinkedIds });
  }, "Failed to update recurring link");
}
