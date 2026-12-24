"use client";

import type { ReactNode } from "react";
import type { Transaction } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { formatDayHeading, groupByDay } from "./day-heading";
import type { RowDate, RowLayout } from "./transaction-row";

/**
 * Lays rows out by when they happened, for every list on this page. Sorted by
 * date, the table names each day in its left rail and the phone list puts it
 * in a sticky heading, like a bank statement; in any other order each row says
 * its own date.
 */
export function TransactionDays({
  transactions,
  layout,
  byDay,
  headings = true,
  renderRow,
}: {
  transactions: Transaction[];
  layout: RowLayout;
  /** True while the list is sorted by date. */
  byDay: boolean;
  /** Off where the phone list is too short a section for day headings. */
  headings?: boolean;
  renderRow: (tx: Transaction, date: RowDate) => ReactNode;
}) {
  const { t, formatDate, intlLocale } = useI18n();
  if (!byDay || (layout === "card" && !headings)) {
    const rows = transactions.map((tx) => renderRow(tx, "full"));
    return layout === "card" ? <div className="divide-y">{rows}</div> : <>{rows}</>;
  }
  const days = groupByDay(transactions);
  if (layout === "table") {
    return (
      <>{days.flatMap(({ rows }) => rows.map((tx, i) => renderRow(tx, i ? "same-day" : "day")))}</>
    );
  }
  const now = new Date();
  const labels = { today: t("tx.day.today"), yesterday: t("tx.day.yesterday") };
  return (
    <>
      {days.map(({ day, rows }) => (
        <section key={day} aria-label={formatDate(day)}>
          <h3 className="sticky top-[calc(env(safe-area-inset-top)+2.75rem)] z-10 border-b bg-popover px-4 py-1.5 text-[13px] font-semibold text-muted-foreground backdrop-blur-xl">
            {formatDayHeading(day, now, intlLocale, labels)}
          </h3>
          <div className="divide-y">{rows.map((tx) => renderRow(tx, "same-day"))}</div>
        </section>
      ))}
    </>
  );
}
