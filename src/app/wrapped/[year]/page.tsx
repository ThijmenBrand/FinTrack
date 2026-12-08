import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { SessionLockWatcher } from "@/components/session-lock-watcher";
import { Toaster } from "@/components/ui/toaster";
import { WrappedEmpty } from "@/components/wrapped/wrapped-empty";
import { WrappedStory } from "@/components/wrapped/wrapped-story";
import { requireAuth } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { loadWrapped } from "@/lib/wrapped/service";
import { parseYear } from "@/lib/wrapped/year";

/**
 * The story, outside the `(app)` group so it is genuinely full-bleed.
 *
 * The chrome that group supplies is mostly unwanted here, but two pieces are
 * not: `Toaster`, because Recalculate has to be able to report back, and
 * `SessionLockWatcher`, because a full-screen auto-advancing story is exactly
 * the page someone walks away from. See docs/wrapped-design.md §3.4.
 */

export async function generateMetadata({
  params,
}: {
  params: Promise<{ year: string }>;
}): Promise<Metadata> {
  const { t } = await getI18n();
  const { year } = await params;
  return {
    title: t("wrapped.title", { year: parseYear(year) ?? year }),
    description: t("wrapped.meta.description"),
  };
}

export default async function WrappedYearPage({
  params,
}: {
  params: Promise<{ year: string }>;
}) {
  // The proxy already requires a session and sends admins to /backoffice;
  // this mirrors it server-side, as `(app)/layout.tsx` does for every other
  // page — a route must not depend on the proxy alone for its own guard.
  const session = await requireAuth();
  if (session.isAdmin) redirect("/backoffice");

  const { year: raw } = await params;
  const year = parseYear(raw);
  if (year === null) notFound();

  const result = await loadWrapped(session.userId, year);

  return (
    <>
      {result.status === "ready" ? (
        // The name comes from the session on every open, not from the stored
        // payload: a story is good for up to thirty days, and someone who
        // renames themselves should not be greeted by their old name for a
        // month.
        <WrappedStory initial={result} displayName={session.displayName} />
      ) : (
        <WrappedEmpty result={result} />
      )}
      <SessionLockWatcher />
      <Toaster />
    </>
  );
}
