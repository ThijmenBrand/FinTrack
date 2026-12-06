/**
 * The Pots page's month rollup: what pots dated in the month have promised
 * and not yet spent. A saving pot owes its unfunded remainder, a spending pot
 * its unspent plan, a dated pot without a total nothing (but is listed).
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { setupTestDb } from "./test-db";

const testDb = await setupTestDb("dashboard-month-commitments");

const { getMonthCommitments } = await import("@/app/(app)/_lib/dashboard-queries");
const { db } = await import("@/db");
const { replacePotBudget } = await import("@/lib/pot-budget-db");

const ME = "month-me";
const NOW = new Date().toISOString();
const TODAY = "2026-12-05";
const commitments = () => getMonthCommitments(ME, "2026-12-01", "2026-12-31", TODAY);

afterAll(() => testDb.cleanup());

beforeEach(async () => {
  await testDb.reset();
  await testDb.client.execute({
    sql: `INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)`,
    args: [ME, ME, `${ME}@test.dev`],
  });
  await testDb.client.execute({
    sql: `INSERT INTO accounts (id, user_id, name, type, currency, initial_balance, sort_order, created_at, updated_at)
          VALUES ('acc', ?, 'Main', 'checking', 'EUR', 0, 0, ?, ?)`,
    args: [ME, NOW, NOW],
  });
  await testDb.client.execute({
    sql: `INSERT INTO categories (id, user_id, name, color, created_at) VALUES ('c-ski', ?, 'Ski', '#111111', ?)`,
    args: [ME, NOW],
  });
});

const pot = (
  id: string,
  opts: { total?: number | null; date?: string; funded?: number; archived?: boolean } = {},
) =>
  testDb.client.execute({
    sql: `INSERT INTO transaction_groups (id, user_id, name, category_id, target_amount, target_date, funded_amount, archived_at, created_at)
          VALUES (?, ?, ?, 'c-ski', ?, ?, ?, ?, ?)`,
    args: [
      id,
      ME,
      id,
      opts.total === undefined ? 1000 : opts.total,
      opts.date ?? "2026-12-20",
      opts.funded ?? 0,
      opts.archived ? NOW : null,
      NOW,
    ],
  });

describe("getMonthCommitments", () => {
  it("owes a saving pot's unfunded remainder, and nothing once it is overfunded", async () => {
    await pot("half", { funded: 400 });
    await pot("over", { funded: 1500 });
    const byId = Object.fromEntries((await commitments()).map((p) => [p.id, p]));
    expect(byId.half).toMatchObject({ phase: "saving", committed: 600 });
    expect(byId.over).toMatchObject({ phase: "saving", committed: 0 });
  });

  // Spending already sits in the budget, and usually draws on the funding:
  // count neither twice.
  it("doesn't count what a saving pot already spent on top of the budget", async () => {
    await pot("deposit", { funded: 200 });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, group_id, created_at)
            VALUES ('t0', ?, 'acc', ?, 'deposit', -300, 'expense', 'c-ski', 'deposit', ?)`,
      args: [ME, TODAY, NOW],
    });
    expect(await commitments()).toMatchObject([{ id: "deposit", phase: "saving", committed: 700 }]);
  });

  it("owes an itemized plan's unspent part, whatever its funding says", async () => {
    await pot("trip", { funded: 1000 });
    await db.transaction((tx) =>
      replacePotBudget(tx, ME, "trip", {
        total: 1000,
        lines: [{ name: "Hotel", amount: 1000, categoryIds: ["c-ski"], children: [] }],
      }),
    );
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, group_id, created_at)
            VALUES ('t1', ?, 'acc', ?, 'hotel', -300, 'expense', 'c-ski', 'trip', ?)`,
      args: [ME, TODAY, NOW],
    });
    expect(await commitments()).toMatchObject([{ id: "trip", phase: "spending", committed: 700 }]);
  });

  it("lists a pot with only a date, committing nothing", async () => {
    await pot("weekend", { total: null });
    expect(await commitments()).toMatchObject([{ id: "weekend", phase: "none", committed: 0 }]);
  });

  it("leaves out pots dated outside the month, and archived ones", async () => {
    await pot("november", { date: "2026-11-30" });
    await pot("january", { date: "2027-01-01" });
    await pot("archived", { archived: true });
    expect(await commitments()).toEqual([]);
  });
});
