import { NextRequest, NextResponse } from "next/server";
import { withUser } from "@/lib/auth";
import { getAccountBalanceSeries } from "@/app/(app)/_lib/dashboard-queries";

/** Ranges the accounts-page chart offers; anything else falls back to 6. */
const MONTH_OPTIONS = [1, 3, 6, 12, 24] as const;

/**
 * GET /api/accounts/balance-series?months=6 — per-account balance history for
 * the accounts page chart. Same query as the dashboard card, so the two charts
 * draw the same lines. Daily points up to 3 months (short ranges are where the
 * day-to-day moves are worth seeing), weekly beyond that.
 */
export async function GET(request: NextRequest) {
  return withUser(async (userId) => {
    const raw = Number(new URL(request.url).searchParams.get("months"));
    const months = (MONTH_OPTIONS as readonly number[]).includes(raw) ? raw : 6;
    const series = await getAccountBalanceSeries(userId, months, months <= 3 ? 1 : 7);
    return NextResponse.json(series);
  }, "Failed to fetch balance history");
}
