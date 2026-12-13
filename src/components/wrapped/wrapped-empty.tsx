"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import type { WrappedInsufficient } from "@/lib/wrapped/types";

/**
 * What a year without enough in it gets.
 *
 * It says the two numbers the thresholds are about, because "not enough" with
 * no figure attached is the kind of message a person can only argue with. It
 * keeps the story's field so arriving here doesn't read as an error page.
 */
export function WrappedEmpty({ result }: { result: WrappedInsufficient }) {
  const { t, formatNumber } = useI18n();

  return (
    <div className="wrapped wrapped-slide fixed inset-0 z-50 flex flex-col items-center justify-center gap-7 px-8 text-center">
      <h1 className="wrapped-figure-sm wrapped-rise max-w-[18ch]">
        {t("wrapped.empty.title")}
      </h1>
      <div className="wrapped-rule-in h-px w-24 bg-[var(--w-rule)]" aria-hidden />
      <p
        className="wrapped-rise max-w-[36ch] text-lg leading-snug text-[var(--w-muted)]"
        style={{ animationDelay: "180ms" }}
      >
        {t("wrapped.empty.body", {
          year: result.year,
          count: formatNumber(result.txCount),
          months: formatNumber(result.months),
        })}
      </p>
      <Link
        href="/insights"
        className="wrapped-rise flex items-center gap-2 rounded-full border border-[var(--w-rule)] px-5 py-2.5 text-sm transition-colors hover:bg-[var(--w-ink-raised)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--w-paper)]"
        style={{ animationDelay: "270ms" }}
      >
        <ArrowLeft className="h-4 w-4" />
        {t("wrapped.empty.back")}
      </Link>
    </div>
  );
}
