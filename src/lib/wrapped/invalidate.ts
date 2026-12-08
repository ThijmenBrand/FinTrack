import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  accountMembers,
  accounts,
  transactions,
  wrappedSnapshots,
} from "@/db/schema";

/** An accepted, un-revoked membership. The only kind that can read. */
const LIVE_MEMBERSHIP = and(
  sql`${accountMembers.acceptedAt} IS NOT NULL`,
  sql`${accountMembers.revokedAt} IS NULL`,
);

/**
 * An id a caller may or may not have. Callers reach for these out of rows and
 * optional columns, and making every one of them narrow a value before it can
 * ask for an invalidation is how an invalidation gets quietly skipped.
 */
type MaybeId = string | null | undefined;

function present(id: MaybeId): id is string {
  return typeof id === "string" && id.length > 0;
}

/**
 * Marking stored stories stale, so the next open rebuilds them.
 *
 * Its own module, and deliberately austere: `src/lib/import/commit.ts` calls
 * this and also runs inside the bank-sync worker, which is a single esbuild
 * bundle. Anything imported here is imported into the process that holds the
 * bank master key — `snapshot.ts` reaches for `@sentry/nextjs`, which is
 * exactly why this does not live there. Plain Drizzle only. The same reason
 * `src/lib/sentry-data-collection.ts` uses `import type`.
 */

/**
 * A tombstone, not a delete.
 *
 * Deleting the row loses a race the fingerprint cannot referee. A read that
 * started before the write is still building when invalidation runs; it then
 * stores a payload made from pre-change data, under a fingerprint that — for
 * the edits invalidation exists to catch, like re-categorisation — is
 * unchanged. The next read finds it fresh and serves it for the whole TTL.
 *
 * Stamping the row instead leaves something for `write()`'s `generated_at`
 * fence to reject: the late build carries the timestamp it STARTED with, so
 * it loses to a tombstone written after it. An empty payload reads exactly
 * like a missing row — `parsePayload` returns null and the next open
 * rebuilds.
 *
 * It does not close the window when no row existed to stamp, but then nothing
 * stale was being served either: the exposure is a first build that coincides
 * with a bulk edit, bounded by the TTL. See docs/wrapped-design.md §2.3.
 */
export async function invalidateWrapped(
  userIds: readonly MaybeId[],
  years?: readonly number[],
): Promise<void> {
  const ids = [...new Set(userIds.filter(present))];
  if (ids.length === 0) return;
  if (years && years.length === 0) return;
  await db
    .update(wrappedSnapshots)
    .set({ payload: "", generatedAt: new Date().toISOString() })
    .where(
      years
        ? and(
            inArray(wrappedSnapshots.userId, ids),
            inArray(wrappedSnapshots.year, [...years]),
          )
        : inArray(wrappedSnapshots.userId, ids),
    );
}

/**
 * Everyone whose story could contain these transactions, then mark them all.
 *
 * A row keeps its OWNER's `user_id` however many people can see it, and
 * `visibleTransactions` widens reads to the members of a shared account — so
 * invalidating the person who made the edit is not enough, and invalidating
 * the row's owner is not either. One join answers both: the owners of the
 * rows, plus every member of the accounts those rows sit in.
 *
 * `alsoUsers` is for the person doing the editing, who may be a member rather
 * than an owner, and for a caller that knows about someone the rows no longer
 * name — a deletion, chiefly, where the rows are already gone.
 */
export async function invalidateWrappedForTransactions(
  transactionIds: readonly MaybeId[],
  alsoUsers: readonly MaybeId[] = [],
): Promise<void> {
  const ids = [...new Set(transactionIds.filter(present))];
  if (ids.length === 0) {
    await invalidateWrapped(alsoUsers);
    return;
  }

  const rows = await db
    .selectDistinct({
      ownerId: transactions.userId,
      memberId: accountMembers.userId,
    })
    .from(transactions)
    .leftJoin(
      accountMembers,
      and(eq(accountMembers.accountId, transactions.accountId), LIVE_MEMBERSHIP),
    )
    .where(inArray(transactions.id, ids));

  const touched = new Set<string>(alsoUsers.filter(present));
  for (const row of rows) {
    touched.add(row.ownerId);
    if (row.memberId) touched.add(row.memberId);
  }
  await invalidateWrapped([...touched]);
}

/**
 * Everyone who can see these accounts: the owner and the accepted members.
 *
 * For writes that name accounts rather than rows — a bulk delete, where the
 * transactions are gone by the time anyone asks who they belonged to.
 */
export async function invalidateWrappedForAccounts(
  accountIds: readonly MaybeId[],
  alsoUsers: readonly MaybeId[] = [],
): Promise<void> {
  const ids = [...new Set(accountIds.filter(present))];
  if (ids.length === 0) {
    await invalidateWrapped(alsoUsers);
    return;
  }

  // From `accounts`, not from `account_members`: an account with nobody
  // invited to it has no membership rows at all, and selecting only members
  // would quietly invalidate nothing for the person who owns it.
  const rows = await db
    .select({
      ownerId: accounts.userId,
      memberId: accountMembers.userId,
    })
    .from(accounts)
    .leftJoin(
      accountMembers,
      and(eq(accountMembers.accountId, accounts.id), LIVE_MEMBERSHIP),
    )
    .where(inArray(accounts.id, ids));

  const touched = new Set<string>(alsoUsers.filter(present));
  for (const row of rows) {
    touched.add(row.ownerId);
    if (present(row.memberId)) touched.add(row.memberId);
  }
  await invalidateWrapped([...touched]);
}

/**
 * This person and everyone they share a book with.
 *
 * The blunt one, for writes that change something the story reads but that
 * name no row and no account: a category renamed, a pot's target moved, a
 * recurring plan added. Those touch whatever happens to point at them, and
 * working out exactly what would cost more than the rebuild it saves.
 *
 * "Share a book with" runs in both directions on purpose — the accounts this
 * person owns, and the accounts they have been invited into — because
 * `visibleTransactions` widens reads both ways and a story on either side can
 * be showing the thing that just moved.
 */
export async function invalidateWrappedForUserAndPeers(
  userId: MaybeId,
): Promise<void> {
  if (!present(userId)) return;

  const visible = await db
    .selectDistinct({ id: accounts.id })
    .from(accounts)
    .leftJoin(
      accountMembers,
      and(eq(accountMembers.accountId, accounts.id), LIVE_MEMBERSHIP),
    )
    .where(
      or(eq(accounts.userId, userId), eq(accountMembers.userId, userId)),
    );

  await invalidateWrappedForAccounts(
    visible.map((a) => a.id),
    [userId],
  );
}
