/**
 * Dated money the history proves without anyone having planned it: the payee
 * that charges every month, quarter or year, and what a planned bill really
 * costs. Pure.
 */
import { daysInMonth, median, shiftMonth } from "@/lib/spending-model";

export interface RhythmRow {
  date: string;
  /** Signed. */
  amount: number;
  /** Who it is to or from; rows without one can't form a rhythm. */
  payee: string | null;
}

export interface Rhythm<T extends RhythmRow> {
  rows: T[];
  /** Expected payments after `from`, up to and including `until`. */
  next(from: string, until: string): { date: string; amount: number }[];
}

const CADENCES = [
  { months: 1, gap: [25, 37], times: 3, tolerance: 0.25 },
  { months: 3, gap: [80, 102], times: 3, tolerance: 0.25 },
  { months: 6, gap: [168, 197], times: 3, tolerance: 0.25 },
  // Once a year is rare enough that twice at the same time says it. Prices
  // and holiday pay move more over a year than over a month.
  { months: 12, gap: [345, 385], times: 2, tolerance: 0.5 },
] as const;

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/**
 * Payees that pay or charge about the same amount on a steady beat, still
 * going as of `asOf`. A shop visited every few days has gaps that fit no beat,
 * so it stays everyday spending.
 */
export function findRhythms<T extends RhythmRow>(rows: T[], asOf: string): Rhythm<T>[] {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    if (!row.payee || row.amount === 0 || row.date > asOf) continue;
    const key = `${row.amount < 0 ? "out" : "in"}:${row.payee}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  const found: Rhythm<T>[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => a.date.localeCompare(b.date));
    const last = group[group.length - 1];
    for (const { months, gap, times, tolerance } of CADENCES) {
      if (daysBetween(last.date, asOf) > gap[1] + 7) continue;
      const run = [last];
      for (let i = group.length - 2; i >= 0; i--) {
        const days = daysBetween(group[i].date, run[0].date);
        if (days < gap[0] || days > gap[1]) break;
        // Against its neighbour, so a price may drift over the years.
        if (Math.abs(group[i].amount - run[0].amount) > Math.abs(run[0].amount) * tolerance) break;
        run.unshift(group[i]);
      }
      if (run.length < times) continue;

      const recent = run.slice(-3).map((r) => r.amount);
      const amount =
        months === 12 || recent[recent.length - 1] === recent[recent.length - 2]
          ? last.amount
          : median(recent);
      const day = Math.round(median(run.map((r) => Number(r.date.slice(8, 10)))));
      found.push({
        rows: run,
        next(from, until) {
          const out: { date: string; amount: number }[] = [];
          for (let m = shiftMonth(last.date.slice(0, 7), months); ; m = shiftMonth(m, months)) {
            const date = `${m}-${String(Math.min(day, daysInMonth(m))).padStart(2, "0")}`;
            if (date > until) return out;
            if (date > from) out.push({ date, amount });
          }
        },
      });
      break;
    }
  }
  return found;
}

/** Payments closer together than this are the same price. */
const SAME = 0.02;
const same = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * SAME;

/**
 * What a plan's payment will be in a given month (positive), judged by what
 * was really paid.
 *
 * - The plan's own amount stands while payments agree with it, and also when
 *   no payment ever did: then it was typed in on purpose.
 * - A plan still at an old price follows the new one.
 * - A bill that differs every time (energy, a salary with holiday pay in May)
 *   is expected at its usual level, moved towards what the same month cost in
 *   earlier years: halfway after one year, further with more.
 */
export function learnPlanAmount(
  planned: number,
  frequency: string,
  payments: { date: string; amount: number }[],
): (month: string) => number {
  const plan = Math.abs(planned);
  // A monthly plan paid in two parts (salary plus holiday pay) is one month.
  const byPeriod = new Map<string, number>();
  for (const p of payments) {
    const key = frequency === "monthly" ? p.date.slice(0, 7) : p.date;
    byPeriod.set(key, (byPeriod.get(key) ?? 0) + Math.abs(p.amount));
  }
  const paid = [...byPeriod]
    .map(([date, amount]) => ({ date, amount }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (paid.length < 2) return () => plan;

  const last = paid[paid.length - 1].amount;
  const latest = paid.slice(-12).map((p) => p.amount);
  const usual = median(latest);
  // Counted in changes, so one price rise isn't mistaken for a bill that varies.
  const changes = latest.slice(1).filter((a, i) => !same(a, latest[i])).length;
  const varies = latest.length >= 3 && changes >= (latest.length - 1) / 2;

  let base = plan;
  if (varies) base = median(latest.slice(-6));
  else if (!same(last, plan) && paid.slice(0, -1).some((p) => same(p.amount, plan))) {
    // Only once the new price has come twice; a single odd payment is odd.
    if (same(paid[paid.length - 2].amount, last)) base = last;
  }

  if (frequency !== "monthly" || paid.length < 12) return () => base;

  const ratios = new Map<string, number[]>();
  paid.forEach((p, i) => {
    const from = Math.min(Math.max(0, i - 6), Math.max(0, paid.length - 12));
    let around = median(paid.slice(from, from + 12).map((q) => q.amount));
    if (!varies) {
      // In a steady series only a spike is seasonal: off for one month, then
      // back. A step to a new price has different neighbours.
      const [before, after] = [paid[i - 1]?.amount, paid[i + 1]?.amount];
      around = before && after && same(before, after) ? before : p.amount;
    }
    if (around <= 0) return;
    const month = p.date.slice(5, 7);
    ratios.set(month, [...(ratios.get(month) ?? []), p.amount / around]);
  });
  // Measured against the year's usual month, so the level has to be as well.
  if (varies) base = usual;
  return (month) => {
    const seen = ratios.get(month.slice(5, 7)) ?? [];
    if (seen.length === 0) return base;
    const ratio = seen.reduce((a, b) => a + b, 0) / seen.length;
    // Within a tenth is noise, not a season.
    if (Math.abs(ratio - 1) <= 0.1) return base;
    return base * (1 + (seen.length / (seen.length + 1)) * (ratio - 1));
  };
}
