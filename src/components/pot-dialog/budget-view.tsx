"use client";

import { Package, Pencil, Plus, TriangleAlert, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn, toIsoDate } from "@/lib/utils";
import { TONE } from "@/app/(app)/budgets/_components/budget-row";
import { linesWithoutCategory } from "@/lib/pot-insights";
import type { PotBudgetView, PotCategory, PotLineView } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import type { CategoryInfo } from "./category-chips";
import { Section } from "./overview";

interface BudgetViewProps {
  budget: PotBudgetView;
  targetDate: string | null;
  categories: Map<string, CategoryInfo>;
  potCategories: Map<string, PotCategory>;
  categoryColor: string | null;
  onEdit: () => void;
}

/** The pot's budget as it stands: each line's spend against its plan, then what is on none of them. */
export function BudgetView({
  budget,
  targetDate,
  categories,
  potCategories,
  categoryColor,
  onEdit,
}: BudgetViewProps) {
  const { t, plural, formatCurrency: fc, formatDate } = useI18n();
  const unreachable = linesWithoutCategory(budget.lines);
  // Signed, unlike `unplanned.spent`: a net refund counts in the figure up top too.
  const offLines = Math.round(budget.unplanned.groups.reduce((s, g) => s + g.spent, 0) * 100) / 100;

  if (budget.total == null) {
    return (
      <Section title={t("pots.dialog.budget")}>
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-6 py-8 text-center">
          <Wallet className="h-8 w-8 text-muted-foreground/40" />
          <p className="font-medium">{t("pots.budget.emptyTitle")}</p>
          <p className="max-w-sm text-sm text-muted-foreground">{t("pots.budget.emptyBody")}</p>
          <Button className="mt-2" onClick={onEdit}>
            <Plus className="h-4 w-4" />
            {t("pots.budget.set")}
          </Button>
        </div>
      </Section>
    );
  }

  return (
    <Section
      title={t("pots.dialog.budget")}
      action={
        <Button size="sm" variant="outline" onClick={onEdit} className="shrink-0">
          <Pencil className="h-3.5 w-3.5" />
          {t("pots.budget.edit")}
        </Button>
      }
    >
      {targetDate && (
        <p className="text-xs text-muted-foreground">
          {t(
            targetDate <= toIsoDate(new Date())
              ? "pots.budget.spendingSince"
              : // Lines make it a plan you spend down (potPhase): the date only says when.
                budget.lines.length > 0
                ? "pots.budget.happensOn"
                : "pots.budget.savingBy",
            { date: formatDate(targetDate) },
          )}
        </p>
      )}

      {unreachable > 0 && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm">
          <TriangleAlert className={cn("mt-0.5 h-4 w-4 shrink-0", TONE.warning.text)} aria-hidden />
          <div>
            <p>{plural(unreachable, "pots.budget.unreachable.one", "pots.budget.unreachable.other")}</p>
            <Button variant="link" className="h-auto p-0" onClick={onEdit}>
              {t("pots.budget.chooseCategories")}
            </Button>
          </div>
        </div>
      )}

      {budget.lines.length === 0 ? (
        <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          <p>{t("pots.budget.noLines", { amount: fc(budget.total) })}</p>
          <Button variant="link" className="h-auto p-0" onClick={onEdit}>
            {t("pots.budget.planLines")}
          </Button>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border">
          {budget.lines.map((line) => (
            <li key={line.id}>
              <LineRow line={line} categories={categories} potCategories={potCategories} color={categoryColor} />
              {line.children.length > 0 && (
                <ul className="mb-2 ml-4 space-y-0 border-l pl-1 sm:ml-5">
                  {line.children.map((child) => (
                    <li key={child.id}>
                      <LineRow
                        line={child}
                        categories={categories}
                        potCategories={potCategories}
                        color={categoryColor}
                        sub
                      />
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
          {/* What the lines miss, so the list adds up to the figure up top. */}
          {offLines !== 0 && (
            <li className="flex items-baseline justify-between gap-3 px-3 py-2.5 text-sm">
              <span className="text-muted-foreground">{t("pots.budget.notOnLine")}</span>
              <span className="tabular-nums">{offLines < 0 ? `+${fc(-offLines)}` : fc(offLines)}</span>
            </li>
          )}
        </ul>
      )}
    </Section>
  );
}

function LineRow({
  line,
  categories,
  potCategories,
  color,
  sub = false,
}: {
  line: PotLineView;
  categories: Map<string, CategoryInfo>;
  potCategories: Map<string, PotCategory>;
  color: string | null;
  sub?: boolean;
}) {
  const { t, formatCurrency: fc } = useI18n();
  const globalNames = line.categoryIds.map((id) => categories.get(id)?.name).filter(Boolean);
  const potNames = line.potCategoryIds.map((id) => potCategories.get(id)?.name).filter(Boolean);
  const names = [...globalNames, ...potNames];
  const over = line.status === "exceeded";
  return (
    <div className={cn("space-y-1.5", sub ? "px-3 py-2" : "px-3 py-2.5")}>
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0">
          <p className={cn("truncate", sub ? "text-[13px]" : "text-sm font-medium")}>{line.name}</p>
          {/* A parent without categories of its own is just its sub-lines,
              listed right under it — nothing to warn about. */}
          {(names.length > 0 || line.children.length === 0) && (
            <p className="truncate text-xs text-muted-foreground">
              {names.length === 0 && t("pots.budget.noCategories")}
              {globalNames.join(", ")}
              {potNames.map((name, i) => (
                <span key={i}>
                  {(globalNames.length > 0 || i > 0) && ", "}
                  {/* The pot's own category: marked, so it never reads as one
                      of the categories used everywhere else. */}
                  <Package className="mr-0.5 inline h-3 w-3 -translate-y-px align-middle" aria-hidden />
                  {name}
                </span>
              ))}
            </p>
          )}
        </div>
        <p className="shrink-0 text-right text-sm tabular-nums">
          <span className={line.status === "ok" ? undefined : TONE[line.status].text}>{fc(line.spent)}</span>
          <span className="text-muted-foreground"> / {fc(line.planned)}</span>
          <span className={cn("block text-[11px]", over ? TONE.exceeded.text : "text-muted-foreground")}>
            {over
              ? t("pots.spend.over", { amount: fc(line.spent - line.planned) })
              : t("pots.spend.left", { amount: fc(line.remaining) })}
          </span>
        </p>
      </div>
      <div className={cn("overflow-hidden rounded-full bg-muted", sub ? "h-1" : "h-1.5")}>
        <div
          className="h-full rounded-full transition-all duration-500"
          style={{
            width: `${Math.min(100, line.pct)}%`,
            backgroundColor: line.status === "ok" ? color || "var(--color-primary)" : TONE[line.status].bar,
          }}
        />
      </div>
    </div>
  );
}
