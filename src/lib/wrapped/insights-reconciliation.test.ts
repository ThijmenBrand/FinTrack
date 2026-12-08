/**
 * The promise the whole feature rests on, asserted against Insights ITSELF.
 *
 * Every other test here states what Insights does and checks Wrapped against
 * that statement. A statement cannot drift with the code: change the rule in
 * `src/app/api/insights/route.ts` and those tests go on passing while the two
 * screens quietly start disagreeing about the same year — which is the one
 * failure a person is guaranteed to notice, because they can put the two side
 * by side.
 *
 * So this calls the real route handler and compares the numbers. The data is
 * chosen to be exactly the awkward cases: a pot that nets POSITIVE over the
 * year (Insights floors pot spend at zero in the headline, and Wrapped copies
 * the flooring rather than improving on it), a reimbursement that nets an
 * expense down, and a split whose children must count once between them.
 *
 * `@/lib/auth` is replaced because the handler is wrapped in `withUser`.
 * Nothing else is: the route's own SQL, its pot flooring, its merchant
 * bucketing and its reimbursement netting all run for real against the same
 * rows Wrapped reads.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { setupTestDb } from "@/lib/test-db";

const ME = "recon-me";
const YEAR = 2024;

vi.mock("@/lib/auth", () => ({
  withUser: (handler: (userId: string) => Promise<Response> | Response) =>
    Promise.resolve(handler(ME)),
}));

const testDb = await setupTestDb("wrapped-recon");

const { buildWrapped } = await import("./build");
const { GET } = await import("@/app/api/insights/route");
const { db } = await import("@/db");
const { accounts, categories, reimbursementLinks, transactionGroups, transactions } =
  await import("@/db/schema");

let seq = 0;

function tx(
  amount: number,
  opts: {
    id?: string;
    date?: string;
    description?: string;
    type?: "income" | "expense" | "internal_transfer" | "reimbursement";
    categoryId?: string | null;
    groupId?: string | null;
    isSplitParent?: boolean;
    parentTransactionId?: string | null;
  } = {},
) {
  const id = opts.id ?? `tx-${++seq}`;
  return db
    .insert(transactions)
    .values({
      id,
      userId: ME,
      accountId: "acc-mine",
      date: opts.date ?? `${YEAR}-03-10`,
      description: opts.description ?? "Shop",
      amount,
      type: opts.type ?? (amount < 0 ? "expense" : "income"),
      categoryId: opts.categoryId ?? null,
      groupId: opts.groupId ?? null,
      isSplitParent: opts.isSplitParent ?? false,
      parentTransactionId: opts.parentTransactionId ?? null,
    })
    .then(() => id);
}

/** What Insights returns for exactly the financial year Wrapped is built for. */
async function insights() {
  const url =
    `http://test/api/insights?dateFrom=${YEAR}-01-01&dateTo=${YEAR}-12-31`;
  const res = await GET(new Request(url) as never);
  return (await res.json()) as {
    summary: { totalIncome: number; totalExpenses: number; txCount: number };
    categoryBreakdown: { categoryId: string | null; total: number }[];
    topMerchants: { description: string; total: number }[];
  };
}

const wrapped = () =>
  buildWrapped(ME, YEAR, 1, new Date("2025-06-01T12:00:00Z"));

beforeEach(async () => {
  await testDb.reset();
  seq = 0;
  await testDb.client.execute(
    `INSERT INTO "user" (id, name, email) VALUES ('${ME}','Bob','me@test.dev')`,
  );
  await db
    .insert(accounts)
    .values({ id: "acc-mine", userId: ME, name: "Mine", type: "checking" });
  await db.insert(categories).values([
    { id: "cat-food", userId: ME, name: "Food", color: "#ff0000" },
    { id: "cat-fun", userId: ME, name: "Fun", color: "#00ff00" },
  ]);

  // Twelve months of ordinary spending, so the year is eligible and the
  // comparison is made over real volume rather than a handful of rows.
  for (let i = 0; i < 26; i++) {
    await tx(-11, {
      id: `fill-${i}`,
      date: `${YEAR}-${String((i % 10) + 1).padStart(2, "0")}-15`,
      description: i % 2 ? "Albert Heijn" : "ALBERT HEIJN  ",
      categoryId: i % 3 === 0 ? "cat-food" : "cat-fun",
    });
  }
});
afterAll(() => testDb.cleanup());

describe("Wrapped agrees with Insights", () => {
  it("on the headline totals, over a plain year", async () => {
    await tx(4000, { date: `${YEAR}-01-05`, description: "Salary" });

    const [i, w] = await Promise.all([insights(), wrapped()]);
    if (w.status !== "ready") throw new Error("expected a story");

    expect(w.totals.income).toBeCloseTo(i.summary.totalIncome, 2);
    expect(w.totals.expenses).toBeCloseTo(i.summary.totalExpenses, 2);
    expect(w.totals.txCount).toBe(i.summary.txCount);
  });

  it("on a pot that nets POSITIVE, which Insights floors at zero", async () => {
    // The surprising one. Money went into the pot and more came back out of
    // it, so the pot's "spend" over the year is negative — and the headline
    // floors it rather than letting a pot subtract from the year's expenses.
    // Wrapped has to floor it the same way or the two screens disagree by
    // the pot's whole balance.
    await db
      .insert(transactionGroups)
      .values({ id: "pot-1", userId: ME, name: "Holiday" });
    await tx(-200, { date: `${YEAR}-05-02`, groupId: "pot-1" });
    await tx(900, { date: `${YEAR}-06-02`, groupId: "pot-1" });

    const [i, w] = await Promise.all([insights(), wrapped()]);
    if (w.status !== "ready") throw new Error("expected a story");

    expect(w.totals.expenses).toBeCloseTo(i.summary.totalExpenses, 2);
  });

  it("on an expense that a reimbursement nets down", async () => {
    const expense = await tx(-300, {
      date: `${YEAR}-04-02`,
      description: "Flights",
      categoryId: "cat-fun",
    });
    const back = await tx(120, {
      date: `${YEAR}-04-20`,
      description: "Flights back",
      type: "reimbursement",
    });
    await db.insert(reimbursementLinks).values({
      id: "rl-1",
      reimbursementId: back,
      expenseId: expense,
    });

    const [i, w] = await Promise.all([insights(), wrapped()]);
    if (w.status !== "ready") throw new Error("expected a story");

    expect(w.totals.expenses).toBeCloseTo(i.summary.totalExpenses, 2);

    // And at category level, where the netting actually lands.
    const fun = i.categoryBreakdown.find((c) => c.categoryId === "cat-fun");
    const wFun = w.categories.find((c) => c.categoryId === "cat-fun");
    expect(wFun?.total).toBeCloseTo(fun?.total ?? 0, 2);
  });

  it("on a split, which counts once between its children", async () => {
    const parent = await tx(-90, {
      date: `${YEAR}-07-03`,
      description: "Supermarket",
      isSplitParent: true,
    });
    await tx(-60, {
      date: `${YEAR}-07-03`,
      description: "Supermarket",
      categoryId: "cat-food",
      parentTransactionId: parent,
    });
    await tx(-30, {
      date: `${YEAR}-07-03`,
      description: "Supermarket",
      categoryId: "cat-fun",
      parentTransactionId: parent,
    });

    const [i, w] = await Promise.all([insights(), wrapped()]);
    if (w.status !== "ready") throw new Error("expected a story");

    expect(w.totals.expenses).toBeCloseTo(i.summary.totalExpenses, 2);
    expect(w.totals.txCount).toBe(i.summary.txCount);
  });

  it("on which merchant was seen most, and for how much", async () => {
    const [i, w] = await Promise.all([insights(), wrapped()]);
    if (w.status !== "ready") throw new Error("expected a story");

    // The filler deliberately writes the same shop two ways, one of them with
    // trailing spaces: both screens bucket on the trimmed, lowercased
    // description, and both label the bucket with MIN(description).
    // Insights calls the field `description` and Wrapped calls it `label`;
    // it is MIN(description) over the bucket in both, which is what makes
    // the two screens name the same shop.
    expect(w.merchants[0].label).toBe(i.topMerchants[0].description);
    expect(w.merchants[0].total).toBeCloseTo(i.topMerchants[0].total, 2);
  });
});
