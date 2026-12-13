"use client";

import { useState } from "react";
import Link from "next/link";
import { Sparkles, X } from "lucide-react";
import { useIsHydrated } from "@/hooks/use-browser";
import { useWrappedYears } from "@/hooks/use-wrapped";
import { useI18n } from "@/lib/i18n/client";

/**
 * The two ways in.
 *
 * Both are deliberately quiet. The story is a once-a-year thing, and a
 * permanent badge for it would be the gamified-fintech move the rest of the
 * app is built against — so the link lives in the Insights header all year,
 * and the card only shows up in the weeks when a person might want it.
 */

/** The last year with a story, or null. */
function latestStoryYear(data: { years: number[]; currentYear: number } | undefined) {
  return data?.years[0] ?? null;
}

/** The Insights header link. Absent entirely when no year qualifies. */
export function WrappedLink() {
  const { t } = useI18n();
  const { data } = useWrappedYears();
  const year = latestStoryYear(data);
  if (year === null) return null;

  return (
    <Link
      href={`/wrapped/${year}`}
      className="flex shrink-0 items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary transition-colors hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
      {t("wrapped.open", { year })}
    </Link>
  );
}

/** 15 December to 31 January — the weeks a year in review is actually about. */
function inSeason(now: Date): boolean {
  const month = now.getMonth();
  return (month === 11 && now.getDate() >= 15) || month === 0;
}

const DISMISS_KEY = (year: number) => `fintrack:wrapped-teaser:${year}`;

function wasDismissed(year: number): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY(year)) === "1";
  } catch {
    // Private mode, or storage disabled: show it. A card that can't be
    // remembered as dismissed is still better than no card at all.
    return false;
  }
}

/**
 * The dashboard card, in season only, and gone for good once dismissed.
 *
 * It offers the most recent FINISHED year: during the season the current
 * financial year is the one still running, and a "year in review" of a year
 * that has three weeks left in it is not the thing being offered.
 */
export function WrappedTeaser() {
  const { t } = useI18n();
  const { data } = useWrappedYears();
  // Gated on hydration rather than read in an effect: the server has no idea
  // what this browser dismissed, and `useIsHydrated` is false for the render
  // that has to match the server's markup — so the first client render that
  // reads storage is already past hydration.
  const hydrated = useIsHydrated();
  const [dismissedHere, setDismissedHere] = useState(false);

  const year =
    data?.years.find((y) => y < data.currentYear) ?? latestStoryYear(data);

  const dismissed =
    dismissedHere || !hydrated || year === null || wasDismissed(year);

  if (year === null || dismissed || !inSeason(new Date())) return null;

  const dismiss = () => {
    setDismissedHere(true);
    try {
      localStorage.setItem(DISMISS_KEY(year), "1");
    } catch {
      // Nothing to do; it stays gone for this visit.
    }
  };

  return (
    <div className="relative overflow-hidden rounded-xl border border-primary/20 bg-primary/5 p-4">
      <div className="flex items-start gap-3 pr-7">
        <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold">{t("wrapped.teaser.title", { year })}</p>
          <p className="text-sm text-muted-foreground">{t("wrapped.teaser.body")}</p>
          <Link
            href={`/wrapped/${year}`}
            className="inline-flex rounded pt-1 text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("wrapped.teaser.open")}
          </Link>
        </div>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t("wrapped.teaser.dismiss")}
        className="absolute right-2 top-2 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-primary/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
