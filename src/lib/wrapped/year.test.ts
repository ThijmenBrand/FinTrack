/**
 * The year comes out of a URL, so it is the one input a stranger controls.
 *
 * It decides the date range every aggregate is summed over, which makes a
 * loose parse a way to ask the server for arbitrarily much work — hence a
 * strict shape and a window, checked here rather than trusted.
 */
import { describe, it, expect } from "vitest";
import { parseYear } from "./year";

const NOW = new Date("2026-06-15T12:00:00Z");

describe("parseYear", () => {
  it("takes a plain four-digit year", () => {
    expect(parseYear("2024", NOW)).toBe(2024);
  });

  it("reaches next year, because a late start day names one", () => {
    // A financial year beginning 28 Dec 2026 is "2026" — but someone sitting
    // in it in January is a year ahead of the calendar, and the link they
    // follow must not 404.
    expect(parseYear("2027", NOW)).toBe(2027);
    expect(parseYear("2028", NOW)).toBeNull();
  });

  it("refuses a year before there is anything to tell", () => {
    expect(parseYear("1999", NOW)).toBeNull();
    expect(parseYear("0000", NOW)).toBeNull();
  });

  it("refuses anything that is not exactly four digits", () => {
    for (const raw of ["24", "02024", "2024.0", "2024a", " 2024", "2024 ", ""]) {
      expect(parseYear(raw, NOW)).toBeNull();
    }
  });

  it("refuses the numeric forms that would otherwise slip past Number()", () => {
    // Each of these is a finite number to `Number`, and two of them land
    // inside the window. The shape test is what stops them.
    for (const raw of ["2e3", "+204", "0x7E8", "2_024", "Infinity"]) {
      expect(parseYear(raw, NOW)).toBeNull();
    }
  });
});
