import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-errors";
import { db } from "@/db";
import { accounts, transactions, transactionGroups } from "@/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import { withUser } from "@/lib/auth";
import { firstCurrencyClash, normalizeCurrency, type CurrencyClash } from "@/lib/one-currency";
import { invalidateWrappedForTransactions } from "@/lib/wrapped/invalidate";

// Same ceiling as the bulk categorize route.
const MAX_IDS = 500;

// POST /api/pots/transactions — add transactions to a pot. Pass
// `transactionId` for a single one or `transactionIds` for a selection, which
// is taken whole or refused whole.
export async function POST(request: NextRequest) {
  return withUser(async (userId) => {
    const { potId, transactionId, transactionIds } = await request.json();
    const ids: unknown[] = Array.isArray(transactionIds)
      ? [...new Set(transactionIds)]
      : transactionId
        ? [transactionId]
        : [];
    if (typeof potId !== "string" || !potId || !ids.length) {
      return NextResponse.json(
        { error: "potId and transactionId are required" },
        { status: 400 }
      );
    }
    if (ids.length > MAX_IDS || !ids.every((id): id is string => typeof id === "string" && !!id)) {
      return apiError("api.transactionIdRange", 400);
    }

    const mine = and(inArray(transactions.id, ids), eq(transactions.userId, userId));
    const [pots, targets] = await db.batch([
      // Verify the pot belongs to the current user
      db
        .select({ id: transactionGroups.id })
        .from(transactionGroups)
        .where(and(eq(transactionGroups.id, potId), eq(transactionGroups.userId, userId))),
      db
        .select({ isSplitParent: transactions.isSplitParent, currency: accounts.currency })
        .from(transactions)
        .innerJoin(accounts, eq(accounts.id, transactions.accountId))
        .where(mine),
    ]);
    if (!pots.length) {
      return apiError("api.potNotFound", 404);
    }
    // A split parent is a pure wrapper — it can't join a pot itself (its
    // children can, individually, same as any normal transaction).
    if (targets.some((t) => t.isSplitParent)) {
      return apiError("api.splitParentAction", 409);
    }

    // A pot sums its rows and draws the total in one currency (see
    // @/lib/one-currency), so every row in it has to be in that currency.
    // An empty pot takes whatever arrives first — as long as what arrives
    // agrees with itself.
    //
    // Read and write in one transaction, or two rows racing into an empty
    // pot both read "nothing held yet" and both land, which is the mix this
    // is here to prevent. A row we can't find is left to the update below to
    // no-op on, the way it did before there was anything to check.
    const incoming = [...new Set(targets.map((t) => normalizeCurrency(t.currency)))];
    const clash = await db.transaction(async (tx): Promise<CurrencyClash | null> => {
      if (incoming.length) {
        const held = await tx
          .selectDistinct({ currency: accounts.currency })
          .from(transactions)
          .innerJoin(accounts, eq(accounts.id, transactions.accountId))
          .where(and(eq(transactions.groupId, potId), eq(transactions.userId, userId)));
        // Every held currency is compared against each incoming one, not just
        // the first against the rest: in a pot left mixed from before this
        // rule, taking the first would report another row's currency as this
        // row's, and the message would be a plain lie about what was added.
        for (const currency of incoming) {
          const clashing = held
            .map((h) => normalizeCurrency(h.currency))
            .find((c) => c !== currency);
          if (clashing) return { held: clashing, incoming: currency };
        }
        const mixed = firstCurrencyClash(incoming);
        if (mixed) return mixed;
      }
      await tx
        .update(transactions)
        // A pot category belongs to the pot the row came from — moving pots
        // starts the row over on its plain category.
        .set({ groupId: potId, potCategoryId: null })
        .where(mine);
      return null;
    });
    if (clash) {
      return apiError("api.potCurrencyMismatch", 409, {
        held: clash.held,
        incoming: clash.incoming,
      });
    }

    // A row in a pot is spend the story counts under the pot rather than
    // under its category, and neither its amount nor its date moved — so the
    // fingerprint cannot see this and the story has to be marked by hand.
    await invalidateWrappedForTransactions(ids, [userId]);

    return NextResponse.json({ success: true });
  }, "Failed to add transaction to pot");
}

// DELETE /api/pots/transactions?potId=X&transactionId=Y — remove transaction from pot
export async function DELETE(request: NextRequest) {
  return withUser(async (userId) => {
    const { searchParams } = new URL(request.url);
    const potId = searchParams.get("potId");
    const transactionId = searchParams.get("transactionId");

    if (!potId || !transactionId) {
      return NextResponse.json(
        { error: "potId and transactionId are required" },
        { status: 400 }
      );
    }

    await db
      .update(transactions)
      .set({ groupId: null, potCategoryId: null })
      .where(
        and(
          eq(transactions.id, transactionId),
          eq(transactions.groupId, potId),
          eq(transactions.userId, userId)
        )
      );

    await invalidateWrappedForTransactions([transactionId], [userId]);

    return NextResponse.json({ success: true });
  }, "Failed to remove transaction from pot");
}
