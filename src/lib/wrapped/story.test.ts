/**
 * Which slides a year gets.
 *
 * Pure, so the rule "no previous year → no comparison slide" can be checked
 * without a database or a DOM — which matters, because the failure mode it
 * guards against is a slide that renders an em-dash where a fact should be.
 */
import { describe, it, expect } from "vitest";
import {
  biggestMonth,
  loudestWeekday,
  quietestMonth,
  storyFor,
} from "./story";
import { WRAPPED_PAYLOAD_VERSION, type WrappedPayload } from "./types";

function payload(over: Partial<WrappedPayload> = {}): WrappedPayload {
  return {
    status: "ready",
    version: WRAPPED_PAYLOAD_VERSION,
    year: 2024,
    from: "2024-01-01",
    to: "2024-12-31",
    generatedAt: "2025-01-02T10:00:00.000Z",
    name: "Bob",
    totals: { income: 30000, expenses: 24000, net: 6000, txCount: 400 },
    months: Array.from({ length: 12 }, (_, monthIndex) => ({
      monthIndex,
      from: `2024-${String(monthIndex + 1).padStart(2, "0")}-01`,
      income: 2500,
      expenses: 2000,
    })),
    categories: [
      {
        categoryId: "c1",
        name: "Food",
        color: "#f00",
        total: 9000,
        count: 200,
        share: 0.375,
      },
    ],
    merchants: [{ label: "Albert Heijn", total: 3000, count: 120 }],
    biggest: {
      amount: 1200,
      date: "2024-07-04",
      label: "Flights",
      categoryName: "Travel",
      categoryColor: "#00f",
    },
    plans: [{ id: "p1", name: "Streaming", yearlyAmount: 120, logoUrl: null }],
    plansTotal: 120,
    weekdays: Array.from({ length: 7 }, (_, weekday) => ({
      weekday,
      total: 1000 + weekday,
      count: 10,
    })),
    savingsRate: 0.2,
    bestMonthIndex: 3,
    comparison: {
      previousYear: 2023,
      previousExpenses: 20000,
      previousIncome: 28000,
      expensesDelta: 4000,
      biggestMover: {
        categoryId: "c1",
        name: "Food",
        color: "#f00",
        delta: 1500,
      },
    },
    resetDate: null,
    ...over,
  };
}

describe("storyFor", () => {
  it("gives a full year every slide, opening and closing included", () => {
    expect(storyFor(payload())).toEqual([
      "opening",
      "flow",
      "months",
      "categories",
      "merchant",
      "biggest",
      "plans",
      "rhythm",
      "saved",
      "compare",
      "final",
    ]);
  });

  it("always keeps the frame, however empty the year", () => {
    const bare = payload({
      totals: { income: 0, expenses: 0, net: 0, txCount: 0 },
      months: [],
      categories: [],
      merchants: [],
      biggest: null,
      plans: [],
      plansTotal: 0,
      weekdays: [],
      savingsRate: null,
      comparison: null,
    });

    expect(storyFor(bare)).toEqual(["opening", "final"]);
  });

  it("drops the subscriptions slide when there are no plans", () => {
    expect(storyFor(payload({ plans: [], plansTotal: 0 }))).not.toContain("plans");
  });

  it("drops the merchant slide when the top one is pocket change", () => {
    const quiet = payload({ merchants: [{ label: "Kiosk", total: 4, count: 1 }] });
    expect(storyFor(quiet)).not.toContain("merchant");
  });

  it("drops the comparison when there is no previous year", () => {
    expect(storyFor(payload({ comparison: null }))).not.toContain("compare");
  });

  it("drops the comparison when the year barely moved", () => {
    const flat = payload({
      comparison: {
        previousYear: 2023,
        previousExpenses: 24010,
        previousIncome: 30000,
        expensesDelta: -10,
        biggestMover: null,
      },
    });
    expect(storyFor(flat)).not.toContain("compare");
  });

  it("keeps a comparison that barely moved overall but moved inside", () => {
    const shuffled = payload({
      comparison: {
        previousYear: 2023,
        previousExpenses: 24010,
        previousIncome: 30000,
        expensesDelta: -10,
        biggestMover: {
          categoryId: "c1",
          name: "Food",
          color: "#f00",
          delta: 2000,
        },
      },
    });
    expect(storyFor(shuffled)).toContain("compare");
  });

  it("drops the savings slide when nothing came in", () => {
    expect(storyFor(payload({ savingsRate: null }))).not.toContain("saved");
  });

  it("drops the month slide when only one month held anything", () => {
    const oneMonth = payload({
      months: payload().months.map((m, i) =>
        i === 0 ? m : { ...m, income: 0, expenses: 0 },
      ),
    });
    expect(storyFor(oneMonth)).not.toContain("months");
  });

  it("drops the rhythm slide when no day saw spending", () => {
    const silent = payload({
      weekdays: payload().weekdays.map((w) => ({ ...w, total: 0 })),
    });
    expect(storyFor(silent)).not.toContain("rhythm");
  });
});

describe("superlatives", () => {
  it("names the biggest and quietest months", () => {
    const months = payload().months.map((m, i) => ({
      ...m,
      expenses: i === 5 ? 9000 : i === 2 ? 10 : 2000,
    }));

    expect(biggestMonth(payload({ months }))?.monthIndex).toBe(5);
    expect(quietestMonth(payload({ months }))?.monthIndex).toBe(2);
  });

  it("settles a tie the same way every time", () => {
    // Two identical peaks: the earlier one wins, so the same data always tells
    // the same story rather than flickering between renders.
    const months = payload().months.map((m, i) => ({
      ...m,
      expenses: i === 3 || i === 8 ? 5000 : 100,
    }));

    expect(biggestMonth(payload({ months }))?.monthIndex).toBe(3);
  });

  it("calls an empty month empty, not quiet", () => {
    const months = payload().months.map((m, i) => ({
      ...m,
      expenses: i === 4 ? 0 : i === 7 ? 50 : 2000,
    }));

    expect(quietestMonth(payload({ months }))?.monthIndex).toBe(7);
  });

  it("has no month to name when nothing was spent all year", () => {
    const months = payload().months.map((m) => ({ ...m, expenses: 0 }));
    expect(quietestMonth(payload({ months }))).toBeNull();
  });

  it("names the loudest weekday", () => {
    const weekdays = payload().weekdays.map((w, i) => ({
      ...w,
      total: i === 6 ? 9000 : 100,
    }));

    expect(loudestWeekday(payload({ weekdays }))?.weekday).toBe(6);
  });

  it("has no loudest weekday when nothing was spent", () => {
    const weekdays = payload().weekdays.map((w) => ({ ...w, total: 0 }));
    expect(loudestWeekday(payload({ weekdays }))).toBeNull();
  });
});
