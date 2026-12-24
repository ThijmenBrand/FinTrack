import { describe, expect, it } from "vitest";
import { findRhythms, learnPlanAmount } from "./payment-rhythm";

const row = (date: string, amount: number, payee: string | null = "gemeente") => ({ date, amount, payee });

describe("findRhythms", () => {
  it("expects a yearly bill again at last year's price", () => {
    const [r] = findRhythms([row("2024-02-27", -380), row("2025-02-25", -410)], "2025-11-01");
    expect(r.next("2025-11-01", "2026-10-31")).toEqual([{ date: "2026-02-26", amount: -410 }]);
  });

  it("knows a quarter from a month, and carries both on", () => {
    const quarterly = ["2025-01-15", "2025-04-15", "2025-07-15"].map((d) => row(d, -90, "water"));
    const monthly = ["2025-05-31", "2025-06-30", "2025-07-31"].map((d) => row(d, 1200, "huurder"));
    const dates = findRhythms([...quarterly, ...monthly], "2025-08-10").map((r) =>
      r.next("2025-08-10", "2025-10-31").map((e) => e.date),
    );
    expect(dates).toEqual([["2025-10-15"], ["2025-08-31", "2025-09-30", "2025-10-31"]]);
  });

  it("ignores shops, stopped payments, one-offs and unknown payees", () => {
    const shop = ["2025-07-01", "2025-07-05", "2025-07-14", "2025-08-01"].map((d) => row(d, -40, "ah"));
    const stopped = ["2025-01-01", "2025-02-01", "2025-03-01"].map((d) => row(d, -10, "gym"));
    const uneven = ["2025-06-01", "2025-07-01", "2025-08-01"].map((d, i) => row(d, -10 * 3 ** i, "bol"));
    const unknown = ["2025-06-01", "2025-07-01", "2025-08-01"].map((d) => row(d, -10, null));
    expect(findRhythms([...shop, ...stopped, ...uneven, ...unknown], "2025-08-10")).toEqual([]);
  });
});

describe("learnPlanAmount", () => {
  const paid = (from: number, amounts: number[]) =>
    amounts.map((amount, i) => ({
      date: new Date(Date.UTC(from, i, 25)).toISOString().slice(0, 10),
      amount,
    }));

  it("keeps the plan's amount when nothing contradicts it", () => {
    expect(learnPlanAmount(-10, "monthly", [])("2026-01")).toBe(10);
    expect(learnPlanAmount(-10, "monthly", paid(2025, [-10, -10, -10]))("2026-01")).toBe(10);
    // Never paid at 12: that's a price typed in ahead of the change.
    expect(learnPlanAmount(-12, "monthly", paid(2025, [-10, -10, -10]))("2026-01")).toBe(12);
  });

  it("follows a price rise the plan missed, once it has come twice", () => {
    expect(learnPlanAmount(-10, "monthly", paid(2025, [-10, -10, -10, -12]))("2026-01")).toBe(10);
    expect(learnPlanAmount(-10, "monthly", paid(2025, [-10, -10, -12, -12]))("2026-01")).toBe(12);
  });

  it("does not take a price step for a season", () => {
    const stepped = paid(2024, [...Array(8).fill(-4.5), ...Array(8).fill(-5.99)]);
    const bill = learnPlanAmount(-4.5, "monthly", stepped);
    for (let m = 1; m <= 12; m++) expect(bill(`2026-${String(m).padStart(2, "0")}`)).toBe(5.99);
  });

  it("expects holiday pay in May, more surely each year", () => {
    const year = [2000, 2000, 2000, 2000, 4000, 2000, 2000, 2000, 2000, 2000, 2000, 2000];
    const once = learnPlanAmount(2000, "monthly", paid(2024, year));
    expect(once("2025-05")).toBe(3000);
    expect(once("2025-06")).toBe(2000);
    expect(learnPlanAmount(2000, "monthly", paid(2024, [...year, ...year]))("2026-05")).toBeCloseTo(3333, 0);
  });

  it("learns a winter from an energy bill", () => {
    const year = [200, 180, 150, 110, 80, 60, 60, 60, 80, 120, 160, 190];
    const bill = learnPlanAmount(-120, "monthly", paid(2024, [...year, ...year]));
    expect(bill("2026-01")).toBeGreaterThan(160);
    expect(bill("2026-07")).toBeLessThan(85);
  });
});
