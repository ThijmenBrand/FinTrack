import { describe, it, expect } from "vitest";
import { formatDayHeading, formatRailDay, groupByDay } from "./day-heading";

const labels = { today: "Today", yesterday: "Yesterday" };
const now = new Date(2026, 9, 2, 14, 30); // Fri 2 Oct 2026, local

describe("formatDayHeading", () => {
  it("names today and yesterday", () => {
    expect(formatDayHeading("2026-10-02", now, "en-GB", labels)).toBe("Today");
    expect(formatDayHeading("2026-10-01", now, "en-GB", labels)).toBe("Yesterday");
  });

  it("crosses a month boundary for yesterday", () => {
    const firstOfMonth = new Date(2026, 9, 1, 9, 0);
    expect(formatDayHeading("2026-09-30", firstOfMonth, "en-GB", labels)).toBe("Yesterday");
  });

  it("spells out older days without the current year", () => {
    expect(formatDayHeading("2026-09-28", now, "en-GB", labels)).toBe("Monday 28 September");
  });

  it("adds the year once the day is in another year", () => {
    expect(formatDayHeading("2025-12-31", now, "en-GB", labels)).toBe("Wednesday, 31 December 2025");
  });

  it("capitalises locales that write weekdays in lower case", () => {
    expect(formatDayHeading("2026-09-28", now, "nl-NL", labels)).toBe("Maandag 28 september");
  });

  it("ignores a time part on the date", () => {
    expect(formatDayHeading("2026-10-02T08:00:00", now, "en-GB", labels)).toBe("Today");
  });
});

describe("formatRailDay", () => {
  it("puts the weekday before the day in every locale", () => {
    expect(formatRailDay("2026-09-23", now, "en-US").day).toBe("Wed 23");
    expect(formatRailDay("2026-09-23", now, "nl-NL").day).toBe("Wo 23");
  });

  it("adds the year only once it is another one", () => {
    expect(formatRailDay("2026-08-03", now, "en-US").month).toBe("Aug");
    expect(formatRailDay("2025-08-03", now, "en-US").month).toBe("Aug 2025");
  });
});

describe("groupByDay", () => {
  it("keeps the order and starts a group at every new day", () => {
    const rows = [
      { id: "a", date: "2026-10-02T08:00:00" },
      { id: "b", date: "2026-10-02" },
      { id: "c", date: "2026-10-01" },
    ];
    expect(groupByDay(rows).map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([
      ["2026-10-02", ["a", "b"]],
      ["2026-10-01", ["c"]],
    ]);
  });
});
