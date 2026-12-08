"use client";

import type { Accent } from "./slide-frame";

/**
 * The field the story is told on: a slow colour wash, a set of turning arcs,
 * and film grain over the top.
 *
 * It exists because a sequence of figures on flat ink reads as a report, not
 * as a story — the format promises motion before any number arrives. The
 * three layers do different jobs, and none of them is decoration for its own
 * sake:
 *
 * - The blobs carry the slide's MEANING as colour. They are tinted by the
 *   same accent as the figure in front of them, so money out is a red room
 *   and money kept is a green one, and the room changes as the story turns.
 *   Solid circles under a blur rather than gradients, so the colour is a
 *   plain `background-color` and can simply TRANSITION from slide to slide —
 *   a gradient would have to cross-fade two stacked copies.
 * - The arcs are the one piece of pure form, and they turn at five different
 *   speeds so the field never visibly repeats.
 * - The grain ties the two together and hides the banding a 72px blur leaves
 *   on a dark field at 8-bit depth.
 *
 * Everything here is `pointer-events: none` and `aria-hidden`: it is the room,
 * not the content. Under `prefers-reduced-motion: reduce` the whole thing
 * holds still — the colour stays, the movement goes.
 */

/**
 * The three tints each accent puts in the room, in order of size.
 *
 * `--w-field-*`, not the `--w-*` accents the figures are drawn in: see the
 * note on those tokens in globals.css. The lead tint is the slide's own
 * meaning; the two behind it are there so the room is a mix rather than a
 * flat colour, and they are picked to sit next to the lead on the wheel
 * rather than to contrast with it.
 */
const FIELD: Record<Accent, readonly [string, string, string]> = {
  blue: ["var(--w-field-blue)", "var(--w-field-in)", "var(--w-field-mark)"],
  in: ["var(--w-field-in)", "var(--w-field-blue)", "var(--w-field-mark)"],
  out: ["var(--w-field-out)", "var(--w-field-mark)", "var(--w-field-blue)"],
  mark: ["var(--w-field-mark)", "var(--w-field-out)", "var(--w-field-blue)"],
};

/** Radius, dash pattern and weight of each arc, outermost first. */
const RINGS = [
  { r: 92, dash: "118 60", width: 0.9 },
  { r: 74, dash: "84 72", width: 0.7 },
  { r: 57, dash: "138 46", width: 0.9 },
  { r: 41, dash: "60 54", width: 0.7 },
  { r: 26, dash: "94 38", width: 0.9 },
] as const;

/** The arcs stay in the bright accent the figures use — they are line, not
 *  mass, and a line at field lightness would simply disappear. */
const STROKE: Record<Accent, string> = {
  blue: "var(--w-blue)",
  in: "var(--w-in)",
  out: "var(--w-out)",
  mark: "var(--w-mark)",
};

export function WrappedField({ accent }: { accent: Accent }) {
  const [near, mid, far] = FIELD[accent];
  return (
    // The accent is set here as well as on the slide, so the arcs can read
    // it: the field sits outside the slide's subtree and would otherwise be
    // stuck on the story's default blue.
    <div
      className="wrapped-field"
      style={{ ["--w-accent" as string]: STROKE[accent] }}
      aria-hidden
    >
      <div
        className="wrapped-blob wrapped-blob-a"
        style={{ backgroundColor: near }}
      />
      <div
        className="wrapped-blob wrapped-blob-b"
        style={{ backgroundColor: mid }}
      />
      <div
        className="wrapped-blob wrapped-blob-c"
        style={{ backgroundColor: far }}
      />

      <svg
        className="wrapped-rings"
        viewBox="0 0 200 200"
        fill="none"
        focusable="false"
      >
        {RINGS.map((ring, i) => (
          <g
            key={ring.r}
            className="wrapped-ring-spin"
            style={{
              animationDuration: `${64 + i * 19}s`,
              animationDirection: i % 2 ? "reverse" : "normal",
            }}
          >
            <circle
              className="wrapped-ring"
              cx="100"
              cy="100"
              r={ring.r}
              strokeWidth={ring.width}
              strokeDasharray={ring.dash}
              strokeLinecap="round"
              style={{ animationDelay: `${i * 110}ms` }}
            />
          </g>
        ))}
      </svg>

      {/* Holds the contrast of the type above it: the blobs are saturated and
          the figures are the content, so the room is dimmed towards the edges
          and a little in the middle rather than left at full strength. */}
      <div className="wrapped-scrim" />
      <div className="wrapped-grain" />
    </div>
  );
}
