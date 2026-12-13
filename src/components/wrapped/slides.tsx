"use client";

import { PlanLogo } from "@/app/(app)/recurring/_components/plan-logo";
import { useI18n } from "@/lib/i18n/client";
import type { I18n } from "@/lib/i18n/translate";
import {
  biggestMonth,
  loudestWeekday,
  quietestMonth,
  type WrappedSlideId,
} from "@/lib/wrapped/story";
import type { WrappedPayload } from "@/lib/wrapped/types";
import {
  BarRow,
  Figure,
  Rule,
  Slide,
  stagger,
  type Accent,
} from "./slide-frame";

/**
 * The eleven slides.
 *
 * Each one states a single fact and shows the form that fact lives in. They
 * take the whole payload and read their own slice, so adding a slide is one
 * component and one line in the map at the bottom — the rule for whether a
 * person gets it lives in `@/lib/wrapped/story`, away from the rendering.
 *
 * Every chart here has its figure in the DOM beside it. Nothing on these
 * slides is carried by colour or by shape alone.
 */

/**
 * What to call a category on screen.
 *
 * The payload stores `null` for the bucket with no category rather than a
 * word, because it is written once and read for up to thirty days by someone
 * whose language the builder never sees. The name is said here instead.
 */
function categoryLabel(name: string | null, t: I18n["t"]): string {
  return name ?? t("common.uncategorized");
}

/** The month a financial-month start date falls in, in the user's language. */
function monthName(i18n: I18n, from: string): string {
  return i18n.formatMonthYear(from);
}

/** The single letter under a bar — the axis, at twelve-bars-on-a-phone size. */
function monthInitial(i18n: I18n, from: string): string {
  return i18n.formatMonthShort(from).charAt(0).toUpperCase();
}

function Opening({
  payload,
  displayName,
}: {
  payload: WrappedPayload;
  displayName: string;
}) {
  const { t, formatNumber } = useI18n();
  return (
    <Slide heading={t("wrapped.opening.eyebrow")}>
      <div>
        <p
          className="wrapped-figure wrapped-rise text-[var(--w-accent)]"
          style={stagger(1)}
        >
          {payload.year}
        </p>
      </div>
      <Rule />
      <p
        className="wrapped-rise max-w-[32ch] text-lg leading-snug md:text-xl"
        style={stagger(3)}
      >
        {displayName
          ? t("wrapped.opening.body", {
              name: displayName,
              count: formatNumber(payload.totals.txCount),
              year: payload.year,
            })
          : t("wrapped.opening.bodyNoName", {
              count: formatNumber(payload.totals.txCount),
              year: payload.year,
            })}
      </p>
    </Slide>
  );
}

function Flow({ payload }: { payload: WrappedPayload }) {
  const { t, formatCurrency } = useI18n();
  const { income, expenses, net } = payload.totals;
  const peak = Math.max(income, expenses, 1);
  const caption =
    net > 0
      ? t("wrapped.flow.kept", { amount: formatCurrency(net) })
      : net < 0
        ? t("wrapped.flow.short", { amount: formatCurrency(Math.abs(net)) })
        : t("wrapped.flow.even");

  // Two columns from a shared baseline: the comparison IS the picture, and a
  // shared scale is the only way the two heights mean anything.
  return (
    <Slide
      accent={slideAccent("flow", payload)}
      heading={t("wrapped.flow.eyebrow")}
      caption={caption}
    >
      <div className="grid grid-cols-2 gap-6" style={{ minHeight: "11rem" }}>
        {(
          [
            { label: t("wrapped.flow.in"), value: income, color: "var(--w-in)" },
            { label: t("wrapped.flow.out"), value: expenses, color: "var(--w-out)" },
          ] as const
        ).map((col, i) => (
          <div key={col.label} className="flex flex-col justify-end gap-3">
            <p
              className="wrapped-figure-sm wrapped-rise"
              style={{ ...stagger(1 + i), color: col.color }}
            >
              {formatCurrency(col.value)}
            </p>
            <div
              className="wrapped-grow-y w-full rounded-t-sm"
              style={{
                height: `${Math.max((col.value / peak) * 100, 2)}%`,
                background: col.color,
                animationDelay: `${(1 + i) * 90 + 140}ms`,
              }}
            />
            <span className="text-sm text-[var(--w-muted)]">{col.label}</span>
          </div>
        ))}
      </div>
      <Rule step={2} />
    </Slide>
  );
}

function Months({ payload }: { payload: WrappedPayload }) {
  const i18n = useI18n();
  const { t, formatCurrency } = i18n;
  const high = biggestMonth(payload);
  const low = quietestMonth(payload);
  const peak = Math.max(...payload.months.map((m) => Math.abs(m.expenses)), 1);
  const resetIndex = payload.resetDate
    ? payload.months.findIndex(
        (m, i) =>
          payload.resetDate! >= m.from &&
          (i === payload.months.length - 1 ||
            payload.resetDate! < payload.months[i + 1].from),
      )
    : -1;

  return (
    <Slide
      accent="out"
      heading={t("wrapped.months.eyebrow")}
      caption={
        <>
          {high
            ? t("wrapped.months.body", {
                high: monthName(i18n, high.from),
                amount: formatCurrency(high.value),
              })
            : null}{" "}
          {low && high && low.monthIndex !== high.monthIndex
            ? t("wrapped.months.low", {
                low: monthName(i18n, low.from),
                amount: formatCurrency(low.value),
              })
            : null}
        </>
      }
    >
      <div className="flex h-48 items-stretch gap-1.5" role="img"
        aria-label={payload.months
          .map((m) => `${monthName(i18n, m.from)}: ${formatCurrency(m.expenses)}`)
          .join(", ")}
      >
        {payload.months.map((m, i) => {
          const peakMonth = high && m.monthIndex === high.monthIndex;
          return (
            <div key={m.monthIndex} className="flex h-full flex-1 flex-col justify-end gap-1.5">
              <div
                className="wrapped-grow-y w-full rounded-t-sm"
                style={{
                  // `Math.max(…, 0)`, not `Math.abs`: a month that nets
                  // negative on expenses — more reimbursed than spent — is
                  // the quietest month there is, and `abs` would draw it as
                  // one of the loudest.
                  height: `${Math.max((Math.max(m.expenses, 0) / peak) * 100, 1.5)}%`,
                  background: peakMonth ? "var(--w-out)" : "var(--w-rule)",
                  animationDelay: `${160 + i * 45}ms`,
                }}
              />
              {/* The reset tick is information, not decoration: it says why
                  the year reads in two halves. */}
              <div
                className="h-0.5 w-full rounded-full"
                style={{ background: i === resetIndex ? "var(--w-mark)" : "transparent" }}
              />
              {/* Twelve bars with no axis is a shape, not a chart. One letter
                  is all that fits across a phone, and it is enough to find
                  the month the sentence below names. */}
              <span
                className="text-center text-[11px] leading-none"
                style={{
                  color: peakMonth ? "var(--w-out)" : "var(--w-muted)",
                }}
                aria-hidden
              >
                {monthInitial(i18n, m.from)}
              </span>
            </div>
          );
        })}
      </div>
      {resetIndex >= 0 ? (
        <p className="wrapped-rise text-sm text-[var(--w-mark)]" style={stagger(2)}>
          {t("wrapped.months.reset", {
            month: monthName(i18n, payload.months[resetIndex].from),
          })}
        </p>
      ) : null}
    </Slide>
  );
}

function Categories({ payload }: { payload: WrappedPayload }) {
  const { t, formatCurrency } = useI18n();
  const top = payload.categories[0];
  return (
    <Slide
      accent="out"
      heading={t("wrapped.categories.eyebrow")}
      caption={
        top
          ? t("wrapped.categories.body", {
              name: categoryLabel(top.name, t),
              pct: Math.round(top.share * 100),
            })
          : undefined
      }
    >
      <ul className="grid gap-4">
        {payload.categories.map((c, i) => (
          <BarRow
            key={c.categoryId ?? "none"}
            label={categoryLabel(c.name, t)}
            amount={formatCurrency(c.total)}
            share={top && top.total > 0 ? c.total / top.total : 0}
            color={c.color}
            step={1 + i * 0.4}
          />
        ))}
      </ul>
    </Slide>
  );
}

function Merchant({ payload }: { payload: WrappedPayload }) {
  const { t, formatCurrency } = useI18n();
  const top = payload.merchants[0];
  return (
    <Slide accent="out" heading={t("wrapped.merchant.eyebrow")}>
      <div className="grid gap-4">
        <p
          className="wrapped-rise text-3xl font-semibold leading-tight tracking-tight md:text-5xl"
          style={stagger(1)}
        >
          {top.label}
        </p>
        <Rule />
        <p className="wrapped-rise text-lg text-[var(--w-muted)]" style={stagger(3)}>
          {top.count > 1
            ? t("wrapped.merchant.body", {
                count: top.count,
                amount: formatCurrency(top.total),
              })
            : t("wrapped.merchant.once", { amount: formatCurrency(top.total) })}
        </p>
      </div>
    </Slide>
  );
}

function Biggest({ payload }: { payload: WrappedPayload }) {
  const { t, formatDate } = useI18n();
  const b = payload.biggest!;
  return (
    <Slide
      accent="out"
      heading={t("wrapped.biggest.eyebrow")}
      caption={t("wrapped.biggest.body", {
        date: formatDate(b.date),
        label: b.label,
      })}
    >
      <Figure amount={b.amount} accent countUp />
      <Rule />
      {b.categoryName ? (
        <p
          className="wrapped-rise flex items-center gap-2 text-sm text-[var(--w-muted)]"
          style={stagger(2.5)}
        >
          <span
            className="h-2.5 w-2.5 rounded-full"
            style={{ background: b.categoryColor ?? "var(--w-rule)" }}
            aria-hidden
          />
          {b.categoryName}
        </p>
      ) : null}
    </Slide>
  );
}

function Plans({ payload }: { payload: WrappedPayload }) {
  const { t, formatCurrency } = useI18n();
  const SHOWN = 6;
  const shown = payload.plans.slice(0, SHOWN);
  const rest = payload.plans.length - shown.length;
  return (
    <Slide
      accent="mark"
      heading={t("wrapped.plans.eyebrow")}
      caption={
        payload.plans.length === 1
          ? t("wrapped.plans.bodyOne", {
              amount: formatCurrency(payload.plansTotal),
            })
          : t("wrapped.plans.body", {
              count: payload.plans.length,
              amount: formatCurrency(payload.plansTotal),
            })
      }
    >
      <Figure amount={payload.plansTotal} accent countUp />
      <Rule />
      <ul className="wrapped-rise flex flex-wrap gap-2" style={stagger(2.5)}>
        {shown.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-2 rounded-full bg-[var(--w-ink-raised)] py-1.5 pl-1.5 pr-3 text-sm"
          >
            {/* The same mark the Plans list uses — a plan a person recognises
                there should look the same here. */}
            <PlanLogo
              name={p.name}
              logoUrl={p.logoUrl}
              color="var(--w-mark)"
              className="h-5 w-5 text-[10px]"
            />
            <span className="max-w-[12ch] truncate">{p.name}</span>
            <span className="tabular-nums text-[var(--w-muted)]">
              {formatCurrency(p.yearlyAmount, "EUR", 0)}
            </span>
          </li>
        ))}
        {/* The sentence below counts every plan; without this the list would
            quietly contradict it. */}
        {rest > 0 && (
          <li className="flex items-center rounded-full bg-[var(--w-ink-raised)] px-3 py-1.5 text-sm text-[var(--w-muted)]">
            {t("wrapped.plans.more", { count: rest })}
          </li>
        )}
      </ul>
    </Slide>
  );
}

/** Sunday-first, matching SQLite's `%w`, relabelled in the user's language. */
function weekdayNames(i18n: I18n): string[] {
  // 2024-01-07 was a Sunday; seven days from it names them all without a
  // hand-written list per locale.
  return Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(i18n.intlLocale, { weekday: "short" }).format(
      new Date(2024, 0, 7 + i),
    ),
  );
}

function Rhythm({ payload }: { payload: WrappedPayload }) {
  const i18n = useI18n();
  const { t, formatCurrency } = i18n;
  const names = weekdayNames(i18n);
  const loud = loudestWeekday(payload);
  const peak = Math.max(...payload.weekdays.map((w) => w.total), 1);

  return (
    <Slide
      accent="out"
      heading={t("wrapped.rhythm.eyebrow")}
      caption={
        loud
          ? t("wrapped.rhythm.body", {
              day: names[loud.weekday],
              amount: formatCurrency(loud.total),
            })
          : undefined
      }
    >
      <ul className="grid gap-3">
        {payload.weekdays.map((w, i) => (
          <BarRow
            key={w.weekday}
            label={names[w.weekday]}
            amount={formatCurrency(w.total, "EUR", 0)}
            share={w.total / peak}
            color={
              loud && w.weekday === loud.weekday
                ? "var(--w-out)"
                : "var(--w-rule)"
            }
            step={1 + i * 0.25}
          />
        ))}
      </ul>
    </Slide>
  );
}

function Saved({ payload }: { payload: WrappedPayload }) {
  const i18n = useI18n();
  const { t } = i18n;
  const rate = payload.savingsRate ?? 0;
  const best =
    payload.bestMonthIndex !== null
      ? payload.months[payload.bestMonthIndex]
      : null;

  return (
    <Slide
      accent={slideAccent("saved", payload)}
      heading={t("wrapped.saved.eyebrow")}
      caption={
        best
          ? t("wrapped.saved.best", { month: monthName(i18n, best.from) })
          : undefined
      }
    >
      <Figure amount={payload.totals.net} accent countUp />
      <Rule />
      <p className="wrapped-rise text-lg text-[var(--w-muted)]" style={stagger(2.5)}>
        {rate > 0
          ? t("wrapped.saved.body", { pct: Math.round(rate * 100) })
          : t("wrapped.saved.none")}
      </p>
    </Slide>
  );
}

function Compare({ payload }: { payload: WrappedPayload }) {
  const { t, formatCurrency } = useI18n();
  const c = payload.comparison!;
  const delta = c.expensesDelta;
  const headline =
    Math.abs(delta) < 25
      ? t("wrapped.compare.same", { year: c.previousYear })
      : delta > 0
        ? t("wrapped.compare.more", {
            amount: formatCurrency(Math.abs(delta)),
            year: c.previousYear,
          })
        : t("wrapped.compare.less", {
            amount: formatCurrency(Math.abs(delta)),
            year: c.previousYear,
          });
  const peak = Math.max(c.previousExpenses, payload.totals.expenses, 1);

  return (
    <Slide
      accent={slideAccent("compare", payload)}
      heading={t("wrapped.compare.eyebrow", { year: c.previousYear })}
      caption={
        c.biggestMover
          ? c.biggestMover.delta > 0
            ? t("wrapped.compare.moverUp", {
                name: categoryLabel(c.biggestMover.name, t),
                amount: formatCurrency(Math.abs(c.biggestMover.delta)),
              })
            : t("wrapped.compare.moverDown", {
                name: categoryLabel(c.biggestMover.name, t),
                amount: formatCurrency(Math.abs(c.biggestMover.delta)),
              })
          : undefined
      }
    >
      <ul className="grid gap-4">
        {(
          [
            { year: c.previousYear, value: c.previousExpenses, muted: true },
            { year: payload.year, value: payload.totals.expenses, muted: false },
          ] as const
        ).map((row, i) => (
          <BarRow
            key={row.year}
            label={String(row.year)}
            amount={formatCurrency(row.value)}
            share={row.value / peak}
            color={row.muted ? "var(--w-rule)" : "var(--w-accent)"}
            step={1 + i * 0.5}
          />
        ))}
      </ul>
      <p className="wrapped-rise text-xl font-medium md:text-2xl" style={stagger(2.5)}>
        {headline}
      </p>
    </Slide>
  );
}

function Final({
  payload,
  onRecalculate,
  recalculating,
}: {
  payload: WrappedPayload;
  onRecalculate: () => void;
  recalculating: boolean;
}) {
  const { t, formatCurrency, formatNumber, formatDateTime } = useI18n();
  const top = payload.categories[0];
  const rows: { label: string; value: string }[] = [
    { label: t("wrapped.final.income"), value: formatCurrency(payload.totals.income) },
    { label: t("wrapped.final.expenses"), value: formatCurrency(payload.totals.expenses) },
    { label: t("wrapped.final.net"), value: formatCurrency(payload.totals.net) },
    {
      label: t("wrapped.final.transactions"),
      value: formatNumber(payload.totals.txCount),
    },
    ...(top
      ? [{ label: t("wrapped.final.topCategory"), value: categoryLabel(top.name, t) }]
      : []),
  ];

  return (
    <Slide heading={t("wrapped.final.eyebrow", { year: payload.year })}>
      {/* The one place the story looks like a statement again — the figures
          back in a column, where they can be read against each other. */}
      <dl className="grid gap-0">
        {rows.map((row, i) => (
          <div
            key={row.label}
            className="wrapped-rise flex items-baseline justify-between gap-6 border-b border-[var(--w-rule)] py-3 last:border-b-0"
            style={stagger(1 + i * 0.3)}
          >
            <dt className="text-sm text-[var(--w-muted)]">{row.label}</dt>
            <dd className="text-lg font-medium tabular-nums">{row.value}</dd>
          </div>
        ))}
      </dl>
      <div className="wrapped-rise grid gap-3" style={stagger(3)}>
        <p className="text-xs text-[var(--w-muted)]">
          {t("wrapped.final.computed", {
            when: formatDateTime(payload.generatedAt),
          })}
        </p>
        <button
          type="button"
          onClick={onRecalculate}
          disabled={recalculating}
          className="w-fit rounded-full border border-[var(--w-rule)] px-4 py-2 text-sm transition-colors hover:bg-[var(--w-ink-raised)] disabled:opacity-60"
        >
          {recalculating
            ? t("wrapped.final.recalculating")
            : t("wrapped.final.recalculate")}
        </button>
      </div>
    </Slide>
  );
}

/**
 * Which of the four meanings a slide is about.
 *
 * Out here, and not a literal inside each slide, because the background field
 * needs the same answer: the colour wash behind the story is the slide's own
 * accent, and the viewer has to pick it before the slide renders. One source
 * of truth, so the room can never be a different colour from the figure
 * standing in it.
 */
export function slideAccent(
  id: WrappedSlideId,
  payload: WrappedPayload,
): Accent {
  switch (id) {
    // Whether the year ended up or down decides the room, on both slides
    // that answer that question.
    case "flow":
    case "saved":
      return payload.totals.net >= 0 ? "in" : "out";
    case "compare":
      return (payload.comparison?.expensesDelta ?? 0) > 0 ? "out" : "in";
    // Plans are a commitment, not a gain or a loss: the app's attention
    // colour, as everywhere else it talks about what recurs.
    case "plans":
      return "mark";
    case "months":
    case "categories":
    case "merchant":
    case "biggest":
    case "rhythm":
      return "out";
    // The frame of the story is about the year itself, not about money going
    // one way or the other.
    case "opening":
    case "final":
      return "blue";
  }
}

export function SlideView({
  id,
  payload,
  displayName,
  onRecalculate,
  recalculating,
}: {
  id: WrappedSlideId;
  payload: WrappedPayload;
  displayName: string;
  onRecalculate: () => void;
  recalculating: boolean;
}) {
  switch (id) {
    case "opening":
      return <Opening payload={payload} displayName={displayName} />;
    case "flow":
      return <Flow payload={payload} />;
    case "months":
      return <Months payload={payload} />;
    case "categories":
      return <Categories payload={payload} />;
    case "merchant":
      return <Merchant payload={payload} />;
    case "biggest":
      return <Biggest payload={payload} />;
    case "plans":
      return <Plans payload={payload} />;
    case "rhythm":
      return <Rhythm payload={payload} />;
    case "saved":
      return <Saved payload={payload} />;
    case "compare":
      return <Compare payload={payload} />;
    case "final":
      return (
        <Final
          payload={payload}
          onRecalculate={onRecalculate}
          recalculating={recalculating}
        />
      );
  }
}

/** The headline a screen reader is told when a slide arrives. */
export function slideHeading(
  id: WrappedSlideId,
  payload: WrappedPayload,
  t: I18n["t"],
): string {
  switch (id) {
    case "opening":
      return t("wrapped.opening.eyebrow");
    case "flow":
      return t("wrapped.flow.eyebrow");
    case "months":
      return t("wrapped.months.eyebrow");
    case "categories":
      return t("wrapped.categories.eyebrow");
    case "merchant":
      return t("wrapped.merchant.eyebrow");
    case "biggest":
      return t("wrapped.biggest.eyebrow");
    case "plans":
      return t("wrapped.plans.eyebrow");
    case "rhythm":
      return t("wrapped.rhythm.eyebrow");
    case "saved":
      return t("wrapped.saved.eyebrow");
    case "compare":
      return t("wrapped.compare.eyebrow", { year: payload.year - 1 });
    case "final":
      return t("wrapped.final.eyebrow", { year: payload.year });
  }
}
