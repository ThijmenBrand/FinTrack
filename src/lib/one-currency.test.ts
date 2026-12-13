import { describe, it, expect } from "vitest";
import { firstCurrencyClash, normalizeCurrency } from "./one-currency";

describe("normalizeCurrency", () => {
  it("folds case so eur and EUR are one currency", () => {
    expect(normalizeCurrency("eur")).toBe("EUR");
    expect(normalizeCurrency("Usd")).toBe("USD");
  });

  // accounts.currency is NOT NULL DEFAULT 'EUR': a blank is the column's own
  // default showing through, not an unknown that may join anything.
  it("reads a missing currency as the column's default", () => {
    expect(normalizeCurrency(null)).toBe("EUR");
    expect(normalizeCurrency(undefined)).toBe("EUR");
    expect(normalizeCurrency("")).toBe("EUR");
  });
});

describe("firstCurrencyClash", () => {
  it("agrees on nothing, on one, and on repeats of the same currency", () => {
    expect(firstCurrencyClash([])).toBeNull();
    expect(firstCurrencyClash(["USD"])).toBeNull();
    expect(firstCurrencyClash(["EUR", "EUR", "eur"])).toBeNull();
  });

  it("names both currencies, so the caller can say what clashed", () => {
    expect(firstCurrencyClash(["EUR", "USD"])).toEqual({ held: "EUR", incoming: "USD" });
  });

  it("holds the first currency and reports the first newcomer that differs", () => {
    expect(firstCurrencyClash(["USD", "USD", "EUR", "GBP"])).toEqual({
      held: "USD",
      incoming: "EUR",
    });
  });

  it("treats a blank among real currencies as EUR, not as a free pass", () => {
    expect(firstCurrencyClash([null, "USD"])).toEqual({ held: "EUR", incoming: "USD" });
  });
});
