import { NextResponse } from "next/server";
import { withUser } from "@/lib/auth";
import { getUserPreferences } from "@/lib/preferences";
import { getDateRanges, loadBudgetOverview } from "@/lib/budget-overview";
import { getMonthCommitments } from "@/app/(app)/_lib/dashboard-queries";
import type { PotsMonthRollup } from "@/types/api";

// GET /api/pots/month — the current financial month: the main budget plan's
// total, and what pots dated in it have promised on top.
export async function GET() {
  return withUser(async (userId) => {
    const { financialMonthStartDay: startDay } = await getUserPreferences(userId);
    const { monthStart, monthEnd } = getDateRanges(startDay);
    const [overview, pots] = await Promise.all([
      // ponytail: the bucket label is only shown on the dashboard card; unused here.
      loadBudgetOverview(userId, startDay, undefined, ""),
      getMonthCommitments(userId, monthStart, monthEnd),
    ]);
    const body: PotsMonthRollup = { startDay, planned: overview.totalBudgeted, pots };
    return NextResponse.json(body);
  }, "Failed to load the month's pots");
}
