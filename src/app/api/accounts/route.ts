import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-errors";
import { db } from "@/db";
import { runBatch } from "@/db/batch";
import { accounts, bankAccountLinks, budgetPlans, transactionGroups, transactions } from "@/db/schema";
import { eq, sum, count, and } from "drizzle-orm";
import { withUser } from "@/lib/auth";
import { logDataEvent } from "@/lib/audit";
import { isCurrencyCode, isFiniteNumber, isIsoDate, validateName } from "@/lib/validation";
import { isBank, bankLabel } from "@/lib/banks";
import { getAccessibleAccounts, requireAccountAccess, visibleTransactions } from "@/lib/account-access";
import { excludeSplitChildren } from "@/lib/split-sql";
import { isInvestmentAccount } from "@/lib/account-kinds";
import { clearValuations, recordValuation } from "@/lib/valuations";
import { detectTransfers, splitTransfersForAccount } from "@/lib/detect-transfers";
import { discardLogosAfter } from "@/lib/recurring-logo";
import { deletePendingForAccount } from "@/lib/pending-transactions";

const ACCOUNT_TYPES = ["checking", "savings", "joint", "credit", "other", "investment"] as const;
type AccountType = (typeof ACCOUNT_TYPES)[number];

function isAccountType(v: unknown): v is AccountType {
  return typeof v === "string" && (ACCOUNT_TYPES as readonly string[]).includes(v);
}

/**
 * Check the valuation pair an investment account carries. Null clears the
 * value — "not valued yet", which reads differently from €0 everywhere it is
 * shown — and a value always travels with the date it was true on, so no
 * figure can end up on screen quietly claiming to be current.
 */
function checkValuation(
  currentValue: unknown,
  valuedAt: unknown,
): { ok: true } | { ok: false; error: "api.invalidValuation" } {
  if (currentValue !== undefined && currentValue !== null && !isFiniteNumber(currentValue)) {
    return { ok: false, error: "api.invalidValuation" };
  }
  if (valuedAt !== undefined && valuedAt !== null && !isIsoDate(valuedAt)) {
    return { ok: false, error: "api.invalidValuation" };
  }
  // A number with no date is the shape this feature must never store.
  if (isFiniteNumber(currentValue) && valuedAt !== undefined && valuedAt === null) {
    return { ok: false, error: "api.invalidValuation" };
  }
  return { ok: true };
}

// GET /api/accounts — list all accessible accounts with computed balances.
// Own accounts first (sortOrder), then accounts shared with the user, which
// additionally carry role ("viewer"|"editor") and ownerName.
export async function GET() {
  return withUser(async (userId) => {
    const allAccounts = await getAccessibleAccounts(userId);

    // One grouped query for all account balances instead of one per account.
    // Shared-account rows carry the owner's user_id, hence the visibility filter.
    const balanceRows = await db
      .select({ accountId: transactions.accountId, total: sum(transactions.amount) })
      .from(transactions)
      // Split children re-describe money the parent row already carries.
      .where(and(visibleTransactions(userId), excludeSplitChildren()))
      .groupBy(transactions.accountId);
    const balanceByAccount = new Map(
      balanceRows.map((r) => [r.accountId, Number(r.total) || 0])
    );

    const accountsWithBalances = allAccounts.map((account) => {
      const txTotal = balanceByAccount.get(account.id) || 0;
      return {
        ...account,
        // An investment account holds only the mirror legs of the transfers
        // that funded it; its worth is the valuation, not their sum.
        currentBalance: isInvestmentAccount(account)
          ? (account.currentValue ?? 0)
          : account.initialBalance + txTotal,
        transactionTotal: txTotal,
      };
    });

    return NextResponse.json(accountsWithBalances);
  }, "Failed to fetch accounts");
}

// POST /api/accounts — create a new account
export async function POST(request: NextRequest) {
  return withUser(async (userId) => {
    const body = await request.json();
    const { name, type, bank, bankName, iban, currency, initialBalance, internalTransfers, currentValue, valuedAt } = body;

    if (!name || typeof name !== "string" || !isAccountType(type)) {
      return apiError("api.nameAndTypeRequired", 400);
    }
    const valuation = checkValuation(currentValue, valuedAt);
    if (!valuation.ok) return apiError(valuation.error, 400);
    // A valuation on a cash account would be a number nothing reads — refused
    // rather than silently dropped, so the client never thinks it stored one.
    if (type !== "investment" && (currentValue != null || valuedAt != null)) {
      return apiError("api.invalidValuation", 400);
    }
    const nameCheck = validateName(name);
    if (!nameCheck.ok) return apiError(nameCheck.error, 400, nameCheck.vars);
    if (bank != null && !isBank(bank)) {
      return apiError("api.invalidBank", 400);
    }
    if (currency !== undefined && currency !== null && !isCurrencyCode(currency)) {
      return apiError("api.invalidCurrency", 400);
    }
    if (initialBalance !== undefined && !isFiniteNumber(initialBalance)) {
      return NextResponse.json(
        { error: "initialBalance must be a finite number" },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const id = crypto.randomUUID();

    // Get the next sort order
    const [{ total }] = await db.select({ total: count() }).from(accounts).where(eq(accounts.userId, userId));

    await db.insert(accounts).values({
      id,
      userId,
      name: nameCheck.value,
      type,
      bank: bank ?? null,
      // Mirror the picked bank's label into bank_name so every existing display
      // site keeps rendering a human name without knowing about slugs.
      bankName: bankLabel(bank ?? null, bankName || null),
      iban: iban || null,
      currency: isCurrencyCode(currency) ? currency.toUpperCase() : "EUR",
      initialBalance: initialBalance ?? 0,
      internalTransfers: internalTransfers !== false,
      sortOrder: total,
      createdAt: now,
      updatedAt: now,
    });

    // The opening figure is written as the first row of the account's history,
    // not straight onto the column — `currentValue` / `valuedAt` are a
    // materialized copy of that history and have exactly one author.
    if (type === "investment" && isFiniteNumber(currentValue) && isIsoDate(valuedAt)) {
      await recordValuation(db, {
        ownerId: userId,
        accountId: id,
        date: valuedAt,
        value: currentValue,
      });
    }

    const [newAccount] = await db
      .select()
      .from(accounts)
      .where(eq(accounts.id, id));

    logDataEvent({ userId, action: "account_create", targetId: id, targetType: "account", details: { name, type } });

    return NextResponse.json(newAccount, { status: 201 });
  }, "Failed to create account");
}

// PUT /api/accounts — update an account
export async function PUT(request: NextRequest) {
  return withUser(async (userId) => {
    const body = await request.json();
    const { id, name, type, bank, bankName, iban, currency, initialBalance, internalTransfers, currentValue, valuedAt } = body;

    if (!id) {
      return NextResponse.json(
        { error: "Account ID is required" },
        { status: 400 }
      );
    }
    // Every other field here is checked before it is written; the name was
    // the one that went in as whatever the body held, at whatever length.
    let checkedName: string | undefined;
    if (name !== undefined) {
      const check = validateName(name);
      if (!check.ok) return apiError(check.error, 400, check.vars);
      checkedName = check.value;
    }
    if (type !== undefined && !isAccountType(type)) {
      return apiError("api.invalidAccountType", 400);
    }
    if (bank !== undefined && bank !== null && !isBank(bank)) {
      return apiError("api.invalidBank", 400);
    }
    if (currency !== undefined && !isCurrencyCode(currency)) {
      return apiError("api.invalidCurrency", 400);
    }
    if (initialBalance !== undefined && !isFiniteNumber(initialBalance)) {
      return NextResponse.json(
        { error: "initialBalance must be a finite number" },
        { status: 400 }
      );
    }
    const valuation = checkValuation(currentValue, valuedAt);
    if (!valuation.ok) return apiError(valuation.error, 400);

    // Editors get field-edit parity with the owner; viewers are 403'd, an
    // unshared/nonexistent account 404s.
    const access = await requireAccountAccess(userId, id, "write");
    const ownerId = access.account.userId;

    // Changing the currency out from under a bank link would leave the sync
    // dropping every row it fetches — the worker keeps only what matches the
    // account's currency — and it would do that silently, forever. The link
    // has to go first; the same rule refuses the mismatch when it is made.
    const nextCurrency: string | undefined =
      currency === undefined ? undefined : currency.toUpperCase();
    if (nextCurrency !== undefined && nextCurrency !== access.account.currency.toUpperCase()) {
      const [fed] = await db
        .select({ id: bankAccountLinks.id })
        .from(bankAccountLinks)
        .where(and(eq(bankAccountLinks.accountId, id), eq(bankAccountLinks.userId, ownerId)))
        .limit(1);
      if (fed) {
        return apiError("api.bankCurrencyLocked", 409, { currency: access.account.currency.toUpperCase() });
      }

      // The same trap one level up. A pot and a budget plan each add their
      // rows into one total, and nothing converts between currencies (see
      // @/lib/one-currency), so both refuse a mix when it is made. Changing
      // the currency here would make that mix afterwards, behind the guard —
      // and the totals would read wrong by the exchange rate with nothing on
      // screen to say so. Whatever holds the account has to let go first.
      // Never detach it here: an account that quietly left its budget is the
      // kind of thing you notice a month later, in numbers you now distrust.
      const held = access.account.currency.toUpperCase();
      if (access.account.budgetId) {
        const [plan] = await db
          .select({ name: budgetPlans.name })
          .from(budgetPlans)
          .where(and(eq(budgetPlans.id, access.account.budgetId), eq(budgetPlans.userId, ownerId)))
          .limit(1);
        if (plan) {
          return apiError("api.budgetCurrencyLocked", 409, { currency: held, budget: plan.name });
        }
      }
      // The join is the "row of this account is in a pot" test: a row with no
      // group_id has no pot to join against.
      const [parked] = await db
        .select({ name: transactionGroups.name })
        .from(transactions)
        .innerJoin(transactionGroups, eq(transactionGroups.id, transactions.groupId))
        .where(and(eq(transactions.accountId, id), eq(transactions.userId, ownerId)))
        .limit(1);
      if (parked) {
        return apiError("api.potCurrencyLocked", 409, { currency: held, pot: parked.name });
      }
    }

    // Coerced once, so the column and the retroactive split below can never
    // disagree about what the client asked for: anything non-boolean used to
    // flip the flag off while leaving every existing pair typed as a transfer.
    const wantsInternal =
      internalTransfers === undefined ? undefined : internalTransfers === true;
    // Editors get field-edit parity with the owner on everything EXCEPT this
    // one, because it is the only field whose write reaches outside the
    // account: flipping it rewrites the far legs of every transfer, on the
    // owner's other accounts, which an editor may not even be able to see.
    if (
      wantsInternal !== undefined &&
      wantsInternal !== access.account.internalTransfers &&
      ownerId !== userId
    ) {
      return NextResponse.json(
        { error: "Only the owner can do this" },
        { status: 403 },
      );
    }

    // Only set fields the client actually sent — a partial update must not
    // clobber iban/initialBalance/etc. with defaults.
    const updates: Partial<typeof accounts.$inferInsert> = {
      updatedAt: new Date().toISOString(),
    };
    if (checkedName !== undefined) updates.name = checkedName;
    if (type !== undefined) updates.type = type;
    if (bank !== undefined) {
      updates.bank = bank ?? null;
      updates.bankName = bankLabel(bank ?? null, bankName || null);
    } else if (bankName !== undefined) {
      updates.bankName = bankName || null;
    }
    if (iban !== undefined) updates.iban = iban || null;
    if (nextCurrency !== undefined) updates.currency = nextCurrency;
    if (initialBalance !== undefined) updates.initialBalance = initialBalance;
    if (wantsInternal !== undefined) updates.internalTransfers = wantsInternal;

    // The valuation pair is only meaningful while the account is an
    // investment one. `nextType` is what the account will be once this write
    // lands, so a value sent in the same request that creates the investment
    // account is kept, and one left behind by a type change away from it is
    // cleared instead of lingering as a number no view reads.
    const nextType = type ?? access.account.type;
    if (nextType !== "investment" && (currentValue != null || valuedAt != null)) {
      return apiError("api.invalidValuation", 400);
    }

    await db
      .update(accounts)
      .set(updates)
      .where(and(eq(accounts.id, id), eq(accounts.userId, ownerId)));

    // Valuations, after the type is settled. Writing a figure records it in
    // the history and re-derives the account's `currentValue` / `valuedAt`;
    // clearing it, or moving the account off the investment type, drops the
    // history outright — rows left behind would resurface the moment the
    // account became an investment one again.
    if (nextType === "investment") {
      if (isFiniteNumber(currentValue) && isIsoDate(valuedAt)) {
        await recordValuation(db, {
          ownerId,
          accountId: id,
          date: valuedAt,
          value: currentValue,
        });
      } else if (currentValue === null) {
        await clearValuations(db, ownerId, id);
      }
    } else if (access.account.type === "investment") {
      await clearValuations(db, ownerId, id);
    }

    // Both directions are retroactive: the rows already in the table describe
    // money that, by this account's new policy, either did or didn't change
    // hands, and only the flag decides which. Runs after the update so both
    // passes read the policy that is now true.
    const flipped =
      wantsInternal !== undefined && wantsInternal !== access.account.internalTransfers;
    // Off: everything the detector paired has to come apart, or it stays out of
    // every budget on both sides.
    const splitTransfers =
      flipped && !wantsInternal
        ? (await splitTransfersForAccount(db, id, userId)).split
        : 0;
    // On: the legs a previous switch-off left as plain income/expense are
    // eligible again. Without this they sit uncategorized until the next CSV
    // import happens to run detection.
    if (flipped && wantsInternal) await detectTransfers(db, ownerId);

    const [updated] = await db
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.userId, ownerId)));

    logDataEvent({
      userId,
      action: "account_update",
      targetId: id,
      targetType: "account",
      details: { name, type, ...(ownerId !== userId ? { accountOwnerId: ownerId } : {}) },
    });

    return NextResponse.json({ ...updated, splitTransfers });
  }, "Failed to update account");
}

// PATCH /api/accounts — reorder accounts
export async function PATCH(request: NextRequest) {
  return withUser(async (userId) => {
    const body = await request.json();
    const { orderedIds } = body as { orderedIds: string[] };

    if (!orderedIds || !Array.isArray(orderedIds)) {
      return NextResponse.json(
        { error: "orderedIds array is required" },
        { status: 400 }
      );
    }

    const updatedAt = new Date().toISOString();
    await runBatch(
      orderedIds.map((id, i) =>
        db
          .update(accounts)
          .set({ sortOrder: i, updatedAt })
          .where(and(eq(accounts.id, id), eq(accounts.userId, userId))),
      ),
    );

    return NextResponse.json({ success: true });
  }, "Failed to reorder accounts");
}

// DELETE /api/accounts — delete an account
export async function DELETE(request: NextRequest) {
  return withUser(async (userId) => {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "Account ID is required" },
        { status: 400 }
      );
    }

    // Deleting the account is "manage" — owner-only, even for editors.
    await requireAccountAccess(userId, id, "manage");

    // A bank feeding this account stops feeding it. Explicit, like
    // budget_sub_lines elsewhere: libsql may not enforce the FK cascade, and
    // an orphaned link would keep the scheduler queueing syncs for nothing.
    await db
      .delete(bankAccountLinks)
      .where(and(eq(bankAccountLinks.accountId, id), eq(bankAccountLinks.userId, userId)));
    // Same reason: the pending entries that link reported have no owner left.
    await deletePendingForAccount(userId, id);

    // The account's plans go with it, and their logo files after them.
    await discardLogosAfter({ userId, accountId: id }, () =>
      db.delete(accounts).where(and(eq(accounts.id, id), eq(accounts.userId, userId))),
    );

    logDataEvent({ userId, action: "account_delete", targetId: id, targetType: "account" });

    return NextResponse.json({ success: true });
  }, "Failed to delete account");
}
