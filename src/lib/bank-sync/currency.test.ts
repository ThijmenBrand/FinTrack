import { describe, it, expect } from "vitest";
import { bankCurrency, currencyClash, feedable } from "./currency";

describe("bankCurrency", () => {
  it("takes a three-letter code, in any case", () => {
    expect(bankCurrency("USD")).toBe("USD");
    expect(bankCurrency("usd")).toBe("USD");
  });

  it("is null when the bank said nothing usable", () => {
    for (const v of [null, undefined, "", "US", "USDD", "12 ", "€"]) {
      expect(bankCurrency(v)).toBeNull();
    }
  });
});

describe("feedable", () => {
  it("pairs an account with a wallet in its own currency", () => {
    expect(feedable("EUR", "EUR")).toBe(true);
    expect(feedable("eur", "EUR")).toBe(true);
  });

  it("keeps a dollar wallet away from a euro account", () => {
    expect(feedable("EUR", "USD")).toBe(false);
  });

  // A bank that sends no currency has always been linkable; this rule must not
  // be what takes that away.
  it("allows anything when the bank sent no currency", () => {
    expect(feedable("EUR", null)).toBe(true);
  });
});

describe("currencyClash", () => {
  it("names the currency that doesn't fit, for the message", () => {
    expect(currencyClash("EUR", "USD")).toBe("USD");
  });

  it("is null when the two agree, or the bank said nothing", () => {
    expect(currencyClash("EUR", "EUR")).toBeNull();
    expect(currencyClash("eur", "EUR")).toBeNull();
    expect(currencyClash("EUR", null)).toBeNull();
  });
});
