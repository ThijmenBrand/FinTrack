import { describe, expect, it } from "vitest";
import { budgetStatus, isFullySpent } from "./budget-status";

describe("budgetStatus", () => {
  it("treats a budget spent to the cent as ok, not exceeded", () => {
    expect(budgetStatus(963.9, 963.9)).toBe("ok");
    // Float drift from summing transactions.
    expect(budgetStatus(963.9000000001, 963.9)).toBe("ok");
    expect(isFullySpent(963.9000000001, 963.9)).toBe(true);
  });

  it("flags real overspend, including against a zero allowance", () => {
    expect(budgetStatus(964, 963.9)).toBe("exceeded");
    expect(budgetStatus(5, 0)).toBe("exceeded");
  });

  it("warns from 80% up to just below the limit", () => {
    expect(budgetStatus(24, 30)).toBe("warning");
    expect(budgetStatus(29.9, 30)).toBe("warning");
    expect(budgetStatus(15.6, 30)).toBe("ok");
    expect(budgetStatus(0, 0)).toBe("ok");
  });
});
