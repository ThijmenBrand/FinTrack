"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { usePotsMonth } from "@/hooks/use-pots";
import { useI18n } from "@/lib/i18n/client";
import { formatFinancialMonthLabel } from "@/lib/financial-month";
import { cn } from "@/lib/utils";
import type { PotMonthCommitment, PotsMonth } from "@/types/api";

const monthTotal = (m: PotsMonth) => m.pots.reduce((s, p) => s + p.committed, 0);
const local = (iso: string) => new Date(`${iso}T00:00:00`);

/**
 * What pots still ask for, month by month. The strip compares the coming
 * months at a glance; the selected month breaks down per pot, every row adding
 * up to the headline. The budget plan stays out of the bar (it's a different
 * kind of money) and is named once, as the context the pots come on top of.
 *
 * Quiet when no pot is dated in the window: no section at all.
 */
export function MonthRollup({ onOpenPot }: { onOpenPot?: (id: string) => void }) {
  const { data } = usePotsMonth();
  const { t, formatCurrency: fc, intlLocale } = useI18n();
  const [picked, setPicked] = useState<number | null>(null);
  if (!data || !data.months.some((m) => m.pots.length > 0)) return null;

  // Opens on this month, or the first one with something in it.
  const selected = picked ?? Math.max(0, data.months.findIndex((m) => m.pots.length > 0));
  const month = data.months[selected];
  const total = monthTotal(month);
  const max = Math.max(...data.months.map(monthTotal), 1);
  const longLabel = (m: PotsMonth) => formatFinancialMonthLabel(local(m.to), data.startDay, intlLocale);
  // The strip names a month by where it ends: a 25th–24th month is mostly
  // the later calendar month.
  const shortLabel = (m: PotsMonth) =>
    local(m.to).toLocaleDateString(intlLocale, { month: "short" });

  return (
    <section aria-labelledby="pot-months-title" className="space-y-4">
      <h2 id="pot-months-title" className="text-base font-semibold">
        {t("pots.month.title")}
      </h2>

      <div
        role="radiogroup"
        aria-label={t("pots.month.monthsLabel")}
        className="-mx-1 grid auto-cols-[minmax(4.5rem,1fr)] grid-flow-col gap-1 overflow-x-auto px-1 pb-1"
      >
        {data.months.map((m, i) => {
          const sum = monthTotal(m);
          const checked = i === selected;
          return (
            <button
              key={m.from}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={`${longLabel(m)}: ${sum > 0 ? fc(sum) : t("pots.month.nothingShort")}`}
              onClick={() => setPicked(i)}
              className={cn(
                "flex flex-col gap-1.5 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                checked ? "border-primary/50 bg-primary/5" : "border-transparent hover:bg-muted/60",
              )}
            >
              <span className={cn("text-xs", checked ? "font-medium text-foreground" : "text-muted-foreground")}>
                {shortLabel(m)}
              </span>
              <span className={cn("text-sm font-semibold tabular-nums", sum === 0 && "text-muted-foreground/60")}>
                {sum > 0 ? fc(sum, "EUR", 0) : "—"}
              </span>
              {/* Scaled to the biggest month, so the strip reads as a chart. */}
              <span className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
                <span
                  className={cn("block h-full rounded-full", checked ? "bg-primary" : "bg-muted-foreground/40")}
                  style={{ width: `${(sum / max) * 100}%` }}
                />
              </span>
            </button>
          );
        })}
      </div>

      <div className="rounded-xl border bg-card p-5 shadow-sm max-sm:p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-2xl font-bold tabular-nums tracking-tight">{fc(total)}</p>
          <p className="text-sm text-muted-foreground">{longLabel(month)}</p>
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {t("pots.month.leftToSpend", { month: longLabel(month) })}
        </p>
        {data.planned > 0 && total > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {t("pots.month.withPlan", { plan: fc(data.planned), total: fc(data.planned + total) })}
          </p>
        )}

        {month.pots.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            {t("pots.month.nothing", { month: longLabel(month) })}
          </p>
        ) : (
          <>
            {total > 0 && (
              // The list below is the legend and the accessible version.
              <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
                {month.pots
                  .filter((p) => p.committed > 0)
                  .map((p) => (
                    <span
                      key={p.id}
                      className="h-full border-l-2 border-card bg-primary first:border-l-0"
                      style={{
                        width: `${(p.committed / total) * 100}%`,
                        ...(p.categoryColor ? { backgroundColor: p.categoryColor } : {}),
                      }}
                    />
                  ))}
              </div>
            )}
            <ul className="mt-3 divide-y">
              {month.pots.map((p) => (
                <li key={p.id}>
                  <PotRow pot={p} total={total} onOpen={onOpenPot} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

function PotRow({
  pot,
  total,
  onOpen,
}: {
  pot: PotMonthCommitment;
  total: number;
  onOpen?: (id: string) => void;
}) {
  const { t, formatCurrency: fc, formatDayMonth } = useI18n();
  // What the pot has done so far, in the terms its phase cares about.
  const progress =
    pot.total == null
      ? t("pots.month.noAmount")
      : pot.committed === 0
        ? t("pots.month.done")
        : pot.phase === "saving"
          ? t("pots.month.savedOf", { saved: fc(pot.funded), total: fc(pot.total) })
          : t("pots.month.spentOf", { spent: fc(pot.spent), total: fc(pot.total) });
  const share = total > 0 ? Math.round((pot.committed / total) * 100) : 0;

  const body = (
    <>
      <span
        aria-hidden
        className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-primary"
        style={pot.categoryColor ? { backgroundColor: pot.categoryColor } : undefined}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{pot.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {formatDayMonth(pot.targetDate)} · {progress}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className={cn("block text-sm font-semibold tabular-nums", pot.committed === 0 && "text-muted-foreground")}>
          {pot.total == null ? "—" : fc(pot.committed)}
        </span>
        {share > 0 && (
          <span className="block text-xs text-muted-foreground tabular-nums">
            {t("pots.month.share", { pct: share })}
          </span>
        )}
      </span>
      {onOpen && (
        <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" aria-hidden />
      )}
    </>
  );

  return onOpen ? (
    <button
      type="button"
      onClick={() => onOpen(pot.id)}
      className="group -mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded-md px-2 py-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {body}
    </button>
  ) : (
    <div className="flex items-start gap-3 py-2.5">{body}</div>
  );
}
