import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-errors";
import { getCurrentSession, withUser } from "@/lib/auth";
import { loadWrapped } from "@/lib/wrapped/service";
import { parseYear } from "@/lib/wrapped/year";

/**
 * GET /api/wrapped/[year] — the year's story, from the snapshot when it is
 * still true and freshly built when it isn't.
 *
 * The page renders its own copy server-side; this serves the client refetch
 * after Recalculate, and the entry points.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ year: string }> },
) {
  return withUser(async (userId) => {
    const { year: raw } = await params;
    const year = parseYear(raw);
    // A 404 rather than a clamp: an unparseable year is a bad link, and
    // silently answering about a different year would be worse than saying no.
    if (year === null) return apiError("wrapped.notFound", 404);

    const session = await getCurrentSession();
    const payload = await loadWrapped(
      userId,
      year,
      session?.user?.name || "",
    );
    return NextResponse.json(payload);
  }, "Failed to load your year in money");
}
