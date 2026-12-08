import { NextRequest, NextResponse } from "next/server";
import { withUser } from "@/lib/auth";
import { pendingForUser } from "@/lib/pending-transactions";

/**
 * GET /api/transactions/pending — bank entries authorised but not booked.
 *
 * Its own endpoint rather than a field on /api/transactions, because these
 * rows are not transactions: they carry no category, no type, no running
 * balance, they are in no total and they are not paginated (an account has a
 * handful at most). Mixing them into that query would have meant teaching
 * every filter and every sum to leave them out.
 */
export async function GET(request: NextRequest) {
  return withUser(async (userId) => {
    const { searchParams } = new URL(request.url);
    // Same comma-separated shape as /api/transactions?accountId=.
    const accountIds = searchParams.get("accountId")?.split(",").filter(Boolean) ?? [];
    const data = await pendingForUser(userId, { accountIds });
    return NextResponse.json({ data });
  }, "Failed to load pending transactions");
}
