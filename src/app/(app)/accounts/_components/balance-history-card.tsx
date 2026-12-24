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
import {
  useAccountBalanceForecast,
  useAccountBalanceSeries,
  type AccountBalanceSeries,
} from "@/hooks/use-accounts";
import { accountLineColor } from "@/lib/account-colors";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/translate";
import { cn } from "@/lib/utils";
import type { AccountBalanceForecast } from "@/types/api";

const RANGES: { value: string; labelKey: MessageKey; srKey: MessageKey }[] = [
  { value: "1", labelKey: "accountBalance.rangeShort1", srKey: "accountBalance.range1" },
  { value: "3", labelKey: "accountBalance.rangeShort3", srKey: "accountBalance.range3" },
  { value: "6", labelKey: "accountBalance.rangeShort6", srKey: "accountBalance.range6" },
  { value: "12", labelKey: "accountBalance.rangeShort12", srKey: "accountBalance.range12" },
  { value: "24", labelKey: "accountBalance.rangeShort24", srKey: "accountBalance.range24" },
];

const AHEAD: { value: string; labelKey: MessageKey; srKey: MessageKey }[] = [
  { value: "0", labelKey: "accounts.forecast.off", srKey: "accounts.forecast.off" },
  { value: "3", labelKey: "accountBalance.rangeShort3", srKey: "accounts.forecast.ahead3" },
  { value: "6", labelKey: "accountBalance.rangeShort6", srKey: "accounts.forecast.ahead6" },
  { value: "12", labelKey: "accountBalance.rangeShort12", srKey: "accounts.forecast.ahead12" },
];
const NO_FORECAST: AccountBalanceForecast[] = [];

const TOTAL_ID = "__total";
const TOTAL_COLOR = "var(--color-foreground, #0f172a)";

/**
 * Balance per account over time, the same lines the dashboard card draws (same
 * query, same colors), carried on dotted into the months ahead. Compact on the page; the expand button opens the same
 * chart large with a range switch and a total line. Which lines are on is
 * shared between the two, so the modal opens on what you were looking at.
 */
export function BalanceHistoryCard() {
  const { t } = useI18n();
  const [hidden, setHidden] = useState<Set<string>>(() => new Set([TOTAL_ID]));
  const [expanded, setExpanded] = useState(false);
  const { data: series, isLoading } = useAccountBalanceSeries(6);
  const { data: forecast = NO_FORECAST } = useAccountBalanceForecast(3);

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
        <Chart series={series} forecast={forecast} hidden={hidden} height={160} />
      </div>

      <Legend
        series={series}
        hidden={hidden}
        onToggle={toggle}
        className="border-t px-5 py-3"
      />
      <Outlook
        series={series}
        forecast={forecast}
        hidden={hidden}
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
  const [ahead, setAhead] = useState("3");
  const showsForecast = ahead !== "0";
  const { data, isFetching: isForecasting } = useAccountBalanceForecast(
    Number(ahead),
    showsForecast,
  );
  const forecast = (showsForecast && data) || NO_FORECAST;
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
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <RangePicker
            name="accounts-history-range"
            label={t("accounts.forecast.back")}
            value={months}
            onChange={setMonths}
            ranges={RANGES}
          />
          <RangePicker
            name="accounts-forecast-range"
            label={t("accounts.forecast.ahead")}
            value={ahead}
            onChange={setAhead}
            ranges={AHEAD}
          />
        </div>
      </div>

      {/* Dimmed rather than swapped for a skeleton while a new range loads:
          the old lines stay as a reference until the new ones land. */}
      <div className={cn("transition-opacity", (isFetching || isForecasting) && "opacity-60")}>
        <div className="hidden sm:block">
          <Chart series={series} forecast={forecast} hidden={hidden} height={400} />
        </div>
        <div className="sm:hidden">
          <Chart series={series} forecast={forecast} hidden={hidden} height={260} />
        </div>
      </div>
      <Outlook series={series} forecast={forecast} hidden={hidden} />
    </>
  );
}

function RangePicker({
  name,
  label,
  value,
  onChange,
  ranges,
}: {
  name: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  ranges: typeof RANGES;
}) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden className="text-xs text-muted-foreground">
        {label}
      </span>
      <Segmented
        name={name}
        legend={label}
        value={value}
        onChange={onChange}
        options={ranges.map((r) => ({
          value: r.value,
          label: t(r.labelKey),
          srLabel: t(r.srKey),
        }))}
      />
    </div>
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

/** The visible accounts' forecasts added up. Every one covers the same days. */
function totalForecast(forecast: AccountBalanceForecast[], hidden: Set<string>) {
  const visible = forecast.filter((f) => !hidden.has(f.id));
  return (visible[0]?.points ?? []).map((p, i) => ({
    date: p.date,
    value: visible.reduce((sum, f) => sum + (f.points[i]?.value ?? 0), 0),
    // Accounts don't all disappoint at once, so their margins add as squares.
    margin: Math.round(Math.hypot(...visible.map((f) => f.points[i]?.margin ?? 0))),
  }));
}

function Chart({
  series,
  forecast,
  hidden,
  height,
}: {
  series: AccountBalanceSeries[];
  forecast: AccountBalanceForecast[];
  hidden: Set<string>;
  height: number;
}) {
  const { t } = useI18n();
  const lines: GraphLine[] = series.flatMap((s, i) =>
    hidden.has(s.id)
      ? []
      : [
          {
            points: s.points,
            // Its first point is today, which the history already ends on.
            forecast: forecast.find((f) => f.id === s.id)?.points.slice(1),
            label: s.name,
            color: accountLineColor(i),
          },
        ],
  );
  const anyAccount = lines.length > 0;
  // First line drives the hover readout, so the total goes first when shown.
  if (!hidden.has(TOTAL_ID) && anyAccount) {
    lines.unshift({
      points: totalPoints(series, hidden),
      forecast: totalForecast(forecast, hidden).slice(1),
      label: t("accounts.history.total"),
      color: TOTAL_COLOR,
      dashed: true,
    });
  }
  return (
    <PotSaldoGraph
      lines={lines}
      showPoints={false}
      today={forecast[0]?.points[0]?.date}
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

/** What the dotted lines say, per visible account: its lowest day ahead, and
 *  how much of the fall is an estimate rather than something planned. */
function Outlook({
  series,
  forecast,
  hidden,
  className,
}: {
  series: AccountBalanceSeries[];
  forecast: AccountBalanceForecast[];
  hidden: Set<string>;
  className?: string;
}) {
  const { t, formatCurrency, formatDayMonth, intlLocale } = useI18n();
  const monthName = (month: string) =>
    new Intl.DateTimeFormat(intlLocale, { month: "long" }).format(new Date(`${month}-01T00:00:00`));
  const rows = series.flatMap((s, i) => {
    const f = hidden.has(s.id) ? undefined : forecast.find((x) => x.id === s.id);
    return f?.lowest ? [{ ...f, lowest: f.lowest, name: s.name, color: accountLineColor(i) }] : [];
  });
  if (rows.length === 0) return null;

  return (
    <div className={cn("space-y-2 text-xs", className)}>
      <ul className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.id} className="flex items-start justify-between gap-3">
            <span className="flex min-w-0 items-start gap-1.5">
              <span
                aria-hidden
                className="mt-1 h-2 w-2 shrink-0 rounded-full"
                style={{ background: r.color }}
              />
              <span className="min-w-0">
                <span className="font-medium">{r.name}</span>
                <span className="block text-muted-foreground">
                  {r.weeklySpend === null
                    ? t("accounts.forecast.noHistory")
                    : r.weeklySpend < 0.5
                      ? t("accounts.forecast.noEveryday")
                      : t("accounts.forecast.everyday", {
                          amount: formatCurrency(r.weeklySpend, r.currency, 0),
                        })}
                  {!r.hasIncoming && (r.weeklySpend ?? 0) >= 0.5 && (
                    <span className="text-amber-600 dark:text-amber-400">
                      {" · "}
                      {t("accounts.forecast.noIncoming")}
                    </span>
                  )}
                </span>
                {r.notable.length > 0 && (
                  <span className="block text-muted-foreground">
                    {[...r.notable]
                      .sort((a, b) => Math.abs(b.extra) - Math.abs(a.extra))
                      .slice(0, 3)
                      .sort((a, b) => a.month.localeCompare(b.month))
                      .map((n) => {
                        const values = {
                          month: monthName(n.month),
                          amount: formatCurrency(Math.abs(n.extra), r.currency, 0),
                        };
                        const text = t(
                          n.extra > 0 ? "accounts.forecast.dearer" : "accounts.forecast.cheaper",
                          values,
                        );
                        return n.category ? `${text} (${n.category})` : text;
                      })
                      .join(" · ")}
                  </span>
                )}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span
                className={cn(
                  "font-mono font-medium tabular-nums",
                  // Below zero is where a credit account normally lives.
                  r.lowest.value < 0 && r.type !== "credit" && "text-red-500 dark:text-red-400",
                )}
              >
                {formatCurrency(r.lowest.value, r.currency, 0)}
              </span>
              {r.lowest.margin > 0 && (
                <span className="text-muted-foreground">
                  {" ± "}
                  {formatCurrency(r.lowest.margin, r.currency, 0)}
                </span>
              )}
              <span className="block text-muted-foreground">
                {r.lowest.value >= Math.max(0, r.points[0].value)
                  ? t("accounts.forecast.noDip")
                  : t("accounts.forecast.lowestOn", { date: formatDayMonth(r.lowest.date) })}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">
        {t("accounts.forecast.explain")}
        {rows.some((r) => r.learnedMonths > 0) &&
          ` ${t("accounts.forecast.learned", { months: Math.max(...rows.map((r) => r.learnedMonths)) })}`}
      </p>
    </div>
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
