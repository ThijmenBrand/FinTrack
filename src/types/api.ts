import type { Locale } from "@/lib/i18n";

/** A share member's standing on an account; "owner" only appears synthesized. */
export type AccountRole = "owner" | "editor" | "viewer";

export interface Account {
  id: string;
  /** The OWNER's user id — the space this account's rows and categories live in. */
  userId: string;
  name: string;
  type: string;
  bankName: string | null;
  bank: string | null;
  iban: string | null;
  currency: string;
  initialBalance: number;
  /**
   * Investment accounts only: what the account was last reported to be worth.
   * Null means never valued, which is shown as "—" rather than as €0.
   */
  currentValue: number | null;
  /** ISO date `currentValue` was true on; always travels with it. */
  valuedAt: string | null;
  /**
   * False when money moved to or from this account is no longer purely yours —
   * a joint household account. Contributions then stay two ordinary
   * transactions (expense on your side, income on its side) instead of being
   * paired into an internal transfer.
   */
  internalTransfers: boolean;
  /**
   * The account's worth today: the ledger sum for cash accounts, the last
   * valuation for investment accounts. Never add the two kinds together
   * outside an explicit net worth figure — see @/lib/account-kinds.
   */
  currentBalance: number;
  transactionTotal: number;
  /** The budget plan this account belongs to; null = not in any budget. */
  budgetId: string | null;
  createdAt: string;
  updatedAt: string;
  /** The caller's standing on this account. "owner" for the user's own accounts. */
  role: AccountRole;
  /** Display name of the sharing owner; null for the user's own accounts. */
  ownerName: string | null;
  /** Profile picture of the sharing owner; null for the user's own accounts. */
  ownerImage: string | null;
  /** People this account is shared with (pending invites included); 0 unless you own it. */
  sharedWith: number;
  /** Faces for the shared badge — one per live invite; empty unless you own it. */
  sharedWithUsers: SharedWithUser[];
}

/** A person an account is shared with. Name/image are null until they accept. */
export interface SharedWithUser {
  name: string | null;
  image: string | null;
  email: string | null;
}

/** One row of GET /api/accounts/{id}/members — the synthesized owner, then invited members. */
export interface AccountMember {
  id: string;
  email: string | null;
  role: AccountRole;
  status: "pending" | "accepted" | "expired";
  memberName: string | null;
  memberImage: string | null;
  createdAt: string;
  /** True on the caller's own membership row; absent on the owner entry. */
  isMe?: boolean;
}

/**
 * Which side of the budget a category belongs to. "transfer" is neither: money
 * moving between your own accounts is budgeted on no side at all.
 */
export type CategoryKind = "income" | "expense" | "transfer";

export interface Category {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
  kind: CategoryKind;
}

export interface CategoryWithDetails extends Category {
  /** Owner of the category; only your own ids are valid on your own rows. */
  userId: string;
  createdAt: string;
  transactionCount: number;
  rules: CategoryRule[];
}

export interface CategoryRule {
  id: string;
  pattern: string;
  categoryId: string;
  matchType: string;
  matchField: string;
  isActive: boolean;
  createdAt: string;
}

export interface RuleWithCategory {
  id: string;
  pattern: string;
  categoryId: string;
  categoryName: string | null;
  categoryColor: string | null;
  matchType: string;
  matchField: string;
  isActive: boolean;
  createdAt: string;
}

/** One line of a split rule as the /api/split-rules list returns it. */
export interface SplitRuleLineWithCategory {
  id: string;
  ruleId: string;
  categoryId: string;
  categoryName: string | null;
  categoryColor: string | null;
  /** Percentage mode: this line's share of the amount. */
  percentage: number | null;
  /** Fixed mode: this line's fixed amount; null on the remainder line. */
  amount: number | null;
  isRemainder: boolean;
  sortOrder: number;
}

export interface SplitRuleWithLines {
  id: string;
  pattern: string;
  matchType: string;
  matchField: string;
  mode: "percentage" | "fixed";
  isActive: boolean;
  createdAt: string;
  lines: SplitRuleLineWithCategory[];
}

/**
 * A bank entry that is authorised but not booked — a card payment the bank
 * still calls "planned". Not a Transaction and never counted as one: it has
 * no category, no type, no running balance and appears in no total. It is
 * replaced wholesale by each sync and vanishes when the bank books it.
 */
export interface PendingTransaction {
  id: string;
  accountId: string;
  date: string;
  name: string | null;
  description: string;
  amount: number;
  counterpartyIban: string | null;
  /** When this entry first turned up in a sync. */
  firstSeenAt: string;
  /** The last sync that still saw it; stale ones stop being shown. */
  lastSeenAt: string;
}

export interface Transaction {
  id: string;
  accountId: string;
  accountName: string | null;
  date: string;
  name: string | null;
  description: string;
  amount: number;
  balance: number | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  categoryIcon: string | null;
  /** Budget sub-line the row is filed under, inside `categoryId`. */
  subLineId: string | null;
  /**
   * The sub-category the row shows: its sub-line, else the recurring plan it
   * is linked to when that plan is filed under the row's own category. Null
   * once neither resolves — the row keeps its category.
   */
  subLineName: string | null;
  /**
   * The pot category the row is narrowed to — only while the row is still in
   * that pot and still has its parent as `categoryId`; null otherwise.
   */
  potCategoryId: string | null;
  potCategoryName: string | null;
  type: "income" | "expense" | "internal_transfer" | "reimbursement";
  linkedTransactionId: string | null;
  linkedAccountName: string | null;
  reimbursesTransactionId: string | null;
  reimbursesDescription: string | null;
  effectiveAmount: number;
  reimbursementCount: number;
  reimbursedTotal: number;
  /** On a repayment: how many expenses it is shared over, in equal parts. */
  repaidExpenseCount?: number;
  groupId: string | null;
  groupName: string | null;
  recurringTransactionId: string | null;
  recurringDescription: string | null;
  /** Who created/last edited the row; non-null only on shared accounts (null created_by = the owner). */
  createdByName: string | null;
  createdByImage: string | null;
  /** True when the caller created the row — lists skip the byline, the detail dialog keeps it. */
  createdBySelf?: boolean;
  modifiedByName: string | null;
  notes: string | null;
  isManual: boolean;
  importBatchId: string | null;
  createdAt: string;
  /** Set on a split child; null on normal rows and on the split parent itself. */
  parentTransactionId: string | null;
  /** True on a split's pure-wrapper parent row — it carries no category of its own. */
  isSplitParent: boolean;
  /** On a split child: the amount of the payment it is a part of. */
  parentAmount?: number | null;
  /** A split parent's children, joined the same as top-level rows. Absent/undefined on non-parents. */
  splits?: Transaction[];
  /** Free-form labels on the row, alphabetical. Always present, often empty. */
  tags: TransactionTag[];
}

/** A tag as it rides along on a transaction — just enough to render a badge. */
export interface TransactionTag {
  id: string;
  name: string;
}

/** A tag in the user's vocabulary, with how many rows carry it. */
export interface Tag extends TransactionTag {
  /** Owner of the tag; only this owner's rows may be given it. Lets a list
   *  spanning several owners (the bulk bar) narrow to the right vocabulary,
   *  the same way CategoryWithDetails.userId does. */
  userId: string;
  /** Rows carrying this tag. 0 on a tag belonging to a sharing owner. */
  transactionCount: number;
}

export interface TransactionAttachment {
  id: string;
  /** The name from the user's disk — display and download only. */
  fileName: string;
  /** `image/webp` for anything we re-encoded, or `application/pdf`. */
  contentType: string;
  size: number;
  createdAt: string;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface Pot {
  id: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  netAmount: number;
  transactionCount: number;
  targetAmount: number | null;
  targetDate: string | null;
  fundedAmount: number;
  archivedAt: string | null;
  createdAt: string;
  /**
   * Lifetime spending, the way budgets count it: internal transfers (funding
   * the pot) left out, refunds netted, floored at 0. Not `-netAmount`.
   */
  spentAmount: number;
  /** Top-level budget lines; 0 = no breakdown. */
  lineCount: number;
}

/**
 * A pot budget as written and read back: lines with optional sub-lines, the
 * top level summing to `total` (the pot's targetAmount). A parent's `amount`
 * is the sum of its children.
 */
export interface PotBudgetLineInput {
  name: string;
  amount: number;
  categoryIds: string[];
  /** This pot's own categories the line collects. Optional on input; always set on output. */
  potCategoryIds?: string[];
  children: PotBudgetLineInput[];
}

/**
 * A category that exists inside one pot only, as a child of one of the
 * user's own categories (Transport › Flight).
 */
export interface PotCategory {
  id: string;
  potId: string;
  parentCategoryId: string;
  name: string;
}

/** One pot budget line as the transaction line picker lists it. */
export interface PotBudgetLineOption {
  id: string;
  name: string;
  /** The top-level line a sub-line sits under; null for a top-level line. */
  parentName: string | null;
  categoryIds: string[];
  potCategoryIds: string[];
}

export interface PotBudgetTree {
  total: number | null;
  lines: PotBudgetLineInput[];
}

export type PotSpendStatus = "ok" | "warning" | "exceeded";

export interface PotLineView {
  id: string;
  name: string;
  planned: number;
  /** Net spend on the line's categories (sub-lines included), floored at 0. */
  spent: number;
  remaining: number;
  pct: number;
  status: PotSpendStatus;
  categoryIds: string[];
  potCategoryIds: string[];
  children: PotLineView[];
}

/** Pot spend whose category no line claims; `categoryId` null = uncategorized. */
export interface PotUnplannedGroup {
  categoryId: string | null;
  /** Set when the spend is narrowed to a pot category no line collects. */
  potCategoryId: string | null;
  /** Signed: negative when refunds outweigh spending in this category. */
  spent: number;
}

export interface PotBudgetView {
  /** The pot's targetAmount; null when the pot has no budget. */
  total: number | null;
  /** Lifetime pot spend (same figure as `Pot.spentAmount`). */
  spent: number;
  /** total − spent; null without a total. */
  remaining: number | null;
  pct: number;
  status: PotSpendStatus;
  lines: PotLineView[];
  unplanned: { spent: number; groups: PotUnplannedGroup[] };
  /** The line furthest over its plan, if any is. */
  worstLine: { id: string; name: string; parentName: string | null; overBy: number } | null;
}

/** A pot dated inside the financial month, with what it still asks of it. */
export interface PotMonthCommitment {
  id: string;
  name: string;
  categoryColor: string | null;
  targetDate: string;
  /** Same split as potPhase: saving toward a bare total, spending a plan, or no total. */
  phase: "none" | "saving" | "spending";
  /** Unfunded remainder (saving), unspent plan (spending), 0 without a total. Never negative. */
  committed: number;
  /** The pot's total (targetAmount); null when it has none. */
  total: number | null;
  /** Spend so far against the pot's budget (lifetime, net). */
  spent: number;
  /** Set aside so far (fundedAmount). */
  funded: number;
}

/** One financial month of pot commitments; dates are ISO, inclusive. */
export interface PotsMonth {
  from: string;
  to: string;
  pots: PotMonthCommitment[];
}

/**
 * The Pots page's month view: pots by the financial month they're dated in,
 * this month and the next few, next to the budget plan they come on top of.
 */
export interface PotsMonthRollup {
  startDay: number;
  /** The main budget plan's monthly total. */
  planned: number;
  months: PotsMonth[];
}

/** A pot on the dashboard's "Pot budgets" card. */
export interface DashboardPotBudget {
  id: string;
  name: string;
  categoryColor: string | null;
  total: number;
  spent: number;
  pct: number;
  status: PotSpendStatus;
  /** Set for a dated pot past its date — undated pots are always spending. */
  targetDate: string | null;
  worstLine: PotBudgetView["worstLine"];
}

// A pot's net over the currently filtered range, as opposed to `Pot.netAmount`
// which is lifetime. `isPartial` means the range excludes some pot members.
export interface PotRangeTotal {
  groupId: string;
  net: number;
  /** Members inside the range; both counts exclude internal transfers. */
  memberCount: number;
  totalMemberCount: number;
  isPartial: boolean;
}

export interface UpcomingSpike {
  id: string;
  name: string;
  categoryName: string | null;
  categoryColor: string | null;
  targetAmount: number;
  targetDate: string;
  fundedAmount: number;
  remaining: number;
  paydaysRemaining: number;
  suggestedAllocation: number;
  daysUntil: number;
}

export type SpikeImpactStatus = "fits" | "tight" | "over";

export interface ThisMonthSpike extends UpcomingSpike {
  freeAfter: number;
  status: SpikeImpactStatus;
  categoryWarning: string | null;
}

export type SpikeOnTrack = "ahead" | "on_pace" | "behind";

export interface SavingTowardSpike extends UpcomingSpike {
  expectedFundedByNow: number;
  onTrack: SpikeOnTrack;
}

export interface PotAllocationEvent {
  date: string;
  delta: number;
  fundedAfter: number;
}

export interface PotLinkedTransaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  type: "income" | "expense" | "internal_transfer" | "reimbursement";
  categoryId: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  /** Valid pot category only — same rule as `Transaction.potCategoryId`. */
  potCategoryId: string | null;
}

export interface PotSpikeStats {
  daysUntil: number;
  paydaysRemaining: number;
  suggestedAllocation: number;
  expectedFundedByNow: number;
  onTrack: SpikeOnTrack;
  paydaySchedule: { date: string; expectedFunded: number }[];
}

export interface PotDetails {
  pot: Pot;
  spike: PotSpikeStats | null;
  allocations: PotAllocationEvent[];
  transactions: PotLinkedTransaction[];
  budget: PotBudgetView;
  potCategories: PotCategory[];
}

export interface MonthMoneyView {
  monthlyIncome: number;
  totalFixedCosts: number;
  spentThisMonth: number;
  freeToSpend: number;
  freeToSpendAfterSpikes: number;
  upcomingThisMonthTotal: number;
  hasIncome: boolean;
  thisMonthSpikes: ThisMonthSpike[];
}

/**
 * One occurrence of a recurring plan inside the dashboard's look-ahead window:
 * a bill about to leave, or income about to land.
 */
export interface UpcomingMoneyEvent {
  /** Plan id + date — a plan can occur more than once in the window. */
  key: string;
  planId: string;
  /** YYYY-MM-DD. */
  date: string;
  /** Whole days from today; negative for an occurrence nothing has settled. */
  daysUntil: number;
  description: string;
  /** Signed: positive for income, negative for a bill. */
  amount: number;
  type: "income" | "expense";
  categoryName: string | null;
  categoryColor: string | null;
  /** The account the plan pays from / into. */
  accountId: string;
  accountName: string | null;
  /** Due date passed and no payment has landed against it — see getUpcomingMoney. */
  overdue: boolean;
}

export interface UpcomingMoneyView {
  events: UpcomingMoneyEvent[];
  /** Totals over the whole window, not just the events a card chooses to show. */
  incoming: number;
  outgoing: number;
  net: number;
  /** Active, non-transfer plans in scope — tells an empty card which story to tell. */
  planCount: number;
  windowDays: number;
}

export interface Profile {
  id: string;
  displayName: string;
  /** The address this account signs in with. Read-only here. */
  email: string;
  /** Profile picture URL; null falls back to initials. */
  imageUrl: string | null;
  isAdmin: boolean;
  twoFactorEnabled: boolean;
  createdAt: string;
}

export interface AdminUser {
  id: string;
  displayName: string;
  imageUrl: string | null;
  email: string;
  emailVerified: boolean;
  role: "admin" | "user";
  isAdmin: boolean;
  isCurrentUser: boolean;
  createdAt: string;
  lastActive: string | null;
  accountCount: number;
  transactionCount: number;
  passkeyCount: number;
  twoFactorEnabled: boolean;
  banned: boolean;
  banReason: string | null;
}

export interface Invite {
  id: string;
  email: string;
  displayName: string | null;
  isAdmin: boolean;
  status: "pending" | "accepted" | "expired" | "revoked";
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
}

export interface RecurringTx {
  id: string;
  accountId: string;
  accountName: string | null;
  description: string;
  amount: number;
  type: string;
  categoryId: string | null;
  /** Null when the plan has no category. "transfer" = counts on neither side. */
  categoryKind: CategoryKind | null;
  categoryName: string | null;
  categoryColor: string | null;
  frequency: string;
  dayOfWeek: number | null;
  dayOfMonth: number | null;
  monthOfYear: number | null;
  startDate: string;
  endDate: string | null;
  isActive: boolean;
  nextOccurrence: string | null;
  /** The auto-link rule; null until a payment is linked by hand or one is set. */
  matchPattern: string | null;
  /** "both" | "name" | "description" — which text `matchPattern` is read against. */
  matchField: string;
  /** Optional second rule condition: the description must also contain this. */
  matchDescriptionPattern: string | null;
  /** Same-origin URL of the company logo; null when the plan has none. */
  logoUrl: string | null;
  /** Domain or image link the logo came from. */
  logoSource: string | null;
  /** An automatic lookup is due or running — poll until it settles. */
  logoPending: boolean;
}

/** A bank row as the recurring detail page lists it. */
export interface RecurringPayment {
  id: string;
  date: string;
  name: string | null;
  description: string;
  amount: number;
  accountName: string | null;
  categoryName: string | null;
  categoryColor: string | null;
}

export interface RecurringDetail {
  plan: RecurringTx;
  /** False for a viewer on a shared account — the page drops its controls. */
  canEdit: boolean;
  /** Linked payments, newest first. */
  transactions: RecurringPayment[];
  /** Unlinked rows that look like this plan, newest first. */
  suggestions: RecurringPayment[];
}

export interface ForecastData {
  currentBalance: number;
  monthlyRecurringIncome: number;
  monthlyRecurringExpenses: number;
  monthlyNet: number;
  monthlyForecast: {
    month: string;
    label: string;
    income: number;
    expenses: number;
    net: number;
    endBalance: number;
  }[];
  upcomingPayments: {
    date: string;
    description: string;
    amount: number;
    type: string;
    categoryName: string | null;
    categoryColor: string | null;
    /** The plan's logo; null for a planned spike or a plan without one. */
    logoUrl?: string | null;
    source?: "recurring" | "spike";
  }[];
  advice: { type: "info" | "warning" | "success"; message: string }[];
}

export interface FixedCost {
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  monthlyAmount: number;
  spent: number;
  avgMonthly: number;
  avgMonths: number;
  items: { description: string; monthlyAmount: number }[];
}

/**
 * One income category as a budget line: what the recurring plans behind it
 * expect this period, and what actually landed.
 *
 * The mirror image of FixedCost — an income category is planned and then
 * reconciled the same way a fixed cost is, so the row can be read the same
 * way. What differs is the direction: `received` above `expected` is good
 * news, not an overspend.
 */
export interface IncomeLine {
  /** "uncategorized" for plans with no category, same as FixedCost. */
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  /** Monthly-equivalent of the active recurring income plans in this category. */
  expected: number;
  /** Income transactions in this category, this period, in the plan's accounts. */
  received: number;
  /** Mean actually received per month since the stats cutoff. */
  avgMonthly: number;
  avgMonths: number;
  items: { description: string; monthlyAmount: number }[];
  /** Year-scope figures; present only for a yearly plan. */
  year?: { expected: number; received: number };
}

export interface BudgetSubLine {
  id: string;
  parentId: string | null;
  name: string;
  amount: number;
  children: BudgetSubLine[];
  /** Client-side only: an optimistic write for this line is still in flight. */
  pending?: boolean;
  /** Present when this line is a recurring plan expressed monthly. */
  recurring?: {
    id: string;
    amount: number;
    frequency: "weekly" | "biweekly" | "monthly" | "yearly";
    dayOfWeek: number | null;
    dayOfMonth: number | null;
    monthOfYear: number | null;
    startDate: string;
    isActive: boolean;
  };
}

/**
 * One sub-category as a picker offers it: flat, pre-ordered, and tied to the
 * category it refines. `depth` is 1 for a line directly under the category.
 *
 * Two kinds share the list. A budget sub-line (`kind: "line"`, `id` is the
 * line's) and a recurring plan filed under the category (`kind: "plan"`, `id`
 * is the plan's) — the plans the budget page hangs under a category, so a row
 * can be filed under "Personal contributions › Rent share" there too. Filing a
 * row under a plan, or under a line that stands for one, links it to that plan.
 */
export interface SubCategoryOption {
  id: string;
  /** "pot": a category that exists only in the row's pot (see PotCategory). */
  kind: "line" | "plan" | "pot";
  categoryId: string;
  name: string;
  depth: number;
  /** The plan this option links a row to: the plan itself, or the one a line stands for. */
  recurringTransactionId: string | null;
}

export interface Allocation {
  id: string;
  categoryId: string;
  categoryName: string | null;
  categoryColor: string | null;
  amount: number;
  spent: number;
  remaining: number;
  percentage: number;
  status: "ok" | "warning" | "exceeded";
  avgMonthly: number;
  avgMonths: number;
  subLines: BudgetSubLine[];
  /** Client-side only: an optimistic write for this row is still in flight. */
  pending?: boolean;
}

export interface BudgetSuggestion {
  id: string;
  categoryId: string;
  categoryName: string | null;
  categoryColor: string | null;
  suggestedAmount: number;
  currentAmount: number | null;
  avgMonthly: number;
  monthsOfData: number;
  generatedAt: string | null;
}

export interface AutomationState {
  enabled: boolean;
  intervalMonths: number;
  lookbackMonths: number;
  lastCheckAt: string | null;
  regenerationDue: boolean;
}

export interface UnbudgetedSpending {
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  spent: number;
}

export type BudgetPlanPeriod = "monthly" | "yearly";
/** How a shared budget's cost split is read: proportions, or euros per period. */
export type SplitMode = "percent" | "amount";

/** How a category's yearly envelope is doing — see budget-ledger.ts. */
export type EnvelopeStatus = "ok" | "month-over" | "year-over";

/** One month of a yearly envelope, as stored in the ledger. */
export interface LedgerMonthView {
  monthIndex: number;
  from: string;
  to: string;
  closed: boolean;
  target: number;
  spent: number;
  rolloverIn: number;
  rolloverOut: number;
  /** `target + rolloverIn` — what this month may actually spend. */
  allowance: number;
}

export interface YearlyCategoryView {
  categoryId: string;
  categoryName: string | null;
  categoryColor: string | null;
  annualAmount: number;
  monthTarget: number;
  rolloverIn: number;
  allowance: number;
  spentMonth: number;
  spentYear: number;
  remainingYear: number;
  status: EnvelopeStatus;
  months: LedgerMonthView[];
}

export interface AnnualIncomeView {
  actual: number;
  projected: number;
  total: number;
  monthsBanked: number;
  monthsProjected: number;
}

/** Present only for yearly plans; the whole carry-over view of one year. */
export interface YearlyBudgetView {
  year: number;
  monthIndex: number;
  from: string;
  to: string;
  monthFrom: string;
  monthTo: string;
  income: AnnualIncomeView;
  totals: {
    annualPot: number;
    spentYear: number;
    remainingYear: number;
    allowanceThisMonth: number;
    spentThisMonth: number;
    rolloverIntoThisMonth: number;
  };
  categories: YearlyCategoryView[];
}

export interface BudgetData {
  /** The plan these numbers are scoped to; null for pre-plan users. */
  plan: {
    id: string;
    name: string;
    isMain: boolean;
    period: BudgetPlanPeriod;
    role: AccountRole;
    ownerName: string | null;
  } | null;
  /** Null unless the plan is yearly. */
  yearly: YearlyBudgetView | null;
  monthlyIncome: number;
  totalFixedCosts: number;
  availableToAllocate: number;
  totalAllocated: number;
  unallocated: number;
  totalBudget: number;
  totalSpentThisMonth: number;
  unbudgetedSpending: UnbudgetedSpending[];
  fixedCosts: FixedCost[];
  /** The income side of the list: one line per income category. */
  incomeLines: IncomeLine[];
  allocations: Allocation[];
  suggestions: BudgetSuggestion[];
  automation: AutomationState;
  categoryAverages: Record<string, number>;
  /** Active statistics reset date; every avgMonthly counts from it. */
  statsCutoff: string | null;
  month: { from: string; to: string; label: string };
}

/** A named budget: owns accounts (exclusive) and per-category allocations. */
export interface BudgetPlanData {
  id: string;
  name: string;
  isMain: boolean;
  period: BudgetPlanPeriod;
  /** First financial month the yearly envelope covers; null while monthly. */
  periodStartedAt: string | null;
  /**
   * Cost-split key for a shared budget: the whole percent the plan's OWNER
   * carries. Display-only; meaningless (and hidden) while none of the plan's
   * accounts are shared.
   */
  ownerSharePercent: number;
  /** The rest of the key: percent per member, keyed by invite email. Empty on plans you don't own. */
  sharePercents: Record<string, number>;
  /** The CALLER's own percent of this plan — resolved server-side. */
  sharePercent: number;
  /**
   * Which unit the key is read in. "amount" swaps the four percentages above
   * for the four fields below: everyone's euros per period, with whoever has
   * none set carrying whatever the fixed shares leave.
   */
  splitMode: SplitMode;
  /** Euros per period the OWNER carries; null means they carry the rest. */
  ownerShareAmount: number | null;
  /** Euros per member, keyed by invite email; null means the rest. Empty on plans you don't own. */
  shareAmounts: Record<string, number | null>;
  /** The CALLER's own euros; null means they carry the rest. */
  shareAmount: number | null;
  /**
   * Everyone else on a plan you don't own, as one anonymous total: their
   * addresses are not yours to see, but without their fixed euros the rest
   * you carry can't be worked out.
   */
  others: { fixedAmount: number; restCount: number };
  createdAt: string;
  accounts: { id: string; name: string; type: string }[];
  /** "owner" for the user's own plans; "editor"/"viewer" for plans reached through a shared account. */
  role: AccountRole;
  /** Display name of the sharing owner; null for the user's own plans. */
  ownerName: string | null;
  /** Profile picture of the sharing owner; null for the user's own plans. */
  ownerImage: string | null;
}

export interface UserPreferencesData {
  autoBudgetEnabled: boolean;
  autoBudgetIntervalMonths: number;
  autoBudgetLookbackMonths: number;
  lastAutoBudgetCheckAt: string | null;
  financialMonthStartDay: number;
  defaultAccountId: string | null;
  hideInternalTransfers: boolean;
  /** Envelope-style: count transfers between budgets as spending/income in per-budget views. */
  countCrossBudgetTransfers: boolean;
  /** UI language — see LOCALES in @/lib/i18n. */
  locale: Locale;
  /** Simple mode: hide advanced features on dashboard, budgets and insights. */
  simpleMode: boolean;
  /** The budget the app is scoped to; null = the user's own main plan. */
  mainBudgetPlanId: string | null;
  /** "All budgets": cross-budget scope. Wins over mainBudgetPlanId when true. */
  budgetScopeAll: boolean;
}

/** A dated line in the sand after which averages start counting again. */
export interface StatResetData {
  id: string;
  date: string;
  note: string | null;
  createdAt: string;
}

export interface BalanceTimelineData {
  historical: { date: string; balance: number }[];
  currentBalance: number;
  accountName: string | null;
}

export interface InsightsData {
  categoryBreakdown: {
    categoryId: string | null;
    categoryName: string;
    categoryColor: string;
    total: number;
    count: number;
  }[];
  dailyTotals: { date: string; income: number; expenses: number }[];
  monthlyTotals: {
    month: string;
    income: number;
    expenses: number;
  }[];
  /** Month × category expense matrix (pot spending included, cells clamped at 0). */
  monthlyCategoryTotals: {
    month: string;
    categoryId: string | null;
    total: number;
  }[];
  summary: {
    totalIncome: number;
    totalExpenses: number;
    net: number;
    txCount: number;
  };
  /**
   * Totals for the preceding period of equal length (for vs-previous deltas).
   * Null when the request doesn't include a previous range (e.g. All Time) or
   * when that period predates the statistics reset.
   * categoryTotals keys are categoryId, or "none" for uncategorized.
   */
  previous: {
    totalIncome: number;
    totalExpenses: number;
    net: number;
    categoryTotals: Record<string, number>;
  } | null;
  /** Active statistics reset date, or null when none is set. */
  statsCutoff: string | null;
  /** True when `previous` was withheld because it predates the reset. */
  previousPredatesReset: boolean;
  topMerchants: {
    description: string;
    total: number;
    count: number;
  }[];
}

/** Flow graph of income sources → accounts → spending, plus transfers. */
export interface MoneyFlowData {
  nodes: {
    id: string;
    name: string;
    kind: "income" | "account" | "category";
    color: string;
  }[];
  links: { source: string; target: string; value: number }[];
}

export interface ReimbursementDetail {
  id: string;
  date: string;
  description: string;
  amount: number;
}

export interface HistoryData {
  categoryId: string;
  categoryName: string;
  categoryColor: string;
  currentBudgetAmount: number;
  months: {
    month: string;
    label: string;
    spent: number;
    transactionCount: number;
    percentage: number;
    status: "ok" | "warning" | "exceeded";
    isCurrent: boolean;
  }[];
}

export interface ImportBatch {
  id: string;
  accountName: string;
  fileName: string;
  /** "bank_sync" for a batch a bank sync wrote, "csv" for an upload. */
  source: "csv" | "bank_sync";
  transactionCount: number;
  importedAt: string;
}

export interface AuditLogEntry {
  id: string;
  userId: string | null;
  displayName: string | null;
  category: "auth" | "data" | "admin";
  action: string;
  targetId: string | null;
  targetType: string | null;
  details: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
}

export interface AuditLogFilters {
  page?: number;
  limit?: number;
  userId?: string;
  category?: string;
  action?: string;
  dateFrom?: string;
  dateTo?: string;
}

export interface AuditLogResponse {
  data: AuditLogEntry[];
  pagination: Pagination;
}

/** Where one cash account is heading (GET /api/accounts/balance-forecast). */
export interface AccountBalanceForecast {
  id: string;
  type: string;
  currency: string;
  /** One per day; the first is today's actual balance. `margin` either side of
   *  `value` held 80% of the time when past months were forecast the same way;
   *  0 while there is too little history to say. */
  points: { date: string; value: number; margin: number }[];
  /** The lowest day ahead, today excluded. */
  lowest: { date: string; value: number; margin: number } | null;
  /** Estimated everyday spending per week, positive; null = too little history. */
  weeklySpend: number | null;
  /** False when nothing is known to come in, so the line can only fall. */
  hasIncoming: boolean;
  /** Whole months the spending was learned from; 0 = too few, a flat estimate. */
  learnedMonths: number;
  /** Coming months that usually cost more (or less) than a normal one. */
  notable: { month: string; extra: number; category: string | null }[];
}
