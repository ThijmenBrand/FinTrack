/**
 * Reading a year out of a URL.
 *
 * The routes take a year straight from the path, and a year is the only thing
 * that decides how much work the server does — so it is validated before it
 * reaches a date range, not after.
 */

/** Before this there is no plausible personal-finance history to story. */
const MIN_YEAR = 2000;

/**
 * A strict integer year inside a sane window, or null.
 *
 * The upper bound is next year, not this one: a financial year with a late
 * start day is named after the calendar year it begins in, so "next year" is
 * reachable in December. Anything else is a 404 rather than a range the server
 * would happily aggregate over.
 */
export function parseYear(raw: string, now: Date = new Date()): number | null {
  if (!/^\d{4}$/.test(raw)) return null;
  const year = Number(raw);
  if (year < MIN_YEAR || year > now.getFullYear() + 1) return null;
  return year;
}
