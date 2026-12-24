import { describe, expect, it } from "vitest";
import {
  learnTransfers,
  lowestPoint,
  projectBalance,
  shiftDays,
  typicalWeek,
  type TransferLeg,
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

describe("learnTransfers", () => {
  const leg = (date: string, amount: number, counterpartId: string | null = "joint") => ({
    date,
    amount,
    counterpartId,
  });
  const learn = (legs: TransferLeg[], asOf: string, today: string, until: string, start = "2020-01-01") =>
    learnTransfers(legs, () => start, asOf, today, until);
  const standing = (...args: Parameters<typeof learn>) => learn(...args).dated;
  const steady = [leg("2026-03-26", -300), leg("2026-04-26", -300), leg("2026-05-26", -350)];

  it("carries a monthly transfer on, starting this month if it is still to come", () => {
    expect(standing(steady, "2026-06-10", "2026-06-10", "2026-08-01")).toEqual([
      { date: "2026-06-26", amount: -300 },
      { date: "2026-07-26", amount: -300 },
    ]);
  });

  it("does not repeat a month that already had its transfer", () => {
    const legs = [...steady, leg("2026-06-05", -300)];
    expect(standing(legs, "2026-06-10", "2026-06-10", "2026-08-01").map((e) => e.date)).toEqual([
      "2026-07-26",
    ]);
  });

  it("keeps a habit alive when the last statement isn't imported yet", () => {
    expect(
      standing(steady, "2026-06-22", "2026-07-20", "2026-08-01").map((e) => e.date),
    ).toEqual(["2026-07-26"]);
    expect(standing(steady, "2026-07-20", "2026-07-20", "2026-08-01")).toEqual([]);
  });

  it("needs all three months, the same account and the same direction", () => {
    expect(standing(steady.slice(1), "2026-06-10", "2026-06-10", "2026-08-01")).toEqual([]);
    const mixed = [steady[0], leg("2026-04-26", -300, "savings"), leg("2026-05-26", 300)];
    expect(standing(mixed, "2026-06-10", "2026-06-10", "2026-08-01")).toEqual([]);
  });

  it("clamps the 31st to a short month and crosses the year", () => {
    const legs = [leg("2026-08-31", 50), leg("2026-10-31", 50), leg("2026-09-30", 50)];
    expect(standing(legs, "2026-11-10", "2026-11-10", "2027-02-28").map((e) => e.date)).toEqual([
      "2026-11-30",
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
    ]);
  });
});

describe("learnTransfers, without a rhythm", () => {
  const TODAY = "2026-12-24";
  const topUp = (date: string, amount: number) => ({ date, amount, counterpartId: "save" });
  const learn = (legs: TransferLeg[], start = "2026-04-01") =>
    learnTransfers(legs, () => start, TODAY, TODAY, "2027-03-24");

  it("averages top-ups that skip a month instead of dropping them", () => {
    const learned = learn(
      ["04", "05", "06", "07", "08", "09", "11"].map((m) => topUp(`2026-${m}-15`, m === "09" ? 1200 : 600)),
    );
    expect(learned.dated).toEqual([]);
    // 4800 over eight months and 24 days of December: 547, recent months first.
    expect(learned.monthlyIn).toBeGreaterThan(480);
    expect(learned.monthlyIn).toBeLessThan(600);
  });

  it("averages top-ups that come every month but always differ", () => {
    const learned = learn([topUp("2026-09-03", 200), topUp("2026-10-20", 1000), topUp("2026-11-11", 600)], "2026-09-01");
    expect(learned.dated).toEqual([]);
    // 1800 over three months and 24 days: 477.
    expect(learned.monthlyIn).toBeGreaterThan(430);
    expect(learned.monthlyIn).toBeLessThan(520);
  });

  it("gives the other account the exact opposite", () => {
    const legs = [topUp("2026-07-03", 200), topUp("2026-09-20", 1000), topUp("2026-11-11", 600)];
    const other = learn(legs.map((l) => ({ ...l, amount: -l.amount })));
    expect(other.monthlyOut).toBe(learn(legs).monthlyIn);
    expect(other.monthlyIn).toBe(0);
  });

  it("does not repeat one big move of savings", () => {
    const months = ["06", "08", "09", "11"];
    const withMove = [...months.map((m) => topUp(`2026-${m}-15`, 300)), topUp("2026-10-02", 20000)];
    expect(learn(withMove).monthlyIn).toBeLessThan(400);
    expect(learn([topUp("2026-10-02", 20000)]).monthlyIn).toBe(0);
  });

  it("lets go of transfers that stopped", () => {
    expect(learn(["04", "05", "07", "08"].map((m) => topUp(`2026-${m}-15`, 300))).monthlyIn).toBe(0);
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
