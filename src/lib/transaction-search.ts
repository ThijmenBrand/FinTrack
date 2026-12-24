// Matches a parsed search against transactions, in memory. SQL's LIKE knows no
// accents, no word boundaries, no plurals and no typos; a household's few
// thousand rows are quick to read, and this way every rule is plain testable
// code. ponytail: a linear scan per search — FTS5 is the step up if an account
// ever holds so many rows that this shows.

import type { AmountRange, DateRange, ParsedSearch, SearchAlternative, SearchTxType } from "@/lib/search-query";
import { LEXICON_WORDS, NOT_COMPOUNDS, conceptsFor, isKnownWord, isOnlyMerchant } from "@/lib/search-lexicon";
import { editDistance, normalizeText, stem } from "@/lib/search-text";

/** Everything about one transaction that can be searched. */
export interface SearchDoc {
  id: string;
  parentId: string | null;
  date: string;
  amount: number;
  type: SearchTxType;
  /** Name and description: where a shop's name would be. */
  payee: (string | null)[];
  /** Category, sub-category, pot category. */
  categories: (string | null)[];
  /** Notes, tags, pot, plan, account, attachment names. */
  details: (string | null)[];
  iban: string | null;
}

/** What the search made of one term, for the line under the search box. */
export interface TermReading {
  label: string;
  negated: boolean;
  /** Set when a typo was repaired: the word searched for instead. */
  corrected?: string;
  /** Shops found because they belong to the topic, not because of the text. */
  related: string[];
}

export interface SearchReading {
  ranges: DateRange[];
  amounts: AmountRange[];
  terms: TermReading[];
}

interface Indexed {
  doc: SearchDoc;
  /** Fields as " word word \n word ", so " x " is a whole word in one field. */
  text: string;
  payee: string;
  words: Set<string>;
  /** Neighbouring words glued together: "media markt" also as "mediamarkt". */
  pairs: Set<string>;
  hasCategory: boolean;
}

const join = (fields: (string | null)[]) =>
  fields.map((f) => (f ? ` ${normalizeText(f)} ` : "")).filter((f) => f.trim()).join("\n");

function indexDocs(docs: SearchDoc[]): Indexed[] {
  const byId = new Map(docs.map((d) => [d.id, d]));
  return docs.map((doc) => {
    // A split's part is still part of that shopping trip: "albert heijn
    // kleding" has the shop on the parent and the category on the part.
    const parent = doc.parentId ? byId.get(doc.parentId) : undefined;
    const payee = join([...doc.payee, ...(parent?.payee ?? [])]);
    const text = [payee, join(doc.categories), join([...doc.details, ...(parent?.details ?? [])])].join("\n");
    const pairs = new Set<string>();
    for (const field of text.split("\n")) {
      const words = field.trim().split(" ");
      for (let i = 1; i < words.length; i++) pairs.add(words[i - 1] + words[i]);
    }
    return {
      doc,
      text,
      payee,
      words: new Set(text.split(/\s+/).filter(Boolean)),
      pairs,
      hasCategory: doc.categories.some(Boolean),
    };
  });
}

type Vocabulary = { word: string; stem: string; count: number }[];

function vocabularyOf(rows: Indexed[]): Vocabulary {
  const counts = new Map<string, number>();
  for (const r of rows) for (const w of r.words) counts.set(w, (counts.get(w) ?? 0) + 1);
  return Array.from(counts, ([word, count]) => ({ word, stem: stem(word), count }));
}

/** Whether `text` holds the phrase, in full words, or as the start of one. */
type Matcher = (row: Indexed) => boolean;

/**
 * Words that are `word` in another form, or end in it: "verzekering" is in
 * "zorgverzekeringen". Only for longer words — "ei" ends half the dictionary.
 */
function formsOf(word: string, vocabulary: Vocabulary): Set<string> {
  const s = stem(word);
  const isForm = (v: Vocabulary[number]) => {
    if (v.word === word) return true;
    // The Spar is not a form of "sparen".
    if (isOnlyMerchant(v.word) || NOT_COMPOUNDS.has(v.word)) return false;
    // Down to three letters, stems meet by chance ("beer" and "ber").
    if (v.stem === s) return s.length >= 4 || v.word.startsWith(word) || word.startsWith(v.word);
    return s.length >= 5 && v.stem.endsWith(s);
  };
  return new Set(vocabulary.filter(isForm).map((v) => v.word));
}

const hasAny = (words: Set<string>, wanted: Set<string>) => {
  for (const w of wanted) if (words.has(w)) return true;
  return false;
};

function literalMatcher(text: string, exact: boolean, vocabulary: Vocabulary): Matcher {
  // "ah" inside "bahn" is noise: short words only count from the start of one.
  const needle = text.length <= 3 ? ` ${text}` : text;
  const compact = text.replace(/ /g, "");
  const isNumber = /\d/.test(compact) && compact.length >= 4;
  const single = !exact && !text.includes(" ");
  const forms = single ? formsOf(text, vocabulary) : new Set<string>();
  // A whole word with a meaning is looked for as a word: "auto" is not in
  // "geldautomaat", nor "zorg" in "Thuisbezorgd". Anything else may be half a
  // word still being typed, and is found anywhere.
  const isTopic = single && conceptsFor(text).length > 0;
  if (isTopic && text.length >= 4) {
    for (const v of vocabulary) if (v.word.startsWith(text) && !NOT_COMPOUNDS.has(v.word)) forms.add(v.word);
  }
  return (row) =>
    (!isTopic && row.text.includes(needle)) ||
    // "albert heijn" also where the bank writes ALBERTHEIJN.
    (!exact && !single && row.text.includes(compact)) ||
    hasAny(row.words, forms) ||
    (single && text.length >= 5 && row.pairs.has(text)) ||
    // Only by its digits: "rabo" is in the IBAN of everyone who banks there.
    (isNumber && !!row.doc.iban && row.doc.iban.toLowerCase().includes(compact));
}

interface Resolved {
  matches: Matcher;
  /** The shops this row was found by, when the text itself did not match. */
  shops: (row: Indexed) => string[];
}

function resolveText(alt: SearchAlternative, rows: Indexed[], vocabulary: Vocabulary): Resolved {
  const literal = literalMatcher(alt.text, !!alt.exact, vocabulary);
  const hits = alt.exact ? [] : conceptsFor(alt.text);
  if (!hits.length) return { matches: literal, shops: () => [] };

  const synonymWords = new Set<string>();
  const synonymPhrases: string[] = [];
  for (const s of new Set(hits.flatMap((h) => h.concept.synonyms))) {
    if (s.includes(" ")) synonymPhrases.push(` ${s} `);
    else for (const w of formsOf(s, vocabulary)) synonymWords.add(w);
  }
  const byWord: Matcher = (row) =>
    literal(row) || hasAny(row.words, synonymWords) || synonymPhrases.some((p) => row.text.includes(p));

  // The user's own filing beats the list. Once they have a category for this
  // topic, a shop they filed elsewhere is not about it; an unfiled row may be.
  const ownCategory = rows.some((r) => {
    const names = ` ${join(r.doc.categories)} `;
    return names.trim() !== "" && byWord({ ...r, text: names, words: new Set(names.split(/\s+/)), pairs: new Set() });
  });
  const shopsIn = (row: Indexed) =>
    hits
      .filter((h) => h.isPlace || !ownCategory || !row.hasCategory)
      .flatMap((h) => h.concept.merchants)
      .filter((m) => row.payee.includes(` ${m.text} `))
      .map((m) => m.label);
  return {
    matches: (row) => byWord(row) || shopsIn(row).length > 0,
    shops: (row) => (byWord(row) ? [] : shopsIn(row)),
  };
}

/** The known word closest to a mistyped one, or null when nothing is close. */
function correct(text: string, vocabulary: Vocabulary): string | null {
  if (text.length < 4 || /[\d ]/.test(text) || isKnownWord(text)) return null;
  const max = text.length >= 8 ? 2 : 1;
  let best: { word: string; distance: number; count: number } | null = null;
  const consider = (word: string, count: number) => {
    if (word.length < 4 || /\d/.test(word)) return;
    const distance = editDistance(text, word, max);
    if (distance > max) return;
    if (!best || distance < best.distance || (distance === best.distance && count > best.count)) {
      best = { word, distance, count };
    }
  };
  for (const v of vocabulary) consider(v.word, v.count);
  for (const w of LEXICON_WORDS) consider(w, 0);
  return (best as { word: string } | null)?.word ?? null;
}

const inAmount = (amount: number, { min, max }: AmountRange) =>
  (min === undefined || Math.abs(amount) >= min) && (max === undefined || Math.abs(amount) <= max);

const inRange = (date: string, { from, to }: DateRange) =>
  (!from || date >= from) && (!to || date.slice(0, 10) <= to);

const MAX_RELATED = 5;

export function searchTransactions(
  parsed: ParsedSearch,
  docs: SearchDoc[],
): { ids: string[]; reading: SearchReading } {
  // Nothing legible was typed ("!!!"): nothing found, rather than everything.
  if (!parsed.terms.length && !parsed.ranges.length && !parsed.amounts.length) {
    return { ids: [], reading: { ranges: [], amounts: [], terms: [] } };
  }
  const rows = indexDocs(docs);
  const vocabulary = vocabularyOf(rows);

  const terms = parsed.terms.map((term) => {
    const readings: TermReading[] = [];
    const alternatives = term.any.map((alt) => {
      const reading: TermReading = { label: alt.label, negated: term.negated, related: [] };
      readings.push(reading);
      const other = (row: Indexed) =>
        (!!alt.amount && inAmount(row.doc.amount, alt.amount)) ||
        (!!alt.day && row.doc.date.startsWith(alt.day)) ||
        !!alt.types?.includes(row.doc.type);
      let resolved = resolveText(alt, rows, vocabulary);
      // Judged over everything, not just the asked-for period: "jumbo last
      // week" without a visit last week is an empty answer, not a typo.
      const plain = !alt.exact && !alt.amount && !alt.day && !alt.types;
      if (plain && !rows.some((r) => resolved.matches(r))) {
        const word = correct(alt.text, vocabulary);
        if (word) {
          reading.corrected = word;
          resolved = resolveText({ ...alt, text: word }, rows, vocabulary);
        }
      }
      return { reading, shops: resolved.shops, matches: (row: Indexed) => other(row) || resolved.matches(row) };
    });
    return {
      negated: term.negated,
      readings,
      alternatives,
      matches: (row: Indexed) => alternatives.some((a) => a.matches(row)),
    };
  });

  const wanted = terms.filter((t) => !t.negated);
  const unwanted = terms.filter((t) => t.negated);
  const excluded = (row: Indexed) => unwanted.some((t) => t.matches(row));
  const own = rows.filter(
    (row) =>
      (!parsed.ranges.length || parsed.ranges.some((r) => inRange(row.doc.date, r))) &&
      parsed.amounts.every((a) => inAmount(row.doc.amount, a)) &&
      wanted.every((t) => t.matches(row)) &&
      !excluded(row),
  );

  // Split families stand or fall together: the list shows only the parent and
  // the totals count only the parts, so a match on either has to reach the
  // other — or a listed family would total to zero.
  const ids = new Set(own.map((r) => r.doc.id));
  const matchedThemselves = new Set(ids);
  for (const row of rows) {
    const { id, parentId } = row.doc;
    if (!parentId) continue;
    if (matchedThemselves.has(id)) ids.add(parentId);
    else if (matchedThemselves.has(parentId) && !excluded(row)) ids.add(id);
  }

  for (const term of wanted) {
    for (const { reading, shops } of term.alternatives) {
      const counts = new Map<string, number>();
      for (const row of own) for (const s of new Set(shops(row))) counts.set(s, (counts.get(s) ?? 0) + 1);
      reading.related = [...counts].sort((a, b) => b[1] - a[1]).slice(0, MAX_RELATED).map(([s]) => s);
    }
  }

  return {
    ids: [...ids],
    reading: { ranges: parsed.ranges, amounts: parsed.amounts, terms: terms.flatMap((t) => t.readings) },
  };
}
