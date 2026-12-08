"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useCountUp } from "@/hooks/use-count-up";
import { useI18n } from "@/lib/i18n/client";

/**
 * The shared furniture of every slide: a heading that names the view, the
 * form that shows it, and the sentence that says what it means.
 *
 * Deliberately not a card. The story is one surface, and boxing each slide
 * would turn a sequence into a stack — the app already has cards, and this is
 * the one screen that isn't a working surface.
 */

/** Which of the app's four meanings this slide is about. */
export type Accent = "blue" | "in" | "out" | "mark";

const ACCENT_VAR: Record<Accent, string> = {
  blue: "var(--w-blue)",
  in: "var(--w-in)",
  out: "var(--w-out)",
  mark: "var(--w-mark)",
};

/**
 * Staggered arrival, in reading order. One sequence, then stillness.
 *
 * The same delay goes out twice: as `animation-delay` for the element itself,
 * and as `--w-delay` for anything nested inside it that has to arrive on the
 * same beat — the figure's glyphs, which animate on their own element inside
 * the clipping mask and so can't read the parent's delay any other way.
 */
export function stagger(step: number): React.CSSProperties {
  const delay = `${step * 110}ms`;
  return { ["--w-delay" as string]: delay, animationDelay: delay };
}

export function Slide({
  accent = "blue",
  heading,
  children,
  caption,
}: {
  accent?: Accent;
  /** Names the view. The slide's real <h2> — one per slide. */
  heading: string;
  /** The form: a figure, bars, a grid. */
  children: ReactNode;
  /** What it means, in a sentence. */
  caption?: ReactNode;
}) {
  return (
    <div
      className="wrapped-slide mx-auto flex w-full max-w-2xl flex-col gap-7 px-6 py-8 md:px-10"
      style={{ ["--w-accent" as string]: ACCENT_VAR[accent] }}
    >
      <h2
        className="wrapped-rise text-sm font-medium text-[var(--w-muted)]"
        style={stagger(0)}
      >
        {heading}
      </h2>
      {children}
      {caption ? (
        <p
          className="wrapped-rise max-w-[32ch] text-lg leading-snug text-[var(--w-paper)] md:max-w-[40ch] md:text-xl"
          style={stagger(3)}
        >
          {caption}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The one loud thing: a money figure, enormous and tabular.
 *
 * `countUp` is opt-in rather than automatic — a screen where every number
 * animates is a screen where none of them is emphasised.
 */
export function Figure({
  amount,
  accent = false,
  countUp = false,
  small = false,
  step = 1,
}: {
  amount: number;
  accent?: boolean;
  countUp?: boolean;
  small?: boolean;
  step?: number;
}) {
  const { formatCurrency } = useI18n();
  // The hook runs either way — hooks can't be conditional — and its result is
  // only read when this figure is the one meant to roll. A figure that counts
  // takes longer and starts a beat late, after the heading has landed: the
  // pause before it moves is what makes it an arrival rather than a readout.
  const shown = useCountUp(amount, countUp ? 1700 : 900, countUp ? 280 : 0);
  const rolling = countUp && shown !== amount;
  // Whole euros while rolling: cents ticking past at 60fps are noise, and the
  // last frame is the exact figure anyway. Truncated rather than rounded, so
  // the roll never overshoots and steps back — €3,134 settling to €3,133.93
  // reads as a glitch, not as a figure arriving.
  const value = rolling ? Math.trunc(shown) : amount;
  return (
    <p
      className={cn(
        "wrapped-rise",
        small ? "wrapped-figure-sm" : "wrapped-figure",
        countUp && "wrapped-figure-build",
        accent && "text-[var(--w-accent)]",
      )}
      style={stagger(step)}
      // The glow burns off when this attribute goes, which is the real last
      // frame of the count rather than a duration guessed to match it.
      data-rolling={rolling ? "" : undefined}
    >
      <span className="wrapped-figure-glyphs">
        {formatCurrency(value, "EUR", rolling ? 0 : 2)}
      </span>
    </p>
  );
}

/** The hairline that figures sit on — a baseline, not a divider. */
export function Rule({ step = 2 }: { step?: number }) {
  return (
    <div
      className="wrapped-rule-in h-px w-full bg-[var(--w-rule)]"
      style={stagger(step)}
      aria-hidden
    />
  );
}

/**
 * A labelled proportion bar. The figure travels with the bar rather than in a
 * legend, so colour is never the only thing carrying the value.
 */
export function BarRow({
  label,
  amount,
  share,
  color,
  step,
}: {
  label: string;
  amount: string;
  /** 0–1 of the row's width. */
  share: number;
  color?: string | null;
  step: number;
}) {
  return (
    <li className="wrapped-rise grid gap-1.5" style={stagger(step)}>
      <div className="flex items-baseline justify-between gap-4 text-sm">
        <span className="truncate text-[var(--w-paper)]">{label}</span>
        <span className="shrink-0 tabular-nums text-[var(--w-muted)]">
          {amount}
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--w-ink-raised)]">
        <div
          className="wrapped-grow-x h-full rounded-full"
          style={{
            width: `${Math.max(share * 100, 1.5)}%`,
            background: color ?? "var(--w-accent)",
            animationDelay: `${step * 110 + 140}ms`,
          }}
        />
      </div>
    </li>
  );
}
