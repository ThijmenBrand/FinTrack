"use client";

import { Clock } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import type { PendingTransaction } from "@/types/api";

/**
 * Payments the bank has authorised but not booked — the card payment made
 * this afternoon that the bank's own app calls "planned for tomorrow".
 *
 * Its own band above the table, never rows inside it, and that is the point:
 * these are not transactions. They have no category and no running balance,
 * the totals card above does not count them, and no budget or insight has
 * heard of them. Dashed and muted so the eye reads them as provisional, and
 * the note says plainly that nothing here is spent yet.
 *
 * Hidden the moment the list is filtered down to a slice of history: a
 * date range or a category is an analytical question, and money that hasn't
 * happened yet is not part of any answer to one.
 */
export function PendingTransactions({ rows }: { rows: PendingTransaction[] }) {
  const { t, plural, formatCurrency, formatDate } = useI18n();
  if (rows.length === 0) return null;

  return (
    <section
      aria-label={t("tx.pending.title")}
      className="rounded-lg border border-dashed bg-muted/30"
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-dashed px-4 py-3">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Clock aria-hidden className="h-4 w-4 text-muted-foreground" />
          {t("tx.pending.title")}
        </span>
        <span className="text-sm text-muted-foreground">
          {plural(rows.length, "tx.pending.count.one", "tx.pending.count.other", {
            count: rows.length,
          })}
        </span>
      </div>

      <ul className="divide-y divide-dashed">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-muted-foreground">
                {row.name ?? row.description}
              </p>
              {row.name && row.description !== row.name && (
                <p className="truncate text-xs text-muted-foreground/70">{row.description}</p>
              )}
            </div>
            <span className="shrink-0 text-xs text-muted-foreground/70">
              {formatDate(row.date)}
            </span>
            {/* Muted, never red or green: a pending amount is not yet money
                moved, and the bank may still revise it before it books. */}
            <span className="shrink-0 font-mono text-sm font-medium text-muted-foreground">
              {row.amount >= 0 ? "+" : ""}
              {formatCurrency(row.amount)}
            </span>
          </li>
        ))}
      </ul>

      <p className="border-t border-dashed px-4 py-2 text-xs text-muted-foreground">
        {t("tx.pending.note")}
      </p>
    </section>
  );
}
