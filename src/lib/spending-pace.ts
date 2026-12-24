import { toIsoDate } from "@/lib/utils";

/**
 * Total spent by the end of each day in [from, to], one entry per day.
 *
 * Expenses just add up. A pot counts its net spending floored at zero, per pot
 * over the days so far — the rule `potSpentAmount` applies to a whole window —
 * so a refund into a pot can lower the line, but never below what that pot
 * itself had spent.
 */
export function cumulativeSpend(
  from: string,
  to: string,
  expenses: { date: string; total: number | null }[],
  pots: { potId: string; date: string; net: number | null }[],
): number[] {
  const expenseOn = new Map(expenses.map((r) => [r.date, Number(r.total) || 0]));
  const potsOn = new Map<string, { potId: string; net: number }[]>();
  for (const r of pots) {
    const list = potsOn.get(r.date) ?? [];
    list.push({ potId: r.potId, net: Number(r.net) || 0 });
    potsOn.set(r.date, list);
  }

  const potNet = new Map<string, number>();
  const out: number[] = [];
  let spent = 0;
  const cursor = new Date(`${from}T00:00:00`);
  for (let date = from; date <= to; date = toIsoDate(cursor)) {
    spent += expenseOn.get(date) ?? 0;
    for (const { potId, net } of potsOn.get(date) ?? []) {
      potNet.set(potId, (potNet.get(potId) ?? 0) + net);
    }
    let potSpent = 0;
    for (const net of potNet.values()) potSpent += Math.max(-net, 0);
    out.push(spent + potSpent);
    cursor.setDate(cursor.getDate() + 1);
  }
  return out;
}
