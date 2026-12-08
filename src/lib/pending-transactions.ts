import { and, desc, eq, gte, inArray, lt, notInArray, or } from "drizzle-orm";
import { db } from "@/db";
import { pendingTransactions } from "@/db/schema";
import { memberAccountIds } from "@/lib/account-access";
import { PENDING_STALE_MS } from "@/lib/bank-sync/config";

/**
 * Pending bank entries: money the bank has authorised but not booked — a card
 * payment made this afternoon that the bank calls "planned for tomorrow".
 *
 * They are kept out of `transactions` on purpose. Nothing sums this table: no
 * balance, budget, insight or reconciliation reads it, so adding pending
 * entries changed none of those numbers. The transactions page shows them as
 * a separate band, clearly not yet spent.
 *
 * Lifetime is the bank's to decide. Each sync replaces a link's whole set
 * with what the bank currently calls pending, so an entry that books (it
 * moves to the booked ledger and arrives as a real transaction in the same
 * sync) or that the bank simply drops disappears from here by itself. There
 * is no pending→booked matching anywhere, which is the point: matching on
 * amount and date would have to guess, and a wrong guess either hides a real
 * payment or shows one twice.
 */

/** A row as a sync found it at the bank. */
export interface PendingRowInput {
  externalId: string;
  date: string;
  name: string | null;
  description: string;
  amount: number;
  counterpartyIban?: string | null;
}

export interface PendingTransactionView {
  id: string;
  accountId: string;
  date: string;
  name: string | null;
  description: string;
  amount: number;
  counterpartyIban: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

/** The oldest `last_seen_at` a pending row may have and still count. */
export function pendingCutoff(now: number = Date.now()): string {
  return new Date(now - PENDING_STALE_MS).toISOString();
}

/**
 * WHERE fragment: pending rows `userId` may read — their own, plus those on
 * accounts actively shared with them. Mirrors `visibleTransactions`; rows on
 * a shared account carry the OWNER's user_id, so the plain equality alone
 * would miss them.
 */
export function visiblePending(userId: string) {
  return or(
    eq(pendingTransactions.userId, userId),
    inArray(pendingTransactions.accountId, memberAccountIds(userId)),
  )!;
}

/**
 * Make this link's stored pending set exactly `rows`: insert what is new,
 * refresh what is still there (a bank may revise a pending amount before it
 * books), drop what the bank no longer reports.
 *
 * One transaction, so a crash can never leave a half-replaced set on screen.
 * The same pass sweeps the user's expired rows — anything no link reports on
 * any more, whichever of them stopped.
 *
 * Scoped by ACCOUNT, not by link, to match the unique index this upserts
 * against: a bank account that is unlinked and linked again comes back with a
 * new link id, and rows the old one wrote would survive a delete scoped to
 * the new link while still colliding with it on insert. One account has at
 * most one link (`bank_account_links.account_id` is unique), so there is no
 * second link whose rows this could take with it.
 */
export async function replacePendingForLink(input: {
  userId: string;
  accountId: string;
  linkId: string;
  rows: PendingRowInput[];
  now?: string;
}): Promise<{ kept: number; removed: number }> {
  const now = input.now ?? new Date().toISOString();
  const ids = input.rows.map((r) => r.externalId);

  return db.transaction(async (tx) => {
    const gone = await tx
      .delete(pendingTransactions)
      .where(
        and(
          eq(pendingTransactions.userId, input.userId),
          eq(pendingTransactions.accountId, input.accountId),
          ids.length ? notInArray(pendingTransactions.externalId, ids) : undefined,
        ),
      )
      .returning({ id: pendingTransactions.id });

    for (const row of input.rows) {
      await tx
        .insert(pendingTransactions)
        .values({
          userId: input.userId,
          accountId: input.accountId,
          linkId: input.linkId,
          externalId: row.externalId,
          date: row.date,
          name: row.name,
          description: row.description,
          amount: row.amount,
          counterpartyIban: row.counterpartyIban ?? null,
          firstSeenAt: now,
          lastSeenAt: now,
          createdAt: now,
        })
        // Same entry as last sync: keep `first_seen_at` (the UI says how long
        // it has been hanging), take everything else from the bank again.
        .onConflictDoUpdate({
          target: [pendingTransactions.accountId, pendingTransactions.externalId],
          set: {
            linkId: input.linkId,
            date: row.date,
            name: row.name,
            description: row.description,
            amount: row.amount,
            counterpartyIban: row.counterpartyIban ?? null,
            lastSeenAt: now,
          },
        });
    }

    await tx
      .delete(pendingTransactions)
      .where(
        and(
          eq(pendingTransactions.userId, input.userId),
          lt(pendingTransactions.lastSeenAt, pendingCutoff(Date.parse(now))),
        ),
      );

    return { kept: input.rows.length, removed: gone.length };
  });
}

/**
 * Most pending rows one read will return. Each link is already capped as it
 * is fetched; this bounds the whole page across however many accounts the
 * user can see, so one answer stays something a browser can draw.
 */
const MAX_PENDING_READ = 500;

/**
 * What to show as pending, newest first. Expired rows are filtered here as
 * well as swept on sync: a link whose worker stopped running must go quiet by
 * itself rather than leave yesterday's guesses on the page forever.
 */
export async function pendingForUser(
  userId: string,
  opts: { accountIds?: string[]; now?: number } = {},
): Promise<PendingTransactionView[]> {
  // An empty `accountIds` is no filter at all, as it is on /api/transactions:
  // the list page passes the account scope straight through, and "all
  // accounts" reaches here as an empty list.
  return db
    .select({
      id: pendingTransactions.id,
      accountId: pendingTransactions.accountId,
      date: pendingTransactions.date,
      name: pendingTransactions.name,
      description: pendingTransactions.description,
      amount: pendingTransactions.amount,
      counterpartyIban: pendingTransactions.counterpartyIban,
      firstSeenAt: pendingTransactions.firstSeenAt,
      lastSeenAt: pendingTransactions.lastSeenAt,
    })
    .from(pendingTransactions)
    .where(
      and(
        visiblePending(userId),
        gte(pendingTransactions.lastSeenAt, pendingCutoff(opts.now)),
        opts.accountIds?.length
          ? inArray(pendingTransactions.accountId, opts.accountIds)
          : undefined,
      ),
    )
    .orderBy(desc(pendingTransactions.date), desc(pendingTransactions.firstSeenAt))
    .limit(MAX_PENDING_READ);
}

/**
 * Drop an account's pending rows now, rather than waiting for them to expire.
 * For the moments where the user can see the difference: unlinking the bank
 * account, or deleting the FinTrack account it fed.
 */
export async function deletePendingForAccount(userId: string, accountId: string): Promise<void> {
  await db
    .delete(pendingTransactions)
    .where(
      and(eq(pendingTransactions.userId, userId), eq(pendingTransactions.accountId, accountId)),
    );
}
