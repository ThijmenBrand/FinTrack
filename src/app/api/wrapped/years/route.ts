import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth";
import { clampStartDay } from "@/lib/financial-month";
import { getUserPreferences } from "@/lib/preferences";
import { financialYearOf } from "@/lib/financial-year";
import { eligibleYears } from "@/lib/wrapped/eligible";

/**
 * GET /api/wrapped/years — which years are worth offering a story for.
 *
 * One grouped count, not a build: the entry points need to know whether a
 * link would lead anywhere, and finding that out by building each year is the
 * per-request cost the snapshot design exists to avoid.
 *
 * `currentYear` rides along so the dashboard teaser can tell a finished year
 * from the one still running without a second round trip for the start day.
 */
export async function GET() {
  return withUser(async (userId) => {
    const prefs = await getUserPreferences(userId);
    const startDay = clampStartDay(prefs.financialMonthStartDay);
    const years = await eligibleYears(userId, startDay);
    return NextResponse.json({
      years,
      currentYear: financialYearOf(new Date(), startDay),
    });
  }, "Failed to load your year in money");
}
