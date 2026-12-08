"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Pause, Play, X } from "lucide-react";
import { useMediaQuery } from "@/hooks/use-browser";
import { useI18n } from "@/lib/i18n/client";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { storyFor } from "@/lib/wrapped/story";
import { isWrappedResult, type WrappedPayload } from "@/lib/wrapped/types";
import { SlideView, slideAccent, slideHeading } from "./slides";
import { WrappedField } from "./wrapped-field";

/**
 * The viewer: a sequence of slides that advances itself, and every way out of
 * that a person might need.
 *
 * Auto-advance is the format — a story that waits for a click is a slideshow —
 * but it is also the thing most likely to work against someone, so the
 * controls are real buttons rather than gestures alone: Previous, Next and
 * Pause are focusable, labelled and keyboard-operable (WCAG 2.2.2), and the
 * tap targets and swipe are added on top of them, not instead.
 *
 * Deliberately NOT paused by hover: the story fills the window, so on a
 * desktop the pointer is over it nearly always, and hover-pause would quietly
 * mean "never advances". Keyboard focus does pause it, because a person
 * tabbing through the controls shouldn't have the ground move under them.
 */

/** How long a slide holds before the story moves on. */
const SLIDE_MS = 6000;
/** Past this, a pointer-down is a hold (pause), not a tap. */
const HOLD_MS = 220;
/** Past this horizontal travel, a pointer gesture is a swipe, not a tap. */
const SWIPE_PX = 48;

/** The ink field, in hex — `meta[name=theme-color]` takes no oklch. */
const WRAPPED_THEME_COLOR = "#02060d";

/**
 * Paint the installed app's status bar to match the story, and put it back on
 * the way out. Without this the PWA shows a near-white bar above a dark story
 * for anyone running the app in light mode.
 */
function useStoryThemeColor() {
  useEffect(() => {
    const metas = [
      ...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'),
    ];
    const before = metas.map((m) => m.getAttribute("content"));
    metas.forEach((m) => m.setAttribute("content", WRAPPED_THEME_COLOR));
    return () => {
      metas.forEach((m, i) => {
        if (before[i] === null) m.removeAttribute("content");
        else m.setAttribute("content", before[i]);
      });
    };
  }, []);
}

export function WrappedStory({
  initial,
  displayName,
}: {
  initial: WrappedPayload;
  /** From the session, not from the payload — see the note at the call. */
  displayName: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");

  const [payload, setPayload] = useState(initial);
  const [rawIndex, setIndex] = useState(0);
  // A story that moves on its own is the wrong default for someone who asked
  // the system for less motion: it starts held, with Play right there.
  const [stopped, setStopped] = useState(false);
  const [held, setHeld] = useState(false);
  const [focusHeld, setFocusHeld] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  const slides = useMemo(() => storyFor(payload), [payload]);
  // Clamped where it is read, not where it is set: Recalculate can swap in a
  // payload with fewer slides than the one being read, and the alternative —
  // correcting the state afterwards — is a render spent on a value that was
  // never going to be shown.
  const index = Math.min(rawIndex, slides.length - 1);
  const current = slides[index];
  const isLast = index >= slides.length - 1;

  useStoryThemeColor();

  // The last slide is the end of the story, not a step in it: it holds.
  const running = !stopped && !held && !focusHeld && !reducedMotion && !isLast;

  const fills = useRef<(HTMLDivElement | null)[]>([]);
  const elapsed = useRef(0);

  const goTo = useCallback(
    (next: number) => {
      elapsed.current = 0;
      setIndex(Math.max(0, Math.min(next, slides.length - 1)));
    },
    [slides.length],
  );

  const exit = useCallback(() => {
    // Back where they came from — the story is reachable from both Insights
    // and the dashboard, and either is a better landing than a fixed one.
    if (window.history.length > 1) router.back();
    else router.push("/insights");
  }, [router]);

  /** Paint one segment's fill. Driven on the DOM, not through state: this
   *  runs every frame, and a re-render per frame would cost the whole story
   *  its smoothness for a number nobody reads. */
  const paint = useCallback(
    (at: number) => {
      slides.forEach((_, i) => {
        const el = fills.current[i];
        if (!el) return;
        const pct = i < index ? 1 : i > index ? 0 : at;
        el.style.width = `${pct * 100}%`;
      });
    },
    [index, slides],
  );

  // Reset the strip whenever the slide changes, including on a jump. The last
  // slide never advances, so its segment is painted full rather than left
  // empty under a story that has finished.
  useEffect(() => {
    elapsed.current = 0;
    paint(isLast ? 1 : 0);
  }, [index, isLast, paint]);

  // One rAF loop drives both the advance and the strip, so the bar can never
  // promise a moment the story doesn't keep.
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // Clamped: a backgrounded tab stops firing frames, so the first one
      // after coming back carries the whole absence. Unclamped, returning to
      // the story would skip a slide the moment it was looked at again.
      elapsed.current += Math.min(now - last, 100);
      last = now;
      const pct = Math.min(elapsed.current / SLIDE_MS, 1);
      paint(pct);
      if (pct >= 1) {
        setIndex((i) => Math.min(i + 1, slides.length - 1));
        elapsed.current = 0;
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running, paint, slides.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        exit();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        goTo(index + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        goTo(index - 1);
      } else if (e.key === " " || e.key === "Spacebar") {
        // Space on a focused button is that button's own activation; only the
        // page-level press toggles the story.
        if (document.activeElement?.closest("button")) return;
        e.preventDefault();
        setStopped((s) => !s);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exit, goTo, index]);

  const recalculate = useCallback(async () => {
    setRecalculating(true);
    try {
      const res = await fetch(`/api/wrapped/${payload.year}/refresh`, {
        method: "POST",
      });
      if (!res.ok) throw new Error(String(res.status));
      const next: unknown = await res.json();
      // A rebuild can legitimately come back "insufficient" — a year emptied
      // out since the story was written. Send them to the screen that says so
      // rather than leaving a story standing on data that is gone.
      if (!isWrappedResult(next)) throw new Error("unreadable");
      if (next.status !== "ready") {
        router.refresh();
        return;
      }
      // Recalculate only exists on the last slide, so that is where the
      // person still is. A shorter story is handled by the clamp on read; a
      // LONGER one is not — without this they would be left standing on a
      // middle slide with the story running again under them.
      setPayload(next);
      setIndex(storyFor(next).length - 1);
      toast.success(t("wrapped.final.recalculated"));
    } catch {
      toast.error(t("wrapped.final.recalculateFailed"));
    } finally {
      setRecalculating(false);
    }
  }, [payload.year, router, t]);

  // ─── Pointer: tap thirds, hold to pause, swipe to move ───────────────────
  const gesture = useRef<{ x: number; y: number; at: number } | null>(null);
  const holdTimer = useRef<number | null>(null);

  /** One place that cancels a pending hold, so a timer can't outlive it. */
  const clearHold = useCallback(() => {
    if (holdTimer.current !== null) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  }, []);

  // A second pointer going down before the first came up — a second finger,
  // or a pointerup the browser swallowed — would otherwise strand the first
  // timer, and the story would pause with nothing holding it.
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    clearHold();
    gesture.current = { x: e.clientX, y: e.clientY, at: performance.now() };
    holdTimer.current = window.setTimeout(() => setHeld(true), HOLD_MS);
  };

  // And a pointer still down when the story is closed: the callback would
  // fire into an unmounted component.
  useEffect(() => clearHold, [clearHold]);

  const endGesture = (e: React.PointerEvent) => {
    clearHold();
    setHeld(false);
    const start = gesture.current;
    gesture.current = null;
    if (!start) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(dy)) {
      goTo(dx < 0 ? index + 1 : index - 1);
      return;
    }
    // A tap, only if it was brief and stayed put — otherwise it was the end of
    // a hold, which has already done its job.
    if (performance.now() - start.at >= HOLD_MS) return;
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return;
    const rect = e.currentTarget.getBoundingClientRect();
    goTo(e.clientX - rect.left < rect.width / 3 ? index - 1 : index + 1);
  };

  return (
    <div
      className="wrapped fixed inset-0 z-50 flex touch-pan-y select-none flex-col overflow-hidden"
      role="region"
      aria-roledescription="carousel"
      aria-label={t("wrapped.story")}
      onPointerDown={onPointerDown}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onFocusCapture={(e) => {
        // Only a keyboard-visible focus pauses: a mouse click on Next would
        // otherwise stop the story as a side effect of using it.
        if ((e.target as HTMLElement).matches?.(":focus-visible")) {
          setFocusHeld(true);
        }
      }}
      onBlurCapture={() => setFocusHeld(false)}
    >
      {/* The room. Mounted once and kept, rather than keyed to the slide: its
          colours TRANSITION from one accent to the next, and a field that
          re-mounted would cut to the new colour and restart every drift. */}
      <WrappedField accent={slideAccent(current, payload)} />

      {/* Everything below is lifted above the field. The field is positioned
          and these are not, so without this they would paint underneath it. */}

      {/* ─── Progress ─── */}
      <div
        className="relative z-10 flex shrink-0 gap-1 px-4 pt-[calc(env(safe-area-inset-top)+0.75rem)] md:px-8"
        aria-hidden
      >
        {slides.map((id, i) => (
          <div
            key={id}
            className="h-0.5 flex-1 overflow-hidden rounded-full bg-[var(--w-rule)]"
          >
            {/* No inline width: `paint` owns this element, and a width in
                the JSX would snap the bar back to the start on every
                unrelated re-render — pressing and holding, most visibly. */}
            <div
              ref={(el) => {
                fills.current[i] = el;
              }}
              className="wrapped-progress-fill h-full w-0 rounded-full bg-[var(--w-paper)]"
            />
          </div>
        ))}
      </div>

      {/* ─── Header ─── */}
      <div className="relative z-10 flex shrink-0 items-center justify-between px-5 py-3 md:px-9">
        <p className="text-sm font-medium tabular-nums text-[var(--w-muted)]">
          {t("wrapped.title", { year: payload.year })}
        </p>
        <button
          type="button"
          onClick={exit}
          className="-mr-2 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm text-[var(--w-muted)] transition-colors hover:bg-[var(--w-ink-raised)] hover:text-[var(--w-paper)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--w-paper)]"
        >
          {t("wrapped.done")}
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* ─── The slide ───
          `key` on the slide, so every arrival replays the entrance animation
          and React doesn't reconcile one slide's figures into the next's. */}
      <div className="relative z-10 min-h-0 flex-1 overflow-y-auto">
        {/* min-h-full + items-center, not h-full + justify-center: a slide
            taller than the window would be centred INTO the overflow by the
            latter, and its top would be unreachable. */}
        <div key={current} className="flex min-h-full w-full items-center">
          <SlideView
            id={current}
            payload={payload}
            displayName={displayName}
            onRecalculate={recalculate}
            recalculating={recalculating}
          />
        </div>
      </div>

      {/* What a screen reader is told on each arrival. The slides themselves
          are visual; this is the story in words. */}
      <p className="sr-only" aria-live="polite">
        {t("wrapped.slideOf", { index: index + 1, total: slides.length })} —{" "}
        {slideHeading(current, payload, t)}
      </p>

      {/* ─── Controls ─── */}
      <div className="relative z-10 flex shrink-0 items-center justify-center gap-2 px-5 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-4 md:px-9">
        <ControlButton
          label={t("wrapped.previous")}
          onClick={() => goTo(index - 1)}
          disabled={index === 0}
        >
          <ChevronLeft className="h-5 w-5" />
        </ControlButton>
        <ControlButton
          label={stopped ? t("wrapped.play") : t("wrapped.pause")}
          onClick={() => setStopped((s) => !s)}
          disabled={isLast}
        >
          {stopped ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
        </ControlButton>
        <ControlButton
          label={t("wrapped.next")}
          onClick={() => goTo(index + 1)}
          disabled={isLast}
        >
          <ChevronRight className="h-5 w-5" />
        </ControlButton>
      </div>
    </div>
  );
}

function ControlButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn(
        "flex h-11 w-11 items-center justify-center rounded-full text-[var(--w-paper)] transition-colors",
        "hover:bg-[var(--w-ink-raised)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--w-paper)]",
        "disabled:pointer-events-none disabled:opacity-30",
      )}
    >
      {children}
    </button>
  );
}
