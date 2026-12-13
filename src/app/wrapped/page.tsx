import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { clampStartDay } from "@/lib/financial-month";
import { financialYearOf } from "@/lib/financial-year";
import { getUserPreferences } from "@/lib/preferences";

/**
 * `/wrapped` with no year goes to the current financial year, always.
 *
 * Not "the most recent year that has a story": that is only knowable by
 * building every year, which is the per-request cost the snapshot design
 * exists to avoid. The year page renders the "not enough yet" screen when it
 * has to, which is a far cheaper way to be wrong.
 */
export default async function WrappedIndexPage() {
  const session = await requireAuth();
  if (session.isAdmin) redirect("/backoffice");

  const prefs = await getUserPreferences(session.userId);
  const year = financialYearOf(new Date(), clampStartDay(prefs.financialMonthStartDay));
  redirect(`/wrapped/${year}`);
}
