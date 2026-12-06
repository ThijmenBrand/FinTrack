/**
 * Line colors for per-account balance charts. Assigned by an account's index
 * in the balance-series order, so the dashboard card and the accounts page
 * give every account the same color.
 */
export const ACCOUNT_LINE_COLORS = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#14b8a6",
];

export function accountLineColor(index: number): string {
  return ACCOUNT_LINE_COLORS[Math.max(0, index) % ACCOUNT_LINE_COLORS.length];
}
