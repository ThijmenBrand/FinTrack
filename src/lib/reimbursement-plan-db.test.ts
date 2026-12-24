import { describe, it, expect, afterAll } from "vitest";
import { setupTestDb } from "./test-db";

// Must run before the lazy `@/db` proxy first connects (see test-db.ts).
const testDb = await setupTestDb("reimbursement-plan");
afterAll(() => testDb.cleanup());

const { db } = await import("@/db");
const { transactions } = await import("@/db/schema");
const { effectiveExpenseAmount } = await import("./reimbursement-sql");

describe("effectiveExpenseAmount query plan", () => {
  it("starts from the expense's links, not from every transaction of the user", async () => {
    // The production indexes that tempted the planner into the wrong order:
    // it read the whole transactions table once per expense.
    for (const ddl of [
      "CREATE INDEX i1 ON transactions(user_id, group_id)",
      "CREATE INDEX i2 ON reimbursement_links(expense_id)",
      "CREATE UNIQUE INDEX i3 ON reimbursement_links(reimbursement_id, expense_id)",
    ])
      await testDb.client.execute(ddl);

    const { sql, params } = db
      .select({ amount: effectiveExpenseAmount() })
      .from(transactions)
      .toSQL();
    const plan = await testDb.client.execute({
      sql: `EXPLAIN QUERY PLAN ${sql}`,
      args: params as string[],
    });
    const steps = plan.rows.map((r) => String(r.detail));
    const links = steps.findIndex((s) => /^SEARCH rl /.test(s));
    const rows = steps.findIndex((s) => /^SEARCH r /.test(s));
    expect(links).toBeGreaterThanOrEqual(0);
    expect(rows).toBeGreaterThan(links);
    expect(steps[links]).toContain("expense_id=?");
    expect(steps[rows]).toContain("(id=?)");
  });
});
