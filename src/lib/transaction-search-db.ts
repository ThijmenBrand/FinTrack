import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  accounts,
  budgets,
  budgetSubLines,
  categories,
  potCategories,
  recurringTransactions,
  tags,
  transactionAttachments,
  transactionGroups,
  transactionTags,
  transactions,
} from "@/db/schema";
import { visibleTransactions } from "@/lib/account-access";
import type { SearchDoc } from "@/lib/transaction-search";

/**
 * Every transaction `userId` may read, with all its searchable text. Names
 * hang off the row's OWNER, as in the list itself, and a sub-category counts
 * only while it still refines the category the row has now (see `rowSelect` in
 * /api/transactions): the search must not find what the row does not show.
 */
export async function loadSearchDocs(userId: string): Promise<SearchDoc[]> {
  const [rows, tagRows, fileRows] = await db.batch([
    db
      .select({
        id: transactions.id,
        parentId: transactions.parentTransactionId,
        date: transactions.date,
        amount: transactions.amount,
        type: transactions.type,
        name: transactions.name,
        description: transactions.description,
        notes: transactions.notes,
        iban: transactions.counterpartyIban,
        category: sql<string | null>`COALESCE(${categories.name}, ${transactions.categoryLabel})`,
        subLine: sql<string | null>`CASE WHEN ${budgets.id} IS NOT NULL THEN ${budgetSubLines.name} END`,
        potCategory: potCategories.name,
        pot: transactionGroups.name,
        plan: recurringTransactions.description,
        account: accounts.name,
        bank: accounts.bankName,
      })
      .from(transactions)
      .leftJoin(accounts, eq(accounts.id, transactions.accountId))
      .leftJoin(categories, eq(categories.id, transactions.categoryId))
      .leftJoin(
        budgetSubLines,
        and(eq(budgetSubLines.id, transactions.subLineId), eq(budgetSubLines.userId, transactions.userId)),
      )
      .leftJoin(
        budgets,
        and(eq(budgets.id, budgetSubLines.allocationId), eq(budgets.categoryId, transactions.categoryId)),
      )
      .leftJoin(
        transactionGroups,
        and(eq(transactionGroups.id, transactions.groupId), eq(transactionGroups.userId, transactions.userId)),
      )
      .leftJoin(
        potCategories,
        and(
          eq(potCategories.id, transactions.potCategoryId),
          eq(potCategories.userId, transactions.userId),
          eq(potCategories.potId, transactions.groupId),
          eq(potCategories.parentCategoryId, transactions.categoryId),
        ),
      )
      .leftJoin(
        recurringTransactions,
        and(
          eq(recurringTransactions.id, transactions.recurringTransactionId),
          eq(recurringTransactions.userId, transactions.userId),
        ),
      )
      .where(visibleTransactions(userId)),
    db
      .select({ transactionId: transactionTags.transactionId, name: tags.name })
      .from(transactionTags)
      .innerJoin(tags, eq(tags.id, transactionTags.tagId))
      .innerJoin(transactions, eq(transactions.id, transactionTags.transactionId))
      .where(visibleTransactions(userId)),
    db
      .select({ transactionId: transactionAttachments.transactionId, name: transactionAttachments.fileName })
      .from(transactionAttachments)
      .innerJoin(transactions, eq(transactions.id, transactionAttachments.transactionId))
      .where(visibleTransactions(userId)),
  ]);

  const extras = new Map<string, string[]>();
  for (const { transactionId, name } of [...tagRows, ...fileRows]) {
    if (!transactionId) continue;
    const list = extras.get(transactionId) ?? [];
    list.push(name);
    extras.set(transactionId, list);
  }

  return rows.map((r) => ({
    id: r.id,
    parentId: r.parentId,
    date: r.date,
    amount: r.amount,
    type: r.type,
    payee: [r.name, r.description],
    categories: [r.category, r.subLine, r.potCategory],
    details: [r.notes, r.pot, r.plan, r.account, r.bank, ...(extras.get(r.id) ?? [])],
    iban: r.iban,
  }));
}
