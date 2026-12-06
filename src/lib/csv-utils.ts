/**
 * Shared CSV parsing and categorization utilities.
 * Used by both the upload API and the client-side review step.
 */

import type { TransactionAttachment } from "@/types/api";

export interface ColumnMapping {
  date: string;
  description: string;
  amount: string;
  name?: string;
  balance?: string;
  /** Separate fee column (Revolut). See applyFee. */
  fee?: string;
  counterpartyIban?: string;
}

/**
 * IBANs into one comparable shape: no whitespace, upper case. Banks print them
 * grouped in fours ("NL91 ABNA 0417 1643 00") and users type them either way,
 * so every comparison — CSV counterparty against a registered account, or one
 * stored counterparty against another — goes through here. Empty/absent in,
 * null out, so a missing IBAN never accidentally equals another missing one.
 */
export function normalizeIban(raw: string | null | undefined): string | null {
  const cleaned = raw?.replace(/\s/g, "").toUpperCase();
  return cleaned || null;
}

/**
 * The account a bank export belongs to, read from its own IBAN. Banks put it
 * in the file name ("AT48…500_2026-10-01_2026-10-31.csv") or in a column that
 * repeats it on every row (ING "Rekening", Rabobank "IBAN/BBAN"). A column only
 * counts when every sampled row carries the same IBAN, and the counterparty
 * column is skipped outright — on a transfer it names one of your own
 * accounts, and a one-row file would otherwise pass the "every row" test.
 * Returns null unless exactly one account matches.
 */
export function detectAccountByIban(
  fileName: string,
  rows: Record<string, string>[],
  accounts: { id: string; iban: string | null }[],
  counterpartyColumn?: string,
): string | null {
  const byIban = new Map<string, string>();
  for (const a of accounts) {
    const iban = normalizeIban(a.iban);
    if (iban) byIban.set(iban, a.id);
  }
  if (byIban.size === 0) return null;

  const matches = new Set<string>();
  const name = normalizeIban(fileName) ?? "";
  for (const [iban, id] of byIban) {
    if (name.includes(iban)) matches.add(id);
  }

  const columns = new Set(rows.flatMap((r) => Object.keys(r)));
  for (const col of columns) {
    if (col === counterpartyColumn) continue;
    // Not every value is a string at runtime: PapaParse puts a row's surplus
    // fields in `__parsed_extra` as an array.
    const values = new Set(
      rows
        .map((r) => {
          const v: unknown = r[col];
          return typeof v === "string" ? normalizeIban(v) : null;
        })
        .filter((v) => v !== null),
    );
    if (values.size !== 1) continue;
    const id = byIban.get([...values][0]);
    if (id) matches.add(id);
  }

  return matches.size === 1 ? [...matches][0] : null;
}

export interface PreviewTransaction {
  tempId: string;
  date: string;
  name: string | null;
  description: string;
  amount: number;
  balance: number | null;
  type: "income" | "expense" | "internal_transfer" | "reimbursement";
  categoryId: string | null;
  /** Budget sub-line under `categoryId`, when the row was narrowed to one. */
  subLineId?: string | null;
  groupId?: string | null;
  /** Existing DB expense the row reimburses (chosen during import review); linked at commit. */
  reimbursesExpenseId?: string | null;
  /** Another to-be-imported expense row (by tempId) the row reimburses; resolved to its new id at commit. */
  reimbursesTempId?: string | null;
  reimbursesDescription?: string | null;
  notes?: string | null;
  suggestedPattern: string;
  counterpartyIban?: string;
  targetAccountId?: string;
  targetAccountName?: string;
  recurringTransactionId?: string | null;
  recurringDescription?: string | null;
  /**
   * Split parts for this row — proposed by a split rule during preview, or
   * entered during review. A row with parts keeps its own `categoryId` null:
   * only the parts carry categories.
   */
  splits?: SplitPart[] | null;
  /** The rule that proposed `splits`; cleared as soon as the user edits them. */
  splitRuleId?: string | null;
  /**
   * Receipts attached during review. The files are already in the blob store,
   * unclaimed, and the commit binds them to the row it creates — so all that
   * travels with the row is the ids.
   */
  attachments?: TransactionAttachment[] | null;
}

/**
 * What the commit endpoint is sent for one reviewed row: everything it stores,
 * without the fields that only exist to draw the review (suggested pattern,
 * the labels shown beside a link), and each receipt reduced to its id.
 */
export function toCommitRow(tx: PreviewTransaction) {
  return {
    tempId: tx.tempId,
    date: tx.date,
    name: tx.name,
    description: tx.description,
    amount: tx.amount,
    balance: tx.balance,
    type: tx.type,
    categoryId: tx.categoryId,
    subLineId: tx.subLineId ?? null,
    groupId: tx.groupId ?? null,
    reimbursesExpenseId: tx.reimbursesExpenseId ?? null,
    reimbursesTempId: tx.reimbursesTempId ?? null,
    notes: tx.notes ?? null,
    targetAccountId: tx.targetAccountId,
    // Stored on the row: transfer detection proves a pair with it later,
    // long after the CSV is gone.
    counterpartyIban: tx.counterpartyIban ?? null,
    recurringTransactionId: tx.recurringTransactionId ?? null,
    splits: tx.splits ?? null,
    // Kept only while the parts are still the rule's own proposal — the
    // commit uses it to record the children as rule-categorized.
    splitRuleId: tx.splitRuleId ?? null,
    attachments: tx.attachments?.length ? tx.attachments.map((a) => ({ id: a.id })) : null,
  };
}

export interface SplitPart {
  amount: number;
  categoryId: string | null;
}

/**
 * Whether an import row may carry splits: plain income/expense money, not
 * parked in a pot, not a reimbursement and not an internal transfer. Shared by
 * the preview proposal, the review UI's "Split" affordance and the commit
 * validation so all three agree on what is splittable.
 */
export function canSplitImportRow(tx: {
  type: string;
  groupId?: string | null;
  reimbursesExpenseId?: string | null;
  reimbursesTempId?: string | null;
  targetAccountId?: string | null;
}): boolean {
  return (
    (tx.type === "income" || tx.type === "expense") &&
    !tx.groupId &&
    !tx.reimbursesExpenseId &&
    !tx.reimbursesTempId &&
    !tx.targetAccountId
  );
}

export interface DedupRow {
  date: string;
  amount: number;
  balance: number | null;
  description: string;
}

/**
 * Split incoming import rows into unique rows and duplicates of transactions
 * already in the account. Re-importing an overlapping CSV export must not
 * double-count: match on (date, amount, bank running balance) when the bank
 * provides a balance column — this is language-independent (e.g. Revolut
 * translates descriptions between exports) — and fall back to
 * (date, amount, description) when it doesn't.
 */
export function splitDuplicates<T extends DedupRow>(
  existing: DedupRow[],
  incoming: T[]
): { unique: T[]; duplicates: T[] } {
  const balanceKey = (t: DedupRow) =>
    `${t.date}|${t.amount.toFixed(2)}|${t.balance!.toFixed(2)}`;
  const descriptionKey = (t: DedupRow) =>
    `${t.date}|${t.amount.toFixed(2)}|${t.description.trim().toLowerCase()}`;

  const byBalance = new Set(
    existing.filter((t) => t.balance != null).map(balanceKey)
  );
  const byDescription = new Set(existing.map(descriptionKey));

  const unique: T[] = [];
  const duplicates: T[] = [];
  for (const t of incoming) {
    // Rows without a balance can legitimately repeat (two identical coffees),
    // so only the exact balance match is trusted when a balance is present.
    const isDup =
      t.balance != null
        ? byBalance.has(balanceKey(t))
        : byDescription.has(descriptionKey(t));
    (isDup ? duplicates : unique).push(t);
  }
  return { unique, duplicates };
}

/**
 * Fold a separate fee column into the transaction amount.
 *
 * Revolut bills fees alongside the transaction instead of as their own row: the
 * running balance moves by `amount - fee`. A -403,45 ATM withdrawal with an
 * 8,07 fee really takes 411,52 out. Leaving the fee out drifts the balance a
 * few euro a month (it cost €21,81 over 7 months on the Revolut account).
 *
 * The fee is signed as a positive charge, so it is subtracted in both
 * directions: an income of 100 with a 1,00 fee nets 99.
 *
 * ponytail: folded into the amount rather than emitted as its own transaction —
 * keeps the balance chain reconciling and dedup keyed on one row. Split it out
 * only if fees ever need their own category or budget line.
 */
export function applyFee(amount: number, feeRaw: string | undefined): number {
  if (!feeRaw?.trim()) return amount;
  const fee = parseAmount(feeRaw);
  if (!Number.isFinite(fee) || fee === 0) return amount;
  return Number((amount - fee).toFixed(2));
}

/**
 * True when a row is an authorisation rather than money that actually moved.
 *
 * Banks only fill the running-balance cell once a payment settles, so when the
 * export *has* a balance column and this row's cell is empty, the row is
 * PENDING/REVERTED (Revolut). Those must not be imported: the same payment
 * reappears later as a settled row — often with a different description, and
 * sometimes split into several rows — so `splitDuplicates` can never pair them
 * and the amount gets counted twice.
 *
 * Guarded on the column being mapped at all: exports without a balance column
 * (Erste Bank, the savings accounts) leave every row blank and are all real.
 */
export function isUnsettledRow(
  balanceColumnMapped: boolean,
  balanceRaw: string | undefined
): boolean {
  return balanceColumnMapped && !balanceRaw?.trim();
}

/**
 * Best-effort match a CSV row against a list of recurring plans. Returns the
 * plan id whose description matches (case-insensitive substring either way)
 * and whose monthly amount is within ±10% (or ±€2, whichever is greater) of
 * the row amount, scoped to the same account and direction. Picks the closest
 * amount when multiple plans match.
 */
export function findMatchingRecurring(
  accountId: string,
  amount: number,
  description: string,
  name: string | null,
  plans: Array<{
    id: string;
    accountId: string;
    description: string;
    amount: number;
    type: string;
    isActive: boolean;
  }>
): string | null {
  const isExpense = amount < 0;
  const direction = isExpense ? "expense" : "income";
  const haystack = `${name ?? ""} ${description}`.toLowerCase();
  const tolerance = Math.max(2, Math.abs(amount) * 0.1);

  let best: { id: string; diff: number } | null = null;
  for (const plan of plans) {
    if (!plan.isActive) continue;
    if (plan.accountId !== accountId) continue;
    if (plan.type !== direction) continue;
    const planDesc = plan.description.trim().toLowerCase();
    if (!planDesc) continue;
    const descMatches =
      haystack.includes(planDesc) || planDesc.includes(haystack.trim());
    if (!descMatches) continue;
    const diff = Math.abs(Math.abs(plan.amount) - Math.abs(amount));
    if (diff > tolerance) continue;
    if (!best || diff < best.diff) {
      best = { id: plan.id, diff };
    }
  }
  return best?.id ?? null;
}

/**
 * Parse amount string, handling various formats:
 * - "1,234.56" (US)
 * - "1.234,56" (EU)
 * - "-$1,234.56" (with currency symbol)
 * - "1234.56" (plain)
 */
export function parseAmount(raw: string): number {
  // Remove currency symbols and whitespace
  let cleaned = raw.replace(/[€$£¥\s]/g, "");
  // Normalize Unicode minus signs (U+2212, en-dash, etc.) to ASCII hyphen-minus
  cleaned = cleaned.replace(/[\u2212\u2013\u2014\u2010\u2011]/g, "-");

  // Detect format: if last separator is comma and has 1-2 digits after, it's EU
  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");

  if (lastComma > lastDot) {
    // European format: 1.234,56 → remove dots, replace comma with dot
    cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  } else {
    // US format or plain: remove commas
    cleaned = cleaned.replace(/,/g, "");
  }

  return parseFloat(cleaned);
}

/**
 * Parse date string into ISO format (YYYY-MM-DD).
 * Handles: DD/MM/YYYY, DD-MM-YYYY, MM/DD/YYYY, YYYY-MM-DD, DD.MM.YYYY
 */
export function parseDate(raw: string): string | null {
  // Already ISO format
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.substring(0, 10);
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (EU order first; swap to MM/DD
  // when the middle part can't be a month, e.g. "04/25/2026")
  const euMatch = raw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (euMatch) {
    let day = Number(euMatch[1]);
    let month = Number(euMatch[2]);
    const year = euMatch[3];
    if (month > 12 && day <= 12) [day, month] = [month, day];
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const d = String(day).padStart(2, "0");
    const m = String(month).padStart(2, "0");
    return `${year}-${m}-${d}`;
  }

  // Try native Date parsing as fallback
  const parsed = new Date(raw);
  if (!isNaN(parsed.getTime())) {
    return parsed.toISOString().substring(0, 10);
  }

  return null;
}

/**
 * The text a rule matches against, per its `matchField`:
 * - "both" (default): "name — description", so legacy rules keep working.
 * - "name": the title. Rows imported from a single CSV column have name=null
 *   and their lone text in description (see splitNameAndDescription) — that
 *   text IS the displayed title, so it falls back to it.
 * - "description": the memo only; empty for those single-column rows, since
 *   they have no separate description.
 */
export function ruleMatchTarget(
  name: string | null | undefined,
  description: string,
  matchField?: string | null
): string {
  if (matchField === "name") return name || description;
  if (matchField === "description") return name ? description : "";
  return name ? `${name} — ${description}` : description;
}

/**
 * Check if a description matches a categorization rule.
 */
export function matchesRule(
  description: string,
  pattern: string,
  matchType: string
): boolean {
  const desc = description.toLowerCase();
  const pat = pattern.toLowerCase();

  switch (matchType) {
    case "exact":
      return desc === pat;
    case "starts_with":
      return desc.startsWith(pat);
    case "contains":
    default:
      return desc.includes(pat);
  }
}

/** As much of a categorization rule as matching it needs. */
export interface MatchableRule {
  pattern: string;
  matchType: string;
  matchField: string;
  isActive?: boolean;
  categoryId?: string;
}

/**
 * The rule that claims a transaction: the first active rule whose pattern
 * matches the text its matchField points at. A rule filing into
 * `preferCategoryId` wins, so a row already sitting in a category names the
 * rule that most likely put it there rather than some other rule that happens
 * to match too.
 */
export function findMatchingRule<R extends MatchableRule>(
  rules: R[],
  name: string | null | undefined,
  description: string,
  preferCategoryId?: string | null
): R | null {
  let fallback: R | null = null;
  for (const rule of rules) {
    if (rule.isActive === false) continue;
    const target = ruleMatchTarget(name, description, rule.matchField);
    if (!matchesRule(target, rule.pattern, rule.matchType)) continue;
    if (preferCategoryId && rule.categoryId === preferCategoryId) return rule;
    fallback ??= rule;
  }
  return fallback;
}

/**
 * The category the rules file an imported row under: the first rule in order
 * whose pattern matches wins, passing over any rule into `skipCategories` —
 * the transfer buckets on a row the account policy rules out as a transfer
 * (see transferRuledOut). One helper so every import path agrees.
 */
export function ruleCategoryFor(
  rules: (MatchableRule & { categoryId: string })[],
  name: string | null | undefined,
  description: string,
  skipCategories?: ReadonlySet<string>,
): string | null {
  for (const rule of rules) {
    if (skipCategories?.has(rule.categoryId)) continue;
    const target = ruleMatchTarget(name, description, rule.matchField);
    if (matchesRule(target, rule.pattern, rule.matchType)) return rule.categoryId;
  }
  return null;
}

/**
 * Split the bank's "name" (counterparty) and "description" (memo) CSV fields
 * into the two `transactions.name` / `transactions.description` columns.
 *
 * - If both are present → keep them separate so the UI can render two lines.
 * - If only one is present → put it in `description` (keeps single-line
 *   display for old-style imports that only had one column mapped).
 * - If neither is present → returns an empty description; the caller is
 *   responsible for any last-resort fallback.
 */
export function splitNameAndDescription(
  name: string | undefined,
  description: string | undefined,
): { name: string | null; description: string } {
  // ASN wraps text fields in single quotes ('Rente over positief saldo');
  // strip one wrapping pair so they don't land in the stored text.
  const clean = (s: string | undefined) => (s?.trim() ?? "").replace(/^'([\s\S]*)'$/, "$1").trim();
  const n = clean(name);
  const d = clean(description);
  if (n && d) {
    return { name: n, description: d };
  }
  return { name: null, description: n || d };
}

/**
 * Extract a sensible default pattern from a transaction description.
 * Used for suggesting rules when categorizing transactions.
 *
 * E.g. "AH Strijp 8616 >EINDHOVEN25.02.2026..." → "AH Strijp"
 * E.g. "PayPal Europe S.a.r.l..." → "PayPal Europe S.a.r.l..."
 */
/** Biggest CSV body accepted for preview or import. */
export const MAX_CSV_BYTES = 10 * 1024 * 1024;

/** How much of a description extractPattern will look at. See the note there. */
const MAX_PATTERN_SOURCE_LENGTH = 200;

export function extractPattern(description: string): string {
  // Bounded before any regex touches it. `\s+\d+\s*$` backtracks across a run
  // of whitespace from every starting position when the tail doesn't match —
  // quadratic in the length of the run — and a CSV description arrives at
  // whatever length the file gave it. A pattern is a few words; a couple of
  // hundred characters is far more than one needs, and caps the work.
  description = description.slice(0, MAX_PATTERN_SOURCE_LENGTH);
  // For BEA (card) transactions: get text before ">"
  const beforeArrow = description.split(">")[0]?.trim();
  if (beforeArrow && beforeArrow.length < description.length) {
    // Remove trailing numbers/spaces (store IDs)
    const cleaned = beforeArrow.replace(/\s+\d+\s*$/, "").trim();
    return cleaned || beforeArrow;
  }

  // Take first 2-3 meaningful words
  const words = description.split(/\s+/).slice(0, 3).join(" ");
  return words;
}
