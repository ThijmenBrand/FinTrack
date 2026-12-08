import { and, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  categories,
  recurringTransactions,
  transactionGroups,
  transactions,
} from "@/db/schema";
import { visibleCategories, visibleTransactions } from "@/lib/account-access";
import { batchOptional } from "@/lib/db-batch";
import { excludeSplitParents } from "@/lib/split-sql";
import { effectiveExpenseAmount, potSpentAmount } from "@/lib/reimbursement-sql";
import { getFinancialYearMonths, getFinancialYearRange } from "@/lib/financial-year";
import { generateOccurrences } from "@/lib/recurring";
import { logoUrl } from "@/lib/recurring-logo";
import { listStatResets } from "@/lib/stat-reset";
import {
  MIN_MONTHS,
  MIN_TRANSACTIONS,
  TOP_CATEGORIES,
  TOP_MERCHANTS,
  WRAPPED_PAYLOAD_VERSION,
  type WrappedCategory,
  type WrappedMonth,
  type WrappedResult,
} from "./types";

/**
 * Builds one year's story out of the ledger.
 *
 * Every aggregate here mirrors the semantics of the matching one in
 * `GET /api/insights` — not approximately, deliberately: the promise this
 * feature makes is that a figure on a slide equals the figure Insights shows
 * for the same range. Where Insights does something surprising (pot spend
 * floored per pot in the headline but signed in the month series) this copies
 * the surprise rather than fixing it locally, because a Wrapped that quietly
 * disagreed would be the worse bug. See docs/wrapped-design.md §1.1.
 *
 * ONE constraint runs through the whole file: `effectiveExpenseAmount()`
 * embeds a correlated subquery that names the outer table literally, so every
 * query using it must select FROM `transactions` UNALIASED. An alias doesn't
 * error — it silently stops subtracting reimbursements.
 */

/** Money is stored as floats; every figure that leaves here is cents. */
const cents = (n: number) => Math.round(n * 100) / 100;

const UNCATEGORIZED_COLOR = "#94a3b8";

/** Where a date sits among the year's financial months, or -1 if outside. */
function monthIndexOf(
  slots: { from: string; to: string }[],
  date: string,
): number {
  return slots.findIndex((s) => date >= s.from && date <= s.to);
}

export async function buildWrapped(
  userId: string,
  year: number,
  startDay: number,
  now: Date = new Date(),
): Promise<WrappedResult> {
  const slots = getFinancialYearMonths(year, startDay);
  const { from, to } = getFinancialYearRange(year, startDay);
  const prev = getFinancialYearRange(year - 1, startDay);

  // Shared by every aggregate: what this user may see, no split wrappers (only
  // their children carry categories and count), inside the year.
  const scope = (rangeFrom: string, rangeTo: string): SQL[] => [
    visibleTransactions(userId),
    excludeSplitParents(),
    gte(transactions.date, rangeFrom),
    lte(transactions.date, rangeTo),
  ];
  // Rows outside any pot. Pot rows are aggregated separately and added on top,
  // exactly as Insights does it.
  const direct = (rangeFrom: string, rangeTo: string): SQL[] => [
    sql`${transactions.groupId} IS NULL`,
    ...scope(rangeFrom, rangeTo),
  ];

  // ─── 1. Headline totals ───────────────────────────────────────────────────
  // txCount collapses split children onto their parent, so one split
  // transaction counts once — the same DISTINCT Insights uses.
  const totalsQuery = (rangeFrom: string, rangeTo: string) =>
    db
      .select({
        income: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'income' THEN ${transactions.amount} ELSE 0 END), 0)`,
        expenses: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'expense' THEN (
          ${effectiveExpenseAmount()}
        ) ELSE 0 END), 0)`,
        txCount: sql<number>`COUNT(DISTINCT CASE
          WHEN ${transactions.type} IN ('income', 'expense')
          THEN COALESCE(${transactions.parentTransactionId}, ${transactions.id})
        END)`,
      })
      .from(transactions)
      .where(and(...direct(rangeFrom, rangeTo)));

  // ─── 2. Pot spend, floored per pot over the whole range ──────────────────
  // What the headline adds. A pot that nets positive contributed no spending;
  // `potSpentAmount()` floors it at 0 rather than crediting it back.
  const potPerPotQuery = (rangeFrom: string, rangeTo: string) =>
    db
      .select({
        categoryId: transactionGroups.categoryId,
        potTotal: sql<number>`${potSpentAmount()}`,
        count: sql<number>`COUNT(*)`,
      })
      .from(transactionGroups)
      .innerJoin(transactions, eq(transactions.groupId, transactionGroups.id))
      .where(
        and(
          sql`${transactions.type} != 'internal_transfer'`,
          ...scope(rangeFrom, rangeTo),
        ),
      )
      .groupBy(transactionGroups.id, transactionGroups.categoryId);

  // ─── 3. Per category: expenses net of income booked to the same category ─
  const categoryQuery = (rangeFrom: string, rangeTo: string) =>
    db
      .select({
        categoryId: transactions.categoryId,
        total: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'expense'
          THEN (${effectiveExpenseAmount()}) ELSE -${transactions.amount} END), 0)`,
        count: sql<number>`COUNT(*)`,
      })
      .from(transactions)
      .where(
        and(
          inArray(transactions.type, ["expense", "income"]),
          ...direct(rangeFrom, rangeTo),
        ),
      )
      .groupBy(transactions.categoryId);

  // ─── 4. Daily series ─────────────────────────────────────────────────────
  // Months AND weekdays are both folded out of these rows, so the two can
  // never disagree. Financial months don't align with calendar months when the
  // start day isn't 1, which is why this groups by date and buckets in JS.
  const dailyDirectQuery = db
    .select({
      date: transactions.date,
      income: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'income' THEN ${transactions.amount} ELSE 0 END), 0)`,
      expenses: sql<number>`COALESCE(SUM(CASE WHEN ${transactions.type} = 'expense' THEN (
        ${effectiveExpenseAmount()}
      ) ELSE 0 END), 0)`,
      count: sql<number>`COUNT(*)`,
    })
    .from(transactions)
    .where(and(...direct(from, to)))
    .groupBy(transactions.date);

  // Signed, NOT floored — Insights' monthly bars work this way, and matching
  // it is the point. See the note on WrappedMonth.expenses.
  const dailyPotQuery = db
    .select({
      date: transactions.date,
      delta: sql<number>`-SUM(${transactions.amount})`,
      count: sql<number>`COUNT(*)`,
    })
    .from(transactionGroups)
    .innerJoin(transactions, eq(transactions.groupId, transactionGroups.id))
    .where(
      and(sql`${transactions.type} != 'internal_transfer'`, ...scope(from, to)),
    )
    .groupBy(transactions.date);

  // ─── 5. Merchants ────────────────────────────────────────────────────────
  // Insights' exact bucket: lower(trim(description)), labelled with
  // MIN(description), gross (not netted against income), pot rows excluded.
  const merchantsQuery = db
    .select({
      label: sql<string>`MIN(${transactions.description})`,
      total: sql<number>`COALESCE(SUM(${effectiveExpenseAmount()}), 0)`,
      count: sql<number>`COUNT(*)`,
    })
    .from(transactions)
    .where(and(eq(transactions.type, "expense"), ...direct(from, to)))
    .groupBy(sql`lower(trim(${transactions.description}))`)
    .orderBy(sql`SUM(${effectiveExpenseAmount()}) DESC`)
    .limit(TOP_MERCHANTS);

  // ─── 6. The single biggest expense ───────────────────────────────────────
  const biggestQuery = db
    .select({
      amount: sql<number>`${effectiveExpenseAmount()}`,
      date: transactions.date,
      label: sql<string>`COALESCE(NULLIF(${transactions.name}, ''), ${transactions.description})`,
      categoryId: transactions.categoryId,
      categoryLabel: transactions.categoryLabel,
    })
    .from(transactions)
    .where(and(eq(transactions.type, "expense"), ...direct(from, to)))
    .orderBy(desc(sql`${effectiveExpenseAmount()}`))
    .limit(1);

  // ─── 7. Recurring plans ──────────────────────────────────────────────────
  // Their yearly cost is counted from their own cadence (how many times the
  // plan falls inside the year), not from matched transactions: a plan is what
  // you committed to, and that is the fact this slide states.
  const plansQuery = db
    .select({
      id: recurringTransactions.id,
      description: recurringTransactions.description,
      amount: recurringTransactions.amount,
      frequency: recurringTransactions.frequency,
      startDate: recurringTransactions.startDate,
      endDate: recurringTransactions.endDate,
      dayOfWeek: recurringTransactions.dayOfWeek,
      dayOfMonth: recurringTransactions.dayOfMonth,
      monthOfYear: recurringTransactions.monthOfYear,
      logoKey: recurringTransactions.logoKey,
    })
    .from(recurringTransactions)
    .where(
      and(
        eq(recurringTransactions.userId, userId),
        eq(recurringTransactions.type, "expense"),
      ),
    );

  // One wave: nothing here depends on anything else here.
  const [
    totalsRows,
    potRows,
    categoryRows,
    dailyDirect,
    dailyPot,
    merchantRows,
    biggestRows,
    planRows,
    prevTotalsRows,
    prevPotRows,
    prevCategoryRows,
    resetRows,
  ] = await db.batch([
    totalsQuery(from, to),
    potPerPotQuery(from, to),
    categoryQuery(from, to),
    dailyDirectQuery,
    dailyPotQuery,
    merchantsQuery,
    biggestQuery,
    plansQuery,
    totalsQuery(prev.from, prev.to),
    potPerPotQuery(prev.from, prev.to),
    categoryQuery(prev.from, prev.to),
    listStatResets(userId).limit(1),
  ]);

  // ─── Eligibility ─────────────────────────────────────────────────────────
  const txCount = totalsRows[0]?.txCount ?? 0;
  const monthsWithActivity = new Set(
    dailyDirect
      .map((d) => monthIndexOf(slots, d.date))
      .filter((i) => i >= 0),
  ).size;
  if (txCount < MIN_TRANSACTIONS || monthsWithActivity < MIN_MONTHS) {
    return {
      status: "insufficient",
      version: WRAPPED_PAYLOAD_VERSION,
      year,
      txCount,
      months: monthsWithActivity,
    };
  }

  // ─── Totals ──────────────────────────────────────────────────────────────
  const potSpend = potRows.reduce((sum, p) => sum + Math.max(p.potTotal ?? 0, 0), 0);
  const income = totalsRows[0]?.income ?? 0;
  const expenses = (totalsRows[0]?.expenses ?? 0) + potSpend;
  const net = income - expenses;

  // ─── Months and weekdays, both folded out of the daily rows ──────────────
  const months: WrappedMonth[] = slots.map((s) => ({
    monthIndex: s.monthIndex,
    from: s.from,
    income: 0,
    expenses: 0,
  }));
  const weekdayTotals = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    total: 0,
    count: 0,
  }));
  // Parsed as local midnight, matching financial-month.ts.
  const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00`).getDay();

  for (const d of dailyDirect) {
    const i = monthIndexOf(slots, d.date);
    if (i >= 0) {
      months[i].income += d.income ?? 0;
      months[i].expenses += d.expenses ?? 0;
    }
    const w = weekdayTotals[weekdayOf(d.date)];
    w.total += d.expenses ?? 0;
    w.count += d.count ?? 0;
  }
  for (const p of dailyPot) {
    const i = monthIndexOf(slots, p.date);
    if (i >= 0) months[i].expenses += p.delta ?? 0;
    const w = weekdayTotals[weekdayOf(p.date)];
    w.total += p.delta ?? 0;
    w.count += p.count ?? 0;
  }
  for (const m of months) {
    m.income = cents(m.income);
    m.expenses = cents(m.expenses);
  }
  for (const w of weekdayTotals) w.total = cents(Math.max(w.total, 0));

  // ─── Categories: direct net spend plus each pot's floored spend ──────────
  const byCategory = new Map<
    string,
    { categoryId: string | null; total: number; count: number }
  >();
  const addCategory = (
    categoryId: string | null,
    total: number,
    count: number,
  ) => {
    const key = categoryId ?? "none";
    const entry = byCategory.get(key);
    if (entry) {
      entry.total += total;
      entry.count += count;
    } else {
      byCategory.set(key, { categoryId, total, count });
    }
  };
  for (const c of categoryRows) addCategory(c.categoryId, c.total ?? 0, c.count ?? 0);
  for (const p of potRows) {
    // A pot that netted zero or positive isn't spending, and shouldn't seed a
    // phantom €0 row — Insights drops these too.
    if ((p.potTotal ?? 0) <= 0) continue;
    addCategory(p.categoryId, p.potTotal ?? 0, p.count ?? 0);
  }

  // Previous year's per-category totals, same rules, for the biggest mover.
  const prevByCategory = new Map<string, number>();
  for (const c of prevCategoryRows) {
    const key = c.categoryId ?? "none";
    prevByCategory.set(key, (prevByCategory.get(key) ?? 0) + (c.total ?? 0));
  }
  for (const p of prevPotRows) {
    if ((p.potTotal ?? 0) <= 0) continue;
    const key = p.categoryId ?? "none";
    prevByCategory.set(key, (prevByCategory.get(key) ?? 0) + (p.potTotal ?? 0));
  }
  for (const [key, total] of prevByCategory) {
    if (total <= 0) prevByCategory.delete(key);
  }

  // ─── Second wave: the labels, which need the ids the first wave produced ─
  const biggest = biggestRows[0] ?? null;
  const labelIds = [
    ...new Set(
      [
        ...[...byCategory.values()].map((c) => c.categoryId),
        ...[...prevByCategory.keys()].map((k) => (k === "none" ? null : k)),
        biggest?.categoryId ?? null,
      ].filter((id): id is string => !!id),
    ),
  ];
  const [labelRows] = await batchOptional(
    labelIds.length > 0
      ? db
          .select({
            id: categories.id,
            name: categories.name,
            color: categories.color,
          })
          .from(categories)
          // Owner category ids appear on shared rows; resolve their labels too.
          .where(and(inArray(categories.id, labelIds), visibleCategories(userId)))
      : null,
  );
  const labels = new Map(
    (labelRows ?? []).map((r) => [r.id, { name: r.name, color: r.color }]),
  );
  const labelOf = (categoryId: string | null) => {
    const meta = categoryId ? labels.get(categoryId) : undefined;
    return {
      // Null, not a word: the viewer names the no-category bucket, in the
      // reader's own language. See `WrappedCategory`.
      name: meta?.name ?? null,
      color: meta?.color ?? UNCATEGORIZED_COLOR,
    };
  };

  const topCategories: WrappedCategory[] = [...byCategory.values()]
    // A category that nets to zero or less isn't a place money went — salary
    // and other income-dominant categories fall out here, as in Insights.
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total)
    .slice(0, TOP_CATEGORIES)
    .map((c) => ({
      categoryId: c.categoryId,
      ...labelOf(c.categoryId),
      total: cents(c.total),
      count: c.count,
      share: expenses > 0 ? c.total / expenses : 0,
    }));

  // ─── Comparison ──────────────────────────────────────────────────────────
  // A statistics reset between the two years ends the comparison: Insights
  // returns `previous: null` in exactly this case, and a slide contradicting
  // it would be the bug. The reset is only in the way when it falls after the
  // previous year began — a reset older than that governs neither year.
  const resetDate = resetRows[0]?.date ?? null;
  const resetBlocksComparison = !!resetDate && resetDate > prev.from;
  const prevIncome = prevTotalsRows[0]?.income ?? 0;
  const prevPotSpend = prevPotRows.reduce(
    (sum, p) => sum + Math.max(p.potTotal ?? 0, 0),
    0,
  );
  const prevExpenses = (prevTotalsRows[0]?.expenses ?? 0) + prevPotSpend;
  const hasPrevious = prevIncome !== 0 || prevExpenses !== 0;

  let mover: WrappedCategory | null = null;
  let moverDelta = 0;
  if (hasPrevious && !resetBlocksComparison) {
    // Over the UNION of both years, not just this one. A category someone
    // spent on every month last year and not once this year is the biggest
    // move a year can contain, and it has no row in `byCategory` at all —
    // walking only this year's categories could never find it, and would
    // instead name whichever category merely grew the most.
    for (const key of new Set([...byCategory.keys(), ...prevByCategory.keys()])) {
      const now = byCategory.get(key);
      const total = now && now.total > 0 ? now.total : 0;
      const was = prevByCategory.get(key) ?? 0;
      // Zero on both sides isn't a move; it's a category neither year used.
      if (total <= 0 && was <= 0) continue;
      const delta = total - was;
      if (Math.abs(delta) > Math.abs(moverDelta)) {
        moverDelta = delta;
        const categoryId = now ? now.categoryId : key === "none" ? null : key;
        mover = {
          categoryId,
          ...labelOf(categoryId),
          total: cents(total),
          count: now?.count ?? 0,
          share: expenses > 0 ? total / expenses : 0,
        };
      }
    }
  }

  // ─── Plans ───────────────────────────────────────────────────────────────
  const fromDate = new Date(`${from}T00:00:00`);
  const toDate = new Date(`${to}T00:00:00`);
  const plans = planRows
    .map((p) => {
      const occurrences = generateOccurrences(
        p.frequency,
        p.startDate,
        p.endDate,
        p.dayOfWeek,
        p.dayOfMonth,
        p.monthOfYear,
        fromDate,
        toDate,
      );
      return {
        id: p.id,
        name: p.description,
        yearlyAmount: cents(Math.abs(p.amount) * occurrences.length),
        logoUrl: logoUrl(p.id, p.logoKey),
      };
    })
    .filter((p) => p.yearlyAmount > 0)
    .sort((a, b) => b.yearlyAmount - a.yearlyAmount);

  // ─── What stayed ─────────────────────────────────────────────────────────
  const bestMonth = months.reduce<WrappedMonth | null>(
    (best, m) =>
      best === null || m.income - m.expenses > best.income - best.expenses
        ? m
        : best,
    null,
  );

  return {
    status: "ready",
    version: WRAPPED_PAYLOAD_VERSION,
    year,
    from,
    to,
    generatedAt: now.toISOString(),
    totals: {
      income: cents(income),
      expenses: cents(expenses),
      net: cents(net),
      txCount,
    },
    months,
    categories: topCategories,
    merchants: merchantRows.map((m) => ({
      label: m.label,
      total: cents(m.total ?? 0),
      count: m.count ?? 0,
    })),
    biggest: biggest
      ? {
          amount: cents(biggest.amount ?? 0),
          date: biggest.date,
          label: biggest.label,
          categoryName: biggest.categoryId
            ? labelOf(biggest.categoryId).name
            : biggest.categoryLabel,
          categoryColor: biggest.categoryId
            ? labelOf(biggest.categoryId).color
            : null,
        }
      : null,
    plans,
    plansTotal: cents(plans.reduce((sum, p) => sum + p.yearlyAmount, 0)),
    weekdays: weekdayTotals,
    savingsRate: income > 0 ? Math.max(net / income, 0) : null,
    bestMonthIndex:
      bestMonth && bestMonth.income - bestMonth.expenses > 0
        ? bestMonth.monthIndex
        : null,
    comparison:
      hasPrevious && !resetBlocksComparison
        ? {
            previousYear: year - 1,
            previousExpenses: cents(prevExpenses),
            previousIncome: cents(prevIncome),
            expensesDelta: cents(expenses - prevExpenses),
            biggestMover: mover
              ? {
                  categoryId: mover.categoryId,
                  name: mover.name,
                  color: mover.color,
                  delta: cents(moverDelta),
                }
              : null,
          }
        : null,
    // Only a reset that actually falls inside this year is worth a marker.
    resetDate: resetDate && resetDate >= from && resetDate <= to ? resetDate : null,
  };
}
