import { MONEY_EPSILON } from "@/lib/validation";

export type BudgetStatus = "ok" | "warning" | "exceeded";

/** At or above this share of the budget the row turns amber. */
const WARN_PCT = 80;

/**
 * Status of a budget line from what was spent against its limit.
 *
 * "Exceeded" means more than the limit, by at least half a cent. Spending the
 * budget to the cent is the plan working, not an overspend, so it reads as ok,
 * same as the budgets page (see budget-row.ts). The old `pct >= 100` rule
 * flagged every fully-spent line red and printed "-€0.00 over".
 */
export function budgetStatus(spent: number, limit: number): BudgetStatus {
  // Also covers a zero-allowance envelope with anything spent against it.
  if (spent - limit > MONEY_EPSILON) return "exceeded";
  if (isFullySpent(spent, limit)) return "ok";
  const pct = limit > 0 ? (spent / limit) * 100 : 0;
  return pct >= WARN_PCT ? "warning" : "ok";
}

/** Spent to the cent: nothing left, nothing over. */
export function isFullySpent(spent: number, limit: number): boolean {
  return limit > 0 && Math.abs(limit - spent) <= MONEY_EPSILON;
}
