/**
 * Filing a pot transaction under a budget line that has no category of its
 * own: the line gets a pot category under the row's category, and the row's
 * spend lands on that line.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import type { NextRequest } from "next/server";
import { setupTestDb, type TestDb } from "@/lib/test-db";
import type { PotCategory, PotDetails } from "@/types/api";

const USER = "pot-line-user";
const OTHER = "pot-line-other";

let actor = USER;
vi.mock("@/lib/auth", () => ({
  withUser: async (handler: (userId: string) => Promise<Response>) => {
    try {
      return await handler(actor);
    } catch (e) {
      if (e instanceof Response) return e;
      throw e;
    }
  },
}));

let testDb: TestDb;
const NOW = new Date().toISOString();

beforeAll(async () => {
  testDb = await setupTestDb("pot-lines-route");
});
afterAll(() => testDb.cleanup());

beforeEach(async () => {
  actor = USER;
  await testDb.reset();
  for (const id of [USER, OTHER]) {
    await testDb.client.execute({
      sql: `INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)`,
      args: [id, id, `${id}@test.dev`],
    });
  }
  await testDb.client.execute({
    sql: `INSERT INTO accounts (id, user_id, name, type, currency, initial_balance, sort_order, created_at, updated_at)
          VALUES ('acc-1', ?, 'Main', 'checking', 'EUR', 0, 0, ?, ?)`,
    args: [USER, NOW, NOW],
  });
  for (const [id, name] of [
    ["c-transport", "Transport"],
    ["c-food", "Food"],
  ]) {
    await testDb.client.execute({
      sql: `INSERT INTO categories (id, user_id, name, created_at) VALUES (?, ?, ?, ?)`,
      args: [id, USER, name, NOW],
    });
  }
  for (const [id, userId] of [
    ["costa-rica", USER],
    ["japan", USER],
    ["theirs", OTHER],
  ]) {
    await testDb.client.execute({
      sql: `INSERT INTO transaction_groups (id, user_id, name, created_at) VALUES (?, ?, ?, ?)`,
      args: [id, userId, id, NOW],
    });
  }
});

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (url: string, method: string, body?: unknown) =>
  new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as unknown as NextRequest;

const fileUnder = async (potId: string, lineId: string, parentCategoryId = "c-transport") => {
  const { POST } = await import("../lines/route");
  return POST(req(`http://test/api/pots/${potId}/lines`, "POST", { lineId, parentCategoryId }), params(potId));
};
const lines = async (potId: string) => {
  const { GET } = await import("../lines/route");
  return (await GET(req(`http://test/api/pots/${potId}/lines`, "GET"), params(potId))).json();
};
const create = async (potId: string, name: string, parentCategoryId = "c-transport") => {
  const { POST } = await import("../categories/route");
  return POST(req(`http://test/api/pots/${potId}/categories`, "POST", { name, parentCategoryId }), params(potId));
};
const createOk = async (potId: string, name: string, parent?: string): Promise<PotCategory> => {
  const res = await create(potId, name, parent);
  expect(res.status).toBe(201);
  return res.json();
};
const list = async (potId: string): Promise<PotCategory[]> => {
  const { GET } = await import("../categories/route");
  return (await GET(req(`http://test/api/pots/${potId}/categories`, "GET"), params(potId))).json();
};
const putBudget = async (potId: string, body: unknown) => {
  const { PUT } = await import("../budget/route");
  return PUT(req(`http://test/api/pots/${potId}/budget`, "PUT", body), params(potId));
};
const details = async (potId: string): Promise<PotDetails> => {
  const { GET } = await import("../details/route");
  return (await GET(req(`http://test/api/pots/${potId}/details`, "GET"), params(potId))).json();
};
const categorize = async (body: Record<string, unknown>) => {
  const { PUT } = await import("@/app/api/transactions/categorize/route");
  return PUT(req("http://test/api/transactions/categorize", "PUT", body));
};
const tx = (id: string, amount: number, potId: string | null, categoryId: string | null, potCategoryId: string | null = null) =>
  testDb.client.execute({
    sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, group_id, pot_category_id, created_at)
          VALUES (?, ?, 'acc-1', '2026-07-14', 't', ?, 'expense', ?, ?, ?, ?)`,
    args: [id, USER, amount, categoryId, potId, potCategoryId, NOW],
  });
const potCategoryOf = async (txId: string) =>
  (await testDb.client.execute({ sql: `SELECT pot_category_id AS p FROM transactions WHERE id = ?`, args: [txId] }))
    .rows[0].p;


describe("POST /api/pots/[id]/lines", () => {
  const setUp = async () => {
    expect(
      (
        await putBudget("costa-rica", {
          total: 650,
          lines: [
            { name: "Liftpas", amount: 440 },
            { name: "Locker", amount: 42 },
            { name: "Ski's", amount: 168 },
          ],
        })
      ).status,
    ).toBe(200);
    const all: { id: string; name: string }[] = await lines("costa-rica");
    return Object.fromEntries(all.map((l) => [l.name, l.id]));
  };

  it("makes a pot category for the line and lands the row's spend on it", async () => {
    const ids = await setUp();
    const res = await fileUnder("costa-rica", ids.Locker);
    expect(res.status).toBe(200);
    const locker: PotCategory = await res.json();
    expect(locker).toMatchObject({ potId: "costa-rica", parentCategoryId: "c-transport", name: "Locker" });

    await tx("t-1", -42, "costa-rica", "c-transport");
    expect((await categorize({ transactionId: "t-1", categoryId: "c-transport", potCategoryId: locker.id })).status).toBe(200);
    expect(await potCategoryOf("t-1")).toBe(locker.id);

    const d = await details("costa-rica");
    expect(d.budget.lines.find((l) => l.name === "Locker")).toMatchObject({ spent: 42, potCategoryIds: [locker.id] });
    expect(d.budget.unplanned.spent).toBe(0);
  });

  it("reuses the line's pot category on a second pick instead of making another", async () => {
    const ids = await setUp();
    const first: PotCategory = await (await fileUnder("costa-rica", ids.Liftpas)).json();
    const second: PotCategory = await (await fileUnder("costa-rica", ids.Liftpas)).json();
    expect(second.id).toBe(first.id);
    expect(await list("costa-rica")).toHaveLength(1);
    // Under another parent it's a separate pot category, on the same line.
    const food: PotCategory = await (await fileUnder("costa-rica", ids.Liftpas, "c-food")).json();
    expect(food.id).not.toBe(first.id);
    const liftpas = (await lines("costa-rica")).find((l: { id: string }) => l.id === ids.Liftpas);
    expect(liftpas.potCategoryIds.sort()).toEqual([first.id, food.id].sort());
  });

  it("won't take a same-named pot category off another line", async () => {
    const ids = await setUp();
    const locker = await createOk("costa-rica", "Locker");
    await putBudget("costa-rica", {
      total: 650,
      lines: [
        { name: "Liftpas", amount: 440, potCategoryIds: [locker.id] },
        { name: "Locker", amount: 42 },
        { name: "Ski's", amount: 168 },
      ],
    });
    const fresh = Object.fromEntries(
      ((await lines("costa-rica")) as { id: string; name: string }[]).map((l) => [l.name, l.id]),
    );
    expect(ids.Locker).toBeDefined();
    expect((await fileUnder("costa-rica", fresh.Locker)).status).toBe(409);
  });

  it("refuses someone else's pot, a line of another pot, or a parent that isn't the user's", async () => {
    const ids = await setUp();
    expect((await fileUnder("theirs", ids.Locker)).status).toBe(404);
    expect((await fileUnder("japan", ids.Locker)).status).toBe(404);
    expect((await fileUnder("costa-rica", ids.Locker, "c-nope")).status).toBe(404);
    expect((await fileUnder("costa-rica", "no-such-line")).status).toBe(404);
  });
});
