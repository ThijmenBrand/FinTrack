/**
 * When a stored story is still true, and when it stops being.
 *
 * The snapshot is the whole point of the feature — a story is read far more
 * often than it changes — so these tests are mostly about the other half:
 * every edit that must invalidate it, and the ones that deliberately don't.
 *
 * "Did it rebuild?" is asserted by tampering with the stored payload and
 * seeing whether the tampered value comes back. That is a sharper test than
 * counting queries: it fails if the snapshot is bypassed as well as if it is
 * trusted too long.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { setupTestDb } from "@/lib/test-db";

const testDb = await setupTestDb("wrapped-snapshot");

const { getWrapped, refreshWrapped } = await import("./snapshot");
const { invalidateWrapped } = await import("./invalidate");
const { db } = await import("@/db");
const {
  accounts,
  categories,
  recurringTransactions,
  transactionGroups,
  transactions,
  wrappedSnapshots,
} = await import("@/db/schema");
const { and, eq } = await import("drizzle-orm");

const ME = "snap-me";
const OTHER = "snap-other";
const YEAR = 2024;
const NOW = new Date("2025-06-01T12:00:00Z");
let seq = 0;

function tx(
  amount: number,
  opts: { id?: string; userId?: string; date?: string; type?: "income" | "expense" } = {},
) {
  const id = opts.id ?? `tx-${++seq}`;
  return db
    .insert(transactions)
    .values({
      id,
      userId: opts.userId ?? ME,
      accountId: opts.userId === OTHER ? "acc-other" : "acc-mine",
      date: opts.date ?? `${YEAR}-03-15`,
      description: "Shop",
      amount,
      type: opts.type ?? (amount < 0 ? "expense" : "income"),
    })
    .then(() => id);
}

async function seedYear(userId = ME, year = YEAR) {
  for (let i = 0; i < 26; i++) {
    await tx(-1, {
      id: `${userId}-${year}-${i}`,
      userId,
      date: `${year}-${String((i % 10) + 1).padStart(2, "0")}-15`,
    });
  }
}

const load = (userId = ME, year = YEAR, now = NOW) =>
  getWrapped(userId, year, 1, now);

/**
 * Replace the stored payload's build stamp, so a cached read is
 * recognisable. The stamp is only ever compared, never parsed, so a word
 * does the job — and the TTL reads the row's own `generated_at` COLUMN
 * rather than this field, so tampering here cannot move it.
 */
async function tamper(userId: string, year: number, marker: string) {
  const [row] = await db
    .select({ payload: wrappedSnapshots.payload })
    .from(wrappedSnapshots)
    .where(
      and(eq(wrappedSnapshots.userId, userId), eq(wrappedSnapshots.year, year)),
    );
  const payload = { ...JSON.parse(row.payload), generatedAt: marker };
  await db
    .update(wrappedSnapshots)
    .set({ payload: JSON.stringify(payload) })
    .where(
      and(eq(wrappedSnapshots.userId, userId), eq(wrappedSnapshots.year, year)),
    );
}

const stampOf = (r: Awaited<ReturnType<typeof load>>) =>
  r.status === "ready" ? r.generatedAt : null;

/** What a story built at `at` stamps itself with — i.e. "this was rebuilt". */
const builtAt = (at: Date) => at.toISOString();

beforeEach(async () => {
  await testDb.reset();
  seq = 0;
  await testDb.client.execute(
    `INSERT INTO "user" (id, name, email) VALUES
       ('${ME}','Bob','me@test.dev'),
       ('${OTHER}','Alice','alice@test.dev')`,
  );
  await db.insert(accounts).values([
    { id: "acc-mine", userId: ME, name: "Mine", type: "checking" },
    { id: "acc-other", userId: OTHER, name: "Hers", type: "checking" },
  ]);
  await db.insert(categories).values([
    { id: "cat-food", userId: ME, name: "Food", color: "#f00" },
  ]);
  await seedYear();
});
afterAll(() => testDb.cleanup());

describe("serving from the snapshot", () => {
  it("builds once, then serves the stored story", async () => {
    await load();
    await tamper(ME, YEAR, "FROM-SNAPSHOT");

    expect(stampOf(await load())).toBe("FROM-SNAPSHOT");
  });

  it("writes exactly one row per user and year", async () => {
    await load();
    await load();

    const rows = await db
      .select({ id: wrappedSnapshots.id })
      .from(wrappedSnapshots)
      .where(eq(wrappedSnapshots.userId, ME));
    expect(rows).toHaveLength(1);
  });

  it("keeps one user's story out of another's", async () => {
    await seedYear(OTHER);
    await load();
    await tamper(ME, YEAR, "MINE");

    expect(stampOf(await load(OTHER))).toBe(builtAt(NOW));
  });
});

describe("what makes it stale", () => {
  it("rebuilds when a transaction is added", async () => {
    await load();
    await tamper(ME, YEAR, "STALE");
    await tx(-500, { id: "new" });

    expect(stampOf(await load())).toBe(builtAt(NOW));
  });

  it("rebuilds when an amount changes", async () => {
    await load();
    await tamper(ME, YEAR, "STALE");
    await db
      .update(transactions)
      .set({ amount: -999 })
      .where(and(eq(transactions.id, `${ME}-${YEAR}-0`), eq(transactions.userId, ME)));

    expect(stampOf(await load())).toBe(builtAt(NOW));
  });

  it("rebuilds when a row's TYPE flips", async () => {
    // Count, sum and created_at all stay put — this is exactly the edit the
    // first design missed, and it can move a headline by a whole transaction.
    await load();
    await tamper(ME, YEAR, "STALE");
    await db
      .update(transactions)
      .set({ type: "internal_transfer" })
      .where(and(eq(transactions.id, `${ME}-${YEAR}-0`), eq(transactions.userId, ME)));

    expect(stampOf(await load())).toBe(builtAt(NOW));
  });

  it("rebuilds when a row MOVES within the year", async () => {
    // Same blind spot: the count and the sum are unchanged, but every month
    // slide and superlative moves.
    await load();
    await tamper(ME, YEAR, "STALE");
    await db
      .update(transactions)
      .set({ date: `${YEAR}-12-01` })
      .where(and(eq(transactions.id, `${ME}-${YEAR}-0`), eq(transactions.userId, ME)));

    expect(stampOf(await load())).toBe(builtAt(NOW));
  });

  it("rebuilds when the PREVIOUS year changes", async () => {
    // The comparison slide reads last year, so an edit there has to be able to
    // invalidate this year's story.
    await load();
    await tamper(ME, YEAR, "STALE");
    await tx(-400, { id: "last-year", date: `${YEAR - 1}-05-01` });

    expect(stampOf(await load())).toBe(builtAt(NOW));
  });

  it("rebuilds when a recurring plan's amount changes", async () => {
    // A plan's cost is on the subscriptions slide and touches no transaction
    // row at all, so the transactions scan alone could never see it.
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
    await load();
    await tamper(ME, YEAR, "STALE");
    await db
      .update(recurringTransactions)
      .set({ amount: -25 })
      .where(
        and(
          eq(recurringTransactions.id, "plan-1"),
          eq(recurringTransactions.userId, ME),
        ),
      );

    expect(stampOf(await load())).toBe(builtAt(NOW));
  });

  it("rebuilds when a pot's category changes", async () => {
    await db.insert(transactionGroups).values({
      id: "pot-1",
      userId: ME,
      name: "Holiday",
      categoryId: null,
    });
    await load();
    await tamper(ME, YEAR, "STALE");
    await db
      .update(transactionGroups)
      .set({ categoryId: "cat-food" })
      .where(
        and(
          eq(transactionGroups.id, "pot-1"),
          eq(transactionGroups.userId, ME),
        ),
      );

    expect(stampOf(await load())).toBe(builtAt(NOW));
  });

  it("rebuilds when the payload version moves on", async () => {
    await load();
    await tamper(ME, YEAR, "STALE");
    await db
      .update(wrappedSnapshots)
      .set({ payloadVersion: 0 })
      .where(eq(wrappedSnapshots.userId, ME));

    expect(stampOf(await load())).toBe(builtAt(NOW));
  });

  it("rebuilds a stored payload this build cannot read", async () => {
    await load();
    await db
      .update(wrappedSnapshots)
      .set({ payload: "not json at all" })
      .where(eq(wrappedSnapshots.userId, ME));

    expect(stampOf(await load())).toBe(builtAt(NOW));
  });
});

describe("the TTL", () => {
  it("serves a closed year for weeks", async () => {
    await load();
    await tamper(ME, YEAR, "STILL-GOOD");

    const aWeekLater = new Date(NOW.getTime() + 7 * 24 * 3600_000);
    expect(stampOf(await load(ME, YEAR, aWeekLater))).toBe("STILL-GOOD");
  });

  it("gives up on a closed year after a month", async () => {
    await load();
    await tamper(ME, YEAR, "TOO-OLD");

    const later = new Date(NOW.getTime() + 31 * 24 * 3600_000);
    expect(stampOf(await load(ME, YEAR, later))).toBe(builtAt(later));
  });

  it("holds a live year for only hours", async () => {
    // 2025 is the current financial year at NOW, so its figures still move.
    await seedYear(ME, 2025);
    await load(ME, 2025);
    await tamper(ME, 2025, "FRESH");

    const soon = new Date(NOW.getTime() + 60 * 60_000);
    expect(stampOf(await load(ME, 2025, soon))).toBe("FRESH");

    const tomorrow = new Date(NOW.getTime() + 25 * 3600_000);
    expect(stampOf(await load(ME, 2025, tomorrow))).toBe(builtAt(tomorrow));
  });
});

describe("the conditional upsert", () => {
  it("does not let a slow build overwrite a newer story", async () => {
    // Two builds racing across a concurrent write produce different payloads
    // AND different fingerprints. Without the generated_at fence the loser's
    // fingerprint could land beside the winner's payload — the one state the
    // fingerprint exists to rule out.
    const later = new Date(NOW.getTime() + 60_000);
    await refreshWrapped(ME, YEAR, 1, later);
    await refreshWrapped(ME, YEAR, 1, NOW);

    const [row] = await db
      .select({ payload: wrappedSnapshots.payload })
      .from(wrappedSnapshots)
      .where(eq(wrappedSnapshots.userId, ME));
    expect(JSON.parse(row.payload).generatedAt).toBe(builtAt(later));
  });
});

describe("refresh", () => {
  it("rebuilds even when the snapshot is perfectly fresh", async () => {
    await load();
    await tamper(ME, YEAR, "STALE");

    const at = new Date(NOW.getTime() + 1000);
    const r = await refreshWrapped(ME, YEAR, 1, at);

    expect(stampOf(r)).toBe(builtAt(at));
  });
});

describe("invalidateWrapped", () => {
  /**
   * Invalidation leaves the row and empties it — see the note on
   * `invalidateWrapped`. So these assert on what a reader would get, not on
   * whether a row exists: "stale" is the contract, and a test that counted
   * rows would fail the day the tombstone was introduced without anything
   * actually being wrong.
   */
  async function stale(userId = ME, year = YEAR): Promise<boolean> {
    const [row] = await db
      .select({ payload: wrappedSnapshots.payload })
      .from(wrappedSnapshots)
      .where(
        and(
          eq(wrappedSnapshots.userId, userId),
          eq(wrappedSnapshots.year, year),
        ),
      );
    // No row at all reads as stale too: the next open rebuilds either way.
    return !row || row.payload === "";
  }

  it("empties one user's stories and leaves everyone else's", async () => {
    await seedYear(OTHER);
    await load();
    await load(OTHER);

    await invalidateWrapped([ME]);

    expect(await stale(ME)).toBe(true);
    expect(await stale(OTHER)).toBe(false);
  });

  it("takes several users at once, for an undo that crossed a shared account", async () => {
    await seedYear(OTHER);
    await load();
    await load(OTHER);

    await invalidateWrapped([ME, OTHER]);

    expect(await stale(ME)).toBe(true);
    expect(await stale(OTHER)).toBe(true);
  });

  it("can be narrowed to the years that actually moved", async () => {
    await seedYear(ME, 2023);
    await load();
    await load(ME, 2023);

    await invalidateWrapped([ME], [2023]);

    expect(await stale(ME, 2023)).toBe(true);
    expect(await stale(ME, YEAR)).toBe(false);
  });

  it("does nothing when handed nothing, rather than everything", async () => {
    await load();

    await invalidateWrapped([]);
    await invalidateWrapped([ME], []);

    expect(await stale(ME)).toBe(false);
  });

  it("drops the ids a caller could not narrow, and keeps the rest", async () => {
    // Callers reach these ids out of optional columns, and the signature
    // takes nulls so none of them has to decide what to do with one. A null
    // must be dropped — never widened into "everybody".
    await seedYear(OTHER);
    await load();
    await load(OTHER);

    await invalidateWrapped([null, undefined, "", ME]);

    expect(await stale(ME)).toBe(true);
    expect(await stale(OTHER)).toBe(false);
  });
});
