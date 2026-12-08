/**
 * What the year-in-review is summed from, and the promise that it agrees with
 * Insights.
 *
 * The whole feature rests on one claim: a figure on a Wrapped slide is the
 * same figure Insights shows for the same range. These tests assert that
 * directly, against the same primitives both read — including the places where
 * Insights does something surprising (pot spend floored in the headline,
 * signed in the month series) and Wrapped must copy the surprise rather than
 * quietly improve on it.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { setupTestDb } from "@/lib/test-db";

const testDb = await setupTestDb("wrapped-build");

const { buildWrapped } = await import("./build");
const { db } = await import("@/db");
const {
  accountMembers,
  accounts,
  categories,
  recurringTransactions,
  reimbursementLinks,
  statResets,
  transactionGroups,
  transactions,
} = await import("@/db/schema");

const ME = "wrapped-me";
const OWNER = "wrapped-owner";
const STRANGER = "wrapped-stranger";
/** A closed year, so nothing here depends on today's date. */
const YEAR = 2024;
let seq = 0;

type TxOpts = {
  id?: string;
  userId?: string;
  accountId?: string;
  date?: string;
  description?: string;
  name?: string | null;
  type?: "income" | "expense" | "internal_transfer" | "reimbursement";
  categoryId?: string | null;
  groupId?: string | null;
  isSplitParent?: boolean;
  parentTransactionId?: string | null;
};

function tx(amount: number, opts: TxOpts = {}) {
  const id = opts.id ?? `tx-${++seq}`;
  return db
    .insert(transactions)
    .values({
      id,
      userId: opts.userId ?? ME,
      accountId: opts.accountId ?? "acc-mine",
      date: opts.date ?? `${YEAR}-03-10`,
      description: opts.description ?? "Shop",
      name: opts.name ?? null,
      amount,
      type: opts.type ?? (amount < 0 ? "expense" : "income"),
      categoryId: opts.categoryId ?? null,
      groupId: opts.groupId ?? null,
      isSplitParent: opts.isSplitParent ?? false,
      parentTransactionId: opts.parentTransactionId ?? null,
    })
    .then(() => id);
}

/**
 * Enough rows, spread over enough months, to clear the eligibility gate.
 *
 * Returns what it put where, so a test can assert `fill.perMonth[1] + 100`
 * instead of a magic number — the filler is scaffolding, and a test that had
 * to know its shape by heart would break every time the gate moved.
 */
interface Fill {
  total: number;
  /** Euros of filler spending per financial month index, 0-11. */
  perMonth: number[];
  /** Euros of filler spending per weekday, 0 = Sunday. */
  perWeekday: number[];
}

async function fillToEligible(
  opts: { prefix?: string; year?: number; day?: number } = {},
): Promise<Fill> {
  const year = opts.year ?? YEAR;
  const prefix = opts.prefix ?? "fill";
  const day = String(opts.day ?? 15).padStart(2, "0");
  const fill: Fill = {
    total: 0,
    perMonth: Array(12).fill(0),
    perWeekday: Array(7).fill(0),
  };
  for (let i = 0; i < 26; i++) {
    const monthIndex = i % 10;
    const date = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${day}`;
    await tx(-1, { id: `${prefix}-${i}`, date, description: "Filler" });
    fill.total += 1;
    fill.perMonth[monthIndex] += 1;
    fill.perWeekday[new Date(`${date}T00:00:00`).getDay()] += 1;
  }
  return fill;
}

/** Build for `ME` with calendar months, on a fixed "now" inside 2025. */
const build = (year = YEAR, startDay = 1) =>
  buildWrapped(ME, year, startDay, new Date("2025-06-01T12:00:00Z"));

beforeEach(async () => {
  await testDb.reset();
  seq = 0;
  await testDb.client.execute(
    `INSERT INTO "user" (id, name, email) VALUES
       ('${ME}','Bob','me@test.dev'),
       ('${OWNER}','Alice','alice@test.dev'),
       ('${STRANGER}','Eve','eve@test.dev')`,
  );
  await db.insert(accounts).values([
    { id: "acc-mine", userId: ME, name: "Mine", type: "checking" },
    { id: "acc-joint", userId: OWNER, name: "Joint", type: "checking" },
    { id: "acc-hidden", userId: STRANGER, name: "Hidden", type: "checking" },
  ]);
  await db.insert(categories).values([
    { id: "cat-food", userId: ME, name: "Food", color: "#ff0000" },
    { id: "cat-fun", userId: ME, name: "Fun", color: "#00ff00" },
  ]);
});
afterAll(() => testDb.cleanup());

describe("eligibility", () => {
  it("refuses a year with too few transactions", async () => {
    await tx(-10);
    await tx(-10, { date: `${YEAR}-05-10` });

    const r = await build();

    expect(r.status).toBe("insufficient");
    if (r.status !== "insufficient") throw new Error("unreachable");
    expect(r.txCount).toBe(2);
    expect(r.months).toBe(2);
  });

  it("refuses a year crammed into one month, however many rows", async () => {
    for (let i = 0; i < 40; i++) {
      await tx(-5, { id: `one-${i}`, date: `${YEAR}-07-0${(i % 9) + 1}` });
    }

    const r = await build();

    expect(r.status).toBe("insufficient");
  });
});

describe("headline totals", () => {
  it("adds income, nets reimbursements off expenses and counts real movement", async () => {
    await fillToEligible();
    await tx(3000, { type: "income", id: "salary" });
    const expense = await tx(-300, { id: "dinner" });
    const refund = await tx(120, { type: "reimbursement", id: "refund" });
    await db.insert(reimbursementLinks).values({
      id: "rl-1",
      reimbursementId: refund,
      expenseId: expense,
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.totals.income).toBe(3000);
    // 26 fillers at 1, plus 300 − 120 reimbursed.
    expect(r.totals.expenses).toBe(26 + 180);
    expect(r.totals.net).toBe(3000 - 206);
    // The reimbursement is neither income nor expense, so it isn't counted.
    expect(r.totals.txCount).toBe(26 + 2);
  });

  it("never lets an over-reimbursed expense read as negative spend", async () => {
    await fillToEligible();
    const expense = await tx(-50, { id: "over" });
    const refund = await tx(500, { type: "reimbursement", id: "over-refund" });
    await db.insert(reimbursementLinks).values({
      id: "rl-over",
      reimbursementId: refund,
      expenseId: expense,
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    // The 50 is wiped out, not turned into −450 of "spending".
    expect(r.totals.expenses).toBe(26);
  });

  it("keeps internal transfers out of both sides", async () => {
    await fillToEligible();
    await tx(-900, { type: "internal_transfer", id: "out" });
    await tx(900, { type: "internal_transfer", id: "in" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.totals.income).toBe(0);
    expect(r.totals.expenses).toBe(26);
  });

  it("counts a split's children, not its wrapper, and the row once", async () => {
    await fillToEligible();
    await tx(-100, { id: "parent", isSplitParent: true });
    await tx(-60, { id: "child-a", parentTransactionId: "parent", categoryId: "cat-food" });
    await tx(-40, { id: "child-b", parentTransactionId: "parent", categoryId: "cat-fun" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    // 100 of spending, counted once — not 200, and not twice.
    expect(r.totals.expenses).toBe(26 + 100);
    expect(r.totals.txCount).toBe(26 + 1);
  });
});

describe("pots", () => {
  beforeEach(async () => {
    await db.insert(transactionGroups).values({
      id: "pot-1",
      userId: ME,
      name: "Holiday",
      categoryId: "cat-fun",
    });
  });

  it("adds a pot's net spend to the headline and to its category", async () => {
    await fillToEligible();
    await tx(-200, { id: "pot-spend", groupId: "pot-1" });
    await tx(-50, { id: "pot-spend-2", groupId: "pot-1" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.totals.expenses).toBe(26 + 250);
    const fun = r.categories.find((c) => c.categoryId === "cat-fun");
    expect(fun?.total).toBe(250);
  });

  it("treats a pot that netted positive as no spending at all", async () => {
    await fillToEligible();
    await tx(-100, { id: "pot-out", groupId: "pot-1" });
    await tx(400, { id: "pot-in", groupId: "pot-1", type: "income" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    // Floored at 0 — the pot didn't "earn" 300 of negative spending.
    expect(r.totals.expenses).toBe(26);
    expect(r.categories.find((c) => c.categoryId === "cat-fun")).toBeUndefined();
  });

  it("keeps the month series SIGNED, the way the Insights bars are", async () => {
    // This is the documented edge in docs/wrapped-design.md §1.1: the headline
    // floors pot spend per pot over the year, the month series doesn't. The
    // two therefore need not agree, and copying that is the point — a Wrapped
    // that silently floored per month would disagree with the Insights chart
    // sitting next to it.
    const fill = await fillToEligible();
    await tx(-100, { id: "pot-out", groupId: "pot-1", date: `${YEAR}-02-10` });
    await tx(400, {
      id: "pot-in",
      groupId: "pot-1",
      date: `${YEAR}-11-10`,
      type: "income",
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    // February: the pot spend on top of whatever filler sits there.
    expect(r.months[1].expenses).toBe(fill.perMonth[1] + 100);
    // November: the credit comes back SIGNED, pulling the month negative.
    expect(r.months[10].expenses).toBe(fill.perMonth[10] - 400);
    // And so the twelve do NOT sum to the headline here.
    const summed = r.months.reduce((s, m) => s + m.expenses, 0);
    expect(summed).not.toBe(r.totals.expenses);
  });
});

describe("months and weekdays", () => {
  it("tiles the year when no pot nets positive", async () => {
    await fillToEligible();
    await tx(-500, { date: `${YEAR}-01-15` });
    await tx(2000, { date: `${YEAR}-06-15`, type: "income" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    const expenses = r.months.reduce((s, m) => s + m.expenses, 0);
    const income = r.months.reduce((s, m) => s + m.income, 0);
    expect(Math.round(expenses * 100) / 100).toBe(r.totals.expenses);
    expect(Math.round(income * 100) / 100).toBe(r.totals.income);
  });

  it("follows the financial month when the start day isn't the 1st", async () => {
    // Day 26, so every filler lands after the 25th boundary and inside the
    // shifted year — on the 15th they would fall in the year before.
    await fillToEligible({ day: 26 });
    // With startDay 25, financial year 2024 runs 25 Jan 2024 – 24 Jan 2025,
    // so this row is the LAST month of the year, not the first of the next.
    await tx(-777, { id: "late", date: "2025-01-10" });

    const r = await build(YEAR, 25);
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.from).toBe("2024-01-25");
    expect(r.to).toBe("2025-01-24");
    expect(r.months[11].expenses).toBe(777);
    // And the first month is the one that starts on 25 Jan, not 1 Jan.
    expect(r.months[0].from).toBe("2024-01-25");
  });

  it("files spending under the weekday it happened on", async () => {
    const fill = await fillToEligible();
    // 2024-03-09 is a Saturday.
    await tx(-400, { id: "sat", date: `${YEAR}-03-09` });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.weekdays[6].total).toBe(fill.perWeekday[6] + 400);
  });
});

describe("categories", () => {
  it("nets income booked to a category against its spending", async () => {
    await fillToEligible();
    await tx(-300, { id: "rent", categoryId: "cat-food" });
    await tx(100, { id: "share", categoryId: "cat-food", type: "income" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.categories.find((c) => c.categoryId === "cat-food")?.total).toBe(200);
  });

  it("drops a category that nets to nothing, rather than showing €0", async () => {
    await fillToEligible();
    await tx(-100, { id: "paid", categoryId: "cat-fun" });
    await tx(100, { id: "paid-back", categoryId: "cat-fun", type: "income" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.categories.find((c) => c.categoryId === "cat-fun")).toBeUndefined();
  });

  it("keeps the uncategorized bucket, and leaves naming it to the viewer", async () => {
    // The bucket must be THERE — dropping it would make the shares lie. Its
    // name must NOT be, because the payload outlives the request that built
    // it and the word belongs in the reader's language, not the builder's.
    await fillToEligible();

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    const none = r.categories.find((c) => c.categoryId === null);
    expect(none).toBeDefined();
    expect(none?.name).toBeNull();
    expect(none?.share).toBeCloseTo(1, 5);
  });
});

describe("merchants", () => {
  it("buckets case- and space-insensitively on description, like Insights", async () => {
    await fillToEligible();
    await tx(-30, { id: "m1", description: "Albert Heijn" });
    await tx(-20, { id: "m2", description: "  albert heijn " });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    const ah = r.merchants.find((m) => m.label.toLowerCase().includes("albert"));
    expect(ah?.total).toBe(50);
    expect(ah?.count).toBe(2);
  });

  it("stays gross: income to the same merchant doesn't net off", async () => {
    await fillToEligible();
    await tx(-80, { id: "g1", description: "Gym" });
    await tx(80, { id: "g2", description: "Gym", type: "income" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    // Insights' topMerchants sums expenses only; Wrapped matches it.
    expect(r.merchants.find((m) => m.label === "Gym")?.total).toBe(80);
  });
});

describe("the biggest single expense", () => {
  it("picks it after reimbursements, not before", async () => {
    await fillToEligible();
    const big = await tx(-900, { id: "big", description: "Flights" });
    await tx(-400, { id: "mid", description: "Sofa", categoryId: "cat-food" });
    const rl = await tx(850, { type: "reimbursement", id: "big-refund" });
    await db.insert(reimbursementLinks).values({
      id: "rl-big",
      reimbursementId: rl,
      expenseId: big,
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    // The 900 is really 50 once paid back, so the sofa is the biggest.
    expect(r.biggest?.label).toBe("Sofa");
    expect(r.biggest?.amount).toBe(400);
    expect(r.biggest?.categoryName).toBe("Food");
  });

  it("prefers the counterparty name over the free-text description", async () => {
    await fillToEligible();
    await tx(-500, { id: "named", name: "IKEA", description: "BEA NR:1234 IKEA" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.biggest?.label).toBe("IKEA");
  });
});

describe("recurring plans", () => {
  it("costs a plan by its own cadence over the year", async () => {
    await fillToEligible();
    await db.insert(recurringTransactions).values({
      id: "plan-1",
      userId: ME,
      accountId: "acc-mine",
      description: "Streaming",
      amount: -10,
      type: "expense",
      frequency: "monthly",
      dayOfMonth: 1,
      startDate: `${YEAR}-01-01`,
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.plans).toHaveLength(1);
    expect(r.plans[0].yearlyAmount).toBe(120);
    expect(r.plansTotal).toBe(120);
  });

  it("counts only the part of the year a plan was actually running", async () => {
    await fillToEligible();
    await db.insert(recurringTransactions).values({
      id: "plan-2",
      userId: ME,
      accountId: "acc-mine",
      description: "Half year",
      amount: -10,
      type: "expense",
      frequency: "monthly",
      dayOfMonth: 1,
      startDate: `${YEAR}-07-01`,
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.plans[0].yearlyAmount).toBe(60);
  });

  it("leaves income plans out of what the year cost", async () => {
    await fillToEligible();
    await db.insert(recurringTransactions).values({
      id: "plan-3",
      userId: ME,
      accountId: "acc-mine",
      description: "Salary",
      amount: 3000,
      type: "income",
      frequency: "monthly",
      dayOfMonth: 1,
      startDate: `${YEAR}-01-01`,
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.plans).toHaveLength(0);
  });
});

describe("sharing", () => {
  it("includes the rows of an account shared with me", async () => {
    await fillToEligible();
    await db.insert(accountMembers).values({
      id: "am-1",
      accountId: "acc-joint",
      userId: ME,
      email: "me@test.dev",
      role: "editor",
      acceptedAt: `${YEAR}-01-01`,
    });
    // Lives in the OWNER's space, as every shared row does.
    await tx(-600, { id: "joint", userId: OWNER, accountId: "acc-joint" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.totals.expenses).toBe(26 + 600);
  });

  it("never reaches into an account nobody shared", async () => {
    await fillToEligible();
    await tx(-5000, {
      id: "secret",
      userId: STRANGER,
      accountId: "acc-hidden",
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.totals.expenses).toBe(26);
  });
});

describe("comparison with last year", () => {
  it("compares against the previous financial year", async () => {
    await fillToEligible();
    await fillToEligible({ prefix: "prev", year: YEAR - 1 });
    await tx(-1000, { id: "now", date: `${YEAR}-04-01`, categoryId: "cat-food" });
    await tx(-400, { id: "then", date: `${YEAR - 1}-04-01`, categoryId: "cat-food" });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.comparison?.previousYear).toBe(YEAR - 1);
    expect(r.comparison?.previousExpenses).toBe(26 + 400);
    expect(r.comparison?.expensesDelta).toBe(600);
    expect(r.comparison?.biggestMover?.name).toBe("Food");
    expect(r.comparison?.biggestMover?.delta).toBe(600);
  });

  it("withholds the comparison when a statistics reset sits between the years", async () => {
    // Insights returns `previous: null` in exactly this case; a Wrapped slide
    // that compared anyway would contradict the app next door.
    await fillToEligible();
    await fillToEligible({ prefix: "prev", year: YEAR - 1 });
    await db.insert(statResets).values({
      id: "reset-1",
      userId: ME,
      date: `${YEAR}-01-01`,
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.comparison).toBeNull();
  });

  it("marks a reset that falls inside the year, and ignores an older one", async () => {
    await fillToEligible();
    await db.insert(statResets).values({
      id: "reset-2",
      userId: ME,
      date: `${YEAR}-06-01`,
    });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.resetDate).toBe(`${YEAR}-06-01`);
  });

  it("has nothing to compare when last year is empty", async () => {
    await fillToEligible();

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.comparison).toBeNull();
  });
});

describe("what stayed", () => {
  it("is the share of income that survived the year", async () => {
    const fill = await fillToEligible();
    await tx(1000, { type: "income", id: "pay", date: `${YEAR}-02-01` });
    await tx(-200, { id: "spend", date: `${YEAR}-02-02` });

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    const spent = fill.total + 200;
    expect(r.savingsRate).toBeCloseTo((1000 - spent) / 1000, 6);
    // February is the only month anything came in, so it is the best one.
    expect(r.bestMonthIndex).toBe(1);
  });

  it("is null, not zero, when nothing came in", async () => {
    await fillToEligible();

    const r = await build();
    if (r.status !== "ready") throw new Error("expected a story");

    expect(r.savingsRate).toBeNull();
  });
});
