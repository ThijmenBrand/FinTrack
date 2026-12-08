import { getUserPreferences } from "@/lib/preferences";
import { clampStartDay } from "@/lib/financial-month";
import { getWrapped, refreshWrapped } from "./snapshot";
import type { WrappedResult } from "./types";

/**
 * What both the page and the API route actually want: "this user's story for
 * this year", with the financial-month start day already looked up.
 *
 * It exists so the start day is read in one place. Wrapped's year boundaries
 * come from the user's own financial month, and a caller that forgot to pass
 * it would silently produce a calendar year instead — right for most people,
 * wrong for exactly the ones who configured it.
 */
export async function loadWrapped(
  userId: string,
  year: number,
  displayName: string,
  opts: { refresh?: boolean } = {},
): Promise<WrappedResult> {
  const prefs = await getUserPreferences(userId);
  const startDay = clampStartDay(prefs.financialMonthStartDay);
  return opts.refresh
    ? refreshWrapped(userId, year, startDay, displayName)
    : getWrapped(userId, year, startDay, displayName);
}
