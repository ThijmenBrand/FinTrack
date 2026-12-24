import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-errors";
import { db } from "@/db";
import {
  transactions,
  accounts,
  categories,
  reimbursementLinks,
  recurringTransactions,
  budgetSubLines,
} from "@/db/schema";
import { eq, desc, asc, and, gte, lte, ne, or, sql, inArray, notInArray, isNull, isNotNull, type SQL } from "drizzle-orm";
import { withUser } from "@/lib/auth";
import { logDataEvent } from "@/lib/audit";
import { collectOrphanAttachments } from "@/lib/attachment-store";
import { parseSearch } from "@/lib/search-query";
import { searchTransactions, type SearchReading } from "@/lib/transaction-search";
import { loadSearchDocs } from "@/lib/transaction-search-db";
import { getUserPreferences } from "@/lib/preferences";
import { toIsoDate } from "@/lib/utils";
import { effectiveExpenseAmount } from "@/lib/reimbursement-sql";
import { requireAccountAccess, visibleTransactions } from "@/lib/account-access";
import { isFiniteNumber, isIsoDate, sanitizeNote } from "@/lib/validation";
import { subLineCategories } from "@/lib/budget-sub-lines";
import { validPotCategory } from "@/lib/pot-budget-db";
import { findRecurringForRow } from "@/lib/recurring-match";
import {
  outsideEveryPot,
  parentHasChildInCategories,
  parentHasUncategorizedChild,
} from "@/lib/split-list";
import {
  childHasParentWithTags,
  clearTransactionTags,
  hasAnyTag,
  parentHasChildWithTags,
  tagsForTransactions,
} from "@/lib/tags-db";

const VALID_TX_TYPES = ["income", "expense", "internal_transfer", "reimbursement"] as const;
type TxType = (typeof VALID_TX_TYPES)[number];
// A manual entry is a plain income/expense row — transfers and reimbursements
// are created through their own dedicated flows (CSV transfer detection,
// /api/transactions/reimburse) that keep a linked counterpart in sync.
const MANUAL_TX_TYPES = ["income", "expense"] as const;
type ManualTxType = (typeof MANUAL_TX_TYPES)[number];

// GET /api/transactions — list transactions with filtering, sorting, pagination
export async function GET(request: NextRequest) {
  return withUser(async (userId) => {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, Number(searchParams.get("page")) || 1);
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit")) || 25));
    const sortBy = searchParams.get("sortBy") || "date";
    const sortOrder = searchParams.get("sortOrder") || "desc";
    // accountId may be a comma-separated list (the dashboard links to its whole
    // account scope, not a single account).
    const accountIds = searchParams.get("accountId")?.split(",").filter(Boolean) ?? [];
    const groupId = searchParams.get("groupId");
    const types = searchParams.getAll("type").filter(Boolean);
    const search = searchParams.get("search");
    // A search of which only the typed period counts: a pot's panel lists all
    // of its rows for "last week", whatever else the search asks for.
    const periodOf = searchParams.get("periodOf");
    // One row, for the dialog that has it open. Parts count as rows here.
    const id = searchParams.get("id");
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    const categoryIds = searchParams.getAll("categoryId").filter(Boolean);
    // Repeatable, and ORed like categories: `tag:Holiday tag:Work` asks for
    // rows carrying either, not rows carrying both.
    const tagIds = searchParams.getAll("tagId").filter(Boolean);
    const excludeCategoryIds = searchParams.getAll("excludeCategory").filter(Boolean);
    const excludeTypes = searchParams.getAll("excludeType").filter(Boolean);
    const uncategorized = searchParams.get("uncategorized");
    const reimbursesExpenseId = searchParams.get("reimbursesExpenseId");
    const nearDate = searchParams.get("nearDate");
    const nearAmountRaw = searchParams.get("nearAmount");
    const nearAmount = nearAmountRaw ? Number(nearAmountRaw) : null;
    // Pickers that hand a single row to something (a pot, a reimbursement)
    // ask for the flat view: split children as rows of their own, wrapper
    // parents gone. See `splitVisibility` below.
    const flattenSplits = searchParams.get("flattenSplits") === "true";
    // The "by pot" view lists each pot on its own and asks for the rest here.
    // Narrows the rows and their count only: `totals` and `potTotals` keep
    // covering everything, since the pots are on screen beside this list.
    const noPot = searchParams.get("noPot") === "true";

    // Account/date scope, shared by the list filters and the pot-net totals
    // below. Kept separate from the row-level filters (type, category, search)
    // because a pot's contribution is a NET: summing it over only the rows a
    // type filter keeps strips the income/reimbursement legs and reports gross
    // spend instead.
    // Own rows plus rows on accounts shared with the caller. An accountId
    // filter naming an inaccessible account just intersects to nothing.
    const scopeConditions = [visibleTransactions(userId)];
    if (accountIds.length) scopeConditions.push(inArray(transactions.accountId, accountIds));
    if (groupId) scopeConditions.push(eq(transactions.groupId, groupId));
    if (dateFrom) scopeConditions.push(gte(transactions.date, dateFrom));
    if (dateTo) scopeConditions.push(lte(transactions.date, dateTo));
    if (id) scopeConditions.push(eq(transactions.id, id));

    let searchReading: SearchReading | null = null;
    let searchIds: string[] | null = null;
    const searchText = search?.trim() ? search : periodOf;
    if (searchText?.trim()) {
      // "Last week" is the searcher's, not the server's: around midnight the
      // two can be on different days.
      const today = searchParams.get("today");
      const { financialMonthStartDay } = await getUserPreferences(userId);
      const parsed = parseSearch(searchText, {
        today: isIsoDate(today) ? today : toIsoDate(new Date()),
        startDay: financialMonthStartDay,
      });
      if (searchText === search) {
        const result = searchTransactions(parsed, await loadSearchDocs(userId));
        searchReading = result.reading;
        searchIds = result.ids;
      }
      // A typed period scopes like the period filter does, so a pot's net
      // covers that period and not the pot's whole life.
      if (parsed.ranges.length) {
        scopeConditions.push(
          or(
            ...parsed.ranges.map((r) =>
              and(
                r.from ? gte(transactions.date, r.from) : undefined,
                r.to ? lte(transactions.date, r.to) : undefined,
              ),
            ),
          )!,
        );
      }
    }

    // Build conditions — always filter by userId
    const conditions = [...scopeConditions];
    if (reimbursesExpenseId) {
      conditions.push(sql`${transactions.id} IN (
        SELECT rl.reimbursement_id FROM reimbursement_links rl
        CROSS JOIN transactions e ON e.id = rl.expense_id AND e.user_id = "transactions"."user_id"
        WHERE rl.expense_id = ${reimbursesExpenseId}
      )`);
    }
    if (types.length) {
      if (types.some((t) => !VALID_TX_TYPES.includes(t as TxType))) {
        return apiError("api.invalidType", 400);
      }
      conditions.push(inArray(transactions.type, types as TxType[]));
    }
    if (searchIds) {
      // One JSON parameter: a list this long would run out of bound variables.
      conditions.push(
        sql`${transactions.id} IN (SELECT value FROM json_each(${JSON.stringify(searchIds)}))`,
      );
    }
    if (uncategorized === "true") {
      // A split parent has no category of its own (cleared on split), so its
      // NULL means nothing — it belongs in an "uncategorized" filter only when
      // one of its hidden children is actually uncategorized.
      conditions.push(
        or(
          and(isNull(transactions.categoryId), eq(transactions.isSplitParent, false)),
          parentHasUncategorizedChild(),
        )!,
      );
    } else if (categoryIds.length) {
      // A pot carries its own category, and that is the one the budgets and
      // insights pages attribute its whole net to — regardless of how the
      // member rows are categorised (usually not at all). Matching on the row
      // category alone would drop those pots here, so the same category reads
      // lower on this page than in the budget bar it links to.
      conditions.push(
        or(
          inArray(transactions.categoryId, categoryIds),
          sql`${transactions.groupId} IN (
            SELECT g.id FROM transaction_groups g
            WHERE g.user_id = "transactions"."user_id"
              AND ${inArray(sql`g.category_id`, categoryIds)}
          )`,
          // The split parent itself never matches a category — its children
          // do. Keep the parent row visible when a hidden split matches; the
          // splits array attached below carries the actual match.
          parentHasChildInCategories(categoryIds),
        )!,
      );
    }
    // Tags are the row's own, plus both halves of the split exception the
    // search filter makes: a tag on a hidden part surfaces the family (list
    // side), and a tag on the wrapper — the only row of the family the list
    // shows — pulls its parts in, or the totals under a listed family would
    // read €0.
    if (tagIds.length) {
      conditions.push(
        or(hasAnyTag(tagIds), parentHasChildWithTags(tagIds), childHasParentWithTags(tagIds))!,
      );
    }
    // Exclusions: keep uncategorized rows visible when excluding categories.
    if (excludeCategoryIds.length) {
      conditions.push(
        or(isNull(transactions.categoryId), notInArray(transactions.categoryId, excludeCategoryIds))!
      );
    }
    if (excludeTypes.length) {
      if (excludeTypes.some((t) => !VALID_TX_TYPES.includes(t as TxType))) {
        return apiError("api.invalidType", 400);
      }
      conditions.push(notInArray(transactions.type, excludeTypes as TxType[]));
    }

    // Split children never appear as their own top-level row — they ride
    // along under their parent's `splits`. Only the list/pagination gets this
    // restriction; the totals below deliberately don't (children must still
    // count there, the parent wrapper must not).
    //
    // Exception: a few reads are about the parts, not the shopping trip, and
    // swap to hiding just the pure-wrapper parents instead of every child.
    //   - the reimbursement picker (`nearDate`/`nearAmount` ranking, or
    //     `reimbursesExpenseId` to list what's already linked): a split can be
    //     a reimbursed expense (spec parity), so it must be offerable.
    //   - `flattenSplits` (the pot picker): a part joins a pot on its own,
    //     while its parent, a pure wrapper, cannot.
    //   - a `groupId` filter (the list narrowed to one pot): only parts are
    //     ever in the pot, so keeping to top-level rows would show none of
    //     them while the pot's totals counted them.
    const flatSplitRows =
      Boolean(nearDate) || Boolean(reimbursesExpenseId) || flattenSplits || Boolean(groupId);
    const splitVisibility = id
      ? undefined
      : noPot
        ? outsideEveryPot(userId)
        : flatSplitRows
          ? eq(transactions.isSplitParent, false)
          : isNull(transactions.parentTransactionId);
    const whereClause = and(...conditions, splitVisibility);

    // Determine sort column
    const sortColumn = sortBy === "amount" ? transactions.amount
      : sortBy === "description" ? transactions.description
      : transactions.date;

    const orderFn = sortOrder === "asc" ? asc : desc;

    // When a reference date is provided, rank by "probable match": exact absolute-amount
    // matches first, then clean-division matches (e.g. 3-way split of a larger expense),
    // then by closest date. Used by the reimbursement picker.
    const absNearAmount = nearAmount !== null && Number.isFinite(nearAmount) ? Math.abs(nearAmount) : null;
    const orderBy: SQL[] = nearDate
      ? [
          ...(absNearAmount !== null && absNearAmount > 0
            ? [
                sql`CASE
                  WHEN ABS(ABS(${transactions.amount}) - ${absNearAmount}) < 0.01 THEN 0
                  WHEN ABS(${transactions.amount}) > ${absNearAmount}
                       AND ABS(${transactions.amount}) / ${absNearAmount} <= 20
                       AND ABS((ABS(${transactions.amount}) / ${absNearAmount}) - ROUND(ABS(${transactions.amount}) / ${absNearAmount})) < 0.02
                  THEN 1
                  ELSE 2
                END ASC`,
              ]
            : []),
          sql`ABS(julianday(${transactions.date}) - julianday(${nearDate})) ASC`,
        ]
      : [orderFn(sortColumn)];
    // Insertion order settles ties (a day has many rows), so the page picked
    // below and the rows rendered from it can never disagree on the order.
    orderBy.push(sql`"transactions"."rowid" ASC`);

    // Every read below is built first and sent together in ONE `db.batch`
    // further down.

    // Total count for the pagination footer.
    const countQuery = db
      .select({ count: sql<number>`count(*)` })
      .from(transactions)
      .where(whereClause);

    // Get paginated results with joined data (including linked account name)
    const offset = (page - 1) * limit;
    // The row's sub-line, but only while it still refines the category the row
    // actually has — see subLineId/subLineName below. Shared by both so the id
    // and the name can never disagree about whether there is one.
    const subLineOfOwnCategory = sql`sl.id = ${transactions.subLineId}
      AND sl.user_id = "transactions"."user_id"
      AND EXISTS (
        SELECT 1 FROM budgets b
        WHERE b.id = sl.allocation_id AND b.category_id = "transactions"."category_id"
      )`;
    // Reused verbatim for the split-children query below, so a parent's
    // `splits` carry the exact same joined fields (category name/color,
    // pot name, reimbursement info, …) as top-level rows.
    const rowSelect = {
        id: transactions.id,
        accountId: transactions.accountId,
        accountName: accounts.name,
        date: transactions.date,
        name: transactions.name,
        description: transactions.description,
        amount: transactions.amount,
        balance: transactions.balance,
        categoryId: transactions.categoryId,
        // Falls back to the name kept when the category was deleted.
        categoryName: sql<string | null>`COALESCE(${categories.name}, ${transactions.categoryLabel})`,
        categoryColor: categories.color,
        categoryIcon: categories.icon,
        // Correlated rather than joined: the id survives the sub-line being
        // deleted from the budget (we don't rely on cascades),
        // and a line that resolves to nothing simply reads as no sub-category.
        //
        // The category check is the load-bearing half. `sub_line_id` only ever
        // refines the row's OWN category, but a dozen paths clear or reassign
        // `category_id` without touching this column — a split parent, transfer
        // detection, an import absorbing a far leg, "Recalculate All", a
        // deleted category. Validating the pair here is the one place that
        // can't be forgotten; a stale pair reads as the category alone instead
        // of as "Groceries › Fuel".
        subLineId: sql<string | null>`(SELECT sl.id FROM budget_sub_lines sl WHERE ${subLineOfOwnCategory})`,
        // Falls back to the recurring plan the row is linked to, when that plan
        // is filed under the row's own category: the budget page hangs a plan
        // under its category, and the picker offers it there as a sub-category
        // — as the line that stands for it, if one does. A plan in another
        // category is a link, not a sub-category, and is shown as neither.
        subLineName: sql<string | null>`COALESCE(
          (SELECT sl.name FROM budget_sub_lines sl WHERE ${subLineOfOwnCategory}),
          (SELECT sl.name FROM budget_sub_lines sl
            JOIN budgets b ON b.id = sl.allocation_id
            WHERE sl.recurring_transaction_id = ${transactions.recurringTransactionId}
              AND sl.user_id = "transactions"."user_id"
              AND b.category_id = "transactions"."category_id"
            ORDER BY sl.created_at LIMIT 1),
          (SELECT r.description FROM recurring_transactions r
            WHERE r.id = ${transactions.recurringTransactionId}
              AND r.user_id = "transactions"."user_id"
              AND r.category_id = "transactions"."category_id")
        )`,
        // Same rule as the sub-line: only while the row is still in that pot,
        // under that parent — see validPotCategory.
        potCategoryId: validPotCategory("id"),
        potCategoryName: validPotCategory("name"),
        type: transactions.type,
        linkedTransactionId: transactions.linkedTransactionId,
        // Caller-visibility, not row-owner visibility: a transfer counterpart
        // on an account the CALLER can't see must come back null ("another
        // account"), or a shared row would leak the owner's private account names.
        linkedAccountName: sql<string | null>`(
          SELECT a.name FROM transactions lt
          JOIN accounts a ON lt.account_id = a.id
          WHERE lt.id = ${transactions.linkedTransactionId}
            AND (a.user_id = ${userId} OR a.id IN (
              SELECT am.account_id FROM account_members am
              WHERE am.user_id = ${userId} AND am.accepted_at IS NOT NULL AND am.revoked_at IS NULL))
        )`,
        reimbursesTransactionId: transactions.reimbursesTransactionId,
        // Caller-visibility, not row-owner visibility — the same rule as
        // linkedAccountName above. Scoped to the row's owner alone, a shared
        // row listed the descriptions of the expenses it covers even when
        // those sit on the owner's private accounts.
        reimbursesDescription: sql<string | null>`(
          SELECT GROUP_CONCAT(t2.description, ', ') FROM reimbursement_links rl2
          CROSS JOIN transactions t2 ON t2.id = rl2.expense_id AND t2.user_id = "transactions"."user_id"
          JOIN accounts a2 ON a2.id = t2.account_id
          WHERE rl2.reimbursement_id = ${transactions.id}
            AND (a2.user_id = ${userId} OR a2.id IN (
              SELECT am.account_id FROM account_members am
              WHERE am.user_id = ${userId} AND am.accepted_at IS NOT NULL AND am.revoked_at IS NULL))
        )`,
        // Signed form of `effectiveExpenseAmount` (which returns a positive
        // magnitude) so the row shows the same reimbursement-adjusted value the
        // totals card and /api/insights sum: pro-rata across every expense a
        // reimbursement covers, floored at 0 when over-reimbursed.
        effectiveAmount: sql<number>`-(${effectiveExpenseAmount()})`,
        reimbursementCount: sql<number>`(
          SELECT COUNT(*) FROM reimbursement_links rl
          CROSS JOIN transactions r ON r.id = rl.reimbursement_id AND r.user_id = "transactions"."user_id"
          WHERE rl.expense_id = ${transactions.id}
        )`,
        // Pro-rata share too, so `amount - reimbursedTotal` reconciles with
        // `effectiveAmount` in the detail dialog.
        reimbursedTotal: sql<number>`COALESCE(
          (SELECT SUM(r.amount / (SELECT COUNT(*) FROM reimbursement_links rl2 WHERE rl2.reimbursement_id = rl.reimbursement_id))
           FROM reimbursement_links rl
           CROSS JOIN transactions r ON r.id = rl.reimbursement_id AND r.user_id = "transactions"."user_id"
           WHERE rl.expense_id = ${transactions.id}),
          0
        )`,
        // How many expenses this repayment covers: each carries an equal share
        // of it, so a ledger under one expense divides by this to add up.
        repaidExpenseCount: sql<number>`(
          SELECT COUNT(*) FROM reimbursement_links rl
          WHERE rl.reimbursement_id = ${transactions.id}
        )`,
        groupId: transactions.groupId,
        groupName: sql<string | null>`(
          SELECT g.name FROM transaction_groups g
          WHERE g.id = ${transactions.groupId} AND g.user_id = "transactions"."user_id"
        )`,
        recurringTransactionId: transactions.recurringTransactionId,
        recurringDescription: sql<string | null>`(
          SELECT r.description FROM recurring_transactions r
          WHERE r.id = ${transactions.recurringTransactionId} AND r.user_id = "transactions"."user_id"
        )`,
        // Who touched the row — only meaningful on shared accounts. created_by
        // NULL means the account owner; resolve that to a name only when the
        // account actually has active members, so solo accounts stay quiet.
        createdByName: sql<string | null>`(CASE
          WHEN ${transactions.createdBy} IS NOT NULL
            THEN (SELECT u.name FROM "user" u WHERE u.id = ${transactions.createdBy})
          WHEN EXISTS (
            SELECT 1 FROM account_members am
            WHERE am.account_id = ${transactions.accountId}
              AND am.user_id IS NOT NULL AND am.accepted_at IS NOT NULL AND am.revoked_at IS NULL)
            THEN (SELECT u.name FROM "user" u WHERE u.id = ${transactions.userId})
          ELSE NULL END)`,
        // Same CASE as createdByName — the face for the shared-account column.
        createdByImage: sql<string | null>`(CASE
          WHEN ${transactions.createdBy} IS NOT NULL
            THEN (SELECT u.image FROM "user" u WHERE u.id = ${transactions.createdBy})
          WHEN EXISTS (
            SELECT 1 FROM account_members am
            WHERE am.account_id = ${transactions.accountId}
              AND am.user_id IS NOT NULL AND am.accepted_at IS NOT NULL AND am.revoked_at IS NULL)
            THEN (SELECT u.image FROM "user" u WHERE u.id = ${transactions.userId})
          ELSE NULL END)`,
        // The list hides the byline on your own rows; the detail dialog still
        // shows it. NULL created_by means the account owner.
        createdBySelf: sql<boolean>`(COALESCE(${transactions.createdBy}, ${transactions.userId}) = ${userId})`.mapWith(
          Boolean,
        ),
        modifiedByName: sql<string | null>`(CASE
          WHEN ${transactions.modifiedBy} IS NOT NULL
            THEN (SELECT u.name FROM "user" u WHERE u.id = ${transactions.modifiedBy})
          ELSE NULL END)`,
        notes: transactions.notes,
        isManual: transactions.isManual,
        importBatchId: transactions.importBatchId,
        createdAt: transactions.createdAt,
        parentTransactionId: transactions.parentTransactionId,
        isSplitParent: transactions.isSplitParent,
        // What the whole payment was, for a part listed without its parent.
        parentAmount: sql<number | null>`(
          SELECT p.amount FROM transactions p
          WHERE p.id = ${transactions.parentTransactionId} AND p.user_id = "transactions"."user_id"
        )`,
    };
    // Pick the page's ids first, then decorate only those rows: SQLite computes
    // the select list before it sorts, so with the filters inline every
    // correlated subquery above ran for every matching row, not for one page.
    const pageIds = db
      .select({ id: transactions.id })
      .from(transactions)
      .where(whereClause)
      .orderBy(...orderBy)
      .limit(limit)
      .offset(offset);
    const rowsQuery = db
      .select(rowSelect)
      .from(transactions)
      .leftJoin(accounts, eq(transactions.accountId, accounts.id))
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .where(inArray(transactions.id, pageIds))
      .orderBy(...orderBy);

    // Get distinct types that exist in the database
    const distinctTypesQuery = db
      .selectDistinct({ type: transactions.type })
      .from(transactions)
      .where(visibleTransactions(userId));

    // Sum totals for the filtered set. Pot members are NOT counted individually;
    // each pot contributes one net, split by sign: net > 0 → income, net < 0 →
    // expense. So direct sums cover ungrouped rows only, pot nets are added on
    // top. Note the pot row rendered in the list shows the pot's LIFETIME
    // figures; these totals deliberately cover the filtered range instead.
    //
    // Expenses are reimbursement-adjusted (same `effectiveExpenseAmount` the
    // rows and /api/insights use) so the card matches the net amounts
    // in the table below it. Because reimbursements are already netted off the
    // expenses here, they must NOT be added to `net` again on top.
    const directSumQuery = db
      .select({
        totalIncome: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'income' THEN ${transactions.amount} ELSE 0 END), 0)`,
        totalExpense: sql<number>`-COALESCE(SUM(CASE WHEN ${transactions.type} = 'expense' THEN (
          ${effectiveExpenseAmount()}
        ) ELSE 0 END), 0)`,
        totalTransfers: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'internal_transfer' THEN ${transactions.amount} ELSE 0 END), 0)`,
        totalReimbursements: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'reimbursement' THEN ${transactions.amount} ELSE 0 END), 0)`,
      })
      .from(transactions)
      // Split parents are pure wrappers and count in no totals — only their
      // children (already covered by `conditions`, which is NOT restricted to
      // top-level rows here) do.
      .where(and(...conditions, eq(transactions.isSplitParent, false), isNull(transactions.groupId)));

    // Which pots the current filters touch. The row-level filters decide
    // *whether* a pot counts; they must not decide *how much* it counts, or a
    // `type: expense` filter would drop the pot's refunds and overstate spend.
    // A subquery rather than a fetched id list so the pot-net query below
    // needs nothing from an earlier round trip. `conditions` refers to the
    // unaliased `transactions` table, which inside this subquery resolves to
    // the subquery's own FROM — exactly the rows it filtered before.
    const filteredPotIds = db
      .selectDistinct({ groupId: transactions.groupId })
      .from(transactions)
      .where(and(...conditions, isNotNull(transactions.groupId)));

    // Net per pot over every member in range. Scoped to the range, not the
    // pot's whole lifetime: a pot with one member in July must not drag its
    // January spending into a July total. Mirrors /api/insights
    // `potSpendingPerPot`, including the internal-transfer exclusion — moving
    // money into a pot isn't spending it. Transfers are members all the same, so
    // they do count as such (unless the list hides them): a pot that was only
    // paid into is still a pot in view. `memberCount` vs `totalMemberCount`
    // tells the UI whether the range covers the whole pot.
    const hideTransfers = excludeTypes.includes("internal_transfer");
    const potNetQuery = db
      .select({
        groupId: transactions.groupId,
        // The same for every row of a pot, as below.
        ownerId: transactions.userId,
        net: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} != 'internal_transfer' THEN ${transactions.amount} ELSE 0 END), 0)`,
        memberCount: sql<number>`COUNT(*)`,
        // Correlated to the row's owner, not the caller: a pot on a shared
        // account belongs to the account owner. Every row in a group shares
        // one pot (hence one owner), so the bare column is deterministic.
        // Both spelled out: this query has no join, so Drizzle would render the
        // columns bare, and a bare group_id in here is t2's own — which made
        // every pot count the members of all of them.
        totalMemberCount: sql<number>`(
          SELECT COUNT(*) FROM transactions t2
          WHERE t2.group_id = "transactions"."group_id"
            AND t2.user_id = "transactions"."user_id"
            ${hideTransfers ? sql`AND t2.type != 'internal_transfer'` : sql``}
        )`,
      })
      .from(transactions)
      .where(
        and(
          ...scopeConditions,
          inArray(transactions.groupId, filteredPotIds),
          hideTransfers ? ne(transactions.type, "internal_transfer") : undefined,
        )
      )
      .groupBy(transactions.groupId);

    // One round trip for everything that does not depend on the page's rows.
    const [countResult, rows, distinctTypes, [directSum], potNetRows] = await db.batch([
      countQuery,
      rowsQuery,
      distinctTypesQuery,
      directSumQuery,
      potNetQuery,
    ]);
    const total = countResult[0]?.count || 0;

    // Attach each split parent's children (same joined shape as the rows
    // above) so the list can render them indented beneath it without a
    // separate round trip per parent. Children are never filtered out here —
    // the full set rides along and the UI narrows it to an active category
    // filter (falling back to all parts when the match was on a child's pot,
    // which a child row doesn't carry). The only read that has to wait for
    // the batch: it needs to know which parents landed on this page, and most
    // pages have none, so it usually costs nothing.
    const parentIds = rows.filter((r) => r.isSplitParent).map((r) => r.id);
    const childRows = parentIds.length
      ? await db
          .select(rowSelect)
          .from(transactions)
          .leftJoin(accounts, eq(transactions.accountId, accounts.id))
          .leftJoin(categories, eq(transactions.categoryId, categories.id))
          .where(and(visibleTransactions(userId), inArray(transactions.parentTransactionId, parentIds)))
          // Insertion order — every path that writes children stamps them a
          // millisecond apart (splitStamps) precisely so this sorts back to
          // the order the user, or the rule's sortOrder, put them in. Ordering
          // by amount instead would reverse an expense's parts, since those
          // amounts are negative.
          .orderBy(asc(transactions.createdAt), asc(transactions.id))
      : [];
    const childrenByParent = new Map<string, typeof childRows>();
    for (const child of childRows) {
      const key = child.parentTransactionId!;
      const list = childrenByParent.get(key) ?? [];
      list.push(child);
      childrenByParent.set(key, list);
    }
    // Tags for the whole page in one query — split children included, since
    // they are rendered as rows of their own under their parent.
    const tagsByTransaction = await tagsForTransactions(userId, [
      ...rows.map((r) => r.id),
      ...childRows.map((c) => c.id),
    ]);
    const withTags = <T extends { id: string }>(row: T) => ({
      ...row,
      tags: tagsByTransaction.get(row.id) ?? [],
    });
    const rowsWithSplits = rows.map((r) =>
      r.isSplitParent
        ? { ...withTags(r), splits: (childrenByParent.get(r.id) ?? []).map(withTags) }
        : withTags(r),
    );

    // A pot contributes one net, on the side its sign puts it. With a `type`
    // filter active, only count the side the user asked for — otherwise
    // filtering on income reports a pot's net *spend* under Expenses.
    const wantIncome = !types.length || types.some((t) => t === "income" || t === "reimbursement");
    const wantExpense = !types.length || types.includes("expense");

    let income = directSum?.totalIncome || 0;
    let expense = directSum?.totalExpense || 0;
    const transfers = directSum?.totalTransfers || 0;
    // What the rows outside every pot add to the net: with the nets of the
    // caller's own pots this makes the "by pot" view add up to it. Someone
    // else's pot has no panel there, so its rows (and its net) belong here.
    let noPotNet = income + expense + transfers;
    for (const { net: potNet, ownerId } of potNetRows) {
      if (potNet > 0 ? !wantIncome : !wantExpense) continue;
      if (potNet > 0) income += potNet;
      else expense += potNet;
      if (ownerId !== userId) noPotNet += potNet;
    }
    const net = income + expense + transfers;

    return NextResponse.json({
      data: rowsWithSplits,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      distinctTypes: distinctTypes.map((r) => r.type),
      // How the free text was understood, for the line under the search box.
      search: searchReading,
      // Per-pot figures for the filtered range, so the pot row can show what
      // the pot did *in this period* instead of its lifetime net.
      potTotals: potNetRows.map((r) => ({
        groupId: r.groupId!,
        net: r.net,
        memberCount: r.memberCount,
        totalMemberCount: r.totalMemberCount,
        isPartial: r.memberCount < r.totalMemberCount,
      })),
      noPotNet,
      totals: {
        income,
        expense,
        transfers,
        reimbursements: directSum?.totalReimbursements || 0,
        net,
      },
    });
  }, "Failed to fetch transactions");
}

// POST /api/transactions — manually create a single income/expense transaction
export async function POST(request: NextRequest) {
  return withUser(async (userId) => {
    const body = await request.json();
    const {
      accountId,
      date,
      name,
      description,
      amount,
      type,
      categoryId,
      subLineId,
      recurringTransactionId: pickedPlanId,
      notes,
    } = body;

    if (typeof accountId !== "string" || !accountId) {
      return NextResponse.json({ error: "accountId is required" }, { status: 400 });
    }
    if (!isIsoDate(date)) {
      return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
    }
    if (typeof description !== "string" || !description.trim()) {
      return NextResponse.json({ error: "description is required" }, { status: 400 });
    }
    if (!isFiniteNumber(amount)) {
      return NextResponse.json({ error: "amount must be a finite number" }, { status: 400 });
    }
    if (!MANUAL_TX_TYPES.includes(type as ManualTxType)) {
      return NextResponse.json(
        { error: `type must be one of: ${MANUAL_TX_TYPES.join(", ")}` },
        { status: 400 },
      );
    }
    // Every aggregate reads the sign, not the type, so a positive "expense"
    // would count as income on one screen and as spending on another.
    if (type === "expense" ? amount >= 0 : amount <= 0) {
      return NextResponse.json(
        { error: "amount must be negative for an expense and positive for income" },
        { status: 400 },
      );
    }
    if (name != null && typeof name !== "string") {
      return NextResponse.json({ error: "name must be a string" }, { status: 400 });
    }

    // Write access to the account — 404 if the caller can't see it at all,
    // 403 if they can see it but are a viewer.
    const access = await requireAccountAccess(userId, accountId, "write");
    const ownerId = access.account.userId;

    // Category references on a shared account live in the OWNER's category
    // space — the acting member's own categoryIds are invalid there.
    let validCategoryId: string | null = null;
    if (categoryId != null) {
      if (typeof categoryId !== "string") {
        return NextResponse.json({ error: "categoryId must be a string" }, { status: 400 });
      }
      const [owned] = await db
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.userId, ownerId)))
        .limit(1);
      if (!owned) {
        return apiError("api.categoryNotFound", 404);
      }
      validCategoryId = categoryId;
    }

    // A sub-line only narrows the category being set: it must plan for that
    // very category in the owner's space, or the row is refused — same rule
    // as recategorizing an existing row.
    let validSubLineId: string | null = null;
    if (subLineId != null) {
      if (typeof subLineId !== "string" || !validCategoryId) {
        return apiError("api.subCategoryWrongCategory", 400);
      }
      const ownerSubLines = await subLineCategories(db, ownerId);
      if (ownerSubLines.get(subLineId) !== validCategoryId) {
        return apiError("api.subCategoryWrongCategory", 400);
      }
      validSubLineId = subLineId;
    }

    // A hand-entered payment to a known bill links to its plan, the same way
    // an imported one does (see recurring-match.ts).
    const plans = await db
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
      .where(
        and(
          eq(recurringTransactions.userId, ownerId),
          eq(recurringTransactions.accountId, accountId),
          eq(recurringTransactions.isActive, true),
        ),
      );
    // A plan picked as the row's sub-category is the answer; only without one
    // is it guessed. Picked, it must be the owner's and filed under the
    // category being set — or stood for by the sub-line being set.
    let recurringTransactionId: string | null;
    if (pickedPlanId != null) {
      if (typeof pickedPlanId !== "string" || !validCategoryId) {
        return apiError("api.subCategoryWrongCategory", 400);
      }
      const [picked] = await db
        .select({ categoryId: recurringTransactions.categoryId })
        .from(recurringTransactions)
        .where(
          and(eq(recurringTransactions.id, pickedPlanId), eq(recurringTransactions.userId, ownerId)),
        )
        .limit(1);
      if (!picked) return apiError("api.recurringNotFound", 404);
      let viaSubLine = false;
      if (validSubLineId) {
        const [line] = await db
          .select({ recurringTransactionId: budgetSubLines.recurringTransactionId })
          .from(budgetSubLines)
          .where(and(eq(budgetSubLines.id, validSubLineId), eq(budgetSubLines.userId, ownerId)))
          .limit(1);
        viaSubLine = line?.recurringTransactionId === pickedPlanId;
      }
      if (picked.categoryId !== validCategoryId && !viaSubLine) {
        return apiError("api.subCategoryWrongCategory", 400);
      }
      recurringTransactionId = pickedPlanId;
    } else {
      recurringTransactionId = findRecurringForRow(
        { accountId, amount, name: name || null, description: description.trim() },
        plans,
      );
      // The plan it landed on knows its category, so an uncategorized row
      // takes it rather than coming back saying "Categorize" — the same fill
      // PUT /api/transactions/recurring does for a hand-made link, and the
      // same "manual" source below: the plan is the user's own.
      const matched = plans.find((p) => p.id === recurringTransactionId);
      if (!validCategoryId && matched?.categoryId) {
        validCategoryId = matched.categoryId;
      }
    }

    const id = crypto.randomUUID();
    await db.insert(transactions).values({
      id,
      // Data rows on a shared account always keep the OWNER's user_id;
      // attribution goes in createdBy/modifiedBy.
      userId: ownerId,
      accountId,
      date,
      name: name || null,
      description: description.trim(),
      amount,
      balance: null,
      categoryId: validCategoryId,
      categorySource: validCategoryId ? "manual" : null,
      subLineId: validSubLineId,
      type: type as ManualTxType,
      linkedTransactionId: null,
      notes: sanitizeNote(notes),
      createdBy: userId,
      isManual: true,
      importBatchId: null,
      recurringTransactionId,
      createdAt: new Date().toISOString(),
    });

    logDataEvent({
      userId,
      action: "transaction_create",
      targetId: id,
      targetType: "transaction",
      details: {
        accountId,
        amount,
        type,
        ...(ownerId !== userId ? { accountOwnerId: ownerId } : {}),
      },
    });

    const [created] = await db.select().from(transactions).where(eq(transactions.id, id));
    return NextResponse.json(created, { status: 201 });
  }, "Failed to create transaction");
}

// One IN-list per statement instead of a request per row: deleting a page of
// 100 selected rows was 100 round trips of the block below.
//
// Capped at 200 because the ids travel in the QUERY STRING: 200 uuids is ~7.4kB
// of request line, and Node's default max header size is 16kB with session
// cookies already eating into it. A higher cap here would just turn into an
// opaque 431 before the handler ever runs. The largest page is 100 rows, so
// this still clears any single-page selection with room to spare.
const MAX_DELETE_IDS = 200;

// DELETE /api/transactions?id=X — delete a transaction. `id` may be repeated or
// comma-separated to delete a batch in one request.
export async function DELETE(request: NextRequest) {
  return withUser(async (userId) => {
    const { searchParams } = new URL(request.url);
    const ids = [
      ...new Set(
        searchParams
          .getAll("id")
          .flatMap((v) => v.split(","))
          .map((v) => v.trim())
          .filter(Boolean),
      ),
    ];

    if (!ids.length) {
      return NextResponse.json(
        { error: "Transaction ID is required" },
        { status: 400 }
      );
    }
    if (ids.length > MAX_DELETE_IDS) {
      return NextResponse.json(
        { error: `At most ${MAX_DELETE_IDS} transactions can be deleted at once` },
        { status: 400 }
      );
    }

    // Row lookup is unscoped by caller — the write-access check below (via
    // each row's account) decides who may delete it, not row ownership.
    const rows = await db
      .select({ id: transactions.id, accountId: transactions.accountId, linkedTransactionId: transactions.linkedTransactionId, userId: transactions.userId, parentTransactionId: transactions.parentTransactionId, isSplitParent: transactions.isSplitParent })
      .from(transactions)
      .where(inArray(transactions.id, ids));
    if (!rows.length) {
      return apiError("api.transactionNotFound", 404);
    }
    // Split children can only be removed via the split API — deleting one
    // directly would silently break the sum invariant with its parent.
    if (rows.some((r) => r.parentTransactionId)) {
      return apiError("api.splitChildDelete", 400);
    }

    // Checked once per distinct account, not once per row — a bulk delete is
    // almost always one or two accounts.
    const ownerByAccount = new Map<string, string>();
    for (const accountId of new Set(rows.map((r) => r.accountId))) {
      const access = await requireAccountAccess(userId, accountId, "write");
      ownerByAccount.set(accountId, access.account.userId);
    }
    const ownerIds = [...new Set(ownerByAccount.values())];
    const deleteIds = rows.map((r) => r.id);

    // Counterparts outside the batch. A pair where both legs are being deleted
    // needs no cascade — the second leg is in `deleting` already.
    const deleting = new Set(deleteIds);
    const linkedIds = [
      ...new Set(rows.map((r) => r.linkedTransactionId).filter((v): v is string => !!v)),
    ].filter((linkedId) => !deleting.has(linkedId));

    if (linkedIds.length) {
      // Scoped by the counterpart's OWN user_id, not this row's owner: transfer
      // detection pairs a private account with a shared one, so the two legs can
      // belong to different users. Leaving the far leg linked to a deleted row
      // would keep it typed internal_transfer forever.
      const linked = await db
        .select({
          id: transactions.id,
          isManual: transactions.isManual,
          userId: transactions.userId,
        })
        .from(transactions)
        .where(inArray(transactions.id, linkedIds));

      // Mirrors were auto-created, delete them
      const mirrors = linked.filter((l) => l.isManual);
      if (mirrors.length) {
        await clearTransactionTags(
          db,
          mirrors.map((m) => m.id),
          [...new Set(mirrors.map((m) => m.userId))],
        );
        await db.delete(transactions).where(and(
          inArray(transactions.id, mirrors.map((m) => m.id)),
          inArray(transactions.userId, [...new Set(mirrors.map((m) => m.userId))]),
        ));
      }

      // The rest came from CSV, revert them to normal. The income/expense split
      // is done in SQL so all of them revert in one statement.
      const reverts = linked.filter((l) => !l.isManual);
      if (reverts.length) {
        await db
          .update(transactions)
          .set({
            type: sql`CASE WHEN ${transactions.amount} >= 0 THEN 'income' ELSE 'expense' END`,
            linkedTransactionId: null,
            categoryId: null,
            categorySource: null,
            modifiedBy: userId,
          })
          .where(and(
            inArray(transactions.id, reverts.map((r) => r.id)),
            inArray(transactions.userId, [...new Set(reverts.map((r) => r.userId))]),
          ));
      }
    }

    // Split children first: we don't rely on `foreign_keys=ON`, so a
    // split parent's children — and any reimbursement links pointing at them —
    // are removed explicitly. A stale link would keep inflating the pro-rata
    // divisor in effectiveExpenseAmount() forever.
    const splitParentIds = rows.filter((r) => r.isSplitParent).map((r) => r.id);
    if (splitParentIds.length) {
      const childIdsQuery = db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(
          inArray(transactions.parentTransactionId, splitParentIds),
          inArray(transactions.userId, ownerIds),
        ));
      await db.delete(reimbursementLinks).where(or(
        inArray(reimbursementLinks.expenseId, childIdsQuery),
        inArray(reimbursementLinks.reimbursementId, childIdsQuery),
      ));
      const doomedChildren = await childIdsQuery;
      await clearTransactionTags(db, doomedChildren.map((c) => c.id), ownerIds);
      await db.delete(transactions).where(and(
        inArray(transactions.parentTransactionId, splitParentIds),
        inArray(transactions.userId, ownerIds),
      ));
    }

    // Tag links go before the rows they hang off: we don't rely on
    // `foreign_keys=ON`, and without it the cascade never fires and leaves a
    // link pointing at a transaction that no longer exists.
    await clearTransactionTags(db, deleteIds, ownerIds);

    // The owner scope is per batch rather than per row: every id here came back
    // from the lookup above, and every owner in the list owns an account the
    // caller may write to, so the pair can't widen past the checked rows.
    await db.delete(transactions).where(and(inArray(transactions.id, deleteIds), inArray(transactions.userId, ownerIds)));

    // The rows are gone, so their receipts are now orphans — one sweep per
    // owner clears the blobs too, including the split children and mirrors
    // removed above (see collectOrphanAttachments).
    for (const ownerId of ownerIds) {
      await collectOrphanAttachments(ownerId);
    }

    logDataEvent(rows.map((r) => {
      const ownerId = ownerByAccount.get(r.accountId)!;
      return {
        userId,
        action: "transaction_delete",
        targetId: r.id,
        targetType: "transaction",
        details: ownerId !== userId ? { accountOwnerId: ownerId } : undefined,
      };
    }));

    return NextResponse.json({ success: true, deleted: deleteIds.length });
  }, "Failed to delete transaction");
}
