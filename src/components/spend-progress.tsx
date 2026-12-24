"use client";

import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/client";
import { TONE } from "@/app/(app)/budgets/_components/budget-row";
import { MONEY_EPSILON } from "@/lib/validation";
import type { PotSpendStatus } from "@/types/api";

interface SpendProgressProps {
  spent: number;
  total: number;
  status: PotSpendStatus;
  categoryColor: string | null;
  meta?: ReactNode;
}

/**
 * Spent-of-budget header, left/over badge and bar — the spending counterpart
 * of SpikeProgress, shared by the pot card and the dashboard.
 */
export function SpendProgress({ spent, total, status, categoryColor, meta }: SpendProgressProps) {
  const { t, formatCurrency: fc } = useI18n();
  const pct = total > 0 ? Math.min(100, (spent / total) * 100) : spent > 0 ? 100 : 0;
  const over = spent - total > MONEY_EPSILON;

  return (
    <div className="space-y-2">
      <div className="flex items-end justify-between gap-2">
        <p className="text-lg font-bold tabular-nums leading-none">
          {fc(spent)} <span className="text-xs font-normal text-muted-foreground">/ {fc(total)}</span>
        </p>
        <Badge
          variant="outline"
          className={cn("px-1.5 py-0 text-[10px] font-normal", status === "ok" ? "text-muted-foreground" : TONE[status].badge)}
        >
          {over
            ? t("pots.spend.over", { amount: fc(spent - total) })
            : t("pots.spend.left", { amount: fc(total - spent) })}
        </Badge>
      </div>
      <div
        className="h-1.5 bg-muted rounded-full overflow-hidden"
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t("pots.spend.aria", { spent: fc(spent), total: fc(total) })}
      >
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${pct}%`,
            backgroundColor: status === "ok" ? categoryColor || "var(--color-primary)" : TONE[status].bar,
          }}
        />
      </div>
      {meta}
    </div>
  );
}
