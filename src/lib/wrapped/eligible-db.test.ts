/**
 * Which years get offered a story.
 *
 * This is the only thing standing between the Insights link / dashboard card
 * and a dead end: it must agree with the builder's own gate, or a person
 * clicks "2026 Wrapped" and lands on "not enough of a year yet". It also runs
 * on two pages people visit constantly, so it is deliberately a grouped count
 * rather than a build — these tests pin both the agreement and the scope.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { setupTestDb } from "@/lib/test-db";

const testDb = await setupTestDb("wrapped-eligible");

const { eligibleYears } = await import("./eligible");
const { buildWrapped } = await import("./build");
const { db } = await import("@/db");
const { accountMembers, accounts, transactionGroups, transactions } =
  await import("@/db/schema");

const ME = "elig-me";
const OWNER = "elig-owner";
const STRANGER = "elig-stranger";
let seq = 0;

function tx(
  amount: number,
  opts: {
    id?: string;
    userId?: string;
    accountId?: string;
    date?: string;
    type?: "income" | "expense" | "internal_transfer";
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
      userId: opts.userId ?? ME,
      accountId: opts.accountId ?? "acc-mine",
      date: opts.date ?? "2024-03-15",
      description: "Shop",
      amount,
      type: opts.type ?? (amount < 0 ? "expense" : "income"),
      groupId: opts.groupId ?? null,
      isSplitParent: opts.isSplitParent ?? false,
      parentTransactionId: opts.parentTransactionId ?? null,
    })
    .then(() => id);
}

/** 26 rows across 10 calendar months — past both thresholds with room. */
async function fillYear(
  year: number,
  opts: { userId?: string; accountId?: string; day?: number } = {},
) {
  const day = String(opts.day ?? 15).padStart(2, "0");
  for (let i = 0; i < 26; i++) {
    await tx(-1, {
      id: `${opts.userId ?? ME}-${year}-${i}`,
      userId: opts.userId,
      accountId: opts.accountId,
      date: `${year}-${String((i % 10) + 1).padStart(2, "0")}-${day}`,
    });
  }
}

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
});
afterAll(() => testDb.cleanup());

describe("eligibleYears", () => {
  it("lists the years that have a story, newest first", async () => {
    await fillYear(2023);
    await fillYear(2024);

    expect(await eligibleYears(ME, 1)).toEqual([2024, 2023]);
  });

  it("leaves out a year with too few transactions", async () => {
    await fillYear(2024);
    for (let i = 0; i < 5; i++) {
      await tx(-10, { id: `thin-${i}`, date: `2023-0${i + 1}-10` });
    }

    expect(await eligibleYears(ME, 1)).toEqual([2024]);
  });

  it("leaves out a year crammed into a single month", async () => {
    // 30 rows, one month: plenty of material, no shape. The builder refuses
    // it on MIN_MONTHS, and this must refuse it the same way.
    for (let i = 0; i < 30; i++) {
      await tx(-10, { id: `oneday-${i}`, date: `2023-07-${String((i % 28) + 1).padStart(2, "0")}` });
    }
    await fillYear(2024);

    expect(await eligibleYears(ME, 1)).toEqual([2024]);
  });

  it("agrees with the builder about a borderline year", async () => {
    // The one promise that matters: a year on this list builds, and a year
    // off it would not have.
    await fillYear(2024);
    const years = await eligibleYears(ME, 1);
    const built = await buildWrapped(
      ME,
      years[0],
      1,
      "Bob",
      new Date("2025-06-01T12:00:00Z"),
    );

    expect(built.status).toBe("ready");
  });

  it("follows the financial year, not the calendar one", async () => {
    // The same 26 rows, dated the 15th of ten calendar months of 2024.
    await fillYear(2024, { day: 15 });

    // On calendar months they are one eligible year.
    expect(await eligibleYears(ME, 1)).toEqual([2024]);

    // On a financial year starting the 25th, every row falls in the previous
    // financial month: January's three cross into the 2023 story, leaving 23
    // behind — under the threshold on both sides, so neither year qualifies.
    // A count bucketed by calendar year would wrongly still say 2024.
    expect(await eligibleYears(ME, 25)).toEqual([]);
  });

  it("counts a shared account for the member who can see it", async () => {
    await fillYear(2024, { userId: OWNER, accountId: "acc-joint" });
    expect(await eligibleYears(ME, 1)).toEqual([]);

    await db.insert(accountMembers).values({
      id: "am-1",
      accountId: "acc-joint",
      userId: ME,
      email: "me@test.dev",
      role: "editor",
      acceptedAt: "2024-01-01",
    });

    expect(await eligibleYears(ME, 1)).toEqual([2024]);
  });

  it("never counts a stranger's year", async () => {
    await fillYear(2024, { userId: STRANGER, accountId: "acc-hidden" });

    expect(await eligibleYears(ME, 1)).toEqual([]);
  });

  it("ignores pot rows and internal transfers, as the builder does", async () => {
    await db
      .insert(transactionGroups)
      .values({ id: "pot-1", userId: ME, name: "Holiday" });
    for (let i = 0; i < 30; i++) {
      await tx(-10, {
        id: `pot-${i}`,
        date: `2023-${String((i % 10) + 1).padStart(2, "0")}-05`,
        groupId: "pot-1",
      });
    }
    for (let i = 0; i < 30; i++) {
      await tx(-10, {
        id: `move-${i}`,
        date: `2022-${String((i % 10) + 1).padStart(2, "0")}-05`,
        type: "internal_transfer",
      });
    }

    expect(await eligibleYears(ME, 1)).toEqual([]);
  });

  it("does not count a split's wrapper on top of its parts", async () => {
    // The parent is a wrapper around its children; counting both would make a
    // thin year look twice its size and offer a story the builder refuses.
    const parent = await tx(-30, {
      id: "split-parent",
      date: "2024-02-10",
      isSplitParent: true,
    });
    for (let i = 0; i < 24; i++) {
      await tx(-1, {
        id: `part-${i}`,
        date: `2024-0${(i % 9) + 1}-10`,
        parentTransactionId: parent,
      });
    }

    // 24 parts + 1 wrapper = 25 rows, but only 24 count.
    expect(await eligibleYears(ME, 1)).toEqual([]);

    await tx(-1, { id: "one-more", date: "2024-10-10" });
    expect(await eligibleYears(ME, 1)).toEqual([2024]);
  });
});
