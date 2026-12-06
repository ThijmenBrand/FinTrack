"use client";

import { usePotsMonth } from "@/hooks/use-pots";
import { useI18n } from "@/lib/i18n/client";
import { formatFinancialMonthLabel } from "@/lib/financial-month";

/**
 * This financial month as one bar: the budget plan, then what pots dated in
 * it have promised and not yet spent — the part the plan can't see. The
 * marker is where the plan ends; everything past it is on top.
 *
 * Quiet when nothing is committed: no bar, no empty state.
 */
export function MonthRollup() {
  const { data } = usePotsMonth();
  const { t, formatCurrency: fc, formatDayMonth, intlLocale } = useI18n();
  if (!data) return null;

  const extra = data.pots.reduce((s, p) => s + p.committed, 0);
  if (extra <= 0) return null;

  const total = data.planned + extra;
  const pct = (v: number) => `${(v / total) * 100}%`;
  const label = formatFinancialMonthLabel(new Date(), data.startDay, intlLocale);

  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">{label}</h2>
        <p className="text-xl font-semibold tabular-nums">{fc(total)}</p>
      </div>

      <div className="relative">
        <div
          role="img"
          aria-label={t("pots.month.barLabel", { plan: fc(data.planned), extra: fc(extra) })}
          className="flex h-3 w-full overflow-hidden rounded-full bg-muted"
        >
          {data.planned > 0 && (
            <span className="h-full bg-muted-foreground/25" style={{ width: pct(data.planned) }} />
          )}
          {data.pots
            .filter((p) => p.committed > 0)
            .map((p) => (
              <span
                key={p.id}
                title={`${p.name} · ${fc(p.committed)}`}
                className="h-full border-l border-background bg-primary first:border-l-0"
                style={{
                  width: pct(p.committed),
                  ...(p.categoryColor ? { backgroundColor: p.categoryColor } : {}),
                }}
              />
            ))}
        </div>
        {data.planned > 0 && (
          <span
            aria-hidden
            className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={{ left: pct(data.planned) }}
          />
        )}
      </div>

      <p className="text-sm">{t("pots.month.outside", { amount: fc(extra) })}</p>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {data.planned > 0 && (
          <li className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-muted-foreground/25" />
            {t("pots.month.planned")} <span className="tabular-nums">{fc(data.planned)}</span>
          </li>
        )}
        {/* Pots with only a date are listed too: nothing promised, but still a thing this month. */}
        {data.pots.map((p) => (
          <li key={p.id} className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full bg-primary"
              style={p.categoryColor ? { backgroundColor: p.categoryColor } : undefined}
            />
            <span className="text-foreground">{p.name}</span>
            {formatDayMonth(p.targetDate)} ·{" "}
            <span className="tabular-nums">
              {p.phase === "none" ? t("pots.month.noAmount") : fc(p.committed)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
