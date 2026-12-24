"use client";

import type { ReactNode } from "react";
import { Package } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import type { PotFacts, PotSpendGroup } from "@/lib/pot-insights";

/** The few things worth knowing about a pot's spending, read off its transactions. */
export function Facts({ facts }: { facts: PotFacts }) {
  const { t, plural, formatCurrency: fc, formatDayMonth } = useI18n();
  const { biggest, busiestDay, average, received } = facts;
  const count = (n: number) => plural(n, "common.transactions.one", "common.transactions.other");
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:flex sm:justify-between">
      <Fact label={t("pots.facts.biggest")} value={fc(biggest.amount)} detail={biggest.description} />
      <Fact
        label={t("pots.facts.busiest")}
        value={fc(busiestDay.amount)}
        detail={`${formatDayMonth(busiestDay.date)}, ${count(busiestDay.count)}`}
      />
      <Fact
        label={t("pots.facts.average")}
        value={fc(average.amount)}
        detail={
          average.from === average.to
            ? formatDayMonth(average.from)
            : t("pots.facts.range", { from: formatDayMonth(average.from), to: formatDayMonth(average.to) })
        }
      />
      {received && (
        <Fact label={t("pots.facts.received")} value={`+${fc(received.amount)}`} detail={count(received.count)} />
      )}
    </dl>
  );
}

function Fact({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="min-w-0 sm:max-w-52">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-semibold tabular-nums">{value}</dd>
      <dd className="truncate text-xs text-muted-foreground" title={detail}>
        {detail}
      </dd>
    </div>
  );
}

/**
 * Every category the pot's money went to, adding up to the spend above it.
 * Each one opens its transactions, and one no budget line collects can be made
 * a line from here.
 */
export function WhereItWent({
  groups,
  nameOf,
  colorOf,
  lineOf,
  hasLines,
  onSelect,
  onAddAsLine,
}: {
  groups: PotSpendGroup[];
  nameOf: (group: PotSpendGroup) => string;
  colorOf: (group: PotSpendGroup) => string | null;
  lineOf: (group: PotSpendGroup) => string | undefined;
  hasLines: boolean;
  onSelect: (key: string) => void;
  onAddAsLine: (group: PotSpendGroup & { categoryId: string }) => void;
}) {
  const { t, plural, formatCurrency: fc, formatNumber } = useI18n();
  // Shares of what went out: against the net, a refund in one category would
  // push the others past 100%.
  const gross = groups.reduce((s, g) => s + Math.max(0, g.spent), 0);
  return (
    <Section title={t("pots.where.title")}>
      <ul className="divide-y rounded-lg border">
        {groups.map((g) => {
          const { categoryId } = g;
          const line = lineOf(g);
          const color = colorOf(g);
          const name = nameOf(g);
          return (
            <li key={g.key} className="relative flex items-start gap-2.5 px-3 py-2.5 hover:bg-muted/40">
              {g.potCategoryId ? (
                <Package
                  className="mt-1 h-3 w-3 shrink-0 text-muted-foreground"
                  style={color ? { color } : undefined}
                  aria-hidden
                />
              ) : (
                <span
                  className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-muted-foreground/50"
                  style={color ? { backgroundColor: color } : undefined}
                  aria-hidden
                />
              )}
              <div className="min-w-0 flex-1">
                {/* Stretched over the row, so all of it opens the transactions. */}
                <button
                  type="button"
                  onClick={() => onSelect(g.key)}
                  title={t("pots.where.show", { name })}
                  className="block max-w-full truncate text-left text-sm font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
                >
                  {name}
                </button>
                <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  <span>{plural(g.count, "common.transactions.one", "common.transactions.other")}</span>
                  {line
                    ? // A line named after its category says nothing twice.
                      line !== name && <span className="truncate">{t("pots.where.onLine", { line })}</span>
                    : hasLines && <span>{t("pots.budget.notOnLine")}</span>}
                  {!line && categoryId && g.spent > 0 && (
                    <button
                      type="button"
                      onClick={() => onAddAsLine({ ...g, categoryId })}
                      className="relative font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {t("pots.budget.addAsLine")}
                    </button>
                  )}
                </p>
              </div>
              <p className="shrink-0 text-right text-sm tabular-nums">
                {g.spent < 0 ? `+${fc(-g.spent)}` : fc(g.spent)}
                {g.spent > 0 && (
                  <span className="block text-xs text-muted-foreground">
                    {formatNumber(g.spent / gross, { style: "percent", maximumFractionDigits: 0 })}
                  </span>
                )}
              </p>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 space-y-2">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
