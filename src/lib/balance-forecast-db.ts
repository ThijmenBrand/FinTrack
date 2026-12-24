import { and, eq, gt, gte, inArray, isNotNull, isNull, lte, max, min, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { db } from "@/db";
import {
  categories,
  recurringTransactions,
  transactionGroups,
  transactions,
  userPreferences,
} from "@/db/schema";
import { memberAccountIds, visibleTransactions } from "@/lib/account-access";
import { getAccountBalances } from "@/lib/account-balances";
import { isCashAccount } from "@/lib/account-kinds";
import {
  IRREGULAR_MONTHS,
  irregularMonth,
  learnTransfers,
  lowestPoint,
  projectBalance,
  shiftDays,
  typicalWeek,
  withoutEndedPayees,
  type DatedAmount,
  type LearnedTransfers,
  type TransferLeg,
} from "@/lib/balance-forecast";
import { findRhythms, learnPlanAmount } from "@/lib/payment-rhythm";
import { findRecurringForRow, rowMatchesPlan, type MatchableRow } from "@/lib/recurring-match";
import { generateOccurrences, isOccurrencePaid } from "@/lib/recurring";
import { excludeSplitChildren, excludeSplitParents } from "@/lib/split-sql";
import { daysInMonth, learnSpending, shiftMonth, type SpendingModel } from "@/lib/spending-model";
import { merchantKey } from "@/lib/subscription-detect";
import { getStatsCutoff } from "@/lib/stat-reset";
import { toIsoDate } from "@/lib/utils";
import type { AccountBalanceForecast } from "@/types/api";

/** An unpaid bill counts as still coming for this long, as on the dashboard. */
const OVERDUE_DAYS = 7;
/** An account silent for longer than this is quiet, not behind on its imports. */
const IMPORT_LAG_DAYS = 45;
/** Seasons are learned from this much history; older years say little about now. */
const HISTORY_YEARS = 5;
/** A month this much dearer or cheaper than normal is worth pointing out. */
const NOTABLE_SHARE = 0.15;
const NOTABLE_MIN = 50;
/** Reaches back over every full calendar month transfers are learned from. */
const TRANSFER_LOOKBACK_DAYS = (IRREGULAR_MONTHS + 1) * 31 + IMPORT_LAG_DAYS;

const DAYS_PER_MONTH = 365.25 / 12;

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** The coming months the seasons make stand out, and the category behind it. */
function notableMonths(
  model: SpendingModel,
  spending: { date: string; amount: number; category: string | null }[],
  coming: string[],
): AccountBalanceForecast["notable"] {
  return coming.flatMap((month) => {
    const extra = model.expected(month) - model.level;
    if (Math.abs(extra) < Math.max(NOTABLE_MIN, model.level * NOTABLE_SHARE)) return [];

    // Per category: this calendar month's share of the year against a twelfth.
    const byCategory = groupBy(spending, (r) => r.category ?? "");
    let reason: string | null = null;
    let most = 0;
    for (const [category, rows] of byCategory) {
      const all = rows.reduce((sum, r) => sum - r.amount, 0);
      const here = rows
        .filter((r) => r.date.slice(5, 7) === month.slice(5, 7))
        .reduce((sum, r) => sum - r.amount, 0);
      const excess = (here - all / 12) * Math.sign(extra);
      if (category && excess > most) [reason, most] = [category, excess];
    }
    // Only named when it accounts for a fair part of the difference.
    const years = Math.max(1, model.months / 12);
    if (most / years < Math.abs(extra) * 0.3) reason = null;
    return [{ month, extra: Math.round(extra), category: reason }];
  });
}

/**
 * Where every cash account the user can see is heading, one point per day from
 * today's balance to `months` from now.
 *
 * What moves a line: recurring plans at what they really cost, transactions
 * already entered with a future date, transfers between accounts (standing ones
 * on their day, irregular top-ups at their usual monthly amount), payees that
 * charge or pay on a steady beat, other income at its usual monthly amount, pots
 * with a target date, and the rest of
 * the spending as `spending-model.ts` learned it, seasons included. Every past
 * row feeds exactly one of these, so no euro is counted twice.
 *
 * Bank entries still pending are left out, as they are of every other figure.
 */
export async function getBalanceForecast(
  userId: string,
  months: number,
): Promise<AccountBalanceForecast[]> {
  const balances = (await getAccountBalances(userId)).filter(isCashAccount);
  if (balances.length === 0) return [];
  const ids = balances.map((a) => a.id);

  const now = new Date();
  const today = toIsoDate(now);
  const horizon = new Date(now.getFullYear(), now.getMonth() + months, now.getDate());
  const until = toIsoDate(horizon);
  const historyFrom = `${now.getFullYear() - HISTORY_YEARS}${today.slice(4, 8)}01`;

  const mine = and(visibleTransactions(userId), inArray(transactions.accountId, ids));
  const other = alias(transactions, "counterpart");

  const [plans, spans, future, history, legs, pots, prefs, cutoff] = await Promise.all([
    db
      .select()
      .from(recurringTransactions)
      .where(
        and(
          eq(recurringTransactions.isActive, true),
          inArray(recurringTransactions.accountId, ids),
          or(
            eq(recurringTransactions.userId, userId),
            inArray(recurringTransactions.accountId, memberAccountIds(userId)),
          ),
        ),
      ),
    // The days each account's history covers.
    db
      .select({
        accountId: transactions.accountId,
        first: min(transactions.date),
        last: max(transactions.date),
      })
      .from(transactions)
      .where(and(mine, lte(transactions.date, today)))
      .groupBy(transactions.accountId),
    // currentBalance already includes these; they come off today's balance and
    // go back on at their own date.
    db
      .select({
        accountId: transactions.accountId,
        date: transactions.date,
        amount: transactions.amount,
      })
      .from(transactions)
      .where(and(mine, excludeSplitChildren(), gt(transactions.date, today))),
    // Leaf rows, so one part of a split can be in a pot and the rest count.
    db
      .select({
        accountId: transactions.accountId,
        date: transactions.date,
        amount: transactions.amount,
        type: transactions.type,
        name: transactions.name,
        description: transactions.description,
        groupId: transactions.groupId,
        planId: transactions.recurringTransactionId,
        recurringExcludedPlanId: transactions.recurringExcludedPlanId,
        category: categories.name,
      })
      .from(transactions)
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .where(
        and(
          mine,
          excludeSplitParents(),
          ne(transactions.type, "internal_transfer"),
          gte(transactions.date, historyFrom),
          lte(transactions.date, today),
        ),
      ),
    db
      .select({
        accountId: transactions.accountId,
        date: transactions.date,
        amount: transactions.amount,
        planId: transactions.recurringTransactionId,
        name: transactions.name,
        description: transactions.description,
        recurringExcludedPlanId: transactions.recurringExcludedPlanId,
        counterpartId: other.accountId,
        counterpartPlanId: other.recurringTransactionId,
        counterpartAmount: other.amount,
        counterpartName: other.name,
        counterpartDescription: other.description,
        counterpartExcludedPlanId: other.recurringExcludedPlanId,
      })
      .from(transactions)
      .leftJoin(other, eq(other.id, transactions.linkedTransactionId))
      .where(
        and(
          mine,
          excludeSplitChildren(),
          eq(transactions.type, "internal_transfer"),
          gte(transactions.date, shiftDays(today, -TRANSFER_LOOKBACK_DAYS)),
        ),
      ),
    db
      .select({
        id: transactionGroups.id,
        targetAmount: transactionGroups.targetAmount,
        targetDate: transactionGroups.targetDate,
      })
      .from(transactionGroups)
      .where(
        and(
          eq(transactionGroups.userId, userId),
          isNull(transactionGroups.archivedAt),
          isNotNull(transactionGroups.targetAmount),
          gt(transactionGroups.targetDate, today),
          lte(transactionGroups.targetDate, until),
        ),
      ),
    db
      .select({ defaultAccountId: userPreferences.defaultAccountId })
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId)),
    getStatsCutoff(userId),
  ]);

  const [paidRows, potRows] = await Promise.all([
    plans.length === 0
      ? []
      : db
          .select({
            planId: transactions.recurringTransactionId,
            date: transactions.date,
            amount: transactions.amount,
          })
          .from(transactions)
          .where(
            and(
              visibleTransactions(userId),
              inArray(transactions.recurringTransactionId, plans.map((p) => p.id)),
            ),
          ),
    pots.length === 0
      ? []
      : db
          .select({
            potId: transactions.groupId,
            accountId: transactions.accountId,
            net: sql<number>`SUM(${transactions.amount})`.mapWith(Number),
          })
          .from(transactions)
          .where(
            and(
              visibleTransactions(userId),
              excludeSplitParents(),
              inArray(transactions.groupId, pots.map((p) => p.id)),
            ),
          )
          .groupBy(transactions.groupId, transactions.accountId),
  ]);

  // How far the history can be trusted to be complete. Someone who imports
  // statements by hand is usually a few weeks behind, and those weeks are
  // unknown, not free.
  const yesterday = shiftDays(today, -1);
  const completeUntil = (last: string | null | undefined, otherwise: string) =>
    last && last < yesterday && last >= shiftDays(today, -IMPORT_LAG_DAYS) ? last : otherwise;
  const newest = spans.reduce<string | null>(
    (latest, s) => (s.last && (!latest || s.last > latest) ? s.last : latest),
    null,
  );
  const historyEnd = completeUntil(newest, yesterday);

  const events = new Map<string, DatedAmount[]>(ids.map((id) => [id, []]));
  const add = (accountId: string, list: DatedAmount[]) => events.get(accountId)?.push(...list);

  // ── Recurring plans ──
  const windowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - OVERDUE_DAYS);
  const planEvents = new Map<string, DatedAmount[]>();
  const paymentsByPlan = groupBy(paidRows, (r) => r.planId!);
  for (const plan of plans) {
    const payments = paymentsByPlan.get(plan.id) ?? [];
    const paid = payments.reduce<string | undefined>(
      (latest, p) => (!latest || p.date > latest ? p.date : latest),
      undefined,
    );
    const amountIn = learnPlanAmount(
      plan.amount,
      plan.frequency,
      // Money back on a plan isn't a payment, and a reset hides the old prices.
      payments.filter(
        (p) => p.amount < 0 === (plan.type === "expense") && (!cutoff || p.date >= cutoff),
      ),
    );
    const sign = plan.type === "income" ? 1 : -1;
    const due = generateOccurrences(
      plan.frequency,
      plan.startDate,
      plan.endDate,
      plan.dayOfWeek,
      plan.dayOfMonth,
      plan.monthOfYear,
      windowStart,
      horizon,
    )
      .filter((date) => !isOccurrencePaid(plan.frequency, date, paid))
      // A plan no payment was ever matched to isn't overdue, just unmatched.
      .filter((date) => date >= today || paid !== undefined)
      .map((date) => ({ date, amount: sign * amountIn(date.slice(0, 7)) }));
    planEvents.set(plan.id, due);
    add(plan.accountId, due);
  }

  // ── Transfers ──
  // A plan covers one side of a transfer. When the other side has no plan of
  // its own it still receives the money, so the plan is mirrored there. A leg
  // the plan would claim but was never linked to is the plan's all the same.
  const planOf = (linked: string | null, row: MatchableRow) =>
    linked ?? findRecurringForRow(row, plans);
  const unplannedLegs = new Map<string, TransferLeg[]>();
  const mirrored = new Set<string>();
  for (const leg of legs) {
    if (planOf(leg.planId, leg)) continue;
    // Plans on an account that isn't forecast weren't loaded, so there is
    // nothing to mirror and the leg itself has to speak.
    const counterpartPlan =
      leg.counterpartId && events.has(leg.counterpartId)
        ? planOf(leg.counterpartPlanId, {
            accountId: leg.counterpartId,
            amount: leg.counterpartAmount!,
            name: leg.counterpartName,
            description: leg.counterpartDescription!,
            recurringExcludedPlanId: leg.counterpartExcludedPlanId,
          })
        : null;
    if (counterpartPlan) {
      const key = `${leg.accountId}:${counterpartPlan}`;
      if (mirrored.has(key)) continue;
      mirrored.add(key);
      const due = planEvents.get(counterpartPlan) ?? [];
      add(leg.accountId, due.map((e) => ({ date: e.date, amount: -e.amount })));
      continue;
    }
    const list = unplannedLegs.get(leg.accountId);
    if (list) list.push(leg);
    else unplannedLegs.set(leg.accountId, [leg]);
  }
  const firstDay = (accountId: string | null) =>
    spans.find((s) => s.accountId === accountId)?.first ?? "";
  const transfers = new Map<string, LearnedTransfers>();
  for (const [accountId, list] of unplannedLegs) {
    const learned = learnTransfers(
      list,
      (counterpartId) =>
        [firstDay(accountId), firstDay(counterpartId), cutoff ?? ""].reduce((a, b) => (a > b ? a : b)),
      completeUntil(newest, today),
      today,
      until,
    );
    add(accountId, learned.dated);
    transfers.set(accountId, learned);
  }

  // ── Already entered, dated ahead ──
  for (const row of future) add(row.accountId, [row]);

  // ── Pots with a date ──
  // A pot isn't tied to an account, so what is left to spend leaves the one it
  // has mostly been paid from, or else the default account.
  const fallback =
    ids.find((id) => id === prefs[0]?.defaultAccountId) ??
    (balances.find((a) => a.userId === userId && a.type === "checking") ?? balances[0]).id;
  const plannedPots = new Map<string, number>();
  for (const pot of pots) {
    const rows = potRows.filter((r) => r.potId === pot.id);
    const spent = Math.max(0, -rows.reduce((sum, r) => sum + r.net, 0));
    const left = pot.targetAmount! - spent;
    if (left <= 0) continue;
    const main = rows
      .filter((r) => events.has(r.accountId) && r.net < 0)
      .sort((a, b) => a.net - b.net)[0];
    const payer = main?.accountId ?? fallback;
    add(payer, [{ date: pot.targetDate!, amount: -left }]);
    plannedPots.set(payer, (plannedPots.get(payer) ?? 0) + left);
  }

  const historyByAccount = groupBy(history, (r) => r.accountId);
  return balances.map((account) => {
    const span = spans.find((s) => s.accountId === account.id);
    const own = events.get(account.id)!;
    const ahead = future
      .filter((r) => r.accountId === account.id)
      .reduce((sum, r) => sum + r.amount, 0);

    // ── Everything else, learned from the past ──
    const start = [span?.first, cutoff, historyFrom].reduce<string>(
      (latest, d) => (d && d > latest ? d : latest),
      "",
    );
    const end = completeUntil(span?.last, historyEnd);
    const loose = (historyByAccount.get(account.id) ?? []).filter(
      (r) =>
        r.date >= start &&
        !r.planId &&
        // A payment the plan would claim but never got linked is already in it.
        !plans.some((p) => rowMatchesPlan(p, r)),
    );
    const rhythms = findRhythms(
      loose
        .filter((r) => !r.groupId && r.type !== "reimbursement")
        .map((r) => ({
          date: r.date,
          amount: r.amount,
          payee: merchantKey(r.name, r.description),
          row: r,
        })),
      end,
    );
    for (const rhythm of rhythms) {
      own.push(...rhythm.next(today, until));
    }
    const steady = new Set(rhythms.flatMap((r) => r.rows.map((x) => x.row)));
    const rest = loose.filter((r) => !steady.has(r));
    const spending = rest.filter((r) => r.type !== "income");

    const model = span?.first
      ? learnSpending(
          spending.map((r) => ({ date: r.date, spent: -r.amount, event: r.groupId !== null })),
          start,
          end,
        )
      : null;
    // Income without a plan or a rhythm goes on at its average month, however
    // large each payment is: it is what pays for the spending above. A windfall
    // hardly counts; it is spending money once it is there, not before.
    const income = span?.first
      ? irregularMonth(
          withoutEndedPayees(
            rest
              .filter((r) => r.type === "income" && !r.groupId)
              .map((r) => ({
                date: r.date,
                amount: r.amount,
                payee: merchantKey(r.name, r.description),
              })),
            end,
          ),
          start,
          end,
        )
      : 0;
    const young =
      model || !span?.first
        ? null
        : typicalWeek(spending.filter((r) => !r.groupId), start, end);

    // A trip planned in a dated pot is the trip the model expects every
    // summer, so what is planned comes off what was learned.
    const coming = Array.from({ length: months + 1 }, (_, i) => shiftMonth(today.slice(0, 7), i));
    const learnedEvents = model ? coming.reduce((sum, m) => sum + model.eventShare(m), 0) : 0;
    const planned = plannedPots.get(account.id) ?? 0;
    const unplanned = learnedEvents > 0 ? Math.max(0, 1 - planned / learnedEvents) : 1;
    const spendIn = new Map(
      coming.map((m) => {
        if (!model) return [m, ((young ?? 0) / 7) * daysInMonth(m)] as const;
        const events = model.eventShare(m);
        const spend = model.expected(m) - events + events * unplanned;
        return [m, spend] as const;
      }),
    );

    const moved = transfers.get(account.id);
    const undated = income + (moved?.monthlyIn ?? 0) - (moved?.monthlyOut ?? 0);
    const points = projectBalance(
      account.currentBalance - ahead,
      own,
      (date) => ((spendIn.get(date.slice(0, 7)) ?? 0) - undated) / daysInMonth(date.slice(0, 7)),
      today,
      until,
    ).map((p, i) => ({
      ...p,
      margin: Math.round(model?.margin(i / DAYS_PER_MONTH) ?? 0),
    }));

    return {
      id: account.id,
      type: account.type,
      currency: account.currency,
      points,
      lowest: lowestPoint(points),
      weeklySpend: model ? (model.level / DAYS_PER_MONTH) * 7 : young,
      hasIncoming:
        own.some((e) => e.amount > 0) || income >= 1 || (moved?.monthlyIn ?? 0) >= 1,
      learnedMonths: model?.months ?? 0,
      notable: model?.seasonal ? notableMonths(model, spending, coming.slice(1)) : [],
    };
  });
}
