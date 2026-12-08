/**
 * A tripwire on the one failure this design cannot detect at runtime.
 *
 * A stored story goes stale in two ways. The fingerprint catches the edits
 * that move a count, a sum, a type, a date, or a plan's shape — see
 * `fingerprint.ts` for the list and, more usefully, for what is NOT on it.
 * Everything else has to be marked by hand at the path that does it.
 *
 * Which means a new route that re-categorises, re-pots or re-links rows is
 * wrong by omission: it compiles, it passes its own tests, and the only
 * symptom is someone being shown a story about a year they already corrected.
 * Nothing in the type system can ask for the call, so this does.
 *
 * Adding a route here is not a formality. Pick WIRED if the write changes
 * something the story reads that the fingerprint cannot see, and make the
 * call. Pick EXEMPT only with the reason written down — "the fingerprint sees
 * this" or "the story never reads it" — because that reason is the thing a
 * later reader needs and cannot re-derive.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const API_ROOT = "src/app/api";

/** Tables whose contents the story is summed from. */
const STORY_TABLES = [
  "transactions",
  "categories",
  "transactionGroups",
  "recurringTransactions",
];

/** Routes that mark stories stale, because the fingerprint can't see them. */
const WIRED = [
  "categories/route.ts",
  "categories/rules/reapply/route.ts",
  "import-batches/route.ts",
  "pots/allocate/route.ts",
  "pots/route.ts",
  "pots/transactions/route.ts",
  "recurring/[id]/undo-learned-rule/route.ts",
  "transactions/categorize/route.ts",
  "transactions/recurring/route.ts",
  "transactions/reimburse/route.ts",
];

/** Routes that write to a story table and deliberately don't mark anything. */
const EXEMPT: Record<string, string> = {
  "budgets/route.ts":
    "Budgets are a plan for a month, not a record of a year. Nothing in the " +
    "payload is summed from them, so nothing in it can go stale here.",
  "budgets/import/route.ts":
    "Writes budget lines, as budgets/route.ts does, and the story reads none " +
    "of them. The category rows it touches are joins, not edits.",
  "budgets/sub-lines/route.ts":
    "Sub-lines break one budget line into several. Same reasoning as " +
    "budgets/route.ts: the story never reads a budget.",
  "recurring/route.ts":
    "Adding, removing, re-pricing or re-shaping a plan all move the plan " +
    "fingerprint — count, amountSum, shapeSum or spanSum. See fingerprint.ts.",
  "transactions/notes/route.ts":
    "Notes are not in the payload. Nothing the story shows can move here.",
  "transactions/route.ts":
    "Creating and deleting rows moves count and amountSum, which the " +
    "fingerprint reads on every open.",
};

function routeFiles(dir: string, prefix = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...routeFiles(full, prefix ? `${prefix}/${entry}` : entry));
    } else if (entry === "route.ts") {
      out.push(prefix ? `${prefix}/${entry}` : entry);
    }
  }
  return out;
}

const WRITES = new RegExp(
  String.raw`\.(update|delete|insert)\(\s*(${STORY_TABLES.join("|")})\s*\)`,
);

describe("wrapped invalidation coverage", () => {
  const writers = routeFiles(API_ROOT)
    .filter((rel) => WRITES.test(readFileSync(join(API_ROOT, rel), "utf8")))
    .sort();

  it("knows about every API route that writes to a story table", () => {
    const known = new Set([...WIRED, ...Object.keys(EXEMPT)]);
    const unaccounted = writers.filter((rel) => !known.has(rel));

    // If this fails, a route started writing to transactions, categories,
    // pots or plans. Decide which list it belongs in — see the note at the
    // top of this file — rather than adding it to WIRED to make it green.
    expect(unaccounted).toEqual([]);
  });

  it("has no stale entries in either list", () => {
    const seen = new Set(writers);
    // A route that stopped writing, or moved. Left in place, the lists stop
    // describing the code and start describing its history.
    expect([...WIRED, ...Object.keys(EXEMPT)].filter((r) => !seen.has(r))).toEqual([]);
  });

  it("actually calls an invalidator in every route it calls wired", () => {
    const missing = WIRED.filter(
      (rel) =>
        !/invalidateWrapped[A-Za-z]*\s*\(/.test(
          readFileSync(join(API_ROOT, rel), "utf8"),
        ),
    );

    // Importing the module is not the promise; calling it is. An import left
    // behind after the call was removed would otherwise read as covered.
    expect(missing).toEqual([]);
  });

  it("gives a reason for every exemption", () => {
    for (const [route, reason] of Object.entries(EXEMPT)) {
      expect(reason.length, `${route} needs a real reason`).toBeGreaterThan(30);
    }
  });
});
