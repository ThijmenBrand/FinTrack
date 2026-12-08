import { db } from "@/db";
import { recurringTransactions, transactions } from "@/db/schema";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { rowMatchesPlan } from "@/lib/recurring-match";

// Kept well under SQLite's bound-parameter limit.
const CHUNK = 500;

/**
 * Link every not-yet-linked row on the plan's account that the plan claims
 * (`rowMatchesPlan`): run when a plan is created, and whenever it learns or
 * changes its rule, so history already in the database catches up with what a
 * fresh import would have linked. Returns the ids of the bank rows it linked,
 * so a learned rule can be undone exactly.
 *
 * Rows already linked — to this plan or any other — are never touched, so a
 * link the user made by hand stays; a row the user unlinked from this plan by
 * hand carries `recurringExcludedPlanId` and stays unlinked. Only bank rows
 * (no parent) are matched; split slices then follow their parent, the same
 * inheritance applySplit gives them.
 *
 * `fillCategory` also hands those rows the plan's own category where they have
 * none — the fill a link made by hand gets (PUT /api/transactions/recurring),
 * so a plan the user has just created or re-ruled doesn't leave its own
 * payments saying "Categorize". Off by default, and off for the rule a first
 * hand-link teaches: `undo-learned-rule` unlinks those rows again and never
 * touches categories, so a category filled there would outlive the link that
 * explained it. Creating or re-ruling a plan has no such undo.
 *
 * A split parent is skipped, as it is at the hand-link door: its slices carry
 * the categories and the row itself shows a split badge where one would go.
 */
export async function linkMatchingTransactions(
  planId: string,
  ownerId: string,
  { fillCategory = false }: { fillCategory?: boolean } = {},
): Promise<string[]> {
  const [plan] = await db
    .select({
      id: recurringTransactions.id,
      accountId: recurringTransactions.accountId,
      description: recurringTransactions.description,
      amount: recurringTransactions.amount,
      type: recurringTransactions.type,
      categoryId: recurringTransactions.categoryId,
      isActive: recurringTransactions.isActive,
      matchPattern: recurringTransactions.matchPattern,
      matchField: recurringTransactions.matchField,
      matchDescriptionPattern: recurringTransactions.matchDescriptionPattern,
    })
    .from(recurringTransactions)
    .where(and(eq(recurringTransactions.id, planId), eq(recurringTransactions.userId, ownerId)))
    .limit(1);
  if (!plan) return [];

  const candidates = await db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      amount: transactions.amount,
      name: transactions.name,
      description: transactions.description,
      recurringExcludedPlanId: transactions.recurringExcludedPlanId,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, ownerId),
        eq(transactions.accountId, plan.accountId),
        eq(transactions.type, plan.type),
        isNull(transactions.recurringTransactionId),
        isNull(transactions.parentTransactionId),
      ),
    );

  const ids = candidates.filter((row) => rowMatchesPlan(plan, row)).map((row) => row.id);
  if (ids.length === 0) return [];

  await db.transaction(async (tx) => {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      await tx
        .update(transactions)
        .set({ recurringTransactionId: plan.id })
        .where(
          and(
            eq(transactions.userId, ownerId),
            inArray(transactions.id, chunk),
            isNull(transactions.recurringTransactionId),
          ),
        );
      await tx
        .update(transactions)
        .set({ recurringTransactionId: plan.id })
        .where(
          and(
            eq(transactions.userId, ownerId),
            inArray(transactions.parentTransactionId, chunk),
            isNull(transactions.recurringTransactionId),
          ),
        );
      if (fillCategory && plan.categoryId) {
        await tx
          .update(transactions)
          .set({
            categoryId: plan.categoryId,
            // The plan is the user's own, so what it implies is theirs too:
            // "Recalculate All" must not wipe this the way it wipes rule hits.
            categorySource: "manual",
            // The row has a live category again; retire any deleted-category label.
            categoryLabel: null,
          })
          .where(
            and(
              eq(transactions.userId, ownerId),
              inArray(transactions.id, chunk),
              // Only the rows this run actually linked, and only their gap:
              // a category the user chose stays.
              eq(transactions.recurringTransactionId, plan.id),
              isNull(transactions.categoryId),
              eq(transactions.isSplitParent, false),
            ),
          );
      }
    }
  });
  return ids;
}
