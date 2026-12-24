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

/** Same idea for `uncategorized=true`: a child with no category of its own. */
export function parentHasUncategorizedChild(): SQL {
  return sql`(${transactions.isSplitParent} = 1 AND EXISTS (
    SELECT 1 FROM transactions c
    WHERE c.parent_transaction_id = ${transactions.id}
      AND c.user_id = "transactions"."user_id"
      AND c.category_id IS NULL
  ))`;
}
