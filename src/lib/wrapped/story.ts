import type { WrappedPayload } from "./types";

/**
 * Which slides a given year actually gets, and in what order.
 *
 * Pure, and apart from the components on purpose: "does this person get a
 * comparison slide" is a rule about their data, not about rendering, and it is
 * the kind of rule that is easy to get subtly wrong (a year with no previous
 * year, a merchant seen once, a reset in the way). Keeping it here means it
 * can be tested without a DOM.
 *
 * A slide whose data is missing is dropped rather than rendered empty — a
 * story that says "your top merchant: —" is worse than one slide shorter.
 */

export const WRAPPED_SLIDE_IDS = [
  "opening",
  "flow",
  "months",
  "categories",
  "merchant",
  "biggest",
  "plans",
  "rhythm",
  "saved",
  "compare",
  "final",
] as const;

export type WrappedSlideId = (typeof WRAPPED_SLIDE_IDS)[number];

/** A merchant seen once with a trivial total isn't "the one you saw most". */
const MIN_MERCHANT_TOTAL = 10;
/** Below this, a year-over-year move is rounding, not news. */
const MIN_COMPARE_DELTA = 25;

const RULES: Record<WrappedSlideId, (p: WrappedPayload) => boolean> = {
  // The frame of the story: always there, whatever the year held.
  opening: () => true,
  final: () => true,

  // Money moved at all — guaranteed by the eligibility gate, but stated
  // rather than assumed.
  flow: (p) => p.totals.income > 0 || p.totals.expenses > 0,

  // Two months with something in them, or "the shape of the year" is a bar.
  months: (p) => p.months.filter((m) => m.income > 0 || m.expenses > 0).length >= 2,

  categories: (p) => p.categories.length > 0,

  merchant: (p) =>
    p.merchants.length > 0 && p.merchants[0].total >= MIN_MERCHANT_TOTAL,

  biggest: (p) => p.biggest !== null && p.biggest.amount > 0,

  plans: (p) => p.plans.length > 0 && p.plansTotal > 0,

  rhythm: (p) => p.weekdays.some((w) => w.total > 0),

  // A savings rate needs income to be a share OF something; `savingsRate` is
  // already null when nothing came in.
  saved: (p) => p.savingsRate !== null,

  // The builder has already withheld `comparison` when there is no previous
  // year or a statistics reset sits between the two — Insights withholds its
  // own comparison in exactly that case. All that is left to decide here is
  // whether the move is big enough to be worth a slide.
  compare: (p) =>
    p.comparison !== null &&
    (Math.abs(p.comparison.expensesDelta) >= MIN_COMPARE_DELTA ||
      p.comparison.biggestMover !== null),
};

/** The slides this payload gets, in order. */
export function storyFor(payload: WrappedPayload): WrappedSlideId[] {
  return WRAPPED_SLIDE_IDS.filter((id) => RULES[id](payload));
}

// ─── Superlatives ───────────────────────────────────────────────────────────
// The "biggest" and "quietest" picks the slides narrate. Ties resolve to the
// earliest month / lowest weekday so the same data always tells the same
// story — a superlative that moved between two renders would read as a bug.

export interface MonthPick {
  monthIndex: number;
  from: string;
  value: number;
}

export function biggestMonth(payload: WrappedPayload): MonthPick | null {
  return pickMonth(payload, (a, b) => b - a);
}

export function quietestMonth(payload: WrappedPayload): MonthPick | null {
  // Months with nothing in them aren't "quiet", they're empty — a year with a
  // gap would otherwise always name the gap.
  return pickMonth(payload, (a, b) => a - b, (m) => m.expenses > 0);
}

function pickMonth(
  payload: WrappedPayload,
  compare: (a: number, b: number) => number,
  include: (m: { expenses: number }) => boolean = () => true,
): MonthPick | null {
  const months = payload.months.filter(include);
  if (months.length === 0) return null;
  let best = months[0];
  for (const m of months.slice(1)) {
    if (compare(m.expenses, best.expenses) < 0) best = m;
  }
  return { monthIndex: best.monthIndex, from: best.from, value: best.expenses };
}

export interface WeekdayPick {
  weekday: number;
  total: number;
}

export function loudestWeekday(payload: WrappedPayload): WeekdayPick | null {
  const days = payload.weekdays.filter((w) => w.total > 0);
  if (days.length === 0) return null;
  return days.reduce((best, w) => (w.total > best.total ? w : best), days[0]);
}
