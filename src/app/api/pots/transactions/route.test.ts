import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { setupTestDb, type TestDb } from "@/lib/test-db";

const USER = "pot-tx-user";

vi.mock("@/lib/auth", () => ({
  withUser: async (handler: (userId: string) => Promise<Response>) => handler(USER),
}));

let testDb: TestDb;

beforeAll(async () => {
  testDb = await setupTestDb("pots-transactions-route");
});
afterAll(async () => {
  await testDb.cleanup();
});
beforeEach(async () => {
  await testDb.reset();
  const now = new Date().toISOString();
  await testDb.client.execute({
    sql: `INSERT INTO "user" (id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    args: [USER, USER, `${USER}@test.dev`, Date.now(), Date.now()],
  });
  await testDb.client.execute({
    sql: `INSERT INTO accounts (id, user_id, name, type, currency, initial_balance, sort_order, created_at, updated_at)
          VALUES ('acc-1', ?, 'Checking', 'checking', 'EUR', 0, 0, ?, ?)`,
    args: [USER, now, now],
  });
  await testDb.client.execute({
    sql: `INSERT INTO transaction_groups (id, user_id, name, created_at) VALUES ('pot-1', ?, 'ULV', ?)`,
    args: [USER, now],
  });
});

const post = (body: unknown) =>
  import("./route").then(({ POST }) =>
    POST(
      new Request("http://x/api/pots/transactions", {
        method: "POST",
        body: JSON.stringify(body),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
    ),
  );

describe("POST /api/pots/transactions — split parents", () => {
  it("refuses to add a split parent to a pot — it's a pure wrapper, its children can join individually", async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, is_split_parent, created_at)
            VALUES ('tx-parent', ?, 'acc-1', '2026-08-05', 'Hypotheek', -900, 'expense', 1, ?)`,
      args: [USER, now],
    });

    const res = await post({ potId: "pot-1", transactionId: "tx-parent" });
    expect(res.status).toBe(409);

    const row = await testDb.client.execute({
      sql: `SELECT group_id FROM transactions WHERE id = 'tx-parent' AND user_id = ?`,
      args: [USER],
    });
    expect(row.rows[0].group_id).toBeNull();
  });

  it("still adds a normal transaction (including a split child) to a pot", async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, created_at)
            VALUES ('tx-plain', ?, 'acc-1', '2026-08-05', 'Groceries', -20, 'expense', ?)`,
      args: [USER, now],
    });

    const res = await post({ potId: "pot-1", transactionId: "tx-plain" });
    expect(res.status).toBe(200);

    const row = await testDb.client.execute({
      sql: `SELECT group_id FROM transactions WHERE id = 'tx-plain' AND user_id = ?`,
      args: [USER],
    });
    expect(row.rows[0].group_id).toBe("pot-1");
  });
});

// A pot sums its rows into one total drawn in one currency, and nothing in
// FinTrack converts between currencies — so a dollar row in a euro pot is a
// number wrong by the exchange rate wearing a euro sign. See @/lib/one-currency.
describe("POST /api/pots/transactions — one currency per pot", () => {
  const groupIdOf = async (id: string) =>
    (
      await testDb.client.execute({
        sql: `SELECT group_id FROM transactions WHERE id = ? AND user_id = ?`,
        args: [id, USER],
      })
    ).rows[0].group_id;

  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO accounts (id, user_id, name, type, currency, initial_balance, sort_order, created_at, updated_at)
            VALUES ('acc-usd', ?, 'Revolut USD', 'checking', 'USD', 0, 1, ?, ?)`,
      args: [USER, now, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, created_at)
            VALUES ('tx-usd', ?, 'acc-usd', '2026-12-08', 'Hotel', -220, 'expense', ?)`,
      args: [USER, now],
    });
  });

  it("refuses a dollar row for a pot already holding euro rows", async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, group_id, created_at)
            VALUES ('tx-eur', ?, 'acc-1', '2026-12-06', 'Exchanged to USD', -480, 'expense', 'pot-1', ?)`,
      args: [USER, now],
    });

    const res = await post({ potId: "pot-1", transactionId: "tx-usd" });
    expect(res.status).toBe(409);
    // Names both currencies: "they don't match" is not a message anyone can
    // act on, and it proves this is the currency guard, not another 409.
    expect((await res.json()).error).toMatch(/EUR.*USD/);
    expect(await groupIdOf("tx-usd")).toBeNull();
  });

  it("lets a dollar row into an empty pot — the first row sets the currency", async () => {
    const res = await post({ potId: "pot-1", transactionId: "tx-usd" });
    expect(res.status).toBe(200);
    expect(await groupIdOf("tx-usd")).toBe("pot-1");
  });

  it("then refuses a euro row for the pot the dollar row just settled", async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, created_at)
            VALUES ('tx-eur', ?, 'acc-1', '2026-12-06', 'Exchanged to USD', -480, 'expense', ?)`,
      args: [USER, now],
    });

    expect((await post({ potId: "pot-1", transactionId: "tx-usd" })).status).toBe(200);
    expect((await post({ potId: "pot-1", transactionId: "tx-eur" })).status).toBe(409);
    expect(await groupIdOf("tx-eur")).toBeNull();
  });

  it("still takes a second row in the currency the pot already holds", async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, group_id, created_at)
            VALUES ('tx-eur', ?, 'acc-1', '2026-12-06', 'Flight', -300, 'expense', 'pot-1', ?)`,
      args: [USER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, created_at)
            VALUES ('tx-eur-2', ?, 'acc-1', '2026-12-07', 'Car rental', -150, 'expense', ?)`,
      args: [USER, now],
    });

    const res = await post({ potId: "pot-1", transactionId: "tx-eur-2" });
    expect(res.status).toBe(200);
    expect(await groupIdOf("tx-eur-2")).toBe("pot-1");
  });
});

// A pot that was already mixed before the one-currency rule existed. The
// rule still refuses, and the message has to name the currency of the row
// being added — not whichever of the pot's own currencies came back first.
describe("POST /api/pots/transactions — a pot left mixed from before", () => {
  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO accounts (id, user_id, name, type, currency, initial_balance, sort_order, created_at, updated_at)
            VALUES ('acc-usd', ?, 'Revolut USD', 'checking', 'USD', 0, 1, ?, ?)`,
      args: [USER, now, now],
    });
    // Written straight to the table: the API would refuse this pairing now.
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, group_id, created_at)
            VALUES ('mix-eur', ?, 'acc-1', '2026-12-01', 'Flight', -300, 'expense', 'pot-1', ?),
                   ('mix-usd', ?, 'acc-usd', '2026-12-02', 'Hotel', -220, 'expense', 'pot-1', ?)`,
      args: [USER, now, USER, now],
    });
  });

  it("names the added row's own currency, not another row's", async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, created_at)
            VALUES ('add-eur', ?, 'acc-1', '2026-12-06', 'Car rental', -150, 'expense', ?)`,
      args: [USER, now],
    });

    const res = await post({ potId: "pot-1", transactionId: "add-eur" });
    expect(res.status).toBe(409);
    const { error } = await res.json();
    // The row added is EUR; the pot's clashing currency is USD. Reading these
    // the other way round is the bug this covers.
    expect(error).toMatch(/holds USD/);
    expect(error).toMatch(/in EUR/);

    const row = await testDb.client.execute({
      sql: `SELECT group_id FROM transactions WHERE id = 'add-eur' AND user_id = ?`,
      args: [USER],
    });
    expect(row.rows[0].group_id).toBeNull();
  });
});
