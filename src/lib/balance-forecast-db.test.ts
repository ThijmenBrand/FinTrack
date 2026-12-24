/**
 * What the balance forecast counts, and that it counts it once: every row is
 * either a plan, a transfer, a pot or everyday spending.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setupTestDb } from "./test-db";
import { shiftDays } from "./balance-forecast";

const testDb = await setupTestDb("balance-forecast");
const { getBalanceForecast } = await import("./balance-forecast-db");
const { db } = await import("@/db");
const { accountMembers, accounts, categories, recurringTransactions, transactionGroups, transactions } =
  await import("@/db/schema");

const ME = "bf-me";
const OWNER = "bf-owner";
const TODAY = new Date().toISOString().slice(0, 10);
const iso = (offset: number) => shiftDays(TODAY, offset);
/** The 10th of the month `back` months ago. */
const tenth = (back: number) => {
  const [y, m] = TODAY.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 - back, 10)).toISOString().slice(0, 10);
};

let seq = 0;
type Row = typeof transactions.$inferInsert;
const tx = (accountId: string, date: string, amount: number, extra: Partial<Row> = {}) =>
  db.insert(transactions).values({
    id: `tx-${++seq}`,
    userId: ME,
    accountId,
    date,
    description: "row",
    amount,
    type: amount < 0 ? "expense" : "income",
    ...extra,
  });

async function transfer(from: string, to: string, date: string, amount: number, planId?: string) {
  const a = `tx-${++seq}`;
  const b = `tx-${++seq}`;
  await tx(from, date, -amount, { id: a, type: "internal_transfer", linkedTransactionId: b, recurringTransactionId: planId });
  await tx(to, date, amount, { id: b, type: "internal_transfer", linkedTransactionId: a });
}

const plan = (id: string, amount: number, offset: number, accountId = "main", userId = ME) =>
  db.insert(recurringTransactions).values({
    id,
    userId,
    accountId,
    description: id,
    amount,
    type: amount < 0 ? "expense" : "income",
    frequency: "yearly",
    dayOfMonth: Number(iso(offset).slice(8, 10)),
    monthOfYear: Number(iso(offset).slice(5, 7)),
    startDate: "2020-01-01",
  });

const forecast = async (id = "main") =>
  (await getBalanceForecast(ME, 3)).find((a) => a.id === id)!;
const at = (f: { points: { date: string; value: number }[] }, offset: number) =>
  f.points.find((p) => p.date === iso(offset))!.value;

beforeEach(async () => {
  await testDb.reset();
  await testDb.client.execute(
    `INSERT INTO "user" (id, name, email) VALUES ('${ME}','Bob','me@test.dev'), ('${OWNER}','Alice','alice@test.dev')`,
  );
  await db.insert(accounts).values([
    { id: "main", userId: ME, name: "Checking", type: "checking", initialBalance: 1000 },
    { id: "save", userId: ME, name: "Savings", type: "savings", initialBalance: 500 },
    { id: "etf", userId: ME, name: "Broker", type: "investment", currentValue: 9999 },
    { id: "hers", userId: OWNER, name: "Joint", type: "joint", initialBalance: 200 },
    { id: "private", userId: OWNER, name: "Private", type: "checking", initialBalance: 77 },
  ]);
});
afterAll(() => testDb.cleanup());

describe("getBalanceForecast", () => {
  it("moves each account by its own plans", async () => {
    await plan("bill", -100, 10);
    await plan("bonus", 40, 20, "save");

    const main = await forecast();
    expect(main.points[0]).toEqual({ date: TODAY, value: 1000, margin: 0 });
    expect(at(main, 9)).toBe(1000);
    expect(at(main, 10)).toBe(900);
    expect(main.lowest).toMatchObject({ date: iso(10), value: 900 });
    expect(main.hasIncoming).toBe(false);
    expect(at(await forecast("save"), 20)).toBe(540);
  });

  it("skips an occurrence that is already paid", async () => {
    await plan("bill", -100, 3);
    await tx("main", iso(0), -100, { recurringTransactionId: "bill" });
    expect(at(await forecast(), 30)).toBe(900);
  });

  it("estimates everyday spending without plans, pots or transfers in it", async () => {
    await db.insert(transactionGroups).values({ id: "pot", userId: ME, name: "Trip" });
    // Ten weeks: never three whole months, which would be learned per month.
    for (let week = 0; week < 10; week++) {
      const date = iso(-1 - week * 7);
      await tx("main", date, -70);
      await tx("main", date, -500, { groupId: "pot" });
      await tx("main", date, -500, { recurringTransactionId: "gone" });
    }
    // Once: a transfer that keeps happening is carried on.
    await tx("main", iso(-1), -500, { type: "internal_transfer" });
    // The first day of history has to reach back the full ten weeks.
    await tx("main", iso(-75), 1);

    const main = await forecast();
    expect(main.weeklySpend).toBe(70);
    expect(at(main, 7)).toBeCloseTo(main.points[0].value - 70, 2);
  });

  it("puts a transaction entered ahead on its own date", async () => {
    await tx("main", iso(5), -300);
    const main = await forecast();
    expect(at(main, 0)).toBe(1000);
    expect(at(main, 4)).toBe(1000);
    expect(at(main, 5)).toBe(700);
  });

  it("keeps a monthly transfer going on both sides", async () => {
    for (const back of [1, 2, 3]) await transfer("main", "save", tenth(back), 50);
    const [main, save] = [await forecast(), await forecast("save")];
    const moved = main.points[0].value - main.points.at(-1)!.value;
    expect(moved).toBeGreaterThanOrEqual(100);
    expect(save.points.at(-1)!.value - save.points[0].value).toBe(moved);
  });

  it("gives the receiving account the other half of a planned transfer", async () => {
    await plan("to-savings", -60, 15);
    await transfer("main", "save", iso(-100), 60, "to-savings");
    const [main, save] = [await forecast(), await forecast("save")];
    // Yearly plan paid 100 days ago: the occurrence 115 days later is that one.
    expect(at(main, 15) - at(main, 14)).toBe(0);
    expect(at(save, 15) - at(save, 14)).toBe(0);

    await testDb.client.execute(`UPDATE recurring_transactions SET frequency = 'monthly'`);
    const [main2, save2] = [await forecast(), await forecast("save")];
    expect(at(main2, 15) - at(main2, 14)).toBe(-60);
    expect(at(save2, 15) - at(save2, 14)).toBe(60);
  });

  it("takes what a dated pot has left from the account that pays for it", async () => {
    await db.insert(transactionGroups).values([
      { id: "trip", userId: ME, name: "Trip", targetAmount: 400, targetDate: iso(30) },
      { id: "old", userId: ME, name: "Old", targetAmount: 400, targetDate: iso(30), archivedAt: TODAY },
    ]);
    await tx("save", iso(-2), -150, { groupId: "trip" });
    expect(at(await forecast("save"), 30)).toBe(100); // 500 − 150 − 250
    expect(at(await forecast(), 30)).toBe(1000);
  });

  it("covers shared accounts, and neither investments nor strangers' accounts", async () => {
    await db.insert(accountMembers).values({
      accountId: "hers",
      email: "me@test.dev",
      userId: ME,
      role: "viewer",
      invitedBy: OWNER,
      acceptedAt: TODAY,
    } as typeof accountMembers.$inferInsert);
    await plan("rent", -80, 10, "hers", OWNER);
    const all = await getBalanceForecast(ME, 3);
    expect(all.map((a) => a.id).sort()).toEqual(["hers", "main", "save"]);
    expect(at(all.find((a) => a.id === "hers")!, 10)).toBe(120);
  });

  /** Three years of €10 a day, plus whatever `extra` adds per month. */
  async function years(extra: (month: string) => Partial<Row>[]) {
    const rows: Row[] = [];
    const [y, m] = TODAY.split("-").map(Number);
    for (let back = 36; back >= 0; back--) {
      const month = new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 7);
      const base = { userId: ME, accountId: "main", description: "row", type: "expense" as const };
      for (let day = 1; day <= 28; day += 3) {
        rows.push({ ...base, date: `${month}-${String(day).padStart(2, "0")}`, amount: -30, name: day % 2 ? "Shop" : "Cafe" });
      }
      for (const e of extra(month)) rows.push({ ...base, date: `${month}-08`, amount: 0, ...e });
    }
    const past = rows.filter((r) => r.date < TODAY);
    for (let i = 0; i < past.length; i += 100) {
      await db.insert(transactions).values(past.slice(i, i + 100).map((r) => ({ ...r, id: `tx-${++seq}` })));
    }
  }
  const year = async () => (await getBalanceForecast(ME, 12)).find((a) => a.id === "main")!;
  const spentIn = (f: Awaited<ReturnType<typeof year>>, month: string) => {
    const inMonth = f.points.filter((p) => p.date.startsWith(month));
    const before = f.points[f.points.indexOf(inMonth[0]) - 1];
    return before.value - inMonth.at(-1)!.value;
  };
  /** The calendar month `ahead` months from now. */
  const monthAhead = (ahead: number) => {
    const [y, m] = TODAY.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 + ahead, 1)).toISOString().slice(0, 7);
  };

  it("expects a holiday in the month it always is, and says so", async () => {
    await db.insert(categories).values({ id: "cat-trip", userId: ME, name: "Travel" });
    await db.insert(transactionGroups).values({ id: "trips", userId: ME, name: "Trips" });
    const summer = monthAhead(6);
    // Paid from a pot, at uneven dates and prices, so no payee rhythm explains it.
    await years((month) =>
      month.slice(5) === summer.slice(5)
        ? [{ amount: -900 - Number(month.slice(3, 4)) * 60, groupId: "trips", categoryId: "cat-trip" }]
        : [],
    );
    const f = await year();
    expect(spentIn(f, summer)).toBeGreaterThan(900);
    expect(spentIn(f, monthAhead(3))).toBeLessThan(450);
    expect(f.notable).toContainEqual(expect.objectContaining({ month: summer, category: "Travel" }));
    expect(f.points.at(-1)!.margin).toBeGreaterThan(0);

    // Planning this year's trip replaces the learned one instead of adding to it.
    await db.insert(transactionGroups).values({
      id: "this-year", userId: ME, name: "This year", targetAmount: 1300, targetDate: `${summer}-10`,
    });
    const planned = await year();
    expect(spentIn(planned, summer)).toBeGreaterThan(1300);
    expect(spentIn(planned, summer)).toBeLessThan(1300 + 450);
  });

  it("puts a yearly bill on its day and keeps it out of the monthly spending", async () => {
    const due = monthAhead(4);
    await years((month) =>
      month.slice(5) === due.slice(5) ? [{ amount: -600, name: "Gemeente Belastingen" }] : [],
    );
    const f = await year();
    const i = f.points.findIndex((p) => p.date === `${due}-08`);
    expect(f.points[i - 1].value - f.points[i].value).toBeGreaterThan(600);
    expect(f.points[i].value - f.points[i + 1].value).toBeLessThan(20);
    expect(f.weeklySpend).toBeLessThan(90);
  });

  it("uses what a bill costs now, not what the plan still says", async () => {
    await plan("stream", -10, 10);
    await testDb.client.execute(`UPDATE recurring_transactions SET frequency = 'monthly'`);
    for (const [days, amount] of [[-81, -10], [-51, -14], [-20, -14]] as const) {
      await tx("main", iso(days), amount, { recurringTransactionId: "stream" });
    }
    const main = await forecast();
    expect(at(main, 9) - at(main, 10)).toBe(14);
  });

  it("does not count an unlinked payment of a plan as everyday spending too", async () => {
    await plan("Gym", -30, 10);
    for (let i = 0; i < 6; i++) await tx("main", iso(-3 - i * 17), -30, { name: "Gym" });
    await tx("main", iso(-125), 1);
    expect((await forecast()).weeklySpend).toBe(0);
  });

  /** The `day`th of the month `back` months ago. */
  const inMonth = (back: number, day: number) => {
    const [y, m] = TODAY.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1 - back, day)).toISOString().slice(0, 10);
  };
  /** €1800 a month, eight months long, at shops with no rhythm of their own. */
  async function spend1800() {
    for (let back = 1; back <= 8; back++) {
      for (const day of [3, 8, 13, 18, 23, 28]) {
        await tx("main", inMonth(back, day), -300, { name: `Shop ${back}-${day}` });
      }
    }
  }
  const change = (f: { points: { value: number }[] }) => f.points.at(-1)!.value - f.points[0].value;

  it("keeps an account near zero that irregular top-ups keep near zero", async () => {
    await spend1800();
    // Nothing two months ago, double the month before that.
    for (const [back, amount] of [[1, 1800], [3, 3600], [4, 1800], [5, 1800], [6, 1800], [7, 1800], [8, 1800]]) {
      await transfer("save", "main", inMonth(back, 15), amount);
    }
    const [main, save] = [await forecast(), await forecast("save")];
    // Without the top-ups this fell by about 5400.
    expect(Math.abs(change(main))).toBeLessThan(600);
    expect(main.hasIncoming).toBe(true);
    expect(main.weeklySpend).toBeGreaterThan(400);
    // The money has to come from somewhere.
    expect(change(save)).toBeLessThan(-4500);
  });

  it("counts top-ups that alternate between two savings accounts", async () => {
    await db.insert(accounts).values({ id: "save2", userId: ME, name: "Savings 2", type: "savings", initialBalance: 0 });
    await spend1800();
    for (let back = 1; back <= 8; back++) {
      await transfer(back % 2 ? "save" : "save2", "main", inMonth(back, 15), 1800);
    }
    expect(Math.abs(change(await forecast()))).toBeLessThan(600);
  });

  it("counts a planned transfer once when its payments were never linked", async () => {
    await plan("row", -500, 15);
    await testDb.client.execute(`UPDATE recurring_transactions SET frequency = 'monthly'`);
    for (let back = 1; back <= 6; back++) await transfer("main", "save", inMonth(back, 15), 500);
    const [main, save] = [await forecast(), await forecast("save")];
    const drops = main.points.filter((p, i) => i > 0 && p.value !== main.points[i - 1].value);
    expect(change(main)).toBe(-500 * drops.length);
    expect(drops.length).toBeLessThanOrEqual(4);
    expect(change(save)).toBe(500 * drops.length);
  });

  it("keeps a transfer to an account that isn't forecast, planned over there", async () => {
    await plan("deposit", 100, 15, "etf");
    for (const back of [1, 2, 3]) {
      const [a, b] = [`tx-${++seq}`, `tx-${++seq}`];
      await tx("main", tenth(back), -100, { id: a, type: "internal_transfer", linkedTransactionId: b });
      await tx("etf", tenth(back), 100, {
        id: b, type: "internal_transfer", linkedTransactionId: a, recurringTransactionId: "deposit",
      });
    }
    expect(change(await forecast())).toBeLessThanOrEqual(-200);
  });

  it("counts income that comes at odd times and in odd amounts", async () => {
    await spend1800();
    for (let back = 1; back <= 8; back++) {
      await tx("main", inMonth(back, ((back * 7) % 27) + 1), 1500 + (back % 3) * 300, { name: `Client ${back}` });
    }
    const main = await forecast();
    // Without the income this fell by about 5400.
    expect(Math.abs(change(main))).toBeLessThan(700);
    expect(main.hasIncoming).toBe(true);
  });

  it("does not expect a former salary or a windfall again", async () => {
    await spend1800();
    for (let back = 5; back <= 8; back++) await tx("main", inMonth(back, 24), 1800, { name: "Old Employer" });
    await tx("main", inMonth(2, 6), 9000, { name: "Inheritance" });
    expect(change(await forecast())).toBeLessThan(-4500);
  });
});
