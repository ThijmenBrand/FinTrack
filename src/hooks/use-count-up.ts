"use client";

import { useEffect, useRef, useState } from "react";
import { useMediaQuery } from "@/hooks/use-browser";

/**
 * A figure that rolls up to its value once, on arrival.
 *
 * Used only where the number IS the slide — a figure that counts is saying
 * "look at this", and a screen where everything counts is saying nothing.
 *
 * It always lands on exactly `value`: the last frame assigns the target
 * rather than the eased approximation, so a total can't come to rest a cent
 * off the figure the rest of the story quotes.
 *
 * With `prefers-reduced-motion: reduce` the value is simply there — the
 * number is the content, and withholding it is not an acceptable way to
 * respect a motion preference. That case returns `value` directly rather than
 * pushing it through state, so no render is spent reaching a figure we
 * already have.
 */
export function useCountUp(value: number, durationMs = 900): number {
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  // Starts at zero, not at `value`: the first paint is the beginning of the
  // roll, and seeding it with the total would show the answer and then take
  // it away.
  const [shown, setShown] = useState(0);
  const frame = useRef<number | null>(null);

  useEffect(() => {
    if (reduced) return;
    const start = performance.now();
    const from = 0;
    const tick = (at: number) => {
      const t = Math.min((at - start) / durationMs, 1);
      // Ease-out quint: most of the distance early, so it reads as settling
      // rather than accelerating.
      const eased = 1 - Math.pow(1 - t, 5);
      setShown(t === 1 ? value : from + (value - from) * eased);
      if (t < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [value, durationMs, reduced]);

  return reduced ? value : shown;
}
