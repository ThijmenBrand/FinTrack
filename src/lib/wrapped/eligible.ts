import { and, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { transactions } from "@/db/schema";
import { visibleTransactions } from "@/lib/account-access";
import { excludeSplitParents } from "@/lib/split-sql";
import { financialSlotOf } from "@/lib/financial-year";
import { MIN_MONTHS, MIN_TRANSACTIONS } from "./types";

/**
 * Which years are worth offering a story for.
 *
 * The entry points (the Insights link, the dashboard teaser) need to know
 * whether a year has anything in it — but "has a story" is defined by
 * eligibility, and running `buildWrapped` for every year to find out is the
 * per-request cost the whole snapshot design exists to avoid.
 *
 * So this is one grouped count instead: date and nothing else, bucketed into
 * financial years in JS. It applies the same two thresholds the builder does,
 * which is what keeps a link from leading to the "not enough yet" screen.
 *
 * It counts rows, where the builder counts split children collapsed onto their
 * parent — so a user whose year is almost entirely split transactions could in
 * principle be offered a link to a year that turns out insufficient. That
 * costs them one screen saying so, and the alternative is the DISTINCT this
 * query exists to be cheaper than.
 */
export async function eligibleYears(
  userId: string,
  startDay: number,
): Promise<number[]> {
  const rows = await db
    .select({
      date: transactions.date,
      count: sql<number>`COUNT(*)`,
    })
    .from(transactions)
    .where(
      and(
        visibleTransactions(userId),
        excludeSplitParents(),
        inArray(transactions.type, ["income", "expense"]),
        sql`${transactions.groupId} IS NULL`,
      ),
    )
    .groupBy(transactions.date);

  const perYear = new Map<number, { count: number; months: Set<number> }>();
  for (const row of rows) {
    const { year, monthIndex } = financialSlotOf(row.date, startDay);
    const entry = perYear.get(year) ?? { count: 0, months: new Set<number>() };
    entry.count += row.count ?? 0;
    entry.months.add(monthIndex);
    perYear.set(year, entry);
  }

  return [...perYear.entries()]
    .filter(
      ([, v]) => v.count >= MIN_TRANSACTIONS && v.months.size >= MIN_MONTHS,
    )
    .map(([year]) => year)
    .sort((a, b) => b - a);
}
