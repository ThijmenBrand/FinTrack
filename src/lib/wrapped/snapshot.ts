import * as Sentry from "@sentry/nextjs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { wrappedSnapshots } from "@/db/schema";
import { getFinancialYearRange, financialYearOf } from "@/lib/financial-year";
import {
  fingerprintQuery,
  formatFingerprint,
  sidecarFingerprintQuery,
} from "./fingerprint";
import { buildWrapped } from "./build";
import {
  WRAPPED_PAYLOAD_VERSION,
  isWrappedResult,
  type WrappedResult,
} from "./types";

/**
 * Serving a story out of the snapshot table, and deciding when to stop
 * trusting it.
 *
 * A story is ten aggregates over a year of transactions; opening it should be
 * one read. So it is built once, stored whole, and re-derived only when
 * something says it has gone stale — see docs/wrapped-design.md §2.3 for the
 * three mechanisms and, more importantly, for what they don't catch.
 */

/** A live year's figures still move; a closed year's effectively don't. */
const TTL_CURRENT_MS = 6 * 60 * 60 * 1000;
const TTL_CLOSED_MS = 30 * 24 * 60 * 60 * 1000;

function ttlFor(year: number, startDay: number, now: Date): number {
  return year >= financialYearOf(now, startDay) ? TTL_CURRENT_MS : TTL_CLOSED_MS;
}

/**
 * Signature of everything this year's payload was summed from — including the
 * PREVIOUS year, because the comparison slide reads it and an edit there must
 * be able to invalidate this snapshot.
 */
async function currentFingerprint(
  userId: string,
  year: number,
  startDay: number,
): Promise<string> {
  const { from } = getFinancialYearRange(year - 1, startDay);
  const { to } = getFinancialYearRange(year, startDay);
  const sidecar = sidecarFingerprintQuery(userId);
  const [main, plans, pots] = await db.batch([
    fingerprintQuery(userId, from, to),
    sidecar.plans,
    sidecar.pots,
  ]);
  return formatFingerprint(main[0], plans[0], pots[0]);
}

async function write(
  userId: string,
  year: number,
  payload: WrappedResult,
  fingerprint: string,
  generatedAt: string,
): Promise<void> {
  await db
    .insert(wrappedSnapshots)
    .values({
      userId,
      year,
      payloadVersion: WRAPPED_PAYLOAD_VERSION,
      payload: JSON.stringify(payload),
      fingerprint,
      generatedAt,
    })
    .onConflictDoUpdate({
      target: [wrappedSnapshots.userId, wrappedSnapshots.year],
      set: {
        payloadVersion: WRAPPED_PAYLOAD_VERSION,
        payload: JSON.stringify(payload),
        fingerprint,
        generatedAt,
      },
      // Fenced on generatedAt: two builds racing across a concurrent write
      // produce different payloads with different fingerprints, and without
      // this the loser's fingerprint could end up stored beside the winner's
      // payload — exactly the state the fingerprint exists to rule out.
      setWhere: sql`excluded.generated_at > ${wrappedSnapshots.generatedAt}`,
    });
}

/** Build, store and return — the path every miss takes. */
async function rebuild(
  userId: string,
  year: number,
  startDay: number,
  displayName: string,
  now: Date,
): Promise<WrappedResult> {
  const fingerprint = await currentFingerprint(userId, year, startDay);
  const payload = await buildWrapped(userId, year, startDay, displayName, now);
  await write(userId, year, payload, fingerprint, now.toISOString());
  return payload;
}

/**
 * This user's story for `year`: the stored one when it is still true, a fresh
 * one otherwise.
 */
export async function getWrapped(
  userId: string,
  year: number,
  startDay: number,
  displayName: string,
  now: Date = new Date(),
): Promise<WrappedResult> {
  const [rows, fingerprint] = await Promise.all([
    db
      .select({
        payload: wrappedSnapshots.payload,
        payloadVersion: wrappedSnapshots.payloadVersion,
        fingerprint: wrappedSnapshots.fingerprint,
        generatedAt: wrappedSnapshots.generatedAt,
      })
      .from(wrappedSnapshots)
      .where(
        and(eq(wrappedSnapshots.userId, userId), eq(wrappedSnapshots.year, year)),
      )
      .limit(1),
    currentFingerprint(userId, year, startDay),
  ]);

  const row = rows[0];
  const fresh =
    !!row &&
    row.payloadVersion === WRAPPED_PAYLOAD_VERSION &&
    row.fingerprint === fingerprint &&
    now.getTime() - Date.parse(row.generatedAt) < ttlFor(year, startDay, now);

  if (fresh) {
    const parsed = parsePayload(row.payload);
    if (parsed) return parsed;
    // A stored payload this build can't read is a bug, not a user problem:
    // report it, then fall through to one rebuild. The write below is
    // unconditional on this path, so it can't become a rebuild-every-request
    // loop — the precomputation goal inverted.
    Sentry.captureMessage("wrapped: unreadable stored payload", {
      level: "warning",
      extra: { year },
    });
  }

  const payload = await buildWrapped(userId, year, startDay, displayName, now);
  await write(userId, year, payload, fingerprint, now.toISOString());
  return payload;
}

/** Rebuild unconditionally — what the Recalculate control calls. */
export async function refreshWrapped(
  userId: string,
  year: number,
  startDay: number,
  displayName: string,
  now: Date = new Date(),
): Promise<WrappedResult> {
  return rebuild(userId, year, startDay, displayName, now);
}

function parsePayload(raw: string): WrappedResult | null {
  try {
    const value: unknown = JSON.parse(raw);
    return isWrappedResult(value) && value.version === WRAPPED_PAYLOAD_VERSION
      ? value
      : null;
  } catch {
    return null;
  }
}

/**
 * Throw away stored stories, so the next open rebuilds them.
 *
 * Takes user ids PLURAL on purpose: undoing an import batch deliberately
 * mutates the far leg of a transfer, which may belong to another user
 * (`src/app/api/import-batches/route.ts`), and that person's story is stale
 * too. Passing one id is the common case; passing the set you touched is the
 * correct one.
 *
 * Plain Drizzle, no Next-only imports: `src/lib/import/commit.ts` calls this
 * and also runs inside the bank-sync worker process.
 *
 * `years` omitted means every year the users have — right for a bulk
 * re-categorisation, which can move any year at once.
 */
export async function invalidateWrapped(
  userIds: readonly string[],
  years?: readonly number[],
): Promise<void> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return;
  if (years && years.length === 0) return;
  await db
    .delete(wrappedSnapshots)
    .where(
      years
        ? and(
            inArray(wrappedSnapshots.userId, ids),
            inArray(wrappedSnapshots.year, [...years]),
          )
        : inArray(wrappedSnapshots.userId, ids),
    );
}
