import { sql, inArray, type SQL } from "drizzle-orm";
import { transactions } from "@/db/schema";

/**
 * Category filters match a row's own `categoryId` (or, for a pot member, the
 * pot's category). A split parent has neither — its category is cleared on
 * split — but the list must still show it when the match lives on one of its
 * hidden children. True when the outer `transactions` row is a split parent
 * with at least one child whose own category (or pot) is in `categoryIds`.
 */
export function parentHasChildInCategories(categoryIds: string[]): SQL {
  return sql`(${transactions.isSplitParent} = 1 AND EXISTS (
    SELECT 1 FROM transactions c
    WHERE c.parent_transaction_id = ${transactions.id}
      AND c.user_id = "transactions"."user_id"
      AND (${inArray(sql`c.category_id`, categoryIds)}
        OR c.group_id IN (
          SELECT g.id FROM transaction_groups g
          WHERE g.user_id = c.user_id AND ${inArray(sql`g.category_id`, categoryIds)}
        ))
  ))`;
}

/**
 * What the "Not in a pot" list holds: every row no pot accounts for. A split
 * stays one row (its parent) as long as none of its parts is in a pot; once
 * one is, the parent would overlap that pot, so the parts outside it are
 * listed on their own instead.
 *
 * "Every pot" is every pot of `userId`'s: one on an account shared with them
 * is its owner's, has no place of its own on their screen, and leaves its rows
 * to be listed like any other.
 */
export function outsideEveryPot(userId: string): SQL {
  return sql`(CASE
    WHEN "transactions"."user_id" <> ${userId} THEN ${transactions.parentTransactionId} IS NULL
    WHEN ${transactions.groupId} IS NOT NULL THEN 0
    WHEN ${transactions.parentTransactionId} IS NOT NULL THEN EXISTS (
      SELECT 1 FROM transactions s
      WHERE s.parent_transaction_id = ${transactions.parentTransactionId}
        AND s.user_id = "transactions"."user_id"
        AND s.group_id IS NOT NULL)
    WHEN ${transactions.isSplitParent} = 1 THEN NOT EXISTS (
      SELECT 1 FROM transactions c
      WHERE c.parent_transaction_id = ${transactions.id}
        AND c.user_id = "transactions"."user_id"
        AND c.group_id IS NOT NULL)
    ELSE 1 END)`;
}

/** Same idea for `uncategorized=true`: a child with no category of its own. */
export function parentHasUncategorizedChild(): SQL {
  return sql`(${transactions.isSplitParent} = 1 AND EXISTS (
    SELECT 1 FROM transactions c
    WHERE c.parent_transaction_id = ${transactions.id}
      AND c.user_id = "transactions"."user_id"
      AND c.category_id IS NULL
  ))`;
}
