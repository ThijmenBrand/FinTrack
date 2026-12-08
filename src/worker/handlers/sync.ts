import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  accounts,
  bankAccountLinks,
  bankConnections,
  bankCredentials,
} from "@/db/schema";
import { classifyRows } from "@/lib/import/classify";
import { commitImport, type CommitTransaction } from "@/lib/import/commit";
import {
  PENDING_LOOKBACK_DAYS,
  SYNC_OVERLAP_DAYS,
} from "@/lib/bank-sync/config";
import { replacePendingForLink } from "@/lib/pending-transactions";
import { logDataEvent } from "@/lib/audit";
import { queueNotificationEvaluation } from "@/lib/notifications/queue";
import { clientFor, loadConnection, loadCredential } from "../bank-sync/context";
import {
  normalizeTransactions,
  pickBalance,
  type NormalizedBankRow,
} from "../bank-sync/normalize";
import { JobError } from "../errors";
import type { EbTransaction } from "../enable-banking/validate";
import type { PsuHeaders } from "@/lib/jobs/types";
import { payloadString, type Handler } from "./types";

/** Never page through more than this per run; the rest comes next sync. */
const MAX_PAGES = 50;

/**
 * Pending entries are a fortnight's worth at most, and they are a nicety —
 * never let them page as long as the import does.
 */
const MAX_PENDING_PAGES = 5;

/** A pending entry dated further ahead than this is junk, not a plan. */
const MAX_PENDING_FUTURE_DAYS = 30;

/**
 * Most pending entries one account may show. A real account has a handful;
 * this is only here so a bank that answers the PDNG filter with thousands of
 * entries can't fill the table or the page behind it.
 */
const MAX_PENDING_ROWS = 200;

const shiftDays = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * One sync of one linked account:
 *  1. fetch booked transactions from (last booking − 5 days), all pages
 *  2. validate + normalise (untrusted input), stable external ids
 *  3. drop ids already present, classify exactly like a CSV import
 *  4. commit in ONE transaction together with the cursor — a crash or a
 *     retry can never leave half a sync or skip rows
 *  5. read the bank's balance for the reconciliation check
 *  6. replace the account's pending set with whatever the bank still calls
 *     pending — display only, and never allowed to fail the sync
 *
 * Only the account owner's links exist (the link API is owner-only), and the
 * sync acts as the owner.
 */
export const syncLinkHandler: Handler<"bank.sync_link"> = async (payload, ctx) => {
  const linkId = payloadString(payload, "linkId");
  const psu = payload.psu;

  const [link] = await db
    .select()
    .from(bankAccountLinks)
    .where(and(eq(bankAccountLinks.id, linkId), eq(bankAccountLinks.userId, ctx.userId)))
    .limit(1);
  // Disconnected since the job was queued: nothing to do.
  if (!link) return { skipped: "link_gone" };

  const connection = await loadConnection(ctx.userId, link.connectionId);
  if (connection.status !== "active") return { skipped: "connection_inactive" };

  const [account] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, link.accountId), eq(accounts.userId, ctx.userId)))
    .limit(1);
  if (!account) {
    // The account was deleted but its link survived (FK cascade not
    // enforced): drop the link so the scheduler stops queueing it.
    await db
      .delete(bankAccountLinks)
      .where(and(eq(bankAccountLinks.id, link.id), eq(bankAccountLinks.userId, ctx.userId)));
    return { skipped: "account_gone" };
  }

  const markLink = (code: string | null) =>
    db
      .update(bankAccountLinks)
      .set({ lastErrorCode: code, updatedAt: new Date().toISOString() })
      .where(and(eq(bankAccountLinks.id, link.id), eq(bankAccountLinks.userId, ctx.userId)));

  try {
    const credential = await loadCredential(ctx.userId, { requireVerified: true });
    const client = clientFor(credential);

    const today = new Date().toISOString().slice(0, 10);
    const dateFrom = link.lastBookedDate
      ? maxDate(link.syncFrom, shiftDays(link.lastBookedDate, -SYNC_OVERLAP_DAYS))
      : link.syncFrom;

    const raw: EbTransaction[] = [];
    let continuationKey: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await client.getTransactions(link.externalUid, { dateFrom, continuationKey }, psu);
      raw.push(...result.transactions);
      continuationKey = result.continuationKey;
      // An empty page can still carry a key — only a missing key ends it.
      if (!continuationKey) break;
      await ctx.keepAlive();
    }

    const { rows, skipped } = normalizeTransactions(raw, account.currency);
    // Never import before the agreed start, whatever the bank sends back.
    const inRange = rows.filter((r) => r.date >= link.syncFrom);
    const newest = inRange.reduce<string | null>((max, r) => (!max || r.date > max ? r.date : max), link.lastBookedDate);

    const balances = await client.getBalances(link.externalUid, psu).catch((err) => {
      // The balance is a check, not the payload: don't fail a sync over it,
      // but don't swallow a dead consent either.
      if (err instanceof JobError && err.kind === "user_action") throw err;
      return [];
    });
    const bankBalance = pickBalance(balances, account.currency);

    const classified = await classifyRows(account, inRange);
    const toCommit: CommitTransaction[] = classified.map((tx, i) => ({
      tempId: tx.tempId,
      date: tx.date,
      name: tx.name,
      description: tx.description,
      amount: tx.amount,
      balance: tx.balance,
      type: tx.type,
      categoryId: tx.categoryId,
      counterpartyIban: tx.counterpartyIban ?? null,
      targetAccountId: tx.targetAccountId,
      recurringTransactionId: tx.recurringTransactionId ?? null,
      splits: tx.splits ?? null,
      splitRuleId: tx.splitRuleId ?? null,
      externalId: inRange[i].externalId,
    }));

    const now = new Date().toISOString();
    const result = await commitImport({
      actorId: ctx.userId,
      account,
      batchLabel: `Bank sync · ${connection.aspspName}`.slice(0, 200),
      source: "bank_sync",
      transactions: toCommit,
      dedupe: "externalId",
      afterWrite: async (tx) => {
        await tx
          .update(bankAccountLinks)
          .set({
            lastBookedDate: newest,
            lastSyncedAt: now,
            lastErrorCode: null,
            ...(bankBalance !== null ? { bankBalance, bankBalanceAt: now } : {}),
            updatedAt: now,
          })
          .where(and(eq(bankAccountLinks.id, link.id), eq(bankAccountLinks.userId, ctx.userId)));
      },
    });
    if (!result.ok) {
      // Classified rows failing commit validation means our own pipeline
      // disagrees with itself — a bug, not the user's problem.
      throw new JobError("bug", "internal", `Sync rows failed validation (${result.error})`);
    }

    // ── Pending entries ─────────────────────────────────────────────────
    // A second pass over the same endpoint for what the bank has authorised
    // but not booked. It runs AFTER the import is committed and swallows
    // every failure, including a dead consent: a good number of banks answer
    // the PDNG filter with an error or with nothing at all, and an account
    // whose bank doesn't offer them simply never shows a pending row.
    //
    // Swallowing all of it matters more than it looks. The rows are already
    // written by now, and throwing here would skip the audit entry and the
    // notification for an import that did land — which the retry can't put
    // right, because it dedupes those same rows away and imports nothing. The
    // booked fetch runs first and is the authoritative one: a consent that
    // really is dead fails there, before anything is committed.
    const pendingShown = await syncPending({
      client,
      link,
      account,
      userId: ctx.userId,
      today,
      now,
      psu,
    }).catch(() => null);

    logDataEvent({
      userId: ctx.userId,
      action: "bank_sync_run",
      targetId: link.id,
      targetType: "bank_account_link",
      details: {
        accountId: account.id,
        fetched: raw.length,
        imported: result.imported,
        duplicates: result.duplicatesSkipped,
        mirrorsAbsorbed: result.mirrorsAbsorbed,
        skippedPending: skipped.status,
        skippedCurrency: skipped.currency,
        skippedInvalid: skipped.invalid,
        // null when the bank gave us no pending ledger we could read.
        pendingShown,
        attended: !!psu,
      },
    });
    if (result.imported > 0) await queueNotificationEvaluation(ctx.userId, "sync");
    return { imported: result.imported, duplicates: result.duplicatesSkipped };
  } catch (err) {
    await recordFailure(ctx.userId, connection.id, connection.credentialId, err, markLink);
    throw err;
  }
};

function maxDate(a: string, b: string): string {
  return a > b ? a : b;
}

/**
 * Read the bank's current pending ledger for one link and make the stored set
 * match it. Returns how many entries are now showing.
 *
 * Every call site treats a throw from here as "this bank has no pending
 * ledger"; see the caller for why that has to hold even for a dead consent.
 */
async function syncPending(input: {
  client: ReturnType<typeof clientFor>;
  link: { id: string; externalUid: string; syncFrom: string };
  account: { id: string; currency: string };
  userId: string;
  today: string;
  now: string;
  psu: PsuHeaders | undefined;
}): Promise<number> {
  const rows = await fetchPending(input.client, input.link, input.account.currency, input.today, input.psu);
  await replacePendingForLink({
    userId: input.userId,
    accountId: input.account.id,
    linkId: input.link.id,
    rows,
    now: input.now,
  });
  return rows.length;
}

/**
 * The bank's current pending ledger for one link, normalised and bounded.
 *
 * Only a fortnight back (an authorisation still unbooked after that is stuck,
 * not news) and never before the link's agreed start, so a pending entry can't
 * show history the user asked FinTrack to leave alone. The future bound is
 * there because a pending entry is legitimately dated ahead — "planned for
 * tomorrow" — and a bank sending 2099 would otherwise sit at the top of the
 * list until it expired.
 *
 * MAX_PENDING_ROWS is the ceiling on all of it. This is bank data, so it is
 * untrusted: the pages alone would admit 25,000 entries, and every one of
 * them would be a row stored, sent to the browser and drawn above the table.
 * Newest first, because that is the end of the list anyone reads.
 */
async function fetchPending(
  client: ReturnType<typeof clientFor>,
  link: { externalUid: string; syncFrom: string },
  currency: string,
  today: string,
  psu: PsuHeaders | undefined,
): Promise<NormalizedBankRow[]> {
  const dateFrom = maxDate(link.syncFrom, shiftDays(today, -PENDING_LOOKBACK_DAYS));
  const raw: EbTransaction[] = [];
  let continuationKey: string | null = null;
  for (let page = 0; page < MAX_PENDING_PAGES; page++) {
    const result = await client.getTransactions(
      link.externalUid,
      { dateFrom, continuationKey, status: "PDNG" },
      psu,
    );
    raw.push(...result.transactions);
    continuationKey = result.continuationKey;
    if (!continuationKey) break;
  }
  const { rows } = normalizeTransactions(raw, currency, "PDNG");
  const latest = shiftDays(today, MAX_PENDING_FUTURE_DAYS);
  return rows
    .filter((r) => r.date >= link.syncFrom && r.date <= latest)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, MAX_PENDING_ROWS);
}

/** Put the failure where the user will see it: on the link, connection or credential. */
async function recordFailure(
  userId: string,
  connectionId: string,
  credentialId: string,
  err: unknown,
  markLink: (code: string | null) => Promise<unknown>,
) {
  if (!(err instanceof JobError)) {
    await markLink("internal");
    return;
  }
  await markLink(err.code);
  if (err.kind !== "user_action") return;
  const now = new Date().toISOString();
  if (err.code === "consent_expired" || err.code === "consent_revoked") {
    await db
      .update(bankConnections)
      .set({
        status: err.code === "consent_expired" ? "expired" : "revoked",
        lastErrorCode: err.code,
        updatedAt: now,
      })
      .where(and(eq(bankConnections.id, connectionId), eq(bankConnections.userId, userId)));
  } else if (err.code === "key_rejected" || err.code === "certificate_expired" || err.code === "app_not_found") {
    await db
      .update(bankCredentials)
      .set({ status: "invalid", lastErrorCode: err.code, updatedAt: now })
      .where(and(eq(bankCredentials.id, credentialId), eq(bankCredentials.userId, userId)));
  }
}
