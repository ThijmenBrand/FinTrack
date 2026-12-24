"use client";

import { Badge } from "@/components/ui/badge";
import { TONE } from "@/app/(app)/budgets/_components/budget-row";
import { useI18n } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { MONEY_EPSILON } from "@/lib/validation";
import type { PotSpendGroup } from "@/lib/pot-insights";
import type { PotBudgetView } from "@/types/api";

/** What was spent against the total, and whether that is over or under. */
export function SpendFigure({ budget }: { budget: PotBudgetView & { total: number } }) {
  const { t, formatCurrency: fc } = useI18n();
  const { spent, total, status } = budget;
  const over = spent - total > MONEY_EPSILON;
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <p className="text-3xl font-bold leading-none tabular-nums">
        {fc(spent)} <span className="text-lg font-normal text-muted-foreground">/ {fc(total)}</span>
      </p>
      <Badge
        variant="outline"
        className={cn("px-2 py-0.5 text-xs font-medium", status === "ok" ? "text-muted-foreground" : TONE[status].badge)}
      >
        {over ? t("pots.spend.over", { amount: fc(spent - total) }) : t("pots.spend.left", { amount: fc(total - spent) })}
      </Badge>
    </div>
  );
}

/**
 * The spending as one bar made of its categories. With a budget, the bar's
 * full width is whichever is larger, so an overspend shows as the part past
 * the budget's mark instead of a bar that is simply full.
 */
export function SpendBar({
  groups,
  spent,
  total,
  nameOf,
  colorOf,
}: {
  groups: PotSpendGroup[];
  spent: number;
  total: number | null;
  nameOf: (group: PotSpendGroup) => string;
  colorOf: (group: PotSpendGroup) => string | null;
}) {
  const { t, formatCurrency: fc } = useI18n();
  const positive = groups.filter((g) => g.spent > 0);
  const gross = positive.reduce((s, g) => s + g.spent, 0);
  const full = Math.max(spent, total ?? 0);
  // A category that is net refunds has no width of its own; it shortens the
  // others, so the bar still ends at the figure above it.
  const width = (g: PotSpendGroup) => (full > 0 && gross > 0 ? (g.spent / gross) * (spent / full) * 100 : 0);
  const over = total != null && spent - total > MONEY_EPSILON;
  const mark = over ? (total / full) * 100 : null;

  return (
    <div
      className="relative pb-1.5"
      role="img"
      aria-label={
        total != null
          ? t("pots.spend.aria", { spent: fc(spent), total: fc(total) })
          : t("pots.where.barAria", { spent: fc(spent) })
      }
    >
      <div className="flex h-3 overflow-hidden rounded-full bg-muted">
        {positive.map((g) => (
          <div
            key={g.key}
            // The gap is a border of the sheet's own colour, inside the width,
            // so many small categories can't push the bar past its end.
            className="h-full border-r-2 border-popover-solid bg-muted-foreground/50 bg-clip-padding last:border-r-0"
            style={{ width: `${width(g)}%`, backgroundColor: colorOf(g) ?? undefined }}
            title={`${nameOf(g)}: ${fc(g.spent)}`}
          />
        ))}
      </div>
      {mark != null && (
        <>
          <div
            className="absolute -top-1 h-5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={{ left: `${mark}%` }}
            title={t("pots.budget.totalPlanned", { amount: fc(total!) })}
          />
          <div className="absolute bottom-0 right-0 h-0.5 rounded-full bg-destructive" style={{ left: `${mark}%` }} />
        </>
      )}
    </div>
  );
}
