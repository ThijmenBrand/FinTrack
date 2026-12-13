/**
 * The shape of a finished "year in money" story.
 *
 * This is what `wrapped_snapshots.payload` holds, as JSON: already aggregated,
 * already rounded to cents, already ordered. The renderer reads it and does no
 * arithmetic of its own, so two slides can never disagree by a floating-point
 * tail.
 *
 * See docs/wrapped-design.md for which Insights semantics each figure mirrors.
 */

/**
 * Bumped whenever the shape below changes. A stored payload written by an
 * older build is ignored and rebuilt — so adding a slide costs no migration
 * and no backfill, which is the whole reason the payload is a JSON blob and
 * not a set of columns.
 */
export const WRAPPED_PAYLOAD_VERSION = 2;

/** A story needs material: below these, there is nothing worth telling. */
export const MIN_TRANSACTIONS = 25;
export const MIN_MONTHS = 2;

/** How many categories the "where it went" ladder shows. */
export const TOP_CATEGORIES = 5;
/** How many merchants the builder keeps (the slide shows the first). */
export const TOP_MERCHANTS = 5;

export interface WrappedTotals {
  income: number;
  expenses: number;
  net: number;
  /**
   * Counted Insights' way: `COUNT(DISTINCT COALESCE(parent_transaction_id,
   * id))` over income/expense rows outside pots, so a split transaction counts
   * once and the figure equals the `txCount` Insights shows.
   */
  txCount: number;
}

export interface WrappedMonth {
  /** 0–11: position in the financial year, not a calendar month number. */
  monthIndex: number;
  /** First day of the financial month, ISO — what the label is formatted from. */
  from: string;
  income: number;
  /**
   * Pot spend inside this month is SIGNED, not floored — the same semantics
   * as Insights' monthly bars. Twelve of these therefore need not sum to
   * `totals.expenses` for a user whose pot nets positive over the year; see
   * docs/wrapped-design.md §1.1. The month slide shows a shape, never a sum.
   */
  expenses: number;
}

export interface WrappedCategory {
  categoryId: string | null;
  /**
   * `null` for the bucket with no category. NOT the word "Uncategorized":
   * the payload is written once and read for up to thirty days, by someone
   * whose language the builder has no business guessing. The viewer says it,
   * in theirs.
   */
  name: string | null;
  color: string;
  total: number;
  count: number;
  /** Share of `totals.expenses`, 0–1. Precomputed so the slide can't re-derive it differently. */
  share: number;
}

export interface WrappedMerchant {
  /**
   * `MIN(description)` over the `lower(trim(description))` bucket — exactly
   * Insights' `topMerchants` label, so the two name the same merchant.
   */
  label: string;
  /** Gross reimbursement-adjusted spend, like Insights. Not netted against income. */
  total: number;
  count: number;
}

export interface WrappedBiggest {
  amount: number;
  date: string;
  label: string;
  categoryName: string | null;
  categoryColor: string | null;
}

export interface WrappedPlan {
  id: string;
  name: string;
  /** What this plan cost over the year, from its own cadence. */
  yearlyAmount: number;
  /** Serving URL for the plan's stored logo, or null. */
  logoUrl: string | null;
}

export interface WrappedWeekday {
  /** 0 = Sunday, matching SQLite's `strftime('%w')`. */
  weekday: number;
  total: number;
  count: number;
}

export interface WrappedComparison {
  previousYear: number;
  previousExpenses: number;
  previousIncome: number;
  /** This year minus last. Positive = spent more. */
  expensesDelta: number;
  /** The category that moved most in euros, either direction. */
  biggestMover: {
    categoryId: string | null;
    /** `null` for the bucket with no category — see `WrappedCategory`. */
    name: string | null;
    color: string;
    delta: number;
  } | null;
}

export interface WrappedPayload {
  status: "ready";
  version: number;
  /** The financial year, named after the calendar year its first month starts in. */
  year: number;
  /** Outer bounds of the financial year, ISO. */
  from: string;
  to: string;
  /** Shown on the final card, so a lagging figure explains itself. */
  generatedAt: string;
  totals: WrappedTotals;
  months: WrappedMonth[];
  categories: WrappedCategory[];
  merchants: WrappedMerchant[];
  biggest: WrappedBiggest | null;
  plans: WrappedPlan[];
  /** What the plans above cost together over the year. */
  plansTotal: number;
  weekdays: WrappedWeekday[];
  /**
   * How much of what came in was still there at the end, 0–1 — `net / income`,
   * floored at 0. Null when nothing came in, where a rate would be a division
   * by zero dressed up as a fact.
   */
  savingsRate: number | null;
  /** The financial month with the largest `income - expenses`, or null. */
  bestMonthIndex: number | null;
  /**
   * Null when there is no previous year to compare, or when a statistics reset
   * sits between the two — Insights withholds the comparison in exactly that
   * case, and a Wrapped slide contradicting it would be a bug.
   */
  comparison: WrappedComparison | null;
  /** A statistics reset inside this year, drawn as a marker on the month slide. */
  resetDate: string | null;
}

export interface WrappedInsufficient {
  status: "insufficient";
  version: number;
  year: number;
  /** What there was, so the screen can say how far off it is. */
  txCount: number;
  months: number;
}

export type WrappedResult = WrappedPayload | WrappedInsufficient;

/**
 * Narrow a parsed JSON blob back to a payload.
 *
 * A stored payload is data this build didn't necessarily write, so it is
 * checked rather than cast. Only the fields the renderer would crash without
 * are asserted — `version` already guards shape changes, and a half-written
 * row is not a case SQLite can produce.
 */
export function isWrappedResult(value: unknown): value is WrappedResult {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.version !== "number" || typeof v.year !== "number") return false;
  // The version has to MATCH, not merely be a number. This guard is what
  // stands between a payload written by an older build and a viewer that
  // reads fields it no longer has — the shape check below passes happily on
  // a v1 payload, and the slides then render a story missing whatever v2
  // added.
  if (v.version !== WRAPPED_PAYLOAD_VERSION) return false;
  if (v.status === "insufficient") return true;
  if (v.status !== "ready") return false;
  return (
    typeof v.totals === "object" &&
    v.totals !== null &&
    Array.isArray(v.months) &&
    Array.isArray(v.categories) &&
    Array.isArray(v.merchants) &&
    Array.isArray(v.weekdays)
  );
}
