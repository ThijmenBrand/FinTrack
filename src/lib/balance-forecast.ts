/**
 * The maths behind the balance forecast: where each cash account is heading,
 * day by day. Pure — `balance-forecast-db.ts` feeds it rows.
 *
 * A forecast is two kinds of money, and they stay separable all the way to the
 * screen: *events*, which have a date and an amount somebody planned or a
 * habit proved, and *everyday spending*, which is an estimate spread evenly
 * over the days. Leaving the second one out is what makes a forecast flatter.
 */

import { median, shiftMonth } from "@/lib/spending-model";

/** How far back everyday spending is measured, in whole weeks. */
export const EVERYDAY_WEEKS = 13;
/** Fewer whole weeks of history than this says nothing about a typical week. */
export const EVERYDAY_MIN_WEEKS = 4;
/** A week counts for at most this many times the median week. */
const WEEK_CAP = 2;
/** A transfer is a habit once it happened in each of this many past months. */
export const HABIT_MONTHS = 3;

export interface DatedAmount {
  /** YYYY-MM-DD */
  date: string;
  /** Signed: negative leaves the account. */
  amount: number;
}

export interface TransferLeg extends DatedAmount {
  /** The account on the other side; null when the pair was never matched. */
  counterpartId: string | null;
}

/** Calendar arithmetic on YYYY-MM-DD, in UTC so DST can't shift a day. */
export function shiftDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * What a typical week of unplanned spending costs, as a positive number. Only
 * for accounts too young for `spending-model.ts` to learn months from.
 *
 * The mean of the last {@link EVERYDAY_WEEKS} whole weeks, with each week
 * capped at twice the median one: a plain mean lets one washing machine raise
 * every week of the coming year, a plain median ignores that some weeks really
 * are dearer. An account used only a few times a month has a median week of
 * zero; it is read in blocks of four weeks instead, at the median block, which
 * keeps the regular groceries and still ignores a single odd payment.
 *
 * `end` is the last day the account's history is known to be complete (an
 * account last imported three weeks ago has three empty weeks, not three free
 * ones); `start` is the first day that may count. Null = too little history.
 */
export function typicalWeek(rows: DatedAmount[], start: string, end: string): number | null {
  const weeks = Math.min(EVERYDAY_WEEKS, Math.floor((daysBetween(start, end) + 1) / 7));
  if (weeks < EVERYDAY_MIN_WEEKS) return null;

  const totals = new Array<number>(weeks).fill(0);
  for (const row of rows) {
    const age = daysBetween(row.date, end);
    if (age < 0) continue;
    const week = Math.floor(age / 7);
    if (week < weeks) totals[week] -= row.amount;
  }
  // A week a reimbursement pushed past zero was free, not profitable.
  const spent = totals.map((v) => Math.max(0, v));
  const cap = median(spent) * WEEK_CAP;
  if (cap === 0) {
    const blocks = Array.from({ length: Math.floor(weeks / 4) }, (_, i) =>
      spent.slice(i * 4, i * 4 + 4).reduce((sum, v) => sum + v, 0),
    );
    return blocks.length < 3 ? 0 : median(blocks) / 4;
  }
  return spent.reduce((sum, v) => sum + Math.min(v, cap), 0) / weeks;
}

/**
 * Standing transfers nobody made a plan for: money that moved between the same
 * two accounts, in the same direction, in each of the last
 * {@link HABIT_MONTHS} calendar months. Each goes on at its median monthly
 * amount, on its median day. Without them a joint account that is topped up
 * every month would be drawn running dry.
 *
 * `legs` are one account's own legs. A month that already had its transfer
 * doesn't get a second one. `asOf` is the last day the history is known to be
 * complete: counting back from there works too, so a habit isn't declared over
 * just because the latest statement hasn't been imported yet.
 */
export function habitualTransfers(
  legs: TransferLeg[],
  asOf: string,
  today: string,
  until: string,
): DatedAmount[] {
  const groups = new Map<string, TransferLeg[]>();
  for (const leg of legs) {
    if (leg.date > today) continue;
    const key = `${leg.amount < 0 ? "out" : "in"}:${leg.counterpartId ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), leg]);
  }

  const out: DatedAmount[] = [];
  for (const group of groups.values()) {
    const habit = [today, asOf]
      .map((day) => day.slice(0, 7))
      .map((thisMonth) => ({
        thisMonth,
        months: Array.from({ length: HABIT_MONTHS }, (_, i) =>
          group.filter((l) => l.date.startsWith(shiftMonth(thisMonth, -1 - i))),
        ),
      }))
      .find((h) => h.months.every((m) => m.length > 0));
    if (!habit) continue;

    const { thisMonth, months } = habit;
    const amount = median(months.map((m) => m.reduce((sum, l) => sum + l.amount, 0)));
    const day = Math.round(median(months.flat().map((l) => Number(l.date.slice(8, 10)))));
    const doneThisMonth = group.some((l) => l.date.startsWith(thisMonth));
    for (let m = doneThisMonth ? shiftMonth(thisMonth, 1) : thisMonth; ; m = shiftMonth(m, 1)) {
      const date = dayInMonth(m, day);
      if (date > until) break;
      if (date > today) out.push({ date, amount });
    }
  }
  return out;
}

/** `day` in that month, or the month's last day when it is shorter. */
function dayInMonth(month: string, day: number): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

export interface ForecastPoint {
  date: string;
  value: number;
}

/**
 * One point per day from today (the known balance) to `until`. An event dated
 * today or earlier hasn't settled yet, so it lands tomorrow.
 */
export function projectBalance(
  balance: number,
  events: DatedAmount[],
  spendOn: (date: string) => number,
  today: string,
  until: string,
): ForecastPoint[] {
  const tomorrow = shiftDays(today, 1);
  const byDate = new Map<string, number>();
  for (const e of events) {
    const date = e.date > today ? e.date : tomorrow;
    byDate.set(date, (byDate.get(date) ?? 0) + e.amount);
  }

  // To the cent: summed floats leave dust that would read as a dip.
  const cents = (value: number) => Math.round(value * 100) / 100;
  const points: ForecastPoint[] = [{ date: today, value: cents(balance) }];
  let running = balance;
  for (let date = tomorrow; date <= until; date = shiftDays(date, 1)) {
    running += (byDate.get(date) ?? 0) - spendOn(date);
    points.push({ date, value: cents(running) });
  }
  return points;
}

/** The first day the forecast is at its lowest; today itself doesn't count. */
export function lowestPoint<T extends ForecastPoint>(points: T[]): T | null {
  return points
    .slice(1)
    .reduce<T | null>((low, p) => (low && low.value <= p.value ? low : p), null);
}
