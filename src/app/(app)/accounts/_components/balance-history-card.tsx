"use client";

import { useState } from "react";
import { Maximize2, TrendingDown, TrendingUp } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { PotSaldoGraph, type GraphLine } from "@/components/pot-saldo-graph";
import { useAccountBalanceSeries, type AccountBalanceSeries } from "@/hooks/use-accounts";
import { accountLineColor } from "@/lib/account-colors";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/translate";
import { cn } from "@/lib/utils";

const RANGES: { value: string; labelKey: MessageKey; srKey: MessageKey }[] = [
  { value: "1", labelKey: "accountBalance.rangeShort1", srKey: "accountBalance.range1" },
  { value: "3", labelKey: "accountBalance.rangeShort3", srKey: "accountBalance.range3" },
  { value: "6", labelKey: "accountBalance.rangeShort6", srKey: "accountBalance.range6" },
  { value: "12", labelKey: "accountBalance.rangeShort12", srKey: "accountBalance.range12" },
  { value: "24", labelKey: "accountBalance.rangeShort24", srKey: "accountBalance.range24" },
];

const TOTAL_ID = "__total";
const TOTAL_COLOR = "var(--color-foreground, #0f172a)";

/**
 * Balance per account over time, the same lines the dashboard card draws (same
 * query, same colors). Compact on the page; the expand button opens the same
 * chart large with a range switch and a total line. Which lines are on is
 * shared between the two, so the modal opens on what you were looking at.
 */
export function BalanceHistoryCard() {
  const { t } = useI18n();
  const [hidden, setHidden] = useState<Set<string>>(() => new Set([TOTAL_ID]));
  const [expanded, setExpanded] = useState(false);
  const { data: series, isLoading } = useAccountBalanceSeries(6);

  const toggle = (id: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (isLoading) {
    return (
      <div className="rounded-xl border bg-card p-5 shadow-sm">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="mt-4 h-[160px] w-full" />
      </div>
    );
  }
  // Investment accounts never get a line (see getAccountBalanceSeries), so a
  // user with only those has nothing to chart.
  if (!series || series.length === 0) return null;

  return (
    <section
      aria-labelledby="balance-history-title"
      className="rounded-xl border bg-card text-card-foreground shadow-sm"
    >
      <div className="flex items-start justify-between gap-3 px-5 pt-4">
        <div className="min-w-0">
          <h2 id="balance-history-title" className="text-base font-semibold leading-tight">
            {t("accounts.history.title")}
          </h2>
          <ChangeLine series={series} hidden={hidden} rangeKey="accountBalance.range6" />
        </div>
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label={t("accounts.history.expand")}
          title={t("accounts.history.expand")}
          className="-mr-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      </div>

      <div className="px-3 pt-2">
        <Chart series={series} hidden={hidden} height={160} />
      </div>

      <Legend
        series={series}
        hidden={hidden}
        onToggle={toggle}
        className="border-t px-5 py-3"
      />

      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="sm:max-w-5xl">
          {expanded && <ExpandedBody hidden={hidden} onToggle={toggle} />}
        </DialogContent>
      </Dialog>
    </section>
  );
}

function ExpandedBody({
  hidden,
  onToggle,
}: {
  hidden: Set<string>;
  onToggle: (id: string) => void;
}) {
  const { t } = useI18n();
  const [months, setMonths] = useState("6");
  const { data: series = [], isFetching } = useAccountBalanceSeries(Number(months));
  const range = RANGES.find((r) => r.value === months) ?? RANGES[2];

  return (
    <>
      <DialogHeader className="pr-8">
        <DialogTitle>{t("accounts.history.title")}</DialogTitle>
        <DialogDescription asChild>
          <div>
            <ChangeLine series={series} hidden={hidden} rangeKey={range.srKey} />
          </div>
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Legend series={series} hidden={hidden} onToggle={onToggle} withTotal />
        <Segmented
          name="accounts-history-range"
          legend={t("accountBalance.timeRange")}
          value={months}
          onChange={setMonths}
          options={RANGES.map((r) => ({
            value: r.value,
            label: t(r.labelKey),
            srLabel: t(r.srKey),
          }))}
        />
      </div>

      {/* Dimmed rather than swapped for a skeleton while a new range loads:
          the old lines stay as a reference until the new ones land. */}
      <div className={cn("transition-opacity", isFetching && "opacity-60")}>
        <div className="hidden sm:block">
          <Chart series={series} hidden={hidden} height={400} />
        </div>
        <div className="sm:hidden">
          <Chart series={series} hidden={hidden} height={260} />
        </div>
      </div>
    </>
  );
}

function totalPoints(series: AccountBalanceSeries[], hidden: Set<string>) {
  const visible = series.filter((s) => !hidden.has(s.id));
  if (visible.length === 0) return [];
  // Every series walks the same dates (same from/to/step), so index i is the
  // same day across all of them.
  return visible[0].points.map((p, i) => ({
    date: p.date,
    value: visible.reduce((sum, s) => sum + (s.points[i]?.value ?? 0), 0),
  }));
}

function Chart({
  series,
  hidden,
  height,
}: {
  series: AccountBalanceSeries[];
  hidden: Set<string>;
  height: number;
}) {
  const { t } = useI18n();
  const lines: GraphLine[] = series.flatMap((s, i) =>
    hidden.has(s.id)
      ? []
      : [{ points: s.points, label: s.name, color: accountLineColor(i) }],
  );
  const anyAccount = lines.length > 0;
  // First line drives the hover readout, so the total goes first when shown.
  if (!hidden.has(TOTAL_ID) && anyAccount) {
    lines.unshift({
      points: totalPoints(series, hidden),
      label: t("accounts.history.total"),
      color: TOTAL_COLOR,
      dashed: true,
    });
  }
  return (
    <PotSaldoGraph
      lines={lines}
      showPoints={false}
      height={height}
      ariaLabel={t("accounts.history.chartAria")}
      emptyMessage={
        series.length > 0 && !anyAccount
          ? t("accounts.history.allHidden")
          : t("dashboard.accounts.noHistory")
      }
    />
  );
}

/** What the visible accounts did together over the range: one number that
 *  reconciles with the lines drawn, not with accounts you switched off. */
function ChangeLine({
  series,
  hidden,
  rangeKey,
}: {
  series: AccountBalanceSeries[];
  hidden: Set<string>;
  rangeKey: MessageKey;
}) {
  const { t, formatCurrency } = useI18n();
  const total = totalPoints(series, hidden);
  // To the cent: summed floats leave dust that would print as "+€0.00".
  const change =
    total.length > 1 ? Math.round((total[total.length - 1].value - total[0].value) * 100) / 100 : 0;
  const Trend = change >= 0 ? TrendingUp : TrendingDown;
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      <span>{t(rangeKey)}</span>
      {change !== 0 && (
        <>
          <span aria-hidden>·</span>
          <span
            className={cn(
              "inline-flex items-center gap-1 font-medium tabular-nums",
              change >= 0
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-red-500 dark:text-red-400",
            )}
          >
            <Trend className="h-3.5 w-3.5 shrink-0" aria-hidden />
            {change >= 0 ? "+" : ""}
            {formatCurrency(change)}
          </span>
        </>
      )}
    </p>
  );
}

/** Doubles as the legend and the line switches: a dot per account in its line
 *  color, dimmed when off. */
function Legend({
  series,
  hidden,
  onToggle,
  withTotal = false,
  className,
}: {
  series: AccountBalanceSeries[];
  hidden: Set<string>;
  onToggle: (id: string) => void;
  withTotal?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const items = [
    ...(withTotal
      ? [{ id: TOTAL_ID, name: t("accounts.history.total"), color: TOTAL_COLOR, dashed: true }]
      : []),
    ...series.map((s, i) => ({ id: s.id, name: s.name, color: accountLineColor(i), dashed: false })),
  ];
  return (
    <div
      role="group"
      aria-label={t("accounts.history.legend")}
      className={cn("flex flex-wrap gap-1.5", className)}
    >
      {items.map((item) => {
        const on = !hidden.has(item.id);
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(item.id)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              on
                ? "bg-background text-foreground hover:bg-muted"
                : "border-dashed text-muted-foreground hover:text-foreground",
            )}
          >
            {item.dashed ? (
              <span
                aria-hidden
                className={cn("w-3 border-t-2 border-dashed", !on && "opacity-30")}
                style={{ borderColor: item.color }}
              />
            ) : (
              <span
                aria-hidden
                className={cn("h-2 w-2 rounded-full", !on && "opacity-30")}
                style={{ background: item.color }}
              />
            )}
            {item.name}
          </button>
        );
      })}
    </div>
  );
}
