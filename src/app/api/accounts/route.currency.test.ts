/**
 * An account's currency through the accounts API.
 *
 * Two rules, both of them about something that fails silently otherwise. The
 * column is handed to Intl.NumberFormat wherever a balance is drawn, and that
 * throws on anything that isn't a currency code — so junk in this field takes
 * down every page showing the account. And a bank sync keeps only the rows
 * whose currency is the account's, so changing it under a live link leaves the
 * sync fetching and discarding, for good, without a word.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { setupTestDb, type TestDb } from "@/lib/test-db";

const USER = "currency-user";

vi.mock("@/lib/auth", () => ({
  withUser: async (handler: (userId: string) => Promise<Response>) => {
    try {
      return await handler(USER);
    } catch (e) {
      if (e instanceof Response) return e;
      throw e;
    }
  },
}));

let testDb: TestDb;
const exec = (sql: string, args: (string | number | null)[] = []) =>
  testDb.client.execute({ sql, args });

beforeAll(async () => {
  testDb = await setupTestDb("accounts-currency");
});
afterAll(() => testDb.cleanup());

beforeEach(async () => {
  await testDb.reset();
  await exec(`INSERT INTO "user" (id, name, email) VALUES (?, ?, ?)`, [USER, USER, `${USER}@test.dev`]);
});

async function post(body: Record<string, unknown>) {
  const { POST } = await import("./route");
  const res = await POST(
    new Request("http://t/api/accounts", { method: "POST", body: JSON.stringify(body) }) as never,
  );
  return { status: res.status, body: await res.json() };
}

async function put(body: Record<string, unknown>) {
  const { PUT } = await import("./route");
  const res = await PUT(
    new Request("http://t/api/accounts", { method: "PUT", body: JSON.stringify(body) }) as never,
  );
  return { status: res.status, body: await res.json() };
}

const currencyOf = async (id: string) =>
  (await exec(`SELECT currency FROM accounts WHERE id = ?`, [id])).rows[0].currency;

/** A bank account feeding `accountId`, as linking one leaves things. */
async function feedFromBank(accountId: string) {
  const now = new Date().toISOString();
  await exec(
    `INSERT INTO bank_credentials (id, user_id, app_id, certificate_pem, certificate_fingerprint, certificate_not_after, private_key_enc, status, created_at, updated_at)
     VALUES ('cur-cred', ?, '11111111-2222-3333-4444-555555555555', 'pem', 'fp', ?, 'v1:x', 'verified', ?, ?)`,
    [USER, now, now, now],
  );
  await exec(
    `INSERT INTO bank_connections (id, user_id, credential_id, aspsp_name, aspsp_country, session_id_enc, status, available_accounts, created_at, updated_at)
     VALUES ('cur-conn', ?, 'cur-cred', 'Revolut', 'NL', 'v1:x', 'active', '[]', ?, ?)`,
    [USER, now, now],
  );
  await exec(
    `INSERT INTO bank_account_links (id, user_id, account_id, connection_id, external_uid, sync_from, created_at, updated_at)
     VALUES ('cur-link', ?, ?, 'cur-conn', 'uid-1', '2026-09-01', ?, ?)`,
    [USER, accountId, now, now],
  );
}

describe("creating an account", () => {
  it("stores the currency upper-cased", async () => {
    const res = await post({ name: "Revolut USD", type: "checking", currency: "usd" });
    expect(res.status).toBe(201);
    expect(await currencyOf(res.body.id)).toBe("USD");
  });

  it("defaults to EUR when none is sent", async () => {
    const res = await post({ name: "Checking", type: "checking" });
    expect(await currencyOf(res.body.id)).toBe("EUR");
  });

  it("refuses anything that isn't a currency code", async () => {
    for (const currency of ["", "E", "EURO", "€", 7, { code: "EUR" }]) {
      expect((await post({ name: "X", type: "checking", currency })).status).toBe(400);
    }
    expect((await exec(`SELECT id FROM accounts`)).rows).toHaveLength(0);
  });
});

describe("changing an account's currency", () => {
  async function account(currency = "EUR") {
    const res = await post({ name: "Revolut", type: "checking", currency });
    return res.body.id as string;
  }

  it("goes through on an account no bank feeds", async () => {
    const id = await account();
    expect((await put({ id, currency: "USD" })).status).toBe(200);
    expect(await currencyOf(id)).toBe("USD");
  });

  it("refuses junk", async () => {
    const id = await account();
    expect((await put({ id, currency: "EURO" })).status).toBe(400);
    expect(await currencyOf(id)).toBe("EUR");
  });

  // The sync would keep fetching dollars into a euro account and discarding
  // every row, silently, until someone went looking.
  it("is refused while a bank account feeds it", async () => {
    const id = await account();
    await feedFromBank(id);
    const res = await put({ id, currency: "USD" });
    expect(res.status).toBe(409);
    expect(await currencyOf(id)).toBe("EUR");
  });

  it("leaves other edits to a bank-fed account alone", async () => {
    const id = await account();
    await feedFromBank(id);
    expect((await put({ id, name: "Revolut EUR", currency: "EUR" })).status).toBe(200);
    const [row] = (await exec(`SELECT name, currency FROM accounts WHERE id = ?`, [id])).rows;
    expect(row).toMatchObject({ name: "Revolut EUR", currency: "EUR" });
  });
});

// A pot and a budget plan each add their rows into one total and nothing
// converts between currencies, so both refuse a mix when it is made. Changing
// the currency here would make that mix afterwards, behind the guard — which
// is the same silent failure this file exists for. See @/lib/one-currency.
describe("changing the currency of an account a pot or budget counts on", () => {
  async function account(currency = "EUR") {
    const res = await post({ name: "Revolut", type: "checking", currency });
    return res.body.id as string;
  }

  /** The account joins a budget plan, as adding it to one leaves things. */
  async function putInBudget(accountId: string) {
    const now = new Date().toISOString();
    await exec(
      `INSERT INTO budget_plans (id, user_id, name, is_main, created_at, updated_at)
       VALUES ('cur-plan', ?, 'Household', 1, ?, ?)`,
      [USER, now, now],
    );
    await exec(`UPDATE accounts SET budget_id = 'cur-plan' WHERE id = ?`, [accountId]);
  }

  /** A row on the account, parked in a pot. */
  async function parkRowInPot(accountId: string) {
    const now = new Date().toISOString();
    await exec(
      `INSERT INTO transaction_groups (id, user_id, name, created_at)
       VALUES ('cur-pot', ?, 'Costa Rica', ?)`,
      [USER, now],
    );
    await exec(
      `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, group_id, created_at)
       VALUES ('cur-tx', ?, ?, '2026-12-06', 'Exchanged to USD', -480, 'expense', 'cur-pot', ?)`,
      [USER, accountId, now],
    );
  }

  it("is refused while the account is in a budget, and names the budget", async () => {
    const id = await account();
    await putInBudget(id);
    const res = await put({ id, currency: "USD" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Household/);
    expect(await currencyOf(id)).toBe("EUR");
  });

  it("is refused while a row of its sits in a pot, and names the pot", async () => {
    const id = await account();
    await parkRowInPot(id);
    const res = await put({ id, currency: "USD" });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Costa Rica/);
    expect(await currencyOf(id)).toBe("EUR");
  });

  // The refusal is about THIS account being load-bearing, not about a pot or
  // a budget existing somewhere in the user's data.
  it("goes through when the pot and the budget hold another account's rows", async () => {
    const other = await account();
    const id = await account("EUR");
    await putInBudget(other);
    await parkRowInPot(other);
    expect((await put({ id, currency: "USD" })).status).toBe(200);
    expect(await currencyOf(id)).toBe("USD");
  });

  it("leaves a row of the account alone when it is in no pot", async () => {
    const id = await account();
    const now = new Date().toISOString();
    await exec(
      `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, created_at)
       VALUES ('cur-loose', ?, ?, '2026-12-06', 'Groceries', -20, 'expense', ?)`,
      [USER, id, now],
    );
    expect((await put({ id, currency: "USD" })).status).toBe(200);
    expect(await currencyOf(id)).toBe("USD");
  });

  it("leaves other edits alone, and re-sending the same currency stays a no-op", async () => {
    const id = await account();
    await putInBudget(id);
    expect((await put({ id, name: "Revolut EUR", currency: "eur" })).status).toBe(200);
    const [row] = (await exec(`SELECT name, currency FROM accounts WHERE id = ?`, [id])).rows;
    expect(row).toMatchObject({ name: "Revolut EUR", currency: "EUR" });
  });
});
