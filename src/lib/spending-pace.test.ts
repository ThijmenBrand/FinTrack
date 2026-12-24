import { describe, expect, it } from "vitest";
import { cumulativeSpend } from "./spending-pace";

describe("cumulativeSpend", () => {
  it("gives one running total per day, across a month end", () => {
    expect(
      cumulativeSpend(
        "2026-02-27",
        "2026-03-02",
        [
          { date: "2026-02-27", total: 10 },
          { date: "2026-03-01", total: 5 },
        ],
        [],
      ),
    ).toEqual([10, 10, 15, 15]);
  });

  it("floors each pot on its own, so one pot's refund can't hide another's spending", () => {
    expect(
      cumulativeSpend("2026-03-01", "2026-03-03", [{ date: "2026-03-01", total: 20 }], [
        { potId: "a", date: "2026-03-01", net: -100 },
        { potId: "b", date: "2026-03-02", net: 50 },
        { potId: "a", date: "2026-03-03", net: 130 },
      ]),
    ).toEqual([120, 120, 20]);
  });
});
