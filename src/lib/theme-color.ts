/**
 * What the status bar is painted with, per theme: the colour the aurora has at
 * the very top of the screen. Hex, because meta theme-color takes no oklch.
 *
 * Mirrored by `--status-bar` in globals.css (which flattens the top of the
 * page to exactly this colour) and by the launch screen in public/sw.js;
 * theme-color.test.ts keeps the three in step.
 */
export const STATUS_BAR_COLOR = {
  light: "#bbd5ff",
  dark: "#132f71",
  pink: "#ffc8d9",
} as const;

/** `--background` of each theme in hex, for the launch screens. */
export const PAGE_COLOR = {
  light: "#edf4ff",
  dark: "#090f23",
  pink: "#ffeaf3",
} as const;
