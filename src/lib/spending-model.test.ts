import { describe, expect, it } from "vitest";
import { typicalWeek } from "./balance-forecast";
import { daysInMonth, learnSpending, shiftMonth, type SpendRow } from "./spending-model";

/** Small seeded generator (mulberry32), so every run sees the same households. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Household {
  months: number;
  /** Extra per calendar month (index 0 = January), as a share of a normal one. */
  season?: number[];
  /** A holiday of about this much, in July one year and August the next. */
  holiday?: number;
  /** Price growth per year. */
  growth?: number;
  /** Life changes: this much dearer (or cheaper) from ten months before the hidden year. */
  change?: number;
  /** Chance per month of a big one-off. */
  oneOffs?: number;
}

const FIRST = "2022-01";

function household(seed: number, h: Household): SpendRow[] {
  const next = random(seed);
  const rows: SpendRow[] = [];
  const perDay = 25 + next() * 30;
  for (let i = 0; i < h.months; i++) {
    const month = shiftMonth(FIRST, i);
    const at = (day: number) => `${month}-${String(day).padStart(2, "0")}`;
    const cal = i % 12;
    const pace = perDay * (1 + (h.season?.[cal] ?? 0)) * (1 + (h.growth ?? 0)) ** (i / 12) *
      (i >= h.months - 22 ? 1 + (h.change ?? 0) : 1);
    for (let day = 1; day <= daysInMonth(month); day++) {
      if (next() < 0.6) rows.push({ date: at(day), spent: (pace / 0.6) * (0.3 + next() * 1.4) });
    }
    if (next() < (h.oneOffs ?? 0)) rows.push({ date: at(12), spent: 400 + next() * 900 });
    if (h.holiday && cal === 6 + (Math.floor(i / 12) % 2)) {
      rows.push({ date: at(8), spent: h.holiday * (0.8 + next() * 0.4), event: true });
    }
  }
  return rows;
}

const lastDay = (month: string) => `${month}-${daysInMonth(month)}`;
const spentIn = (rows: SpendRow[], months: string[]) =>
  rows.reduce((s, r) => (months.includes(r.date.slice(0, 7)) ? s + r.spent : s), 0);

const YEAR_ROUND = [-0.15, -0.15, 0, 0, 0.1, 0.05, 0.25, 0.2, -0.05, -0.05, 0.05, 0.45];

/** Hide the last year, forecast it from every third month, and add up the misses. */
function trial(h: Household, ahead: number) {
  let learned = 0;
  let flat = 0;
  let covered = 0;
  let tries = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const rows = household(seed, h);
    for (let now = h.months - 12; now + ahead <= h.months; now += 3) {
      const end = lastDay(shiftMonth(FIRST, now - 1));
      const known = rows.filter((r) => r.date <= end);
      const months = Array.from({ length: ahead }, (_, i) => shiftMonth(FIRST, now + i));
      const actual = spentIn(rows, months);
      const model = learnSpending(known, `${FIRST}-01`, end)!;
      const guess = months.reduce((s, m) => s + model.expected(m), 0);
      // What the forecast did before: the last 13 weeks, without pots.
      const week = typicalWeek(
        known.filter((r) => !r.event).map((r) => ({ date: r.date, amount: -r.spent })),
        `${FIRST}-01`,
        end,
      )!;
      const days = months.reduce((s, m) => s + daysInMonth(m), 0);
      learned += Math.abs(guess - actual);
      flat += Math.abs((week / 7) * days - actual);
      if (Math.abs(guess - actual) <= model.margin(ahead)) covered++;
      tries++;
    }
  }
  return { learned: learned / tries, flat: flat / tries, covered: covered / tries };
}

describe("forecasting months it has not seen", () => {
  const cases: [string, Household][] = [
    ["steady, 1 year known", { months: 24 }],
    ["steady, 3 years known", { months: 48 }],
    ["steady with one-offs", { months: 48, oneOffs: 0.2 }],
    ["seasons, 1 year known", { months: 24, season: YEAR_ROUND }],
    ["seasons, 3 years known", { months: 48, season: YEAR_ROUND }],
    ["seasons, holiday and one-offs, 1 year known", { months: 24, season: YEAR_ROUND, holiday: 1800, oneOffs: 0.15 }],
    ["seasons, holiday and one-offs, 3 years known", { months: 48, season: YEAR_ROUND, holiday: 1800, oneOffs: 0.15 }],
    ["prices rising 8% a year", { months: 48, season: YEAR_ROUND, growth: 0.08 }],
    ["life became 70% dearer ten months ago", { months: 48, season: YEAR_ROUND, change: 0.7 }],
    ["life became 40% cheaper ten months ago", { months: 48, season: YEAR_ROUND, change: -0.4 }],
  ];
  for (const [name, h] of cases) {
    it(name, () => {
      const [near, far] = [trial(h, 3), trial(h, 12)];
      if (process.env.FORECAST_REPORT) {
        const f = (t: typeof near) =>
          `old €${t.flat.toFixed(0)} new €${t.learned.toFixed(0)} in margin ${(t.covered * 100).toFixed(0)}%`;
        console.log(`${name}\n   3 months: ${f(near)}\n  12 months: ${f(far)}`);
      }
      // Never meaningfully worse where there is nothing to learn.
      expect(near.learned).toBeLessThan(near.flat * 1.05);
      expect(far.learned).toBeLessThan(far.flat * 1.05);
      expect(near.covered).toBeGreaterThan(0.7);
    });
  }
});
