import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { setupTestDb } from "./test-db";

// Must run before the lazy `@/db` proxy first connects (see test-db.ts).
const testDb = await setupTestDb("pending-transactions");

const {
  deletePendingForAccount,
  pendingForUser,
  replacePendingForLink,
} = await import("@/lib/pending-transactions");
const { PENDING_STALE_MS } = await import("@/lib/bank-sync/config");
const { db } = await import("@/db");
const { accounts, accountMembers, bankAccountLinks, bankConnections, bankCredentials, pendingTransactions } =
  await import("@/db/schema");

const OWNER = "owner-1";
const MEMBER = "member-1";
const STRANGER = "stranger-1";
const LINK = "link-1";

const hofer = {
  externalId: "pdng:ref:p1",
  date: "2026-09-07",
  name: "Hofer",
  description: "Card payment",
  amount: -9.99,
  counterpartyIban: null,
};
const coffee = {
  externalId: "pdng:ref:p2",
  date: "2026-09-08",
  name: "Kaffee",
  description: "Card payment",
  amount: -3.2,
  counterpartyIban: null,
};

const replace = (rows: typeof hofer[], now?: string) =>
  replacePendingForLink({ userId: OWNER, accountId: "acc-1", linkId: LINK, rows, now });

const stored = () =>
  db.select().from(pendingTransactions).orderBy(pendingTransactions.externalId);

beforeEach(async () => {
  await testDb.reset();
  await testDb.client.execute(
    `INSERT INTO "user" (id, name, email) VALUES
       ('${OWNER}', 'Alice', 'a@example.com'),
       ('${MEMBER}', 'Bob', 'b@example.com'),
       ('${STRANGER}', 'Eve', 'e@example.com')`,
  );
  await db.insert(accounts).values([
    { id: "acc-1", userId: OWNER, name: "Checking", type: "checking" },
    { id: "acc-2", userId: OWNER, name: "Savings", type: "savings" },
  ]);
  // Real links, so the foreign keys hold wherever they are enforced.
  await db.insert(bankCredentials).values({
    id: "cred-1",
    userId: OWNER,
    certificatePem: "x",
    certificateFingerprint: "x",
    certificateNotAfter: "2030-01-01T00:00:00.000Z",
    privateKeyEnc: "x",
    status: "verified",
  });
  await db.insert(bankConnections).values({
    id: "conn-1",
    userId: OWNER,
    credentialId: "cred-1",
    aspspName: "Erste Bank",
    aspspCountry: "AT",
  });
  await db.insert(bankAccountLinks).values([
    { id: LINK, userId: OWNER, accountId: "acc-1", connectionId: "conn-1", externalUid: "uid-1", syncFrom: "2026-09-01" },
    { id: "link-2", userId: OWNER, accountId: "acc-2", connectionId: "conn-1", externalUid: "uid-2", syncFrom: "2026-09-01" },
  ]);
});
afterAll(() => testDb.cleanup());

describe("replacePendingForLink", () => {
  it("makes the stored set match what the bank last reported", async () => {
    await replace([hofer, coffee]);
    expect((await stored()).map((r) => r.externalId)).toEqual(["pdng:ref:p1", "pdng:ref:p2"]);

    // The bank books the coffee: it drops out of the pending ledger, and so
    // out of this table. Nothing matches it to its booked row — it is simply
    // no longer reported.
    const result = await replace([hofer]);
    expect(result).toEqual({ kept: 1, removed: 1 });
    expect((await stored()).map((r) => r.externalId)).toEqual(["pdng:ref:p1"]);

    await replace([]);
    expect(await stored()).toEqual([]);
  });

  it("replaces the account's whole set, whichever link wrote it", async () => {
    // What a relinked bank account leaves behind: rows for this account
    // carrying an older link id. A delete scoped to the current link would
    // step over them, while the insert still collides with them — so they
    // would sit on the page until they expired two days later.
    const seen = new Date().toISOString();
    await db.insert(pendingTransactions).values({
      userId: OWNER,
      accountId: "acc-1",
      linkId: "link-2",
      externalId: "pdng:ref:written-by-the-old-link",
      date: "2026-09-06",
      description: "No longer reported",
      amount: -5,
      firstSeenAt: seen,
      lastSeenAt: seen,
      createdAt: seen,
    });

    await replace([hofer]);

    expect((await stored()).map((r) => r.externalId)).toEqual(["pdng:ref:p1"]);
  });

  it("takes a revised amount but keeps when the entry first appeared", async () => {
    await replace([hofer], "2026-09-07T10:00:00.000Z");
    // A fuel hold settling lower, a tip added: a pending amount is not final.
    await replace([{ ...hofer, amount: -12.5 }], "2026-09-07T16:00:00.000Z");

    const rows = await stored();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      amount: -12.5,
      firstSeenAt: "2026-09-07T10:00:00.000Z",
      lastSeenAt: "2026-09-07T16:00:00.000Z",
    });
  });

  it("sweeps away entries nothing has reported in days", async () => {
    const old = new Date(Date.now() - PENDING_STALE_MS - 60_000).toISOString();
    // A second link that stopped reporting days ago — its worker died, or its
    // bank stopped answering the pending filter. Nobody will delete this row;
    // it has to expire.
    await db.insert(pendingTransactions).values({
      userId: OWNER,
      accountId: "acc-2",
      linkId: "link-2",
      externalId: "pdng:ref:ghost",
      date: "2026-09-01",
      description: "Forgotten",
      amount: -1,
      firstSeenAt: old,
      lastSeenAt: old,
      createdAt: old,
    });

    await replace([hofer]);

    expect((await stored()).map((r) => r.externalId)).toEqual(["pdng:ref:p1"]);
  });
});

describe("pendingForUser", () => {
  it("hides entries past the cutoff rather than showing a stale guess", async () => {
    const old = new Date(Date.now() - PENDING_STALE_MS - 60_000).toISOString();
    await replace([hofer], old);

    expect(await pendingForUser(OWNER)).toEqual([]);
    // Still in the table — this is the read being careful, not a delete.
    expect(await stored()).toHaveLength(1);
  });

  it("scopes to the accounts asked for, newest first", async () => {
    await replace([hofer, coffee]);
    await replacePendingForLink({
      userId: OWNER,
      accountId: "acc-2",
      linkId: "link-2",
      rows: [{ ...hofer, externalId: "pdng:ref:p3", date: "2026-09-09" }],
    });

    expect((await pendingForUser(OWNER)).map((r) => r.date)).toEqual([
      "2026-09-09",
      "2026-09-08",
      "2026-09-07",
    ]);
    const onlyChecking = await pendingForUser(OWNER, { accountIds: ["acc-1"] });
    expect(onlyChecking.map((r) => r.accountId)).toEqual(["acc-1", "acc-1"]);
    // No account ids is no filter, the way the list page passes "all".
    expect(await pendingForUser(OWNER, { accountIds: [] })).toHaveLength(3);
  });

  it("follows account sharing, like the transactions it sits beside", async () => {
    await replace([hofer]);
    await db.insert(accountMembers).values({
      id: "m-1",
      accountId: "acc-1",
      userId: MEMBER,
      email: "b@example.com",
      role: "viewer",
      acceptedAt: new Date().toISOString(),
    });

    expect(await pendingForUser(MEMBER)).toHaveLength(1);
    expect(await pendingForUser(STRANGER)).toEqual([]);
  });
});

describe("deletePendingForAccount", () => {
  it("clears one account and leaves the rest alone", async () => {
    await replace([hofer]);
    await replacePendingForLink({
      userId: OWNER,
      accountId: "acc-2",
      linkId: "link-2",
      rows: [{ ...coffee, externalId: "pdng:ref:p3" }],
    });

    await deletePendingForAccount(OWNER, "acc-1");

    expect((await stored()).map((r) => r.accountId)).toEqual(["acc-2"]);
  });
});
