import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-errors";
import { getCurrentSession, withUser } from "@/lib/auth";
import { loadWrapped } from "@/lib/wrapped/service";
import { parseYear } from "@/lib/wrapped/year";

/**
 * POST /api/wrapped/[year]/refresh — rebuild the story, whatever the snapshot
 * says.
 *
 * The user-facing escape hatch from the staleness window a precomputed story
 * necessarily has (docs/wrapped-design.md §2.3). A POST because it writes, and
 * so the origin check in `src/proxy.ts` covers it.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ year: string }> },
) {
  return withUser(async (userId) => {
    const { year: raw } = await params;
    const year = parseYear(raw);
    if (year === null) return apiError("wrapped.notFound", 404);

    const session = await getCurrentSession();
    const payload = await loadWrapped(userId, year, session?.user?.name || "", {
      refresh: true,
    });
    return NextResponse.json(payload);
  }, "Failed to rebuild your year in money");
}
