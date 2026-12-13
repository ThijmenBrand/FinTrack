import { and, gte, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import { recurringTransactions, transactionGroups, transactions } from "@/db/schema";
import { visibleTransactions } from "@/lib/account-access";

/**
 * A cheap signature of everything a story was summed from.
 *
 * This is a CHANGE DETECTOR, not a hash: it is a handful of aggregates that
 * ride along on one index scan, chosen so that the edits which move a headline
 * figure by a whole transaction's worth are impossible to miss. What it
 * catches, and what it doesn't, is the honest half of the precomputation
 * trade-off — see docs/wrapped-design.md §2.3.
 *
 * Caught, instantly:
 *  - a row added or deleted            → `count`
 *  - an amount changed                 → `amountSum`
 *  - a TYPE flipped (expense ⇄ transfer, say) → `typeSum`. Nothing else here
 *    would notice, and it can move income or expenses by the row's full value.
 *  - a DATE moved inside the year      → `dateSum`. Same: invisible to count,
 *    sum and created_at, but it moves every month slide and superlative.

 *  - a recurring plan's amount         → `planSum` (touches no transaction row
 *    at all, so the transactions scan alone could never see it)
 *  - a plan's FREQUENCY, kind, day, start/end date or on/off switch
 *                                      → `planShape` / `planSpan`. What a
 *    plan costs in a year is its amount times how often it runs over the part
 *    of the year it was live for, and the amount alone moves for none of it.
 *  - a pot added, removed or recategorised → `potCount` / `potNewest`
 *
 * NOT caught — and waiting for the TTL or a bulk invalidation:
 *  - re-categorising one existing row between two existing categories
 *  - linking or unlinking one reimbursement
 *  - moving one row into or out of a pot
 *
 * A sixth signal over `category_id` was considered and rejected: SQLite has no
 * hash function, and every cheap stand-in (summing lengths, summing first
 * characters) is collision-prone in a way that would read as precision it
 * doesn't have. Bulk re-categorisation — the common case by far — is covered
 * by `invalidateWrapped` at the paths that do it.
 */
export interface WrappedFingerprint {
  value: string;
}

/**
 * `created_at` is written by the application (`$defaultFn`), not by SQLite,
 * and bank sync inserts from a separate worker process. Clock skew means it
 * can even go backwards between reads, so it is a tiebreaker here — the
 * correctness-carrying signals are the sums and the count.
 */
export function fingerprintQuery(userId: string, from: string, to: string) {
  return db
    .select({
      count: sql<number>`COUNT(*)`,
      amountSum: sql<number>`COALESCE(ROUND(SUM(${transactions.amount}), 2), 0)`,
      newest: sql<string>`COALESCE(MAX(${transactions.createdAt}), '')`,
      typeSum: sql<number>`COALESCE(SUM(CASE ${transactions.type}
        WHEN 'income' THEN 1 WHEN 'expense' THEN 2
        WHEN 'internal_transfer' THEN 3 ELSE 4 END), 0)`,
      dateSum: sql<number>`COALESCE(SUM(CAST(REPLACE(${transactions.date}, '-', '') AS INTEGER)), 0)`,
    })
    .from(transactions)
    .where(
      and(
        visibleTransactions(userId),
        gte(transactions.date, from),
        lte(transactions.date, to),
      ),
    );
}

/**
 * The inputs that live outside `transactions` and would otherwise be invisible:
 * recurring plans (slide 7's yearly cost) and pots (their category drives where
 * pot spend lands in the breakdown).
 *
 * Not date-scoped: both are small per user, and a plan's dates are themselves
 * part of what decides whether it counts toward a year.
 */
export function sidecarFingerprintQuery(userId: string) {
  const plans = db
    .select({
      count: sql<number>`COUNT(*)`,
      amountSum: sql<number>`COALESCE(ROUND(SUM(${recurringTransactions.amount}), 2), 0)`,
      newest: sql<string>`COALESCE(MAX(${recurringTransactions.createdAt}), '')`,
      // What a plan COSTS in a year is its amount times how often it runs,
      // over the part of the year it was live for. Amount alone misses all
      // of that: monthly → weekly quadruples the yearly cost and moves the
      // amount not at all, and switching a plan off or giving it an end date
      // can take it out of the year entirely.
      shapeSum: sql<number>`COALESCE(SUM(
        (CASE ${recurringTransactions.frequency}
           WHEN 'weekly' THEN 1 WHEN 'biweekly' THEN 2
           WHEN 'monthly' THEN 3 WHEN 'yearly' THEN 4 ELSE 5 END) * 1000
        + (CASE ${recurringTransactions.type}
             WHEN 'income' THEN 1 WHEN 'expense' THEN 2 ELSE 3 END) * 100
        + COALESCE(${recurringTransactions.dayOfMonth}, 0)
        + CASE WHEN ${recurringTransactions.isActive} THEN 50 ELSE 0 END
      ), 0)`,
      spanSum: sql<number>`COALESCE(SUM(
        CAST(REPLACE(${recurringTransactions.startDate}, '-', '') AS INTEGER)
        + COALESCE(CAST(REPLACE(${recurringTransactions.endDate}, '-', '') AS INTEGER), 0)
      ), 0)`,
    })
    .from(recurringTransactions)
    .where(sql`${recurringTransactions.userId} = ${userId}`);

  const pots = db
    .select({
      count: sql<number>`COUNT(*)`,
      newest: sql<string>`COALESCE(MAX(${transactionGroups.createdAt}), '')`,
      // A pot's category decides which breakdown row its spend lands in, and
      // changing it leaves every count and date alone.
      categories: sql<number>`COUNT(DISTINCT ${transactionGroups.categoryId})`,
    })
    .from(transactionGroups)
    .where(sql`${transactionGroups.userId} = ${userId}`);

  return { plans, pots };
}

type MainRow = {
  count: number;
  amountSum: number;
  newest: string;
  typeSum: number;
  dateSum: number;
};
type PlanRow = {
  count: number;
  amountSum: number;
  newest: string;
  shapeSum: number;
  spanSum: number;
};
type PotRow = { count: number; newest: string; categories: number };

/**
 * Fold the three aggregate rows into the string stored on the snapshot.
 *
 * `startDay` rides in the prefix because it decides what a "year" even IS:
 * move the financial month and every boundary moves with it, which can leave
 * the same rows summing to the same totals over a window that is no longer
 * the one the story claims. Cheap, and it makes the whole class impossible.
 */
export function formatFingerprint(
  main: MainRow | undefined,
  plans: PlanRow | undefined,
  pots: PotRow | undefined,
  startDay: number,
): string {
  const m = main ?? { count: 0, amountSum: 0, newest: "", typeSum: 0, dateSum: 0 };
  const p = plans ?? {
    count: 0,
    amountSum: 0,
    newest: "",
    shapeSum: 0,
    spanSum: 0,
  };
  const g = pots ?? { count: 0, newest: "", categories: 0 };
  return [
    "v2",
    startDay,
    m.count,
    m.amountSum,
    m.newest,
    m.typeSum,
    m.dateSum,
    p.count,
    p.amountSum,
    p.newest,
    p.shapeSum,
    p.spanSum,
    g.count,
    g.newest,
    g.categories,
  ].join(":");
}
