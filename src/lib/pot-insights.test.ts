import { describe, expect, it } from "vitest";
import { attributePotSpend } from "./pot-budget";
import { lineNamer, linesWithoutCategory, potFacts, potSpendGroups } from "./pot-insights";

const tx = (date: string, amount: number, categoryId: string | null, extra = {}) => ({
  date,
  amount,
  categoryId,
  potCategoryId: null as string | null,
  description: `${categoryId} ${amount}`,
  type: "expense" as "expense" | "income" | "internal_transfer",
  ...extra,
});

const rows = [
  tx("2026-12-22", -20, "drinks"),
  tx("2026-12-22", -30.1, "drinks"),
  tx("2026-12-20", -450, "sport"),
  tx("2026-12-21", 50, "sport", { type: "income" }),
  tx("2026-12-13", -10, "sport", { potCategoryId: "lift" }),
  tx("2026-12-01", 500, null, { type: "internal_transfer" }),
];

describe("potSpendGroups", () => {
  it("nets refunds, keeps pot categories apart and leaves transfers out", () => {
    expect(potSpendGroups(rows).map((g) => [g.key, g.spent, g.count])).toEqual([
      ["sport|", 400, 2],
      ["drinks|", 50.1, 2],
      ["sport|lift", 10, 1],
    ]);
  });

  it("adds up to what the budget says was spent", () => {
    const groups = potSpendGroups(rows);
    const nets = groups.map((g) => ({ ...g, net: -g.spent }));
    const sum = groups.reduce((s, g) => s + g.spent, 0);
    expect(sum).toBeCloseTo(attributePotSpend(600, [], nets).spent, 2);
  });
});

describe("potFacts", () => {
  it("reads the biggest expense, busiest day, daily average and refunds", () => {
    expect(potFacts(rows)).toEqual({
      biggest: { description: "sport -450", amount: 450 },
      busiestDay: { date: "2026-12-20", amount: 450, count: 1 },
      // 460.10 net over 13–22 Dec; the transfer on the 1st is not spending.
      average: { amount: 46.01, from: "2026-12-13", to: "2026-12-22" },
      received: { amount: 50, count: 1 },
    });
  });

  it("has nothing to say about a single expense", () => {
    expect(potFacts([tx("2026-12-22", -20, "drinks")])).toBeNull();
  });
});

describe("budget lines", () => {
  const line = (name: string, categoryIds: string[], potCategoryIds: string[] = [], children: ReturnType<typeof make>[] = []) =>
    make(name, categoryIds, potCategoryIds, children);
  function make(name: string, categoryIds: string[], potCategoryIds: string[], children: unknown[]) {
    return {
      id: name, name, planned: 0, spent: 0, remaining: 0, pct: 0, status: "ok" as const,
      categoryIds, potCategoryIds, children: children as never[],
    };
  }
  const lines = [
    line("Skiing", ["sport"], [], [line("Lift pass", [], ["lift"]), line("Lessons", [])]),
    line("Food", []),
  ];

  it("names the pot category's line before its parent's", () => {
    const lineOf = lineNamer(lines);
    expect(lineOf({ categoryId: "sport", potCategoryId: "lift" })).toBe("Skiing › Lift pass");
    expect(lineOf({ categoryId: "sport", potCategoryId: null })).toBe("Skiing");
    expect(lineOf({ categoryId: "drinks", potCategoryId: null })).toBeUndefined();
  });

  it("counts the lines nothing can land on", () => {
    expect(linesWithoutCategory(lines)).toBe(2);
  });
});
