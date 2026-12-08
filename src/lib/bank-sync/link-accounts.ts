import { NextResponse } from "next/server";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { accounts, bankAccountLinks, bankAuthStates, bankConnections } from "@/db/schema";
import { apiError } from "@/lib/api-errors";
import { getRequestMeta, logDataEvent } from "@/lib/audit";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { JOB_PRIORITY } from "@/lib/jobs/types";
import { normalizeIban } from "@/lib/csv-utils";
import { bankCurrency, currencyClash } from "./currency";
import { isIsoDate, validateName } from "@/lib/validation";

/** Thrown inside the write transaction so it rolls back; turned into a 409 below. */
class AlreadyLinkedError extends Error {}

const NEW_ACCOUNT_TYPES = ["checking", "savings", "joint", "credit", "other"] as const;
type NewAccountType = (typeof NEW_ACCOUNT_TYPES)[number];

export interface LinkRequest {
  uid: string;
  /** An existing account of the user's… */
  accountId?: string;
  /** …or a new one. */
  newAccount?: { name: string; type: string };
  syncFrom: string;
}

/** The `links` of a request body, or null when it isn't a usable list. */
export function parseLinks(body: { links?: unknown } | null): LinkRequest[] | null {
  const links = Array.isArray(body?.links) ? (body.links as LinkRequest[]) : [];
  return links.length === 0 || links.length > 50 ? null : links;
}

/**
 * Feed bank accounts of one of the user's connections into FinTrack accounts
 * and queue each link's first sync. The caller has already decided the user
 * may: either the trip to the bank that created the connection (closed here
 * via `authStateId`), or a fresh step-up. Owner-only: an account shared with
 * you can't be fed by your bank.
 */
export async function linkBankAccounts({
  userId,
  connection,
  links,
  authStateId,
  headers,
}: {
  userId: string;
  connection: typeof bankConnections.$inferSelect;
  links: LinkRequest[];
  authStateId?: string;
  headers: Headers;
}): Promise<NextResponse> {
  let available: Array<{ uid: string; iban: string | null; name: string | null; currency: string | null }>;
  try {
    available = JSON.parse(connection.availableAccounts);
  } catch {
    return apiError("api.bankMappingInvalid", 400);
  }
  const byUid = new Map(available.map((a) => [a.uid, a]));
  const today = new Date().toISOString().slice(0, 10);

  // Validate everything before writing anything.
  const seenUids = new Set<string>();
  const seenAccounts = new Set<string>();
  const existingIds = links.map((l) => l.accountId).filter((v): v is string => typeof v === "string");
  const owned = existingIds.length
    ? await db
        .select({ id: accounts.id, currency: accounts.currency })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), inArray(accounts.id, existingIds)))
    : [];
  const ownedIds = new Set(owned.map((a) => a.id));
  const ownedCurrency = new Map(owned.map((a) => [a.id, a.currency]));
  const alreadyLinked = existingIds.length
    ? await db
        .select({ accountId: bankAccountLinks.accountId })
        .from(bankAccountLinks)
        .where(and(eq(bankAccountLinks.userId, userId), inArray(bankAccountLinks.accountId, existingIds)))
    : [];
  if (alreadyLinked.length > 0) return apiError("api.bankAccountAlreadyLinked", 409);
  // A bank account feeds at most one FinTrack account.
  const linkedUids = new Set(
    (
      await db
        .select({ uid: bankAccountLinks.externalUid })
        .from(bankAccountLinks)
        .where(and(eq(bankAccountLinks.userId, userId), eq(bankAccountLinks.connectionId, connection.id)))
    ).map((r) => r.uid),
  );

  const plan: Array<{ uid: string; iban: string | null; currency: string; syncFrom: string; accountId: string | null; newAccount: { name: string; type: NewAccountType } | null }> = [];
  for (const l of links) {
    const bankAccount = typeof l?.uid === "string" ? byUid.get(l.uid) : undefined;
    if (!bankAccount || seenUids.has(bankAccount.uid)) return apiError("api.bankMappingInvalid", 400);
    if (linkedUids.has(bankAccount.uid)) return apiError("api.bankAccountAlreadyLinked", 409);
    seenUids.add(bankAccount.uid);
    if (!isIsoDate(l.syncFrom) || l.syncFrom > today) return apiError("api.bankInvalidSyncFrom", 400);
    const fromBank = bankCurrency(bankAccount.currency);
    if (l.accountId) {
      if (!ownedIds.has(l.accountId) || seenAccounts.has(l.accountId)) return apiError("api.bankMappingInvalid", 400);
      // A sync drops every row whose currency isn't the account's
      // (see normalizeTransactions), so a mismatched link syncs forever and
      // imports nothing — and says nothing about why. Refuse it here, where
      // there is still someone to tell. Revolut makes this easy to hit: its
      // currency wallets all carry the same name and IBAN.
      const target = ownedCurrency.get(l.accountId)!;
      const clash = currencyClash(target, fromBank);
      if (clash) {
        return apiError("api.bankCurrencyMismatch", 409, { bank: clash, account: target.toUpperCase() });
      }
      seenAccounts.add(l.accountId);
      plan.push({ uid: bankAccount.uid, iban: normalizeIban(bankAccount.iban), currency: target, syncFrom: l.syncFrom, accountId: l.accountId, newAccount: null });
    } else {
      const name = validateName(l.newAccount?.name);
      const type = l.newAccount?.type;
      if (!name.ok || !(NEW_ACCOUNT_TYPES as readonly string[]).includes(type ?? "")) {
        return apiError("api.bankMappingInvalid", 400);
      }
      plan.push({ uid: bankAccount.uid, iban: normalizeIban(bankAccount.iban), currency: fromBank ?? "EUR", syncFrom: l.syncFrom, accountId: null, newAccount: { name: name.value, type: type as NewAccountType } });
    }
  }

  const now = new Date().toISOString();
  const linkIds: string[] = [];
  let conflict = false;
  await db.transaction(async (tx) => {
    // The "already linked" check above ran on a read taken before this
    // transaction opened. Two mapping saves racing would both pass it and both
    // insert, leaving one bank account feeding two FinTrack accounts. Re-read
    // inside the write and roll back if the picture changed under us.
    const linkedNow = new Set(
      (
        await tx
          .select({ uid: bankAccountLinks.externalUid })
          .from(bankAccountLinks)
          .where(and(eq(bankAccountLinks.userId, userId), eq(bankAccountLinks.connectionId, connection.id)))
      ).map((r) => r.uid),
    );
    if (plan.some((p) => linkedNow.has(p.uid))) {
      conflict = true;
      throw new AlreadyLinkedError();
    }

    const [{ total }] = await tx.select({ total: count() }).from(accounts).where(eq(accounts.userId, userId));
    let sortOrder = total;
    for (const p of plan) {
      let accountId = p.accountId;
      if (!accountId) {
        accountId = crypto.randomUUID();
        await tx.insert(accounts).values({
          id: accountId,
          userId,
          name: p.newAccount!.name,
          type: p.newAccount!.type,
          bankName: connection.aspspName.slice(0, 100),
          iban: p.iban,
          currency: p.currency,
          initialBalance: 0,
          internalTransfers: true,
          sortOrder: sortOrder++,
          createdAt: now,
          updatedAt: now,
        });
      }
      const linkId = crypto.randomUUID();
      linkIds.push(linkId);
      await tx.insert(bankAccountLinks).values({
        id: linkId,
        userId,
        accountId,
        connectionId: connection.id,
        externalUid: p.uid,
        iban: p.iban,
        syncFrom: p.syncFrom,
        createdAt: now,
        updatedAt: now,
      });
      // First sync right away, in the same transaction as the link: either
      // both exist or neither does.
      await enqueueJob(userId, "bank.sync_link", { linkId }, {
        tx,
        priority: JOB_PRIORITY.interactive,
        dedupeKey: `sync:${linkId}`,
      });
    }
    if (authStateId) {
      // Single use, enforced in the statement rather than around it: this is
      // the authorisation the whole mapping save rides on, and a plain UPDATE
      // would let two saves of the same state both go through.
      const consumed = await tx
        .update(bankAuthStates)
        .set({ completedAt: now })
        .where(and(
          eq(bankAuthStates.id, authStateId),
          eq(bankAuthStates.userId, userId),
          isNull(bankAuthStates.completedAt),
        ));
      if (consumed.rowsAffected === 0) {
        conflict = true;
        throw new AlreadyLinkedError();
      }
    }
  }).catch((err) => {
    if (err instanceof AlreadyLinkedError) return;
    throw err;
  });
  if (conflict) {
    return apiError("api.bankAccountAlreadyLinked", 409);
  }

  logDataEvent({
    userId,
    action: "bank_accounts_linked",
    targetId: connection.id,
    targetType: "bank_connection",
    details: { links: linkIds.length, newAccounts: plan.filter((p) => !p.accountId).length },
    ...getRequestMeta(headers),
  });
  return NextResponse.json({ linkIds }, { status: 201 });
}
