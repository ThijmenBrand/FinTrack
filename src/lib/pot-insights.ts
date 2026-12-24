/**
 * What a pot's transactions say about it: where the money went, and the few
 * facts worth reading off them. Pure, and counted the way the pot's budget
 * counts (see loadPotCategoryNets): transfers are not spending, refunds are
 * netted — so the groups add up to the spend shown above them.
 */
import type { PotBudgetView, PotLinkedTransaction } from "@/types/api";

type Row = Pick<
  PotLinkedTransaction,
  "date" | "description" | "amount" | "type" | "categoryId" | "potCategoryId"
>;

export interface PotSpendGroup {
  key: string;
  categoryId: string | null;
  potCategoryId: string | null;
  /** Signed: negative when refunds outweigh the spending. */
  spent: number;
  count: number;
}

export interface PotFacts {
  /** The largest single expense, as a positive amount. */
  biggest: { description: string; amount: number };
  busiestDay: { date: string; amount: number; count: number };
  /** Net spend over every calendar day from the first transaction to the last. */
  average: { amount: number; from: string; to: string };
  /** Refunds, repayments and income; null when nothing did. */
  received: { amount: number; count: number } | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export const spendGroupKey = (tx: { categoryId: string | null; potCategoryId: string | null }) =>
  `${tx.categoryId ?? ""}|${tx.potCategoryId ?? ""}`;

const counted = <T extends Pick<Row, "type">>(rows: readonly T[]) =>
  rows.filter((r) => r.type !== "internal_transfer");

/** Net spend per category (and pot category), largest first. */
export function potSpendGroups(rows: readonly Row[]): PotSpendGroup[] {
  const groups = new Map<string, PotSpendGroup>();
  for (const { categoryId, potCategoryId, amount, ...row } of counted(rows)) {
    const key = spendGroupKey({ ...row, categoryId, potCategoryId });
    const group = groups.get(key) ?? { key, categoryId, potCategoryId, spent: 0, count: 0 };
    group.spent -= amount;
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, spent: round2(g.spent) }))
    .sort((a, b) => b.spent - a.spent);
}

/** Null until there are two expenses to compare: one is its own biggest, busiest and average. */
export function potFacts(rows: readonly Row[]): PotFacts | null {
  const all = counted(rows);
  const expenses = all.filter((r) => r.amount < 0);
  if (expenses.length < 2) return null;

  const biggest = expenses.reduce((a, b) => (b.amount < a.amount ? b : a));
  const days = new Map<string, { date: string; amount: number; count: number }>();
  for (const { date, amount } of expenses) {
    const day = days.get(date) ?? { date, amount: 0, count: 0 };
    day.amount -= amount;
    day.count += 1;
    days.set(date, day);
  }
  const busiest = [...days.values()].reduce((a, b) => (b.amount > a.amount ? b : a));

  const dates = all.map((r) => r.date).sort();
  const [from, to] = [dates[0], dates[dates.length - 1]];
  const span = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const net = all.reduce((s, r) => s - r.amount, 0);
  const incoming = all.filter((r) => r.amount > 0);

  return {
    biggest: { description: biggest.description, amount: round2(-biggest.amount) },
    busiestDay: { ...busiest, amount: round2(busiest.amount) },
    average: { amount: round2(Math.max(0, net) / span), from, to },
    received: incoming.length
      ? { amount: round2(incoming.reduce((s, r) => s + r.amount, 0)), count: incoming.length }
      : null,
  };
}

/**
 * Names the budget line a category counts toward, as "Line" or "Parent ›
 * Sub-line". A pot category's line wins over its parent's — the same order the
 * server attributes spend in (lineForSpend).
 */
export function lineNamer(lines: PotBudgetView["lines"]) {
  const names = new Map<string, string>();
  for (const l of lines) {
    for (const c of [...l.categoryIds, ...l.potCategoryIds]) names.set(c, l.name);
    for (const child of l.children) {
      for (const c of [...child.categoryIds, ...child.potCategoryIds]) names.set(c, `${l.name} › ${child.name}`);
    }
  }
  return (tx: { categoryId: string | null; potCategoryId: string | null }): string | undefined =>
    (tx.potCategoryId ? names.get(tx.potCategoryId) : undefined) ??
    (tx.categoryId ? names.get(tx.categoryId) : undefined);
}

/** Lines no spending can reach: nothing under them, and no category on them. */
export function linesWithoutCategory(lines: PotBudgetView["lines"]): number {
  return lines.reduce(
    (n, l) =>
      n +
      (l.children.length > 0
        ? linesWithoutCategory(l.children)
        : l.categoryIds.length + l.potCategoryIds.length === 0
          ? 1
          : 0),
    0,
  );
}
