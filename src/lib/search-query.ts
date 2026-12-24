// Turns what someone types into the transaction search box into something that
// can be matched: words to find, periods, amounts and things to leave out, in
// Dutch and English at once ("tuincentrum vorige week", "clothing > 50").
// Pure and shared: the API searches with it, the search bar previews with it.

import { getFinancialMonthRange } from "@/lib/financial-month";
import { LONGEST_PHRASE, isKnownPhrase } from "@/lib/search-lexicon";
import { normalizeText } from "@/lib/search-text";
import { toIsoDate } from "@/lib/utils";

export const TX_TYPES = ["income", "expense", "internal_transfer", "reimbursement"] as const;
export type SearchTxType = (typeof TX_TYPES)[number];

/** Inclusive ISO dates; a missing end is open. */
export interface DateRange {
  from?: string;
  to?: string;
}

/** Inclusive bounds on ABS(amount). */
export interface AmountRange {
  min?: number;
  max?: number;
}

/** One way a term can be met. The optional parts are alternatives to the text. */
export interface SearchAlternative {
  /** Normalized; what is looked for. */
  text: string;
  /** As typed; what is shown. */
  label: string;
  /** Typed between quotes: taken literally, no synonyms, no typo repair. */
  exact?: boolean;
  amount?: AmountRange;
  day?: string;
  types?: SearchTxType[];
}

export interface SearchTerm {
  any: SearchAlternative[];
  negated: boolean;
}

export interface ParsedSearch {
  /** All of these must hold. */
  terms: SearchTerm[];
  /** Any of these may hold ("maart en april"); empty = any date. */
  ranges: DateRange[];
  /** All of these must hold. */
  amounts: AmountRange[];
}

export interface SearchContext {
  /** The searcher's own today, YYYY-MM-DD. */
  today: string;
  /** First day of their financial month; "last month" means that month. */
  startDay: number;
}

/** Longer input is cut: nobody searches for more, and matching costs per word. */
export const MAX_SEARCH_LENGTH = 200;

// ponytail: 10% either side. Bump/expose if "~" turns out too tight in practice.
const ROUGH_TOLERANCE = 0.1;
// Amounts are stored as floats, so "exactly 12.50" is a hair either side.
const CENT = 0.005;

function parseNumber(s: string): number | null {
  // Strip currency and thousands separators; accept both , and . as decimal.
  const cleaned = s.replace(/[€$\s]/g, "").replace(/\.(?=\d{3}\b)/g, "").replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

// Shared by the free-text search and the `period:` filter, so "28-07-2026"
// means the same day wherever it is typed. Day-first on purpose: the UI is
// Dutch/European, and an ISO string is unambiguous anyway.
export function parseDayInput(raw: string): string | null {
  const s = raw.trim();
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) return validDay(iso[1], iso[2], iso[3]);
  const dmy = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dmy) return validDay(dmy[3], dmy[2], dmy[1]);
  return null;
}

// Rejects the impossible (2026-13-40, 30 February) so a typo falls back to a
// plain text search instead of filtering to a day that never existed.
function validDay(year: string, month: string, day: string): string | null {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (m < 1 || m > 12 || d < 1) return null;
  // Day 0 of the next month is the last day of this one.
  if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return null;
  return `${year}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// ─── Vocabulary ─────────────────────────────────────────────────────────────

const set = (s: string) => new Set(s.split(" "));
/** A lookup typed text may index: a plain object would answer "constructor". */
const dict = <T>(entries: Record<string, T> = {}): Record<string, T> =>
  Object.assign(Object.create(null) as Record<string, T>, entries);

/** Dropped, unless they are all there is or stand between quotes. */
const FILLER = set(
  "de het een the a an in op bij at on by aan voor for to naar van from en and met with uit ik i we wij my mijn onze our " +
    "me mij is was were are heb hebben heeft had have has did do wat what waar where welke which hoeveel how much veel many " +
    "alle alles all ook also toen er dat die that zoek search find vind toon show laat zien geef give " +
    "transactie transacties transaction transactions betaling betalingen payment payments betaald paid kosten kost cost costs gekocht bought gedaan " +
    "tijdens during ergens rond tot na sinds since vanaf until after before between tussen nu toe",
);
const OR_WORDS = set("of or");
const NOT_WORDS = set("zonder without niet not geen behalve except");

const TYPE_WORDS = dict<SearchTxType[]>({
  inkomsten: ["income"], income: ["income"], verdiend: ["income"], earned: ["income"],
  ontvangen: ["income", "reimbursement"], received: ["income", "reimbursement"],
  uitgaven: ["expense"], uitgave: ["expense"], uitgegeven: ["expense"],
  expense: ["expense"], expenses: ["expense"], spending: ["expense"], spent: ["expense"], spend: ["expense"],
  terugbetaling: ["reimbursement"], terugbetalingen: ["reimbursement"], terugbetaald: ["reimbursement"],
  reimbursement: ["reimbursement"], reimbursements: ["reimbursement"], reimbursed: ["reimbursement"],
  overboeking: ["internal_transfer"], overboekingen: ["internal_transfer"],
  transfer: ["internal_transfer"], transfers: ["internal_transfer"],
});

const MONTHS = dict<number>();
[
  "januari january", "februari february", "maart march", "april", "mei may", "juni june", "juli july",
  "augustus august", "september", "oktober october", "november", "december",
].forEach((names, i) => names.split(" ").forEach((n) => (MONTHS[n] = i)));
/** Too short to trust alone ("jan" is also a person): need a day or year beside them. */
const SHORT_MONTHS = dict<number>();
["jan", "feb", "mrt mar", "apr", "", "jun", "jul", "aug", "sep sept", "okt oct", "nov", "dec"].forEach((names, i) =>
  names.split(" ").filter(Boolean).forEach((n) => (SHORT_MONTHS[n] = i)),
);

/** Monday = 0. */
const WEEKDAYS = dict<number>();
[
  "maandag monday", "dinsdag tuesday", "woensdag wednesday", "donderdag thursday", "vrijdag friday",
  "zaterdag saturday", "zondag sunday",
].forEach((names, i) => names.split(" ").forEach((n) => (WEEKDAYS[n] = i)));

/** First month of each three-month season. */
const SEASONS = dict<number>({
  lente: 2, voorjaar: 2, spring: 2, zomer: 5, summer: 5, herfst: 8, najaar: 8, autumn: 8, winter: 11,
});

/** Which third of a month. */
const PARTS = dict({ begin: 0, early: 0, medio: 1, half: 1, mid: 1, eind: 2, einde: 2, end: 2, late: 2 });

type Unit = "day" | "week" | "month" | "quarter" | "year" | "weekend";
const UNITS = dict<Unit>({
  dag: "day", dagen: "day", day: "day", days: "day",
  week: "week", weken: "week", weeks: "week",
  maand: "month", maanden: "month", month: "month", months: "month",
  kwartaal: "quarter", kwartalen: "quarter", quarter: "quarter", quarters: "quarter",
  jaar: "year", jaren: "year", year: "year", years: "year",
  weekend: "weekend",
});

const THIS = set("deze dit this");
/** The whole unit before this one… */
const PREVIOUS = set("vorige vorig last previous");
/** …against the stretch leading up to today. */
const PAST = set("afgelopen laatste past");

const COUNTS = dict<number>();
[
  "een one", "twee two", "drie three", "vier four", "vijf five", "zes six", "zeven seven", "acht eight",
  "negen nine", "tien ten", "elf eleven", "twaalf twelve",
].forEach((names, i) => names.split(" ").forEach((n) => (COUNTS[n] = i + 1)));

// ─── Dates ──────────────────────────────────────────────────────────────────

/** A closed range, and how many words it took. */
interface DateHit {
  from: string;
  to: string;
  len: number;
  /** No year was typed, so the most recent one was assumed. */
  yearless?: boolean;
}

const local = (iso: string) => new Date(`${iso}T00:00:00`);
const shift = (iso: string, days: number) => {
  const d = local(iso);
  return toIsoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days));
};
const span = (from: Date, to: Date) => ({ from: toIsoDate(from), to: toIsoDate(to) });
/** Months are 0-based and may run past either end of the year. */
const monthSpan = (year: number, month: number, count = 1) =>
  span(new Date(year, month, 1), new Date(year, month + count, 0));
const yearSpan = (year: number) => monthSpan(year, 0, 12);

function yearOf(word: string | undefined): number | null {
  const m = word?.match(/^(?:((?:19|20)\d{2})|['’](\d{2}))$/);
  if (!m) return null;
  return m[1] ? Number(m[1]) : 2000 + Number(m[2]);
}

/** A year with nothing beside it to say so. Older than any bank export here, it is an amount. */
function bareYearOf(word: string | undefined): number | null {
  const year = yearOf(word);
  return year !== null && year >= 2010 ? year : null;
}

function dayOf(word: string | undefined): number | null {
  const m = word?.match(/^(\d{1,2})(?:e|de|ste|st|nd|rd|th)?$/);
  const d = m ? Number(m[1]) : 0;
  return d >= 1 && d <= 31 ? d : null;
}

function countOf(word: string | undefined): number | null {
  if (!word) return null;
  if (/^\d{1,3}$/.test(word)) return Number(word) || null;
  return COUNTS[word] ?? null;
}

/** The whole `unit` that lies `back` units before the current one. */
function unitBack(unit: Unit, back: number, { today, startDay }: SearchContext): { from: string; to: string } {
  const now = local(today);
  const [y, m] = [now.getFullYear(), now.getMonth()];
  const monday = shift(today, -((now.getDay() + 6) % 7) - 7 * back);
  switch (unit) {
    case "day":
      return { from: shift(today, -back), to: shift(today, -back) };
    case "week":
      return { from: monday, to: shift(monday, 6) };
    case "weekend":
      return { from: shift(monday, 5), to: shift(monday, 6) };
    case "month": {
      const start = local(getFinancialMonthRange(now, startDay).from);
      return getFinancialMonthRange(
        new Date(start.getFullYear(), start.getMonth() - back, start.getDate()),
        startDay,
      );
    }
    case "quarter":
      return monthSpan(y, Math.floor(m / 3) * 3 - 3 * back, 3);
    case "year":
      return yearSpan(y - back);
  }
}

/** The `count` units leading up to and including today. */
function unitsUntilToday(unit: Unit, count: number, ctx: SearchContext): { from: string; to: string } {
  const { today } = ctx;
  if (unit === "day") return { from: shift(today, 1 - count), to: today };
  if (unit === "week") return { from: shift(today, 1 - 7 * count), to: today };
  if (unit === "weekend") return { from: unitBack(unit, count, ctx).from, to: today };
  // Several months: the same whole months the "Last 3 months" preset covers.
  if (unit === "month" && count > 1) return { from: unitBack(unit, count - 1, ctx).from, to: today };
  const now = local(today);
  const months = count * { month: 1, quarter: 3, year: 12 }[unit];
  return { from: toIsoDate(new Date(now.getFullYear(), now.getMonth() - months, now.getDate() + 1)), to: today };
}

/** One date phrase starting at `w[i]`, without any "since" or "until" before it. */
function dateAt(w: string[], i: number, ctx: SearchContext): DateHit | null {
  const { today } = ctx;
  const year = local(today).getFullYear();
  const word = w[i];
  if (!word) return null;
  const next = w[i + 1];

  if (word === "vandaag" || word === "today") return { ...unitBack("day", 0, ctx), len: 1 };
  if (word === "gisteren" || word === "yesterday") return { ...unitBack("day", 1, ctx), len: 1 };
  if (word === "eergisteren") return { ...unitBack("day", 2, ctx), len: 1 };

  const isPrevious = PREVIOUS.has(word);
  const isPast = PAST.has(word);
  if (THIS.has(word) || isPrevious || isPast) {
    const unit = UNITS[next];
    if (unit && next !== "dagen" && next !== "days") {
      if (unit === "week" && next === "week" && w[i + 2] in WEEKDAYS && !isPast) {
        const day = shift(unitBack("week", isPrevious ? 1 : 0, ctx).from, WEEKDAYS[w[i + 2]]);
        return { from: day, to: day, len: 3 };
      }
      const range =
        isPast && unit !== "weekend" ? unitsUntilToday(unit, 1, ctx) : unitBack(unit, THIS.has(word) ? 0 : 1, ctx);
      return { ...range, len: 2 };
    }
    if (!THIS.has(word)) {
      const count = countOf(next);
      const counted = UNITS[w[i + 2]];
      if (count && counted) return { ...unitsUntilToday(counted, count, ctx), len: 3 };
      if (next in WEEKDAYS) {
        const back = (((local(today).getDay() + 6) % 7) - WEEKDAYS[next] + 7) % 7 || 7;
        return { from: shift(today, -back), to: shift(today, -back), len: 2 };
      }
      if (next in MONTHS) {
        // The last one that is over: "last December" said in December is a year ago.
        const y = MONTHS[next] < local(today).getMonth() ? year : year - 1;
        return { ...monthSpan(y, MONTHS[next]), len: 2 };
      }
    }
    if (next in SEASONS) {
      let y = year;
      const wanted = isPrevious || isPast ? (s: { to: string }) => s.to < today : (s: { from: string }) => s.from <= today;
      while (!wanted(monthSpan(y, SEASONS[next], 3))) y--;
      return { ...monthSpan(y, SEASONS[next], 3), len: 2 };
    }
    return null;
  }

  if (word === "week") {
    // "week 51", "week 51 2025": ISO weeks, week 1 holding 4 January.
    const n = /^\d{1,2}$/.test(next ?? "") ? Number(next) : 0;
    if (n >= 1 && n <= 53) {
      const weekOf = (y: number) => {
        const jan4 = new Date(y, 0, 4);
        const monday = shift(toIsoDate(jan4), -((jan4.getDay() + 6) % 7) + 7 * (n - 1));
        return { from: monday, to: shift(monday, 6) };
      };
      const y = yearOf(w[i + 2]);
      if (y !== null) return { ...weekOf(y), len: 3 };
      return { ...(weekOf(year).from <= today ? weekOf(year) : weekOf(year - 1)), len: 2, yearless: true };
    }
    // "de week van 1 december"
    const day = next === "van" || next === "of" ? dateAt(w, i + 2, ctx) : null;
    if (day && day.from === day.to) {
      const monday = shift(day.from, -((local(day.from).getDay() + 6) % 7));
      return { from: monday, to: shift(monday, 6), len: 2 + day.len };
    }
    return null;
  }

  // "begin december", "eind maart 2025": a third of the month.
  if (word in PARTS) {
    const at = next === "van" || next === "of" ? i + 2 : i + 1;
    const whole = w[at] in MONTHS ? dateAt(w, at, ctx) : null;
    if (whole && whole.from !== whole.to) {
      const month = whole.from.slice(0, 8);
      const [from, to] = [
        [`${month}01`, `${month}10`],
        [`${month}11`, `${month}20`],
        [`${month}21`, whole.to],
      ][PARTS[word]];
      return { from, to, len: at - i + whole.len, yearless: whole.yearless };
    }
    return null;
  }

  // "3 weken geleden", "two months ago"
  const count = countOf(word);
  if (count && UNITS[next] && (w[i + 2] === "geleden" || w[i + 2] === "ago")) {
    return { ...unitBack(UNITS[next], count, ctx), len: 3 };
  }

  if (word in WEEKDAYS) {
    // "vrijdag vorige week"
    if (UNITS[w[i + 2]] === "week" && (PREVIOUS.has(next) || THIS.has(next))) {
      const day = shift(unitBack("week", PREVIOUS.has(next) ? 1 : 0, ctx).from, WEEKDAYS[word]);
      return { from: day, to: day, len: 3 };
    }
    const back = (((local(today).getDay() + 6) % 7) - WEEKDAYS[word] + 7) % 7;
    return { from: shift(today, -back), to: shift(today, -back), len: 1 };
  }

  // "3 december 2025", "3rd dec"
  const anyMonth = (s: string | undefined) => (s === undefined ? undefined : (MONTHS[s] ?? SHORT_MONTHS[s]));
  const oneDay = (d: number, month: number, y: number | null, len: number): DateHit | null => {
    const at = (yy: number) => validDay(String(yy), String(month + 1), String(d));
    if (y !== null) {
      const day = at(y);
      return day ? { from: day, to: day, len } : null;
    }
    // The most recent one, going back past years without a 29 February.
    for (let yy = year; yy > year - 9; yy--) {
      const day = at(yy);
      if (day && day <= today) return { from: day, to: day, len, yearless: true };
    }
    return null;
  };
  const day = dayOf(word);
  if (day && anyMonth(next) !== undefined) {
    const y = yearOf(w[i + 2]);
    return oneDay(day, anyMonth(next)!, y, y === null ? 2 : 3);
  }

  const month = anyMonth(word);
  if (month !== undefined) {
    const y = yearOf(next);
    if (y !== null) return { ...monthSpan(y, month), len: 2 };
    // "december 3", but not the "december 2 weken" kind of thing.
    if (dayOf(next) && !UNITS[w[i + 2]] && !/^(euro|eur|euros)$/.test(w[i + 2] ?? "")) {
      const withYear = yearOf(w[i + 2]);
      return oneDay(dayOf(next)!, month, withYear, withYear === null ? 2 : 3);
    }
    if (!(word in MONTHS)) return null;
    const recent = month <= local(today).getMonth() ? year : year - 1;
    return { ...monthSpan(recent, month), len: 1, yearless: true };
  }

  if (word in SEASONS && yearOf(next) !== null) {
    return { ...monthSpan(yearOf(next)!, SEASONS[word], 3), len: 2 };
  }

  const quarter = word.match(/^[qk]([1-4])$/);
  if (quarter) {
    const first = (Number(quarter[1]) - 1) * 3;
    const y = yearOf(next);
    if (y !== null) return { ...monthSpan(y, first, 3), len: 2 };
    const recent = first <= local(today).getMonth() ? year : year - 1;
    return { ...monthSpan(recent, first, 3), len: 1, yearless: true };
  }

  const isoMonth = word.match(/^((?:19|20)\d{2})-(\d{1,2})$/);
  if (isoMonth && Number(isoMonth[2]) >= 1 && Number(isoMonth[2]) <= 12) {
    return { ...monthSpan(Number(isoMonth[1]), Number(isoMonth[2]) - 1), len: 1 };
  }
  return null;
}

/** As `dateAt`, plus the forms that only read as a date next to another word. */
function dateAfterWord(w: string[], i: number, ctx: SearchContext): DateHit | null {
  const hit = dateAt(w, i, ctx);
  if (hit) return hit;
  const day = w[i] ? parseDayInput(w[i]) : null;
  if (day) return { from: day, to: day, len: 1 };
  const year = bareYearOf(w[i]);
  return year !== null && !isMoney(w, i) ? { ...yearSpan(year), len: 1 } : null;
}

const SINCE = set("sinds since vanaf");
const BEFORE = set("voor before");
const AFTER = set("na after");
const UNTIL = set("tot until till t/m tm");
const FROM = set("van from tussen between vanaf");
const RANGE_JOIN = set("tot t/m tm until till to through - –");

/** `from`/`to` typed the wrong way round for the assumed year means the earlier year. */
function hull(a: DateHit, b: DateHit): DateRange {
  let from = a.from;
  while (a.yearless && from > b.to) {
    from = `${Number(from.slice(0, 4)) - 1}${from.slice(4)}`.replace(/-02-29$/, "-02-28");
  }
  return from <= b.to ? { from, to: b.to } : { from: b.from, to: a.to };
}

/** The longest date expression starting at `w[i]`: a period, a range, or an open end. */
function rangeAt(w: string[], i: number, ctx: SearchContext): { range: DateRange; len: number } | null {
  const between = w[i] === "tussen" || w[i] === "between";
  const start = FROM.has(w[i]) ? i + 1 : i;
  const joins = (s: string | undefined) =>
    s !== undefined && (RANGE_JOIN.has(s) || (between && (s === "en" || s === "and")));

  const a = start > i ? dateAfterWord(w, start, ctx) : dateAt(w, start, ctx) ?? (joins(w[i + 1]) ? dateAfterWord(w, i, ctx) : null);
  if (a && joins(w[start + a.len])) {
    const b = dateAfterWord(w, start + a.len + 1, ctx);
    if (b) return { range: hull(a, b), len: start - i + a.len + 1 + b.len };
  }
  // "10 tot 20 december": the first day borrows the month of the second.
  const day = dayOf(w[start]);
  if (day && joins(w[start + 1])) {
    const b = dateAt(w, start + 2, ctx);
    if (b && b.from === b.to && dayOf(w[start + 2])) {
      const from = validDay(b.from.slice(0, 4), b.from.slice(5, 7), String(day));
      if (from && from <= b.to) return { range: { from, to: b.to }, len: start - i + 2 + b.len };
    }
  }

  const opens: [Set<string>, (d: DateHit) => DateRange][] = [
    [SINCE, (d) => ({ from: d.from })],
    [BEFORE, (d) => ({ to: shift(d.from, -1) })],
    [AFTER, (d) => ({ from: shift(d.to, 1) })],
    [UNTIL, (d) => ({ to: d.to })],
  ];
  for (const [words, open] of opens) {
    if (!words.has(w[i])) continue;
    const d = dateAfterWord(w, i + 1, ctx);
    if (d) return { range: open(d), len: 1 + d.len };
  }

  // "tussen 2000 en 2500" is not about the year 2000: half a "between" is none.
  if (a && !between) return { range: { from: a.from, to: a.to }, len: start - i + a.len };
  if (w[i] === "in" || w[i] === "uit") {
    const d = dateAfterWord(w, i + 1, ctx);
    if (d) return { range: { from: d.from, to: d.to }, len: 1 + d.len };
  }
  return null;
}

// ─── Amounts ────────────────────────────────────────────────────────────────

const CURRENCY = set("euro euros eur €");
const isMoney = (w: string[], i: number) => /€/.test(w[i] ?? "") || CURRENCY.has(w[i + 1] ?? "");

const ABOUT = set("rond rondom ongeveer circa ca around about approximately ~");
/** Longest first; `strict` leaves the amount itself out. */
const COMPARISONS: { words: string[]; side: "min" | "max"; strict: boolean }[] = [
  ...["meer dan", "more than", "groter dan", "hoger dan", "duurder dan", "greater than", "boven", "over", "above", ">"]
    .map((s) => ({ words: s.split(" "), side: "min" as const, strict: true })),
  ...["at least", "minstens", "minimaal", "vanaf", ">="]
    .map((s) => ({ words: s.split(" "), side: "min" as const, strict: false })),
  ...["minder dan", "less than", "lager dan", "kleiner dan", "goedkoper dan", "cheaper than", "onder", "under", "below", "<"]
    .map((s) => ({ words: s.split(" "), side: "max" as const, strict: true })),
  ...["at most", "up to", "hoogstens", "maximaal", "max", "tot", "<="]
    .map((s) => ({ words: s.split(" "), side: "max" as const, strict: false })),
];

function amountAt(w: string[], i: number): { amount: AmountRange; len: number } | null {
  const num = (at: number) => {
    const n = w[at] === undefined ? null : parseNumber(w[at]);
    return n === null ? null : { n: Math.abs(n), end: CURRENCY.has(w[at + 1] ?? "") ? at + 2 : at + 1 };
  };

  if (w[i] === "tussen" || w[i] === "between") {
    const a = num(i + 1);
    const b = a && (w[a.end] === "en" || w[a.end] === "and") ? num(a.end + 1) : null;
    if (a && b) {
      return { amount: { min: Math.min(a.n, b.n) - CENT, max: Math.max(a.n, b.n) + CENT }, len: b.end - i };
    }
  }
  if (ABOUT.has(w[i])) {
    const a = num(i + 1);
    if (a) return { amount: { min: a.n * (1 - ROUGH_TOLERANCE), max: a.n * (1 + ROUGH_TOLERANCE) }, len: a.end - i };
  }
  for (const { words, side, strict } of COMPARISONS) {
    if (!words.every((word, k) => w[i + k] === word)) continue;
    const a = num(i + words.length);
    if (!a) continue;
    const edge = (side === "min") === strict ? a.n + CENT : a.n - CENT;
    return { amount: side === "min" ? { min: edge } : { max: edge }, len: a.end - i };
  }
  // "€10-€20", "10-20 euro"
  const pair = w[i]?.match(/^(€?[\d.,]+)[-–](€?[\d.,]+)$/);
  if (pair && isMoney(w, i)) {
    const [low, high] = [parseNumber(pair[1]), parseNumber(pair[2])];
    if (low !== null && high !== null && low < high) {
      return { amount: { min: low - CENT, max: high + CENT }, len: CURRENCY.has(w[i + 1] ?? "") ? 2 : 1 };
    }
  }
  // "50 euro", "€50": plainly an amount. A bare number may also be text.
  const a = num(i);
  if (a && isMoney(w, i)) return { amount: { min: a.n - CENT, max: a.n + CENT }, len: a.end - i };
  return null;
}

// ─── The query ──────────────────────────────────────────────────────────────

interface Token {
  /** Lower case without accents, punctuation kept: "12,50", "1-3-2026", ">50". */
  word: string;
  raw: string;
  quoted: boolean;
  negated: boolean;
}

// Written in groups of four, an IBAN is one thing to look for, not six.
const IBAN = /\b[a-z]{2}\d{2}(?: ?[a-z0-9]{4}){2,7}(?: ?[a-z0-9]{1,3})?\b/gi;

function tokenize(raw: string): Token[] {
  const tokens: Token[] = [];
  const text = raw
    .replace(IBAN, (m) => ((m.match(/\d/g)?.length ?? 0) >= 8 ? m.replace(/ /g, "") : m))
    .replace(/€\s+(?=\d)/g, "€")
    // Give operators their own word; ">=50" and "~50" then read like "> 50".
    .replace(/(^|\s)(>=|<=|>|<|~)\s*(?=[€\d])/g, "$1$2 ");
  for (const m of text.matchAll(/(-?)["“”]([^"“”]+)["“”]|(\S+)/g)) {
    if (m[2] !== undefined) {
      tokens.push({ word: m[2], raw: m[2].trim(), quoted: true, negated: m[1] === "-" });
      continue;
    }
    // A comma or semicolon separates, except inside a number (12,50).
    for (const part of m[3].split(/(?<!\d)[,;]+|[,;]+(?!\d)/)) {
      const negated = /^-[^\d€-]/.test(part);
      const cleaned = (negated ? part.slice(1) : part).replace(/^[("“”]+|[)"“”?!.:]+$/g, "");
      if (!cleaned) continue;
      const word = cleaned.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      tokens.push({ word, raw: cleaned, quoted: false, negated });
    }
  }
  return tokens;
}

export function parseSearch(input: string, ctx: SearchContext): ParsedSearch {
  const raw = input.trim().slice(0, MAX_SEARCH_LENGTH);
  const tokens = tokenize(raw);
  // Quoted text must not take part in a date or amount phrase.
  const w = tokens.map((t) => (t.quoted ? "\u0000" : t.word));
  const result: ParsedSearch = { terms: [], ranges: [], amounts: [] };

  let negateNext = false;
  let orNext = false;
  const addTerm = (alt: SearchAlternative, negated: boolean) => {
    const last = result.terms[result.terms.length - 1];
    if (orNext && last) last.any.push(alt);
    else result.terms.push({ any: [alt], negated: negated || negateNext });
    negateNext = false;
    orNext = false;
  };

  for (let i = 0; i < tokens.length; ) {
    const token = tokens[i];
    if (token.quoted) {
      const text = normalizeText(token.raw);
      if (text) addTerm({ text, label: token.raw, exact: true }, token.negated);
      i++;
      continue;
    }

    if (!token.negated && !negateNext) {
      const date = rangeAt(w, i, ctx);
      if (date) {
        result.ranges.push(date.range);
        orNext = false;
        i += date.len;
        continue;
      }
      const amount = amountAt(w, i);
      if (amount) {
        result.amounts.push(amount.amount);
        orNext = false;
        i += amount.len;
        continue;
      }
      // "2025" is the year; the amount is "€2025".
      const year = bareYearOf(w[i]);
      if (year !== null) {
        result.ranges.push(yearSpan(year));
        i++;
        continue;
      }
    }

    // A phrase the lexicon knows as one thing: "uit eten", "albert heijn". Kept
    // whole so that "albert heijn of jumbo" chooses between two shops.
    let size = Math.min(LONGEST_PHRASE, tokens.length - i);
    for (; size > 1; size--) {
      const words = tokens.slice(i, i + size);
      // A word that folds to nothing is an operator: "kleding > 50".
      if (words.some((t, k) => t.quoted || (k > 0 && t.negated) || !normalizeText(t.raw))) continue;
      const text = normalizeText(words.map((t) => t.raw).join(" "));
      if (isKnownPhrase(text)) {
        addTerm({ text, label: words.map((t) => t.raw).join(" ") }, token.negated);
        break;
      }
    }
    if (size > 1) {
      i += size;
      continue;
    }

    if (!token.negated && OR_WORDS.has(token.word)) orNext = result.terms.length > 0;
    else if (!token.negated && NOT_WORDS.has(token.word)) negateNext = true;
    else if (token.negated || !FILLER.has(token.word)) {
      const text = normalizeText(token.raw);
      if (text) addTerm({ text, label: token.raw, ...meaningOf(token.word) }, token.negated);
    }
    i++;
  }

  // Nothing but filler ("de"): then the filler is what they are looking for.
  if (!result.terms.length && !result.ranges.length && !result.amounts.length) {
    const text = normalizeText(raw);
    if (text) result.terms.push({ any: [{ text, label: raw, exact: true }], negated: false });
  }
  return result;
}

/** What a lone word can mean besides its text: an amount, a day, a type. */
function meaningOf(word: string): Pick<SearchAlternative, "amount" | "day" | "types"> {
  const day = parseDayInput(word);
  if (day) return { day };
  const n = parseNumber(word);
  if (n !== null) return { amount: { min: Math.abs(n) - CENT, max: Math.abs(n) + CENT } };
  return word in TYPE_WORDS ? { types: TYPE_WORDS[word] } : {};
}
