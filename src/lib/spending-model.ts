/**
 * What an account's unplanned spending will be in a coming month, learned from
 * every month it has. Pure.
 *
 * A month is expected to cost `level × season`:
 *
 * - The *level* is two averages. Ordinary payments follow recent months more
 *   than old ones, because habits and prices move. Big single payments (a
 *   washing machine, a holiday) are too rare for that: they are averaged over
 *   the whole history, so one last month doesn't become one every month, and
 *   none lately doesn't mean never again.
 * - The *season* is how each calendar month compares with the year around it.
 *   It is only believed as far as the data backs it: a July that was dear three
 *   years running counts almost fully, a July that was dear once counts partly,
 *   and differences no larger than ordinary noise count for nothing.
 *
 * How fast to forget, and whether seasons help at all, is not assumed. Each
 * account replays its own past (predict from what was known then, compare with
 * what happened) and uses the settings that did best. The errors of that replay
 * are also the forecast's margin.
 */

export interface SpendRow {
  /** YYYY-MM-DD */
  date: string;
  /** Positive = spent, negative = money back. */
  spent: number;
  /** Paid from a pot: a trip or project, never part of an ordinary month. */
  event?: boolean;
}

interface Month {
  /** YYYY-MM */
  month: string;
  /** Share of the month the history covers; 1 for all but the last. */
  share: number;
  ordinary: number;
  big: number;
  /** How far one month's total strays from its own pace, as a variance. */
  noise: number;
}

interface Settings {
  halfLife: number;
  seasonal: boolean;
}

export interface SpendingModel {
  /** Expected spending in a whole calendar month (YYYY-MM). */
  expected(month: string): number;
  /** The part of `expected` that ordinary payments don't explain. */
  eventShare(month: string): number;
  /** The part of `expected` that ordinary payments do explain. */
  ordinary(month: string): number;
  /** A normal month, seasons aside. */
  level: number;
  /** 80% of past forecasts this many months ahead were off by less. */
  margin(monthsAhead: number): number;
  /** Whole months learned from. */
  months: number;
  /** Whether the replay found seasons worth using. */
  seasonal: boolean;
}

/** Whole months needed before months are modelled at all. */
export const MIN_MONTHS = 3;
/** A year has to have been seen before its seasons can be. */
const SEASON_MONTHS = 12;
/** A payment above this share of a usual month is big. */
const BIG_SHARE = 0.2;
/** One year can't tell a season from a coincidence, so it counts for less. */
const ONE_YEAR_TRUST = 0.6;
const DEFAULTS: Settings = { halfLife: 6, seasonal: true };
const CANDIDATES: Settings[] = [3, 6, 12].flatMap((halfLife) =>
  [true, false].map((seasonal) => ({ halfLife, seasonal })),
);
/** The replay never starts from fewer months than this... */
const REPLAY_MIN_MONTHS = 6;
/** ...and needs this many tries before it may overrule the defaults. */
const REPLAY_MIN_TRIES = 6;
const REPLAY_MAX_TRIES = 24;
/** 80% of a normal distribution lies within this many standard deviations. */
const Z80 = 1.28;

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
const calendarIndex = (month: string) => Number(month.slice(5, 7)) - 1;

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Cut the history from `start` to `end` into months. */
function toMonths(rows: SpendRow[], start: string, end: string): Month[] {
  // A month the history starts halfway through would read as a cheap one.
  const first =
    Number(start.slice(8, 10)) <= 3 ? start.slice(0, 7) : shiftMonth(start.slice(0, 7), 1);
  const last = end.slice(0, 7);
  const byMonth = new Map<string, SpendRow[]>();
  for (let m = first; m <= last; m = shiftMonth(m, 1)) byMonth.set(m, []);
  for (const row of rows) {
    if (row.date <= end) byMonth.get(row.date.slice(0, 7))?.push(row);
  }

  const share = (m: string) =>
    m === last ? Number(end.slice(8, 10)) / daysInMonth(m) : 1;
  const usualTotals = [...byMonth]
    .filter(([m]) => share(m) === 1)
    .map(([, list]) => list.reduce((s, r) => (r.event ? s : s + r.spent), 0));
  const usual = usualTotals.length ? median(usualTotals) : 0;
  const big = Math.max(0, usual) * BIG_SHARE;

  return [...byMonth]
    // The first days of a month say too little about the rest of it.
    .filter(([m]) => share(m) >= 0.5)
    .map(([month, list]) => {
      let ordinary = 0;
      let large = 0;
      const quarters = [0, 0, 0, 0];
      for (const r of list) {
        if (r.event || (big > 0 && Math.abs(r.spent) > big)) large += r.spent;
        else ordinary += r.spent;
        quarters[Math.min(3, Math.floor((Number(r.date.slice(8, 10)) - 1) / 7))] += r.spent;
      }
      const lastDays = daysInMonth(month) - 21;
      const pace = quarters.map((q, i) => (i === 3 ? (q * 7) / lastDays : q));
      const avg = mean(pace);
      const variance = pace.reduce((s, p) => s + (p - avg) ** 2, 0) / 3;
      return {
        month,
        share: share(month),
        // More money back than spent makes a free month, not a profitable one.
        ordinary: Math.max(0, ordinary),
        big: Math.max(0, large),
        noise: (variance / 4) * (daysInMonth(month) / 7) ** 2,
      };
    });
}

const total = (m: Month) => m.ordinary + m.big;

/** Twelve factors around 1, or null when there is no year to compare within. */
function seasonFactors(all: Month[]): number[] | null {
  const months = all.filter((m) => m.share === 1);
  if (months.length < SEASON_MONTHS) return null;

  // Each month against the twelve around it, so growth isn't read as a season.
  const ratios: number[][] = Array.from({ length: 12 }, () => []);
  const noises: number[] = [];
  months.forEach((m, i) => {
    const from = Math.min(Math.max(0, i - 6), months.length - 12);
    const around = mean(months.slice(from, from + 12).map(total));
    if (around <= 0) return;
    ratios[calendarIndex(m.month)].push(total(m) / around);
    noises.push(m.noise / around ** 2);
  });
  const averages = ratios.map((r) => (r.length ? mean(r) : 1));

  // How much the same calendar month differs from year to year is the noise a
  // season has to rise above. With a single year, the weeks within each month
  // are the only measure of it.
  const pairs = ratios.reduce((n, r) => n + Math.max(0, r.length - 1), 0);
  const repeated = pairs >= 6;
  const noise = repeated
    ? ratios.reduce(
        (s, r, i) => s + r.reduce((t, v) => t + (v - averages[i]) ** 2, 0),
        0,
      ) / pairs
    : mean(noises);
  const seen = ratios.map((r) => Math.max(1, r.length));
  const spread = averages.reduce((s, a) => s + (a - 1) ** 2, 0) / 11;
  const real = Math.max(0, spread - noise * mean(seen.map((n) => 1 / n)));

  const factors = averages.map((a, i) => {
    const trust = real === 0 ? 0 : real / (real + noise / seen[i]);
    return Math.max(0, 1 + (repeated ? trust : Math.min(trust, ONE_YEAR_TRUST)) * (a - 1));
  });
  const avg = mean(factors);
  return avg > 0 ? factors.map((f) => f / avg) : null;
}

interface Fit {
  factors: number[] | null;
  ordinary: number;
  big: number;
}

function fit(months: Month[], settings: Settings): Fit {
  const factors = settings.seasonal ? seasonFactors(months) : null;
  let ordinary = 0;
  let ordinaryWeight = 0;
  let big = 0;
  let bigWeight = 0;
  months.forEach((m, i) => {
    // Dividing by the season's weight, not each month by its own factor: a
    // near-zero factor would blow a single month up.
    const exposure = m.share * (factors?.[calendarIndex(m.month)] ?? 1);
    const recency = 0.5 ** ((months.length - 1 - i) / settings.halfLife);
    ordinary += recency * m.ordinary;
    ordinaryWeight += recency * exposure;
    big += m.big;
    bigWeight += exposure;
  });
  return {
    factors,
    ordinary: ordinaryWeight > 0 ? ordinary / ordinaryWeight : 0,
    big: bigWeight > 0 ? big / bigWeight : 0,
  };
}

const predict = (f: Fit, month: string) =>
  (f.ordinary + f.big) * (f.factors?.[calendarIndex(month)] ?? 1);

/** errors[h] = what forecasts h+1 months ahead were off by, added up over them. */
function replay(months: Month[], settings: Settings): number[][] {
  const whole = months.filter((m) => m.share === 1);
  const errors: number[][] = [];
  const firstTry = Math.max(REPLAY_MIN_MONTHS, whole.length - REPLAY_MAX_TRIES);
  for (let now = firstTry; now < whole.length; now++) {
    const known = fit(whole.slice(0, now), settings);
    let off = 0;
    for (let h = 0; h < 12 && now + h < whole.length; h++) {
      off += total(whole[now + h]) - predict(known, whole[now + h].month);
      (errors[h] ??= []).push(off);
    }
  }
  return errors;
}

/** Typical miss one month ahead and a quarter ahead, weighed alike. */
function score(errors: number[][]): number {
  const miss = (h: number) => mean((errors[h] ?? []).map(Math.abs)) / (h + 1);
  return errors[2]?.length ? miss(0) + miss(2) : miss(0);
}

/** Null when there is less than {@link MIN_MONTHS} of whole months to go on. */
export function learnSpending(rows: SpendRow[], start: string, end: string): SpendingModel | null {
  const months = toMonths(rows, start, end);
  const whole = months.filter((m) => m.share === 1);
  if (whole.length < MIN_MONTHS) return null;

  let chosen = DEFAULTS;
  let errors = replay(months, DEFAULTS);
  if ((errors[0]?.length ?? 0) >= REPLAY_MIN_TRIES) {
    // The defaults win a near tie: a hair's breadth is luck. A higher bar than
    // 5% was tried and made accounts whose life had changed adapt too slowly
    // (see the "life became…" cases in the test).
    let best = score(errors) * 0.95;
    for (const candidate of CANDIDATES) {
      const tried = replay(months, candidate);
      if (score(tried) < best) {
        best = score(tried);
        chosen = candidate;
        errors = tried;
      }
    }
  }

  const fitted = fit(months, chosen);
  const margins = marginCurve(errors, whole);
  return {
    expected: (month) => predict(fitted, month),
    eventShare: (month) => Math.max(0, predict(fitted, month) - fitted.ordinary),
    ordinary: (month) => fitted.ordinary * (fitted.factors?.[calendarIndex(month)] ?? 1),
    level: fitted.ordinary + fitted.big,
    margin(ahead) {
      if (ahead <= 0) return 0;
      if (ahead <= 1) return margins[0] * Math.sqrt(ahead);
      const i = Math.min(Math.floor(ahead), 12);
      const next = Math.min(i + 1, 12);
      return margins[i - 1] + (margins[next - 1] - margins[i - 1]) * (ahead - i);
    },
    months: whole.length,
    seasonal: fitted.factors !== null && fitted.factors.some((f) => Math.abs(f - 1) > 0.02),
  };
}

/** The 80% margin at 1…12 months ahead, never narrowing with distance. */
function marginCurve(errors: number[][], whole: Month[]): number[] {
  const totals = whole.map(total);
  const avg = mean(totals);
  const spread = Math.sqrt(
    totals.reduce((s, v) => s + (v - avg) ** 2, 0) / Math.max(1, totals.length - 1),
  );
  const margins: number[] = [];
  let measured = 0;
  for (let h = 0; h < 12; h++) {
    const tries = errors[h] ?? [];
    const previous = margins[h - 1] ?? 0;
    if (tries.length >= 4 && measured === h) {
      measured = h + 1;
      // A few tries underrate how wrong it can get, so they are widened.
      const rms = Math.sqrt(mean(tries.map((e) => e ** 2)));
      margins.push(Math.max(previous, Z80 * rms * Math.sqrt(1 + 2 / tries.length)));
    } else if (measured > 0) {
      // Between chance, which grows with the root, and a wrong level, which
      // grows with the distance itself.
      margins.push(margins[measured - 1] * ((h + 1) / measured) ** 0.75);
    } else {
      margins.push(Z80 * spread * (h + 1) ** 0.75);
    }
  }
  return margins;
}
