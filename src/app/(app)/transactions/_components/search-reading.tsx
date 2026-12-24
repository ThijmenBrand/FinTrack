"use client";

import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/lib/i18n/client";
import type { I18n } from "@/lib/i18n/translate";
import type { AmountRange, DateRange } from "@/lib/search-query";
import type { SearchReading } from "@/lib/transaction-search";

type Format = Pick<I18n, "t" | "formatDate" | "formatCurrency">;

export function describeRange({ from, to }: DateRange, { t, formatDate }: Format): string {
  if (from && from === to) return formatDate(from);
  if (from && to) return `${formatDate(from)} — ${formatDate(to)}`;
  return from
    ? t("tx.search.from", { value: formatDate(from) })
    : t("tx.search.upTo", { value: to ? formatDate(to) : "" });
}

export function describeAmount({ min, max }: AmountRange, { t, formatCurrency }: Format): string {
  // The bounds sit half a cent outside the amounts they include.
  const low = min === undefined ? undefined : Math.ceil(min * 100 - 0.01) / 100;
  const high = max === undefined ? undefined : Math.floor(max * 100 + 0.01) / 100;
  if (low !== undefined && low === high) return formatCurrency(low);
  if (low !== undefined && high !== undefined) return `${formatCurrency(low)} — ${formatCurrency(high)}`;
  return low !== undefined
    ? t("tx.search.from", { value: formatCurrency(low) })
    : t("tx.search.upTo", { value: formatCurrency(high ?? 0) });
}

/**
 * What the search made of the typed text: the dates it read, the shops it
 * added, the typo it repaired. Silent for a plain word search, where there is
 * nothing to explain.
 */
export function SearchReadingLine({ reading }: { reading: SearchReading | null | undefined }) {
  const i18n = useI18n();
  const { t } = i18n;
  if (!reading) return null;

  const parts: ReactNode[] = [
    ...reading.ranges.map((r) => describeRange(r, i18n)),
    ...reading.amounts.map((a) => describeAmount(a, i18n)),
  ];
  for (const term of reading.terms) {
    if (!term.corrected && !term.related.length && !term.negated) continue;
    const word = term.corrected ? `${term.label} → ${term.corrected}` : term.label;
    const text = term.negated ? t("tx.search.without", { value: word }) : word;
    parts.push(
      term.related.length
        ? `${text} · ${t("tx.search.related", { shops: term.related.join(", ") })}`
        : text,
    );
  }
  if (!parts.length) return null;

  return (
    <div role="status" className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
      <span>{t("tx.search.understood")}</span>
      {parts.map((part, i) => (
        <Badge key={i} variant="outline" className="whitespace-normal font-normal">
          {part}
        </Badge>
      ))}
    </div>
  );
}
