import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { setupTestDb, type TestDb } from "@/lib/test-db";

const OWNER = "tx-route-owner";
const EDITOR = "tx-route-editor";
const VIEWER = "tx-route-viewer";

// The route only needs the caller's id; everything else is real DB work.
// `actor` is mutable so each test can act as a different member. Mirrors the
// real withUser: requireAccountAccess THROWS a Response for 403/404, which
// the real wrapper catches — this mock must too, or the throw surfaces as an
// unhandled rejection instead of a normal response.
let actor = OWNER;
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

beforeAll(async () => {
  testDb = await setupTestDb("transactions-route");
});
afterAll(async () => {
  await testDb.cleanup();
});
beforeEach(async () => {
  actor = OWNER;
  await testDb.reset();
  const now = new Date().toISOString();
  for (const id of [OWNER, EDITOR, VIEWER]) {
    await testDb.client.execute({
      sql: `INSERT INTO "user" (id, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      args: [id, id, `${id}@test.dev`, Date.now(), Date.now()],
    });
  }
  await testDb.client.execute({
    sql: `INSERT INTO accounts (id, user_id, name, type, currency, initial_balance, sort_order, created_at, updated_at)
          VALUES ('acc-shared', ?, 'Joint', 'joint', 'EUR', 0, 0, ?, ?),
                 ('acc-private', ?, 'Private', 'checking', 'EUR', 0, 1, ?, ?)`,
    args: [OWNER, now, now, OWNER, now, now],
  });
  await testDb.client.execute({
    sql: `INSERT INTO categories (id, user_id, name, created_at) VALUES ('cat-owner', ?, 'Groceries', ?)`,
    args: [OWNER, now],
  });
  await testDb.client.execute({
    sql: `INSERT INTO categories (id, user_id, name, created_at) VALUES ('cat-editor', ?, 'Fun', ?)`,
    args: [EDITOR, now],
  });
  await testDb.client.execute({
    sql: `INSERT INTO account_members (id, account_id, user_id, email, role, accepted_at, created_at)
          VALUES ('am-editor', 'acc-shared', ?, 'editor@test.dev', 'editor', ?, ?),
                 ('am-viewer', 'acc-shared', ?, 'viewer@test.dev', 'viewer', ?, ?)`,
    args: [EDITOR, now, now, VIEWER, now, now],
  });
});

const post = (body: unknown) =>
  import("./route").then(({ POST }) =>
    POST(
      new Request("http://x/api/transactions", {
        method: "POST",
        body: JSON.stringify(body),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
    ),
  );

const get = (query: string) =>
  import("./route").then(({ GET }) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    GET(new Request(`http://x/api/transactions?${query}`) as any),
  );

describe("GET /api/transactions — category filter", () => {
  // A pot's category lives on the pot, not on its members: budgets and insights
  // book the pot's whole net under it, so filtering this endpoint on that
  // category must find the pot too or the two screens disagree.
  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transaction_groups (id, user_id, name, category_id, created_at)
            VALUES ('pot-1', ?, 'ULV', 'cat-owner', ?)`,
      args: [OWNER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, group_id, created_at)
            VALUES ('tx-direct', ?, 'acc-private', '2026-08-09', 'Bar', -20, 'expense', 'cat-owner', NULL, ?),
                   ('tx-potted', ?, 'acc-private', '2026-08-10', 'Pot member', -30, 'expense', NULL, 'pot-1', ?),
                   ('tx-other', ?, 'acc-private', '2026-08-11', 'Unrelated', -99, 'expense', NULL, NULL, ?)`,
      args: [OWNER, now, OWNER, now, OWNER, now],
    });
  });

  it("counts a pot's net under the pot's own category, even when its members are uncategorised", async () => {
    const body = await (await get("categoryId=cat-owner")).json();
    expect(body.totals.expense).toBeCloseTo(-50, 2); // direct 20 + pot net 30
    expect(body.potTotals).toHaveLength(1);
    expect(body.data.map((r: { id: string }) => r.id).sort()).toEqual([
      "tx-direct",
      "tx-potted",
    ]);
  });

  it("still leaves rows outside the category alone", async () => {
    const body = await (await get("categoryId=cat-editor")).json();
    expect(body.pagination.total).toBe(0);
    expect(body.totals.expense).toBeCloseTo(0, 2);
  });
});

describe("GET /api/transactions — split parents", () => {
  // A split parent is a pure money wrapper: its children carry the real
  // categories and count in totals; the parent itself must never show as a
  // top-level row (its children ride along under it) or count in totals.
  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, is_split_parent, created_at)
            VALUES ('tx-parent', ?, 'acc-private', '2026-08-12', 'Big shop', -100, 'expense', NULL, 1, ?)`,
      args: [OWNER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, parent_transaction_id, created_at)
            VALUES ('tx-child-a', ?, 'acc-private', '2026-08-12', 'Groceries part', -40, 'expense', 'cat-owner', 'tx-parent', ?),
                   ('tx-child-b', ?, 'acc-private', '2026-08-12', 'Other part', -60, 'expense', NULL, 'tx-parent', ?)`,
      args: [OWNER, now, OWNER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, created_at)
            VALUES ('tx-normal', ?, 'acc-private', '2026-08-13', 'Unrelated', -10, 'expense', NULL, ?)`,
      args: [OWNER, now],
    });
  });

  it("hides children from the top-level list and attaches them as splits on the parent", async () => {
    const body = await (await get("accountId=acc-private")).json();
    expect(body.pagination.total).toBe(2);
    const ids = body.data.map((r: { id: string }) => r.id).sort();
    expect(ids).toEqual(["tx-normal", "tx-parent"]);

    const parent = body.data.find((r: { id: string }) => r.id === "tx-parent");
    expect(parent.splits.map((s: { id: string }) => s.id).sort()).toEqual([
      "tx-child-a",
      "tx-child-b",
    ]);
  });

  it("totals count the children and exclude the parent wrapper", async () => {
    const body = await (await get("accountId=acc-private")).json();
    // 40 + 60 (children) + 10 (normal) — the -100 parent is not double-counted.
    expect(body.totals.expense).toBeCloseTo(-110, 2);
  });

  it("a category filter matching only a hidden child still surfaces the parent, with every child still attached", async () => {
    const body = await (await get("accountId=acc-private&categoryId=cat-owner")).json();
    expect(body.data.map((r: { id: string }) => r.id)).toEqual(["tx-parent"]);
    const parent = body.data[0];
    // Splits are never filtered server-side — the UI highlights the match.
    expect(parent.splits.map((s: { id: string }) => s.id).sort()).toEqual([
      "tx-child-a",
      "tx-child-b",
    ]);
  });

  it("a search term matching only a hidden child's description surfaces the parent, and totals still count that child", async () => {
    // 'tx-child-a' is the only row whose description contains "Groceries" —
    // not the parent ("Big shop") nor its sibling ("Other part"). Before the
    // fix the list came back empty while totals still showed the -40.
    const body = await (await get("accountId=acc-private&search=Groceries")).json();
    expect(body.data.map((r: { id: string }) => r.id)).toEqual(["tx-parent"]);
    expect(body.data[0].splits.map((s: { id: string }) => s.id).sort()).toEqual([
      "tx-child-a",
      "tx-child-b",
    ]);
    expect(body.totals.expense).toBeCloseTo(-40, 2);
  });

  it("an amount search matching only the parent's total pulls every child into the totals", async () => {
    // A 30/20 split of a -50 parent: neither child's own amount is "50", only
    // the parent's total is. The list already showed the parent (it matches
    // directly); the bug was totals coming back €0 instead of -50.
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, is_split_parent, created_at)
            VALUES ('tx-parent2', ?, 'acc-private', '2026-08-14', 'Big trip', -50, 'expense', 1, ?)`,
      args: [OWNER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, parent_transaction_id, created_at)
            VALUES ('tx-child-c', ?, 'acc-private', '2026-08-14', 'Flight', -30, 'expense', 'tx-parent2', ?),
                   ('tx-child-d', ?, 'acc-private', '2026-08-14', 'Hotel', -20, 'expense', 'tx-parent2', ?)`,
      args: [OWNER, now, OWNER, now],
    });

    const body = await (await get("accountId=acc-private&search=50")).json();
    expect(body.data.map((r: { id: string }) => r.id)).toEqual(["tx-parent2"]);
    expect(body.totals.expense).toBeCloseTo(-50, 2);
  });

  it("reads a period out of the search, totals only that period, and reports how it read it", async () => {
    const body = await (await get("search=unrelated+augustus&today=2026-12-24")).json();
    expect(body.data.map((r: { id: string }) => r.id)).toEqual(["tx-normal"]);
    expect(body.totals.expense).toBeCloseTo(-10, 2);
    expect(body.search.ranges).toEqual([{ from: "2026-08-01", to: "2026-08-31" }]);
    expect((await (await get("search=unrelated+vorige+maand&today=2026-12-24")).json()).pagination.total).toBe(0);
  });

  it("finds a row by its category in another language, and never someone else's row", async () => {
    const body = await (await get("search=boodschappen")).json();
    expect(body.data.map((r: { id: string }) => r.id)).toEqual(["tx-parent"]);
    actor = EDITOR; // shares acc-shared, not acc-private where these rows live
    expect((await (await get("search=boodschappen")).json()).pagination.total).toBe(0);
  });

  it("keeps a parent's splits in the order they were created, not by amount", async () => {
    // Parts written biggest-first, the way a 70/30 rule's sortOrder would.
    // Ordering by amount instead would reverse them, since expense amounts are
    // negative and -30 sorts above -70.
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, is_split_parent, created_at)
            VALUES ('tx-parent3', ?, 'acc-private', '2026-08-15', 'Mortgage', -100, 'expense', 1, '2026-08-15T10:00:00.000Z')`,
      args: [OWNER],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, parent_transaction_id, created_at)
            VALUES ('tx-child-interest', ?, 'acc-private', '2026-08-15', 'Interest', -70, 'expense', 'tx-parent3', '2026-08-15T10:00:01.000Z'),
                   ('tx-child-capital', ?, 'acc-private', '2026-08-15', 'Capital', -30, 'expense', 'tx-parent3', '2026-08-15T10:00:02.000Z')`,
      args: [OWNER, OWNER],
    });

    const body = await (await get("accountId=acc-private&search=Mortgage")).json();
    const parent = body.data.find((r: { id: string }) => r.id === "tx-parent3");
    expect(parent.splits.map((s: { id: string }) => s.id)).toEqual([
      "tx-child-interest",
      "tx-child-capital",
    ]);
  });

  it("uncategorized=true skips a fully-categorized parent, whose own NULL category is just the split wrapper", async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, is_split_parent, created_at)
            VALUES ('tx-parent-done', ?, 'acc-private', '2026-08-16', 'Jumbo', -38.99, 'expense', NULL, 1, ?)`,
      args: [OWNER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, parent_transaction_id, created_at)
            VALUES ('tx-done-a', ?, 'acc-private', '2026-08-16', 'Groceries', -10, 'expense', 'cat-owner', 'tx-parent-done', ?),
                   ('tx-done-b', ?, 'acc-private', '2026-08-16', 'Dining', -28.99, 'expense', 'cat-owner', 'tx-parent-done', ?)`,
      args: [OWNER, now, OWNER, now],
    });

    const body = await (await get("accountId=acc-private&uncategorized=true")).json();
    const ids = body.data.map((r: { id: string }) => r.id).sort();
    // tx-parent still qualifies — its tx-child-b has no category.
    expect(ids).toEqual(["tx-normal", "tx-parent"]);
  });

  it("flattenSplits (the pot picker) offers split children as candidate rows and hides the parent wrapper", async () => {
    const body = await (await get("accountId=acc-private&flattenSplits=true")).json();
    const ids = body.data.map((r: { id: string }) => r.id).sort();
    // A child joins a pot on its own; the parent is a wrapper the pot
    // endpoint refuses, so the picker must not offer it.
    expect(ids).toEqual(["tx-child-a", "tx-child-b", "tx-normal"]);
  });

  it("lists a potted split child when the list is narrowed to that pot", async () => {
    await testDb.client.execute({
      sql: `INSERT INTO transaction_groups (id, user_id, name, created_at)
            VALUES ('pot-split', ?, 'Ski trip', ?)`,
      args: [OWNER, new Date().toISOString()],
    });
    await testDb.client.execute(
      "UPDATE transactions SET group_id = 'pot-split' WHERE id = 'tx-child-a'",
    );

    const body = await (await get("accountId=acc-private&groupId=pot-split")).json();
    // Without the flat view this comes back empty: the one member of the pot
    // is a child, which the top-level list hides.
    expect(body.data.map((r: { id: string }) => r.id)).toEqual(["tx-child-a"]);
    expect(body.data[0].groupName).toBe("Ski trip");
  });

  it("nearDate/nearAmount (the reimbursement picker) offers split children as candidate rows and hides the parent wrapper", async () => {
    const body = await (
      await get("accountId=acc-private&nearDate=2026-08-12&nearAmount=40")
    ).json();
    const ids = body.data.map((r: { id: string }) => r.id);
    expect(ids).toEqual(expect.arrayContaining(["tx-child-a", "tx-child-b", "tx-normal"]));
    expect(ids).not.toContain("tx-parent");
  });
});

describe("GET /api/transactions — the by-pot view", () => {
  const now = new Date().toISOString();
  const row = (id: string, amount: number, extra: Record<string, string | number> = {}) => {
    const cols: Record<string, string | number> = {
      id,
      user_id: OWNER,
      account_id: "acc-private",
      date: "2026-08-12",
      description: id,
      amount,
      type: amount < 0 ? "expense" : "income",
      created_at: now,
      ...extra,
    };
    const names = Object.keys(cols);
    return testDb.client.execute({
      sql: `INSERT INTO transactions (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
      args: Object.values(cols),
    });
  };
  const ids = (body: { data: { id: string }[] }) => body.data.map((r) => r.id).sort();

  beforeEach(async () => {
    await testDb.client.execute({
      sql: `INSERT INTO transaction_groups (id, user_id, name, created_at) VALUES ('pot', ?, 'Trip', ?)`,
      args: [OWNER, now],
    });
    await row("loose", -10);
    await row("potted", -25, { group_id: "pot" });
    await row("whole", -30, { is_split_parent: 1 });
    await row("whole-a", -10, { parent_transaction_id: "whole" });
    await row("whole-b", -20, { parent_transaction_id: "whole" });
    await row("mixed", -100, { is_split_parent: 1 });
    await row("mixed-in", -40, { parent_transaction_id: "mixed", group_id: "pot" });
    await row("mixed-out", -60, { parent_transaction_id: "mixed" });
  });

  it("noPot lists what no pot holds: whole splits as one row, a half-potted one by its loose part", async () => {
    const body = await (await get("noPot=true")).json();
    expect(ids(body)).toEqual(["loose", "mixed-out", "whole"]);
    expect(body.pagination.total).toBe(3);
  });

  it("the pots' nets and the rest add up to the total, which noPot leaves alone", async () => {
    const all = await (await get("")).json();
    const rest = await (await get("noPot=true")).json();
    expect(rest.totals).toEqual(all.totals);
    expect(rest.potTotals).toEqual(all.potTotals);
    expect(rest.potTotals[0].net).toBe(-65);
    expect(rest.noPotNet).toBe(-100);
    expect(rest.noPotNet + rest.potTotals[0].net).toBe(all.totals.net);
    const listed = rest.data.reduce((sum: number, r: { amount: number }) => sum + r.amount, 0);
    expect(listed).toBe(rest.noPotNet);
  });

  it("counts each pot's own members, so a pot fully in view is not partial", async () => {
    await testDb.client.execute({
      sql: `INSERT INTO transaction_groups (id, user_id, name, created_at) VALUES ('pot-2', ?, 'Kitchen', ?)`,
      args: [OWNER, now],
    });
    await row("paint", -15, { group_id: "pot-2" });
    const { potTotals } = await (await get("")).json();
    const kitchen = potTotals.find((p: { groupId: string }) => p.groupId === "pot-2");
    expect(kitchen).toMatchObject({ memberCount: 1, totalMemberCount: 1, isPartial: false });
  });

  it("keeps a pot that was only paid into, without counting the transfer as spending", async () => {
    await testDb.client.execute({
      sql: `INSERT INTO transaction_groups (id, user_id, name, created_at) VALUES ('savings', ?, 'Savings', ?)`,
      args: [OWNER, now],
    });
    await row("deposit", 200, { group_id: "savings", type: "internal_transfer" });
    const savings = (b: { potTotals: { groupId: string }[] }) =>
      b.potTotals.find((p) => p.groupId === "savings");
    expect(savings(await (await get("noPot=true")).json())).toMatchObject({
      net: 0,
      memberCount: 1,
      totalMemberCount: 1,
    });
    // Hidden from the list, so not counted in the pot either.
    await row("treat", -5, { group_id: "savings" });
    const hidden = await (await get("noPot=true&excludeType=internal_transfer")).json();
    expect(savings(hidden)).toMatchObject({ net: -5, memberCount: 1, isPartial: false });
  });

  it("lists the rows of someone else's pot, which has no panel of its own", async () => {
    await row("joint", -12, { account_id: "acc-shared", group_id: "pot" });
    await row("joint-split", -50, { account_id: "acc-shared", is_split_parent: 1 });
    await row("joint-part", -50, {
      account_id: "acc-shared",
      parent_transaction_id: "joint-split",
      group_id: "pot",
    });
    actor = EDITOR;
    const body = await (await get("noPot=true")).json();
    expect(ids(body)).toEqual(["joint", "joint-split"]);
    expect(body.noPotNet).toBe(-62);
    expect(body.noPotNet).toBe(body.totals.net);
  });

  it("periodOf scopes a pot's rows to the typed period and ignores the other words", async () => {
    await row("earlier", -7, { group_id: "pot", date: "2026-03-02" });
    const all = await (await get("search=march 2026 potted&today=2026-08-20")).json();
    expect(all.data).toEqual([]);
    const body = await (await get("groupId=pot&periodOf=march 2026 potted&today=2026-08-20")).json();
    expect(ids(body)).toEqual(["earlier"]);
    expect(body.search).toBeNull();
  });

  it("id returns that one row, a split part included, and never one out of reach", async () => {
    expect(ids(await (await get("id=mixed-in")).json())).toEqual(["mixed-in"]);
    const whole = (await (await get("id=whole")).json()).data[0];
    expect(whole.splits).toHaveLength(2);
    actor = EDITOR;
    expect((await (await get("id=loose")).json()).data).toEqual([]);
  });

  it("tells a part listed on its own what the whole payment was", async () => {
    const body = await (await get("groupId=pot")).json();
    const part = body.data.find((r: { id: string }) => r.id === "mixed-in");
    expect(part.parentAmount).toBe(-100);
  });

  it("says over how many expenses a repayment is shared, so its shares add up to what was paid back", async () => {
    await row("friend", 30, { type: "reimbursement" });
    for (const expense of ["loose", "potted"]) {
      await testDb.client.execute({
        sql: `INSERT INTO reimbursement_links (id, reimbursement_id, expense_id, created_at) VALUES (?, 'friend', ?, ?)`,
        args: [`link-${expense}`, expense, now],
      });
    }
    const [repayment] = (await (await get("reimbursesExpenseId=potted")).json()).data;
    expect(repayment.repaidExpenseCount).toBe(2);
    const expense = (await (await get("groupId=pot")).json()).data.find(
      (r: { id: string }) => r.id === "potted",
    );
    expect(repayment.amount / repayment.repaidExpenseCount).toBe(expense.reimbursedTotal);
    expect(expense.amount + expense.reimbursedTotal).toBe(expense.effectiveAmount);
  });
});

describe("GET /api/transactions — createdBySelf", () => {
  // The list hides the "added by" byline on your own rows; NULL created_by
  // means the account owner, so the owner must see their own rows as self.
  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, created_by, created_at)
            VALUES ('tx-mine', ?, 'acc-shared', '2026-08-09', 'Mine', -20, 'expense', NULL, ?),
                   ('tx-theirs', ?, 'acc-shared', '2026-08-10', 'Theirs', -30, 'expense', ?, ?)`,
      args: [OWNER, now, OWNER, EDITOR, now],
    });
  });

  it("flags rows the caller created, from either side of the share", async () => {
    const flags = async (who: string) => {
      actor = who;
      const body = await (await get("accountId=acc-shared")).json();
      return Object.fromEntries(
        body.data.map((r: { id: string; createdBySelf: boolean }) => [r.id, r.createdBySelf]),
      );
    };
    expect(await flags(OWNER)).toEqual({ "tx-mine": true, "tx-theirs": false });
    expect(await flags(EDITOR)).toEqual({ "tx-mine": false, "tx-theirs": true });
  });
});

describe("POST /api/transactions", () => {
  it("an editor creates a transaction on a shared account: row keeps the OWNER's userId, attributes createdBy to the editor, and validates the category in the OWNER's space", async () => {
    actor = EDITOR;
    const res = await post({
      accountId: "acc-shared",
      date: "2026-08-01",
      description: "Groceries run",
      amount: -42,
      type: "expense",
      categoryId: "cat-owner",
    });
    expect(res.status).toBe(201);
    const created = await res.json();

    const row = (
      await testDb.client.execute({
        sql: `SELECT user_id, created_by, category_id FROM transactions WHERE id = ?`,
        args: [created.id],
      })
    ).rows[0];
    expect(row.user_id).toBe(OWNER);
    expect(row.created_by).toBe(EDITOR);
    expect(row.category_id).toBe("cat-owner");
  });

  it("rejects a category from the editor's own space — only the account owner's categories are valid there", async () => {
    actor = EDITOR;
    const res = await post({
      accountId: "acc-shared",
      date: "2026-08-01",
      description: "Groceries run",
      amount: -42,
      type: "expense",
      categoryId: "cat-editor",
    });
    expect(res.status).toBe(404);
  });

  it("a viewer cannot create a transaction (403)", async () => {
    actor = VIEWER;
    const res = await post({
      accountId: "acc-shared",
      date: "2026-08-01",
      description: "Nope",
      amount: -10,
      type: "expense",
    });
    expect(res.status).toBe(403);
  });

  it("a member cannot write to an unshared account (404, existence hidden)", async () => {
    actor = EDITOR;
    const res = await post({
      accountId: "acc-private",
      date: "2026-08-01",
      description: "Nope",
      amount: -10,
      type: "expense",
    });
    expect(res.status).toBe(404);
  });

  it("rejects an amount whose sign contradicts the type, and a zero amount", async () => {
    actor = OWNER;
    const base = { accountId: "acc-shared", date: "2026-08-01", description: "Wrong way round" };
    expect((await post({ ...base, amount: 42, type: "expense" })).status).toBe(400);
    expect((await post({ ...base, amount: -42, type: "income" })).status).toBe(400);
    expect((await post({ ...base, amount: 0, type: "expense" })).status).toBe(400);
  });

  it("the owner posting to their own account works as before", async () => {
    actor = OWNER;
    const res = await post({
      accountId: "acc-shared",
      date: "2026-08-01",
      description: "Rent",
      amount: -900,
      type: "expense",
    });
    expect(res.status).toBe(201);
    const created = await res.json();
    const row = (
      await testDb.client.execute({
        sql: `SELECT user_id, created_by FROM transactions WHERE id = ?`,
        args: [created.id],
      })
    ).rows[0];
    expect(row.user_id).toBe(OWNER);
    expect(row.created_by).toBe(OWNER);
  });

  describe("sub-categories", () => {
    beforeEach(async () => {
      const now = new Date().toISOString();
      await testDb.client.execute({
        sql: `INSERT INTO categories (id, user_id, name, created_at) VALUES ('cat-owner-2', ?, 'Dining', ?)`,
        args: [OWNER, now],
      });
      await testDb.client.execute({
        sql: `INSERT INTO budgets (id, user_id, budget_id, category_id, amount, period, is_active, status, source, created_at)
              VALUES ('alloc-groceries', ?, NULL, 'cat-owner', 100, 'monthly', 1, 'active', 'manual', ?)`,
        args: [OWNER, now],
      });
      await testDb.client.execute({
        sql: `INSERT INTO budget_sub_lines (id, user_id, allocation_id, parent_id, name, amount, created_at)
              VALUES ('sub-veg', ?, 'alloc-groceries', NULL, 'Veg', 40, ?)`,
        args: [OWNER, now],
      });
    });

    const base = {
      accountId: "acc-shared",
      date: "2026-08-01",
      description: "Market",
      amount: -12,
      type: "expense",
    };

    it("an editor books onto a sub-line of the owner's plan", async () => {
      actor = EDITOR;
      const res = await post({ ...base, categoryId: "cat-owner", subLineId: "sub-veg" });
      expect(res.status).toBe(201);
      const created = await res.json();
      const row = (
        await testDb.client.execute({
          sql: `SELECT category_id, sub_line_id FROM transactions WHERE id = ?`,
          args: [created.id],
        })
      ).rows[0];
      expect(row.category_id).toBe("cat-owner");
      expect(row.sub_line_id).toBe("sub-veg");
    });

    it("refuses a sub-line of another category, or one without a category", async () => {
      expect(
        (await post({ ...base, categoryId: "cat-owner-2", subLineId: "sub-veg" })).status,
      ).toBe(400);
      expect((await post({ ...base, subLineId: "sub-veg" })).status).toBe(400);
      expect(
        (await post({ ...base, categoryId: "cat-owner", subLineId: "sub-missing" })).status,
      ).toBe(400);
    });
  });
});

const del = (query: string) =>
  import("./route").then(({ DELETE }) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    DELETE(new Request(`http://x/api/transactions?${query}`, { method: "DELETE" }) as any),
  );

describe("DELETE /api/transactions — batch", () => {
  // 'tx-a'/'tx-b' are plain rows; 'tx-linked' is a shared-account leg paired
  // with the private 'tx-transfer' the batch deletes.
  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, is_manual, linked_transaction_id, category_id, created_at)
            VALUES ('tx-a', ?, 'acc-private', '2026-08-01', 'A', -10, 'expense', 0, NULL, NULL, ?),
                   ('tx-b', ?, 'acc-private', '2026-08-02', 'B', -20, 'expense', 0, NULL, NULL, ?),
                   ('tx-transfer', ?, 'acc-private', '2026-08-03', 'Out', -50, 'internal_transfer', 0, 'tx-linked', NULL, ?),
                   ('tx-linked', ?, 'acc-shared', '2026-08-03', 'In', 50, 'internal_transfer', 0, 'tx-transfer', 'cat-owner', ?),
                   ('tx-keep', ?, 'acc-private', '2026-08-04', 'Keep', -5, 'expense', 0, NULL, NULL, ?)`,
      args: [OWNER, now, OWNER, now, OWNER, now, OWNER, now, OWNER, now],
    });
  });

  const remaining = async () =>
    (
      await testDb.client.execute({
        sql: `SELECT id FROM transactions WHERE user_id = ? ORDER BY id`,
        args: [OWNER],
      })
    ).rows.map((r) => r.id);

  it("deletes every id in one request and unlinks the CSV counterpart left behind", async () => {
    const res = await del("id=tx-a,tx-b,tx-transfer");

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, deleted: 3 });
    expect(await remaining()).toEqual(["tx-keep", "tx-linked"]);

    const linked = (
      await testDb.client.execute({
        sql: `SELECT type, linked_transaction_id, category_id FROM transactions WHERE id = 'tx-linked' AND user_id = ?`,
        args: [OWNER],
      })
    ).rows[0];
    // amount 50 → income, and it must not stay pointing at a deleted row
    expect(linked.type).toBe("income");
    expect(linked.linked_transaction_id).toBeNull();
    expect(linked.category_id).toBeNull();
  });

  it("skips ids that no longer exist and 404s only when none match", async () => {
    expect((await del("id=tx-a,tx-gone")).status).toBe(200);
    expect(await remaining()).toEqual(["tx-b", "tx-keep", "tx-linked", "tx-transfer"]);
    expect((await del("id=tx-gone")).status).toBe(404);
  });

  it("a viewer cannot delete a batch on the account they can only read", async () => {
    actor = VIEWER;
    const res = await del("id=tx-linked");

    expect(res.status).toBe(403);
    expect(await remaining()).toHaveLength(5);
  });

  it("refuses a batch containing an account the caller cannot write, deleting nothing", async () => {
    actor = VIEWER;
    // tx-a lives on the unshared private account (404, existence hidden) and
    // tx-linked on the read-only share (403) — either way, no row goes.
    const res = await del("id=tx-a,tx-linked");

    expect([403, 404]).toContain(res.status);
    expect(await remaining()).toHaveLength(5);
  });

  it("400s an empty or blank id list before touching anything", async () => {
    for (const query of ["id=", "id=%20", "id=,,%20,", "notid=tx-a"]) {
      expect((await del(query)).status).toBe(400);
    }
    expect(await remaining()).toHaveLength(5);
  });

  it("accepts repeated id params and collapses duplicates", async () => {
    const res = await del("id=tx-a&id=tx-b,tx-a&id=tx-a");
    expect(res.status).toBe(200);
    // tx-a counted once, not three times.
    expect(await res.json()).toMatchObject({ deleted: 2 });
    expect(await remaining()).toEqual(["tx-keep", "tx-linked", "tx-transfer"]);
  });

  it("refuses a batch larger than the 200-id cap, deleting nothing", async () => {
    const ids = Array.from({ length: 201 }, (_, i) => `bulk-${i}`);
    const res = await del(`id=${ids.join(",")}`);
    expect(res.status).toBe(400);
    expect(await remaining()).toHaveLength(5);
  });

  // The delete is scoped `id IN (…) AND user_id IN (…)` rather than as exact
  // (id, owner) pairs, which is only safe because every id came back from the
  // lookup above. Pin the blast radius: a batch spanning two owners must take
  // exactly its own rows and leave every other row of both owners alone.
  it("a batch spanning two owners deletes only the rows it named", async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO accounts (id, user_id, name, type, currency, initial_balance, sort_order, created_at, updated_at)
            VALUES ('acc-editor', ?, 'Editor own', 'checking', 'EUR', 0, 2, ?, ?)`,
      args: [EDITOR, now, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, is_manual, created_at)
            VALUES ('tx-ed-go', ?, 'acc-editor', '2026-08-05', 'Editor go', -7, 'expense', 0, ?),
                   ('tx-ed-keep', ?, 'acc-editor', '2026-08-06', 'Editor keep', -8, 'expense', 0, ?)`,
      args: [EDITOR, now, EDITOR, now],
    });

    actor = EDITOR;
    // 'tx-linked' is OWNER's row on the shared account EDITOR may write.
    const res = await del("id=tx-linked,tx-ed-go");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deleted: 2 });

    // EDITOR's untouched row survives...
    const editorRows = (
      await testDb.client.execute({
        sql: `SELECT id FROM transactions WHERE user_id = ? ORDER BY id`,
        args: [EDITOR],
      })
    ).rows.map((r) => r.id);
    expect(editorRows).toEqual(["tx-ed-keep"]);
    // ...and so does every OWNER row the batch didn't name.
    expect(await remaining()).toEqual(["tx-a", "tx-b", "tx-keep", "tx-transfer"]);
  });
});

describe("DELETE /api/transactions — split transactions", () => {
  // 'tx-parent' is a split wrapper with two children; only the split API may
  // change a split, so deleting a child directly has to be refused.
  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, is_split_parent, parent_transaction_id, created_at)
            VALUES ('tx-parent', ?, 'acc-private', '2026-08-05', 'Hypotheek', -900, 'expense', 1, NULL, ?),
                   ('tx-kid-a', ?, 'acc-private', '2026-08-05', 'Rente', -600, 'expense', 0, 'tx-parent', ?),
                   ('tx-kid-b', ?, 'acc-private', '2026-08-05', 'Aflossing', -300, 'expense', 0, 'tx-parent', ?),
                   ('tx-plain', ?, 'acc-private', '2026-08-06', 'Plain', -15, 'expense', 0, NULL, ?)`,
      args: [OWNER, now, OWNER, now, OWNER, now, OWNER, now],
    });
  });

  const ids = async () =>
    (
      await testDb.client.execute({
        sql: `SELECT id FROM transactions WHERE user_id = ? ORDER BY id`,
        args: [OWNER],
      })
    ).rows.map((r) => r.id);

  it("refuses to delete a split child directly — the sum invariant is the split API's job", async () => {
    const res = await del("id=tx-kid-a");
    expect(res.status).toBe(400);
    expect(await ids()).toContain("tx-kid-a");
  });

  it("refuses the whole batch when one id is a split child, deleting nothing", async () => {
    const before = await ids();
    const res = await del("id=tx-plain,tx-kid-b");
    expect(res.status).toBe(400);
    expect(await ids()).toEqual(before);
  });

  it("deleting a split parent takes its children with it", async () => {
    // The self-FK is added by ALTER and carries no ON DELETE cascade, so the
    // route removes the children explicitly — otherwise they are orphaned.
    const res = await del("id=tx-parent");
    expect(res.status).toBe(200);
    const left = await ids();
    expect(left).not.toContain("tx-parent");
    expect(left).not.toContain("tx-kid-a");
    expect(left).not.toContain("tx-kid-b");
    expect(left).toContain("tx-plain");
  });

  it("counts the parent once, not its children, in the deleted total", async () => {
    expect(await (await del("id=tx-parent,tx-plain")).json()).toMatchObject({
      deleted: 2,
    });
  });
});

const categorize = (body: unknown) =>
  import("./categorize/route").then(({ PUT }) =>
    PUT(
      new Request("http://x/api/transactions/categorize", {
        method: "PUT",
        body: JSON.stringify(body),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
    ),
  );

/** An uncategorized owner expense on the account that was never shared. */
async function seedPrivateExpense() {
  await testDb.client.execute({
    sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, created_at)
          VALUES ('tx-private', ?, 'acc-private', '2026-08-01', 'Secret groceries', -20, 'expense', ?)`,
    args: [OWNER, new Date().toISOString()],
  });
}

describe("PUT /api/transactions/categorize — rule creation is owner-only", () => {
  it("a viewer cannot plant a rule in the owner's space or touch the owner's unshared account", async () => {
    await seedPrivateExpense();
    actor = VIEWER;

    const res = await categorize({
      transactionIds: ["tx-private"],
      categoryId: "cat-owner",
      createRule: true,
      rulePattern: "groceries",
      ruleMatchType: "contains",
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ruleId: null, appliedCount: 0 });

    const rules = await testDb.client.execute({
      sql: `SELECT id FROM category_rules WHERE user_id = ?`,
      args: [OWNER],
    });
    expect(rules.rows).toHaveLength(0);

    const tx = await testDb.client.execute({
      sql: `SELECT category_id FROM transactions WHERE id = 'tx-private' AND user_id = ?`,
      args: [OWNER],
    });
    expect(tx.rows[0].category_id).toBeNull();
  });

  it("an editor on a shared account still cannot — a rule reaches accounts outside the share", async () => {
    await seedPrivateExpense();
    actor = EDITOR;

    await categorize({
      transactionIds: ["tx-private"],
      categoryId: "cat-owner",
      createRule: true,
      rulePattern: "groceries",
      ruleMatchType: "contains",
    });

    const rules = await testDb.client.execute({
      sql: `SELECT id FROM category_rules WHERE user_id = ?`,
      args: [OWNER],
    });
    expect(rules.rows).toHaveLength(0);
  });

  it("the owner still creates the rule and it applies to their own rows", async () => {
    await seedPrivateExpense();
    actor = OWNER;

    const res = await categorize({
      transactionIds: ["tx-private"],
      categoryId: "cat-owner",
      createRule: true,
      rulePattern: "groceries",
      ruleMatchType: "contains",
    });

    const body = await res.json();
    expect(body.ruleId).not.toBeNull();

    const rules = await testDb.client.execute({
      sql: `SELECT category_id FROM category_rules WHERE user_id = ?`,
      args: [OWNER],
    });
    expect(rules.rows).toHaveLength(1);
    expect(rules.rows[0].category_id).toBe("cat-owner");
  });
});

describe("PUT /api/transactions/categorize — split parents", () => {
  // Once a transaction is split, only its children carry a category; letting
  // the wrapper take one would double-count it against the budget.
  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, is_split_parent, parent_transaction_id, created_at)
            VALUES ('tx-wrapper', ?, 'acc-private', '2026-08-05', 'Hypotheek', -900, 'expense', 1, NULL, ?),
                   ('tx-slice', ?, 'acc-private', '2026-08-05', 'Rente', -900, 'expense', 0, 'tx-wrapper', ?)`,
      args: [OWNER, now, OWNER, now],
    });
  });

  const categoryOf = async (id: string) =>
    (
      await testDb.client.execute({
        sql: `SELECT category_id FROM transactions WHERE id = ? AND user_id = ?`,
        args: [id, OWNER],
      })
    ).rows[0].category_id;

  it("400s rather than categorizing a split wrapper", async () => {
    const res = await categorize({
      transactionIds: ["tx-wrapper"],
      categoryId: "cat-owner",
    });
    expect(res.status).toBe(400);
    expect(await categoryOf("tx-wrapper")).toBeNull();
  });

  it("rejects the whole batch when a wrapper is mixed in, so nothing half-applies", async () => {
    const res = await categorize({
      transactionIds: ["tx-slice", "tx-wrapper"],
      categoryId: "cat-owner",
    });
    expect(res.status).toBe(400);
    expect(await categoryOf("tx-slice")).toBeNull();
  });

  it("still categorizes the children — they are ordinary rows", async () => {
    const res = await categorize({
      transactionIds: ["tx-slice"],
      categoryId: "cat-owner",
    });
    expect(res.status).toBe(200);
    expect(await categoryOf("tx-slice")).toBe("cat-owner");
  });
});

describe("GET /api/transactions — sub-categories", () => {
  // `sub_line_id` has no cascade and a dozen paths rewrite `category_id`
  // without clearing it, so the read is what decides whether the pair is still
  // real. Nothing else in the app looks at the column.
  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO budgets (id, user_id, budget_id, category_id, amount, period, is_active, status, source, created_at)
            VALUES ('alloc-groceries', ?, NULL, 'cat-owner', 100, 'monthly', 1, 'active', 'manual', ?)`,
      args: [OWNER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO budget_sub_lines (id, user_id, allocation_id, parent_id, name, amount, created_at)
            VALUES ('sub-veg', ?, 'alloc-groceries', NULL, 'Veg', 40, ?)`,
      args: [OWNER, now],
    });
  });

  const insert = (id: string, categoryId: string | null, subLineId: string | null) =>
    testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, category_id, sub_line_id, created_at)
            VALUES (?, ?, 'acc-private', '2026-08-09', 'Shop', -20, 'expense', ?, ?, ?)`,
      args: [id, OWNER, categoryId, subLineId, new Date().toISOString()],
    });

  const row = async (id: string) => {
    const body = await (await get("limit=50")).json();
    return body.data.find((r: { id: string }) => r.id === id);
  };

  it("names the sub-line a row is filed under", async () => {
    await insert("tx-sub", "cat-owner", "sub-veg");
    expect(await row("tx-sub")).toMatchObject({
      subLineId: "sub-veg",
      subLineName: "Veg",
    });
  });

  it("drops a sub-line left behind by a recategorization", async () => {
    // cat-editor has no allocation holding sub-veg, so the pair is stale.
    await insert("tx-moved", "cat-editor", "sub-veg");
    expect(await row("tx-moved")).toMatchObject({ subLineId: null, subLineName: null });
  });

  it("drops it on a row that lost its category — a split parent carries none", async () => {
    await insert("tx-wrapper", null, "sub-veg");
    expect(await row("tx-wrapper")).toMatchObject({ subLineId: null, subLineName: null });
  });

  it("drops it once the line is deleted from the budget", async () => {
    await insert("tx-gone", "cat-owner", "sub-veg");
    await testDb.client.execute("DELETE FROM budget_sub_lines WHERE id = 'sub-veg'");
    expect(await row("tx-gone")).toMatchObject({ subLineId: null, subLineName: null });
  });
});

describe("recurring plans as sub-categories", () => {
  // A plan filed under a category is offered as that category's sub-category;
  // filing a row under it IS linking the row to the plan.
  beforeEach(async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO categories (id, user_id, name, created_at) VALUES ('cat-contrib', ?, 'Personal contributions', ?)`,
      args: [OWNER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO recurring_transactions (id, user_id, account_id, description, amount, type, category_id, frequency, day_of_month, start_date, is_active, created_at)
            VALUES ('plan-sam', ?, 'acc-private', 'Sam contribution', 500, 'income', 'cat-contrib', 'monthly', 1, '2026-01-01', 1, ?),
                   ('plan-alex', ?, 'acc-private', 'Alex contribution', 900, 'income', 'cat-contrib', 'monthly', 1, '2026-01-01', 1, ?),
                   ('plan-gym', ?, 'acc-private', 'Gym', 30, 'expense', 'cat-owner', 'monthly', 1, '2026-01-01', 1, ?)`,
      args: [OWNER, now, OWNER, now, OWNER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, name, description, amount, type, created_at)
            VALUES ('tx-sam-aug', ?, 'acc-private', '2026-08-01', 'S. Jansen', 'Bijdrage aug', 500, 'income', ?),
                   ('tx-sam-sep', ?, 'acc-private', '2026-09-01', 'S. Jansen', 'Bijdrage sep', 500, 'income', ?)`,
      args: [OWNER, now, OWNER, now],
    });
  });

  const stored = async (id: string) =>
    (
      await testDb.client.execute({
        sql: `SELECT category_id, sub_line_id, recurring_transaction_id, recurring_excluded_plan_id
              FROM transactions WHERE id = ? AND user_id = ?`,
        args: [id, OWNER],
      })
    ).rows[0];

  const listed = async (id: string) => {
    const body = await (await get("limit=50")).json();
    return body.data.find((r: { id: string }) => r.id === id);
  };

  it("filing a row under a plan sets the category and links the plan, which learns from it", async () => {
    const res = await categorize({
      transactionId: "tx-sam-aug",
      categoryId: "cat-contrib",
      recurringTransactionId: "plan-sam",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      learnedPattern: "S. Jansen",
      alsoLinkedIds: ["tx-sam-sep"],
    });
    expect(await stored("tx-sam-aug")).toMatchObject({
      category_id: "cat-contrib",
      sub_line_id: null,
      recurring_transaction_id: "plan-sam",
    });
    expect((await stored("tx-sam-sep")).recurring_transaction_id).toBe("plan-sam");
  });

  it("lists a linked row under its plan when the plan is filed under the row's category", async () => {
    await testDb.client.execute({
      sql: `UPDATE transactions SET category_id = 'cat-contrib', recurring_transaction_id = 'plan-sam' WHERE id = 'tx-sam-aug'`,
      args: [],
    });
    expect(await listed("tx-sam-aug")).toMatchObject({
      subLineId: null,
      subLineName: "Sam contribution",
      recurringTransactionId: "plan-sam",
    });
  });

  it("names the sub-line that stands for the plan, rather than the plan", async () => {
    const now = new Date().toISOString();
    await testDb.client.execute({
      sql: `INSERT INTO budgets (id, user_id, budget_id, category_id, amount, period, is_active, status, source, created_at)
            VALUES ('alloc-contrib', ?, NULL, 'cat-contrib', 500, 'monthly', 1, 'active', 'manual', ?)`,
      args: [OWNER, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO budget_sub_lines (id, user_id, allocation_id, parent_id, name, amount, recurring_transaction_id, created_at)
            VALUES ('sub-sam', ?, 'alloc-contrib', NULL, 'Sam', 500, 'plan-sam', ?)`,
      args: [OWNER, now],
    });
    await testDb.client.execute({
      sql: `UPDATE transactions SET category_id = 'cat-contrib', recurring_transaction_id = 'plan-sam' WHERE id = 'tx-sam-aug'`,
      args: [],
    });
    expect((await listed("tx-sam-aug")).subLineName).toBe("Sam");
  });

  it("does not show a link to another category's plan as a sub-category", async () => {
    await testDb.client.execute({
      sql: `UPDATE transactions SET category_id = 'cat-owner', recurring_transaction_id = 'plan-sam' WHERE id = 'tx-sam-aug'`,
      args: [],
    });
    expect((await listed("tx-sam-aug")).subLineName).toBeNull();
  });

  it("refuses a plan filed under another category", async () => {
    const res = await categorize({
      transactionId: "tx-sam-aug",
      categoryId: "cat-contrib",
      recurringTransactionId: "plan-gym",
    });
    expect(res.status).toBe(400);
    expect((await stored("tx-sam-aug")).recurring_transaction_id).toBeNull();
  });

  it("refuses a plan in a bulk categorize — a link teaches from one row", async () => {
    const res = await categorize({
      transactionIds: ["tx-sam-aug", "tx-sam-sep"],
      categoryId: "cat-contrib",
      recurringTransactionId: "plan-sam",
    });
    expect(res.status).toBe(400);
  });

  it("null unlinks and remembers the plan, so matching never hands the row back", async () => {
    await testDb.client.execute({
      sql: `UPDATE transactions SET category_id = 'cat-contrib', recurring_transaction_id = 'plan-sam' WHERE id = 'tx-sam-aug'`,
      args: [],
    });
    const res = await categorize({
      transactionId: "tx-sam-aug",
      categoryId: "cat-contrib",
      recurringTransactionId: null,
    });
    expect(res.status).toBe(200);
    expect(await stored("tx-sam-aug")).toMatchObject({
      recurring_transaction_id: null,
      recurring_excluded_plan_id: "plan-sam",
    });
  });

  it("leaves the link alone when the body says nothing about it", async () => {
    await testDb.client.execute({
      sql: `UPDATE transactions SET recurring_transaction_id = 'plan-sam' WHERE id = 'tx-sam-aug'`,
      args: [],
    });
    await categorize({ transactionId: "tx-sam-aug", categoryId: "cat-owner" });
    expect((await stored("tx-sam-aug")).recurring_transaction_id).toBe("plan-sam");
  });

  it("a hand-entered row takes the plan picked as its sub-category over any guess", async () => {
    const res = await post({
      accountId: "acc-private",
      date: "2026-09-15",
      description: "Cash from Alex",
      amount: 50,
      type: "income",
      categoryId: "cat-contrib",
      recurringTransactionId: "plan-alex",
    });
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created.recurringTransactionId).toBe("plan-alex");

    const wrong = await post({
      accountId: "acc-private",
      date: "2026-09-15",
      description: "Cash",
      amount: 50,
      type: "income",
      categoryId: "cat-owner",
      recurringTransactionId: "plan-alex",
    });
    expect(wrong.status).toBe(400);
  });

  // A plan knows its category, so a row that matched one on its own shouldn't
  // still come back saying "Categorize" — the same gap
  // PUT /api/transactions/recurring fills for a link made by hand.
  it("a hand-entered row takes the category of the plan it matched by itself", async () => {
    const res = await post({
      accountId: "acc-private",
      date: "2026-09-20",
      description: "Sam contribution",
      amount: 500,
      type: "income",
    });
    expect(res.status).toBe(201);
    // "manual", not "rule": no rule said this, so Recalculate All must not
    // wipe it.
    expect(await res.json()).toMatchObject({
      recurringTransactionId: "plan-sam",
      categoryId: "cat-contrib",
      categorySource: "manual",
    });
  });

  it("leaves the category the user typed in alone", async () => {
    const res = await post({
      accountId: "acc-private",
      date: "2026-09-20",
      description: "Sam contribution",
      amount: 500,
      type: "income",
      categoryId: "cat-owner",
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      recurringTransactionId: "plan-sam",
      categoryId: "cat-owner",
    });
  });
});

describe("GET /api/transactions — account set", () => {
  // Insights and the dashboard link here scoped to a whole budget, which is a
  // SET of accounts: `accountId` carries them comma-separated. Getting this
  // wrong widens the list past the budget whose numbers were clicked.
  beforeEach(async () => {
    const now = new Date().toISOString();
    // An account of another user's that OWNER is not a member of — naming it
    // must not leak its rows, alone or alongside accounts they can read.
    await testDb.client.execute({
      sql: `INSERT INTO accounts (id, user_id, name, type, currency, initial_balance, sort_order, created_at, updated_at)
            VALUES ('acc-outside', ?, 'Theirs', 'checking', 'EUR', 0, 2, ?, ?)`,
      args: [VIEWER, now, now],
    });
    await testDb.client.execute({
      sql: `INSERT INTO transactions (id, user_id, account_id, date, description, amount, type, created_at)
            VALUES ('tx-priv', ?, 'acc-private', '2026-08-01', 'Private spend', -10, 'expense', ?),
                   ('tx-joint', ?, 'acc-shared', '2026-08-02', 'Joint spend', -20, 'expense', ?),
                   ('tx-out', ?, 'acc-outside', '2026-08-03', 'Their spend', -40, 'expense', ?)`,
      args: [OWNER, now, OWNER, now, VIEWER, now],
    });
  });

  const idsOf = async (query: string) => {
    const body = await (await get(query)).json();
    return (body.data as { id: string }[]).map((r) => r.id).sort();
  };

  it("returns rows from every account in a comma-separated set", async () => {
    expect(await idsOf("accountId=acc-private,acc-shared")).toEqual([
      "tx-joint",
      "tx-priv",
    ]);
  });

  it("totals only the accounts in the set", async () => {
    const body = await (await get("accountId=acc-private,acc-shared")).json();
    expect(body.pagination.total).toBe(2);
    expect(body.totals.expense).toBeCloseTo(-30, 2);
  });

  it("still narrows to one account when the set has a single id", async () => {
    expect(await idsOf("accountId=acc-private")).toEqual(["tx-priv"]);
  });

  it("leaves the list unscoped when no accountId is given", async () => {
    expect(await idsOf("")).toEqual(["tx-joint", "tx-priv"]);
  });

  it("ignores empty entries rather than scoping to nothing", async () => {
    expect(await idsOf("accountId=,acc-private,")).toEqual(["tx-priv"]);
  });

  it("drops an inaccessible account from the set instead of leaking its rows", async () => {
    expect(await idsOf("accountId=acc-private,acc-outside")).toEqual(["tx-priv"]);
  });

  it("returns nothing when the set names only inaccessible accounts", async () => {
    const body = await (await get("accountId=acc-outside")).json();
    expect(body.data).toHaveLength(0);
    expect(body.pagination.total).toBe(0);
  });
});
