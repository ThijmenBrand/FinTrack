"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { spendGroupKey } from "@/lib/pot-insights";
import type { PotCategory, PotDetails } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";

const STEP = 20;

/**
 * The pot's transactions, newest first, or only those of one category when
 * opened from the overview. With a budget planned, each one says which line it
 * counts toward — moving it means changing its category (or the pot category
 * under it).
 */
export function TransactionsTab({
  data,
  potCategories,
  lineOf,
  filter,
  onClearFilter,
  onLeave,
}: {
  data: PotDetails;
  potCategories: Map<string, PotCategory>;
  lineOf: (tx: { categoryId: string | null; potCategoryId: string | null }) => string | undefined;
  /** A category to narrow to, by its spendGroupKey. */
  filter: { key: string; name: string } | null;
  onClearFilter: () => void;
  /** Leaving for the transactions page; false stops it. */
  onLeave: () => boolean;
}) {
  const { t, formatCurrency: fc, formatDate } = useI18n();
  // Already behind this dialog, narrowed to this pot. Going there again would
  // only drop the list's other filters from the URL.
  const onTransactionsPage = usePathname() === "/transactions";
  const [shown, setShown] = useState(STEP);
  const { pot, budget } = data;
  const hasLines = budget.lines.length > 0;
  const transactions = filter
    ? data.transactions.filter((tx) => tx.type !== "internal_transfer" && spendGroupKey(tx) === filter.key)
    : data.transactions;

  if (data.transactions.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{t("pots.detail.noLinked")}</p>;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {filter ? (
          <Button variant="secondary" size="sm" onClick={onClearFilter} aria-label={t("pots.tx.clearFilter", { name: filter.name })}>
            {filter.name}
            <X className="h-3.5 w-3.5" />
          </Button>
        ) : (
          <p className="min-w-0 flex-1 basis-64 text-xs text-muted-foreground">{hasLines && t("pots.tx.hint")}</p>
        )}
        <Button variant="outline" size="sm" asChild>
          <Link
            href={`/transactions?pot=${pot.id}`}
            onClick={(e) => {
              if (!onLeave() || onTransactionsPage) e.preventDefault();
            }}
          >
            {t("pots.detail.viewFullList")}
          </Link>
        </Button>
      </div>
      <ul className="divide-y rounded-lg border">
        {transactions.slice(0, shown).map((tx) => {
          const line = lineOf(tx);
          const potCategory = tx.potCategoryId ? potCategories.get(tx.potCategoryId) : undefined;
          const label =
            tx.type === "internal_transfer" ? t("pots.tx.transfer") : line ?? t("pots.budget.notOnLine");
          return (
            <li key={tx.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{tx.description}</p>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="shrink-0">{formatDate(tx.date)}</span>
                  {tx.categoryName && (
                    <>
                      <span
                        className="ml-1 h-2 w-2 shrink-0 rounded-full bg-muted-foreground/50"
                        style={tx.categoryColor ? { backgroundColor: tx.categoryColor } : undefined}
                        aria-hidden
                      />
                      <span className="truncate">
                        {tx.categoryName}
                        {potCategory && ` › ${potCategory.name}`}
                      </span>
                    </>
                  )}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <p className={cn("tabular-nums", tx.amount > 0 && "text-emerald-600 dark:text-emerald-400")}>
                  {tx.amount > 0 ? "+" : ""}
                  {fc(tx.amount)}
                </p>
                {hasLines && <p className="max-w-[9rem] truncate text-xs text-muted-foreground">{label}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {transactions.length > shown && (
        <Button variant="ghost" size="sm" className="w-full" onClick={() => setShown(shown + STEP)}>
          {t("pots.tx.showMore", { count: transactions.length - shown })}
        </Button>
      )}
    </div>
  );
}
