import { describe, expect, it } from "vitest";
import {
  habitualTransfers,
  lowestPoint,
  projectBalance,
  shiftDays,
  typicalWeek,
} from "./balance-forecast";

const END = "2026-06-28";
/** One payment per week, newest week first. */
const weekly = (...amounts: number[]) =>
  amounts.map((a, i) => ({ date: shiftDays(END, -7 * i), amount: -a }));

describe("typicalWeek", () => {
  it("averages the weeks it has", () => {
    expect(typicalWeek(weekly(100, 120, 80, 100), shiftDays(END, -27), END)).toBe(100);
  });

  it("caps a week with a one-off instead of letting it raise the year", () => {
    // Median 100, so the 900 week counts as 200.
    expect(typicalWeek(weekly(100, 900, 100, 100), shiftDays(END, -27), END)).toBe(125);
  });

  it("calls the odd payment on a quiet account no everyday spending", () => {
    expect(typicalWeek(weekly(0, 0, 500, 0, 0), shiftDays(END, -34), END)).toBe(0);
  });

  it("still sees spending that happens a few times a month", () => {
    const rows = weekly(0, 80, 0, 0, 0, 0, 100, 0, 60, 0, 0, 0, 0);
    expect(typicalWeek(rows, shiftDays(END, -90), END)).toBe(20);
  });

  it("nets a reimbursement off, but never below zero", () => {
    const rows = [...weekly(100, 100, 100, 100), { date: END, amount: 400 }];
    expect(typicalWeek(rows, shiftDays(END, -27), END)).toBe(75);
  });

  it("says nothing on less than four weeks", () => {
    expect(typicalWeek(weekly(100, 100, 100), shiftDays(END, -26), END)).toBeNull();
  });

  it("ignores rows older than the window", () => {
    const rows = weekly(...new Array(20).fill(50));
    expect(typicalWeek(rows, shiftDays(END, -400), END)).toBe(50);
  });
});

describe("habitualTransfers", () => {
  const leg = (date: string, amount: number, counterpartId: string | null = "joint") => ({
    date,
    amount,
    counterpartId,
  });
  const steady = [leg("2026-03-26", -300), leg("2026-04-26", -300), leg("2026-05-26", -350)];

  it("carries a monthly transfer on, starting this month if it is still to come", () => {
    expect(habitualTransfers(steady, "2026-06-10", "2026-06-10", "2026-08-01")).toEqual([
      { date: "2026-06-26", amount: -300 },
      { date: "2026-07-26", amount: -300 },
    ]);
  });

  it("does not repeat a month that already had its transfer", () => {
    const legs = [...steady, leg("2026-06-05", -300)];
    expect(habitualTransfers(legs, "2026-06-10", "2026-06-10", "2026-08-01").map((e) => e.date)).toEqual([
      "2026-07-26",
    ]);
  });

  it("keeps a habit alive when the last statement isn't imported yet", () => {
    expect(
      habitualTransfers(steady, "2026-06-22", "2026-07-20", "2026-08-01").map((e) => e.date),
    ).toEqual(["2026-07-26"]);
    expect(habitualTransfers(steady, "2026-07-20", "2026-07-20", "2026-08-01")).toEqual([]);
  });

  it("needs all three months, the same account and the same direction", () => {
    expect(habitualTransfers(steady.slice(1), "2026-06-10", "2026-06-10", "2026-08-01")).toEqual([]);
    const mixed = [steady[0], leg("2026-04-26", -300, "savings"), leg("2026-05-26", 300)];
    expect(habitualTransfers(mixed, "2026-06-10", "2026-06-10", "2026-08-01")).toEqual([]);
  });

  it("clamps the 31st to a short month and crosses the year", () => {
    const legs = [leg("2026-08-31", 50), leg("2026-10-31", 50), leg("2026-09-30", 50)];
    expect(habitualTransfers(legs, "2026-11-10", "2026-11-10", "2027-02-28").map((e) => e.date)).toEqual([
      "2026-11-30",
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
    ]);
  });
});

describe("projectBalance", () => {
  it("starts on today's balance and takes a week's spending over seven days", () => {
    const points = projectBalance(1000, [], () => 10, "2026-03-27", "2026-04-03");
    expect(points[0]).toEqual({ date: "2026-03-27", value: 1000 });
    expect(points).toHaveLength(8); // across the DST change, no day lost
    expect(points.at(-1)).toEqual({ date: "2026-04-03", value: 930 });
  });

  it("books an overdue bill tomorrow", () => {
    const points = projectBalance(
      100,
      [{ date: "2026-03-25", amount: -40 }, { date: "2026-03-29", amount: 10 }],
      () => 0,
      "2026-03-27",
      "2026-03-30",
    );
    expect(points.map((p) => p.value)).toEqual([100, 60, 70, 70]);
  });
});

describe("lowestPoint", () => {
  it("is the first day at the lowest value, never today", () => {
    const points = projectBalance(0, [{ date: "2026-01-03", amount: 50 }, { date: "2026-01-02", amount: 20 }], () => 0, "2026-01-01", "2026-01-05");
    expect(lowestPoint(points)).toEqual({ date: "2026-01-02", value: 20 });
    expect(lowestPoint(points.slice(0, 1))).toBeNull();
  });
});
