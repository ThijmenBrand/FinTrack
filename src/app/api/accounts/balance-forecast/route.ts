import { NextRequest, NextResponse } from "next/server";
import { withUser } from "@/lib/auth";
import { getBalanceForecast } from "@/lib/balance-forecast-db";

/** How far ahead the accounts-page chart can look; anything else falls back to 3. */
const MONTH_OPTIONS = [3, 6, 12] as const;

/**
 * GET /api/accounts/balance-forecast?months=3 — the expected balance per cash
 * account, one point per day starting at today's balance.
 */
export async function GET(request: NextRequest) {
  return withUser(async (userId) => {
    const raw = Number(new URL(request.url).searchParams.get("months"));
    const months = (MONTH_OPTIONS as readonly number[]).includes(raw) ? raw : 3;
    return NextResponse.json(await getBalanceForecast(userId, months));
  }, "Failed to forecast balances");
}
