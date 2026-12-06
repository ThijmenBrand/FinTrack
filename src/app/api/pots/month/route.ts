import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth";
import { getUserPreferences } from "@/lib/preferences";
import { loadBudgetOverview } from "@/lib/budget-overview";
import { upcomingFinancialMonths } from "@/lib/financial-month";
import { getMonthCommitments } from "@/app/(app)/_lib/dashboard-queries";
import type { PotsMonthRollup } from "@/types/api";

/** This financial month and the next few. */
const MONTHS = 6;

// GET /api/pots/month — pots by the financial month they're dated in (this
// month and the next five), with what each still asks for, next to the main
// budget plan's monthly total they come on top of.
export async function GET() {
  return withUser(async (userId) => {
    const { financialMonthStartDay: startDay } = await getUserPreferences(userId);
    const ranges = upcomingFinancialMonths(startDay, MONTHS);
    const [overview, pots] = await Promise.all([
      // ponytail: the bucket label is only shown on the dashboard card; unused here.
      loadBudgetOverview(userId, startDay, undefined, ""),
      // One query for the whole window, bucketed below.
      getMonthCommitments(userId, ranges[0].from, ranges[ranges.length - 1].to),
    ]);
    const body: PotsMonthRollup = {
      startDay,
      planned: overview.totalBudgeted,
      months: ranges.map((r) => ({
        ...r,
        pots: pots.filter((p) => p.targetDate >= r.from && p.targetDate <= r.to),
      })),
    };
    return NextResponse.json(body);
  }, "Failed to load the month's pots");
}
