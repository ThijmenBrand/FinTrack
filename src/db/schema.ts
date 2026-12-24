import { sqliteTable, text, integer, real, uniqueIndex, index, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { relations, sql } from "drizzle-orm";
export {
  user,
  session,
  account,
  verification,
  passkey,
  rateLimit,
  twoFactor,
  userRelations,
  sessionRelations,
  accountRelations,
  passkeyRelations,
  twoFactorRelations,
} from "./auth-schema";
import { user, session, account, passkey } from "./auth-schema";

// ─── Budget Plans ────────────────────────────────────────────────────────────
// A named budget: owns a set of accounts (accounts.budgetId, exclusive) and a
// set of per-category allocations (budgets.budgetId). Exactly one plan per
// user is the "main" budget shown on the dashboard — enforced by a partial
// unique index.
export const budgetPlans = sqliteTable("budget_plans", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  isMain: integer("is_main", { mode: "boolean" }).notNull().default(false),
  // "monthly" — every month stands alone, the classic behaviour.
  // "yearly" — the plan's allocations form one annual envelope per category:
  // each month gets amount/12 plus whatever the earlier months left over
  // (or owe). Derived on read — see budget-ledger-db.ts.
  period: text("period", { enum: ["monthly", "yearly"] }).notNull().default("monthly"),
  // First financial month the yearly envelope covers, as `YYYY-MM-DD` (the FM
  // start). Switching a plan to yearly mid-year starts fresh here rather than
  // backfilling carry-over the user never saw. Null while the plan is monthly.
  periodStartedAt: text("period_started_at"),
  // Cost-split key for a plan whose accounts are shared: the percentage of
  // this budget the OWNER carries. Purely a display lens — allocations and
  // spend are stored whole. Inert (and never shown) while the plan is not
  // shared.
  ownerSharePercent: integer("owner_share_percent").notNull().default(50),
  // The rest of the key, per person: JSON `{"<email>": percent}` keyed by the
  // invite address on account_members. Owner + members add up to 100; anyone
  // without an entry falls back to an even slice of what the owner leaves
  // (which is exactly the old two-party behaviour).
  // ponytail: JSON blob, not a join table — nothing queries it by member.
  sharePercents: text("share_percents"),
  // Which unit the key above is read in. "percent" is the columns just above;
  // "amount" is the two below — one household splits a budget by proportion,
  // another by "you pay the rent, I pay the rest", and neither can be
  // expressed as the other: a fixed amount that stayed a percentage would
  // move the moment the budget did.
  splitMode: text("split_mode", { enum: ["percent", "amount"] })
    .notNull()
    .default("percent"),
  // Euros per period the OWNER carries, in amount mode. NULL means they carry
  // whatever the fixed amounts leave — the remainder is split evenly between
  // everyone left NULL, which for the usual pair is exactly "A pays 600, B
  // pays the rest", and for nobody-set is an even split.
  ownerShareAmount: real("owner_share_amount"),
  // The rest of the key in amount mode: JSON `{"<email>": euros | null}`,
  // keyed like share_percents. Same NULL rule as the owner's column.
  shareAmounts: text("share_amounts"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_budget_plans_user").on(table.userId),
  uniqueIndex("idx_budget_plans_user_main")
    .on(table.userId)
    .where(sql`is_main = 1`),
]);

// ─── Bank Accounts ──────────────────────────────────────────────────────────
// Represents a bank account (checking, savings, joint, etc.)
export const accounts = sqliteTable("accounts", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // "investment" is the one type whose balance is NOT the ledger. Every other
  // type's balance is initialBalance + SUM(transactions) — exact, and every
  // euro traceable to a bank row. An investment account holds no transactions
  // of its own; its worth is `currentValue`, a figure you type in, true only
  // as of `valuedAt`. See @/lib/account-kinds for which aggregates may read
  // which, and why the two must never be added together outside net worth.
  type: text("type", {
    enum: ["checking", "savings", "joint", "credit", "other", "investment"],
  }).notNull(),
  bankName: text("bank_name"),
  /** Stable bank slug from BANKS in @/lib/banks; drives import behaviour. */
  bank: text("bank"),
  iban: text("iban"),
  currency: text("currency").notNull().default("EUR"),
  initialBalance: real("initial_balance").notNull().default(0),
  // Valuation accounts only (type "investment"): the NEWEST row in
  // `assetValuations` for this account, materialized here so the many reads
  // that only want today's figure (balances, totals, the accounts list) don't
  // each have to go find it. Derived, never authored: every write goes
  // through @/lib/valuations, which rewrites this pair from the history.
  // Null until first valued — which is not the same as zero, and is rendered
  // as "no value yet" rather than as €0.
  currentValue: real("current_value"),
  // ISO date the `currentValue` above was true on. A value with no date would
  // be a number that silently claims to be live, which is the one way this
  // can lie; every surface that shows the value shows this next to it.
  valuedAt: text("valued_at"),
  // Whether money moved between this account and another registered account is
  // still your own money. On (the default) for the accounts you alone own: a
  // move is an internal transfer, budgeted on no side. Off for an account whose
  // money is shared with someone else — a joint household account — where a
  // contribution really is an expense on your side and an income on its side.
  // Either account having it off is enough to keep the two legs apart.
  internalTransfers: integer("internal_transfers", { mode: "boolean" })
    .notNull()
    .default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  // The budget plan this account's spending counts toward. Exclusive: an
  // account belongs to at most one plan. Null = not in any budget.
  budgetId: text("budget_id").references(() => budgetPlans.id, { onDelete: "set null" }),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_accounts_user").on(table.userId),
]);

// ─── Transactions ────────────────────────────────────────────────────────────
// Individual financial transactions imported from CSV or entered manually
export const transactions = sqliteTable("transactions", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  date: text("date").notNull(), // ISO date string
  // Counterparty / payee from the CSV "name" column. Null for legacy rows
  // imported before name and description were stored separately.
  name: text("name"),
  description: text("description").notNull(),
  amount: real("amount").notNull(), // Positive = income, Negative = expense
  balance: real("balance"), // Running balance if provided by bank
  // The other side's IBAN, as the bank exported it (normalized: no spaces,
  // upper case). Null when the export has no such column (Revolut) or the row
  // was entered by hand. Transfer detection uses it to prove a pair really is
  // the same money — amount and date alone cannot tell a transfer apart from a
  // friend paying you back.
  counterpartyIban: text("counterparty_iban"),
  categoryId: text("category_id").references(() => categories.id),
  // Name of the category this transaction had when that category was deleted.
  // Keeps the history readable as plain text once the FK is gone; ignored while
  // categoryId is set.
  categoryLabel: text("category_label"),
  // Tracks how categoryId was set so "Recalculate All" can wipe rule-applied
  // categories without destroying manual user assignments. Null when no category.
  categorySource: text("category_source", { enum: ["manual", "rule"] }),
  // Optional refinement of categoryId: the budget sub-line this row falls
  // under (Transport → Fuel). Always a line inside the allocation for
  // `categoryId`, so the category stays the thing every aggregate groups by —
  // nothing sums on this column.
  //
  // No onDelete, for the same reason parentTransactionId has none: hosted
  // libsql may not enforce it. A sub-line deleted from the budget leaves an id
  // here that resolves to no name, and the row reads as its main category
  // alone.
  // ponytail: no subLineLabel twin of categoryLabel — a planning label is not
  // history worth preserving past the plan. Add one if that ever bites.
  subLineId: text("sub_line_id").references(() => budgetSubLines.id),
  // Optional refinement of categoryId inside the row's pot: a category that
  // exists only in that pot (Costa Rica → Transport › Flight). Valid only
  // while the row is in that pot AND has the pot category's parent as its
  // category — every read checks both, so a row that leaves the pot or moves
  // to another category simply stops showing it. No onDelete, as above: the
  // delete paths clear it in code.
  potCategoryId: text("pot_category_id").references(() => potCategories.id),
  type: text("type", {
    enum: ["income", "expense", "internal_transfer", "reimbursement"],
  }).notNull(),
  // Link to the matching transaction in another account (for internal transfers)
  linkedTransactionId: text("linked_transaction_id"),
  // Set when the user pressed "Not a transfer" on this row. detectTransfers
  // runs on every import commit, so without this the next CSV would re-pair
  // the two legs and wipe the categories the user set on both.
  // ponytail: per row, not per pair — the pair link is gone by then. Means the
  // row is out of detection for good; add an un-dismiss if that ever bites.
  transferDismissed: integer("transfer_dismissed", { mode: "boolean" })
    .notNull()
    .default(false),
  // Link to the expense this transaction reimburses (for split bills)
  reimbursesTransactionId: text("reimburses_transaction_id"),
  notes: text("notes"),
  // Actor attribution for shared accounts. Null = the account owner (all rows
  // predating sharing). transactions.userId always stays the account owner's
  // id so every existing per-user query keeps working.
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  modifiedBy: text("modified_by").references(() => user.id, { onDelete: "set null" }),
  isManual: integer("is_manual", { mode: "boolean" }).notNull().default(false),
  // Written into the TARGET account by a transfer import: money the other
  // bank reported, with no CSV row and no running balance of its own.
  //
  // Explicit rather than inferred. The shape it used to be recognised by
  // (manual + no import batch + linked) is exactly the shape a hand-entered
  // row takes once `detectTransfers` pairs it, and the two are treated very
  // differently — a mirror is overwritten by the real bank row on import and
  // deleted when the account stops holding your own money.
  isMirror: integer("is_mirror", { mode: "boolean" }).notNull().default(false),
  importBatchId: text("import_batch_id"), // Track which CSV upload this came from
  groupId: text("group_id"),
  // Split transactions: a child slice references its parent wrapper row. The
  // parent keeps the real bank amount/balance; children divide it across
  // categories and must sum exactly to the parent amount.
  //
  // Migration 0020 DOES declare `ON DELETE cascade` on this column, but never
  // rely on it: hosted libsql doesn't guarantee `foreign_keys=ON`, so the
  // cascade may simply not fire. Children are removed explicitly by the code
  // that deletes a parent (DELETE /api/transactions, and applySplit when
  // re-splitting); the constraint is a backstop, not the mechanism. No
  // onDelete is mirrored here so nobody reads this as the guarantee it isn't.
  parentTransactionId: text("parent_transaction_id").references(
    (): AnySQLiteColumn => transactions.id,
  ),
  // True while the row has split children. Denormalized so the many aggregate
  // queries can exclude wrappers without an EXISTS per row; kept in sync by
  // the split API (src/lib/transaction-split.ts).
  isSplitParent: integer("is_split_parent", { mode: "boolean" })
    .notNull()
    .default(false),
  // Link to the recurring plan this transaction fulfills. When set, the
  // transaction is excluded from `spentThisMonth` because the plan's monthly
  // amount is already counted via `totalFixedCosts` — keeping both would
  // double-count.
  recurringTransactionId: text("recurring_transaction_id"),
  // The plan the user unlinked this row from by hand. Automatic matching (the
  // backfill, imports, the detail page's look-alikes) never offers the row to
  // that plan again; linking it by hand clears this. No FK: an id left behind
  // by a deleted plan matches nothing.
  recurringExcludedPlanId: text("recurring_excluded_plan_id"),
  // The bank's own id for this payment, set only by bank sync (PSD2
  // entry_reference, or a content hash when the bank sends none). Unique per
  // account, so a re-delivered or re-fetched row can never be inserted twice;
  // CSV and hand-entered rows leave it null.
  externalId: text("external_id"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_transactions_user_date").on(table.userId, table.date),
  index("idx_transactions_account").on(table.accountId),
  index("idx_transactions_user_category_type_date").on(table.userId, table.categoryId, table.type, table.date),
  index("idx_transactions_user_group").on(table.userId, table.groupId),
  index("idx_transactions_recurring").on(table.recurringTransactionId),
  index("idx_transactions_parent").on(table.parentTransactionId),
  uniqueIndex("idx_transactions_account_external")
    .on(table.accountId, table.externalId)
    .where(sql`external_id IS NOT NULL`),
]);

// ─── Asset valuations ────────────────────────────────────────────────────────
// What an investment account was worth on a given day. One row per account per
// date, newest wins. This is the whole history behind `accounts.currentValue` /
// `accounts.valuedAt`, which are kept as a materialized "latest" so the many
// places that only need today's figure don't each have to find it.
//
// Deliberately an append-and-correct log rather than a single mutable number:
// the gap between what a portfolio is worth and what was put into it is only
// readable over time, and overwriting one field would throw away the only
// record of how the two drifted apart.
export const assetValuations = sqliteTable("asset_valuations", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  // The ACCOUNT OWNER's id, matching transactions.userId — a shared account's
  // rows all live in the owner's space, so every existing per-user query and
  // the sharing guards keep working unchanged.
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  // ISO date (YYYY-MM-DD). Day granularity on purpose: a brokerage figure is
  // read off a statement, not a tick, and two numbers for one day would make
  // the series ambiguous for no gain.
  date: text("date").notNull(),
  value: real("value").notNull(),
  // Where the figure came from. "manual" is someone typing what the broker
  // said; "import" a statement; "price" a future automatic refresh from
  // quantity x market price. Stored from day one so adding a price feed later
  // is an addition rather than a migration.
  source: text("source", { enum: ["manual", "import", "price"] })
    .notNull()
    .default("manual"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  // One value per account per day. A second entry for the same date is a
  // correction, so it replaces rather than accumulates.
  uniqueIndex("idx_asset_valuations_account_date").on(table.accountId, table.date),
  index("idx_asset_valuations_user_date").on(table.userId, table.date),
]);

// ─── Instruments ─────────────────────────────────────────────────────────────
// A thing that can be held: an ETF, a share, a bond, a lump of gold.
//
// Per user rather than global. Two households holding the same ETF get a row
// each, which duplicates a little reference data and in exchange keeps every
// query in this file scoped by user_id like the rest of the app — no shared
// table to guard differently, and nobody's holdings can leak through a name
// collision.
export const instruments = sqliteTable("instruments", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // Both optional: a European investor identifies a fund by ISIN, an American
  // by ticker, and someone tracking a gold bar by neither.
  isin: text("isin"),
  symbol: text("symbol"),
  currency: text("currency").notNull().default("EUR"),
  // One level, not Ghostfolio's two. A household portfolio is a handful of
  // funds, and the only thing the split has to answer is "how spread out am
  // I" — which this resolves at the granularity people actually think in.
  assetClass: text("asset_class", {
    enum: ["equity", "bond", "cash", "commodity", "real_estate", "crypto", "other"],
  })
    .notNull()
    .default("equity"),
  // Where prices come from. "manual" is a figure someone typed; "eodhd" means
  // the instrument is linked to a provider listing (see `symbol`) and the
  // nightly job keeps it priced. Widening this enum needs no migration — the
  // column is plain TEXT with no CHECK, exactly as Ghostfolio's dataSource is.
  dataSource: text("data_source", { enum: ["manual", "eodhd"] })
    .notNull()
    .default("manual"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_instruments_user").on(table.userId),
]);

// ─── Trades ──────────────────────────────────────────────────────────────────
// What you did, which is the only durable record. Positions are DERIVED from
// these rows and never stored: a stored quantity is a second source of truth
// that drifts the first time a trade is corrected.
export const trades = sqliteTable("trades", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  instrumentId: text("instrument_id")
    .notNull()
    .references(() => instruments.id, { onDelete: "cascade" }),
  date: text("date").notNull(),
  // Four, not Ghostfolio's six. "interest" and "liability" have no meaning in
  // a household brokerage account that this app does not already cover.
  type: text("type", { enum: ["buy", "sell", "dividend", "fee"] }).notNull(),
  // Zero for a fee; for a dividend it is the number of units it was paid on,
  // which may be left at zero when only the total matters.
  quantity: real("quantity").notNull().default(0),
  // Per unit for a buy or sell; the total for a dividend; zero for a fee.
  unitPrice: real("unit_price").notNull().default(0),
  // Charged on top, always a cost. Part of what a position cost you.
  fee: real("fee").notNull().default(0),
  notes: text("notes"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_trades_account_date").on(table.accountId, table.date),
  index("idx_trades_instrument_date").on(table.instrumentId, table.date),
  index("idx_trades_user_date").on(table.userId, table.date),
]);

// ─── Instrument prices ───────────────────────────────────────────────────────
// What one unit was worth on a day. Same shape as Ghostfolio's MarketData: one
// row per instrument per date, a single close, no OHLC — a household tracker
// has no use for intraday, and offering it would invite checking.
export const instrumentPrices = sqliteTable("instrument_prices", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  instrumentId: text("instrument_id")
    .notNull()
    .references(() => instruments.id, { onDelete: "cascade" }),
  date: text("date").notNull(),
  price: real("price").notNull(),
  source: text("source", { enum: ["manual", "provider"] })
    .notNull()
    .default("manual"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  uniqueIndex("idx_instrument_prices_instrument_date").on(
    table.instrumentId,
    table.date,
  ),
  index("idx_instrument_prices_user").on(table.userId),
]);

// ─── Categories ──────────────────────────────────────────────────────────────
// User-defined spending categories (unique per user)
export const categories = sqliteTable("categories", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  icon: text("icon"), // Lucide icon name
  color: text("color"), // Hex color for charts
  // Which side of the budget this category belongs to. "transfer" is neither:
  // internal movement between own accounts, budgeted on no side at all.
  kind: text("kind", { enum: ["income", "expense", "transfer"] })
    .notNull()
    .default("expense"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  uniqueIndex("idx_categories_name_user").on(table.name, table.userId),
]);

// ─── Category Rules ──────────────────────────────────────────────────────────
// Auto-categorization rules (e.g., "Starbucks" -> "Coffee")
export const categoryRules = sqliteTable("category_rules", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  pattern: text("pattern").notNull(), // Text pattern to match in description
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "cascade" }),
  matchType: text("match_type", {
    enum: ["contains", "exact", "starts_with"],
  })
    .notNull()
    .default("contains"),
  // Which text the pattern is matched against: the transaction name (title),
  // the description, or both joined as "name — description" (legacy default).
  matchField: text("match_field", {
    enum: ["both", "name", "description"],
  })
    .notNull()
    .default("both"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

// ─── Budgets ─────────────────────────────────────────────────────────────────
// Budget limits per category with configurable time periods.
// `status` distinguishes user-applied budgets ("active") from system-generated
// proposals waiting for user approval ("suggested"). `source` records whether
// a budget was set manually or generated from historical spending.
export const budgets = sqliteTable("budgets", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  // The plan this allocation belongs to. Null for a user who has no plan
  // (none is created at signup, and the last one can be deleted); the 0009
  // backfill attached every row that existed then to its user's Main plan.
  budgetId: text("budget_id").references(() => budgetPlans.id, { onDelete: "cascade" }),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "cascade" }),
  amount: real("amount").notNull(),
  period: text("period", {
    enum: ["daily", "weekly", "monthly", "yearly"],
  }).notNull(),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  status: text("status", { enum: ["active", "suggested"] }).notNull().default("active"),
  source: text("source", { enum: ["manual", "auto"] }).notNull().default("manual"),
  generatedAt: text("generated_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_budgets_user_active").on(table.userId, table.isActive),
  index("idx_budgets_user_status").on(table.userId, table.status),
  index("idx_budgets_plan").on(table.budgetId),
]);

// ─── Budget Sub-Lines ────────────────────────────────────────────────────────
// Planning-only subdivisions of a budget allocation (e.g. Transport → Gas,
// Train). Pure labels: no spend tracking, no icon/color. They hang off a
// `budgets` row, so each plan slices a category its own way. Nesting is capped
// at 3 levels in the API.
export const budgetSubLines = sqliteTable("budget_sub_lines", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  allocationId: text("allocation_id")
    .notNull()
    .references(() => budgets.id, { onDelete: "cascade" }),
  // null = directly under the allocation
  parentId: text("parent_id").references((): AnySQLiteColumn => budgetSubLines.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // Stored monthly, like budgets.amount
  amount: real("amount").notNull(),
  // Links this sub-line to a recurring plan; the line IS that plan, expressed monthly.
  recurringTransactionId: text("recurring_transaction_id").references((): AnySQLiteColumn => recurringTransactions.id, { onDelete: "set null" }),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_budget_sub_lines_allocation").on(table.allocationId),
  index("idx_budget_sub_lines_recurring").on(table.recurringTransactionId),
]);

// ─── Budget Month Targets ────────────────────────────────────────────────────
// The one thing about a yearly envelope that cannot be recomputed: what a
// category's monthly target *was* at the time a financial month closed.
//
// Everything else the yearly view shows — spend, carry-over in and out, the
// month's allowance — is a pure function of the transactions and the live
// allocations, so it is derived on read (see budget-ledger-db.ts) rather than
// materialised here. Only closed months get a row, and a row is written once
// and never updated: raising an allocation in July must not retroactively
// rewrite what January was allowed to spend.
export const budgetMonthTargets = sqliteTable("budget_month_targets", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  budgetId: text("budget_id")
    .notNull()
    .references(() => budgetPlans.id, { onDelete: "cascade" }),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "cascade" }),
  // Financial year: the calendar year the year's first financial month starts
  // in. With financialMonthStartDay = 1 this is just the calendar year.
  year: integer("year").notNull(),
  // 0–11, the month's position inside that financial year.
  monthIndex: integer("month_index").notNull(),
  target: real("target").notNull(),
  frozenAt: text("frozen_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  uniqueIndex("idx_budget_month_targets_slot").on(
    table.budgetId,
    table.categoryId,
    table.year,
    table.monthIndex,
  ),
  index("idx_budget_month_targets_lookup").on(table.userId, table.budgetId, table.year),
]);

// ─── User Preferences ────────────────────────────────────────────────────────
// Per-user automation and feature preferences. Currently used for auto-budget.
export const userPreferences = sqliteTable("user_preferences", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" })
    .unique(),
  autoBudgetEnabled: integer("auto_budget_enabled", { mode: "boolean" }).notNull().default(true),
  autoBudgetIntervalMonths: integer("auto_budget_interval_months").notNull().default(1),
  autoBudgetLookbackMonths: integer("auto_budget_lookback_months").notNull().default(3),
  lastAutoBudgetCheckAt: text("last_auto_budget_check_at"),
  // 1 = calendar month; 2-28 shifts the "financial month" boundary (e.g. 8 = 8th to 7th).
  financialMonthStartDay: integer("financial_month_start_day").notNull().default(1),
  // Account selected by default in the Insights account filter. Null = "All accounts".
  defaultAccountId: text("default_account_id").references(() => accounts.id, { onDelete: "set null" }),
  // When on, internal transfers are hidden from the transactions list by default.
  hideInternalTransfers: integer("hide_internal_transfers", { mode: "boolean" }).notNull().default(false),
  // When on, per-budget views count internal transfers whose counterpart
  // account lives in a different budget plan as expense/income (envelope-style).
  countCrossBudgetTransfers: integer("count_cross_budget_transfers", { mode: "boolean" }).notNull().default(false),
  // UI language. One of the codes in LOCALES (src/lib/i18n) — "en" | "nl".
  locale: text("locale").notNull().default("en"),
  // Simple mode: dashboard, budgets and insights hide advanced features
  // (budget plans, suggestions, deep-dive charts) behind this one switch.
  simpleMode: integer("simple_mode", { mode: "boolean" }).notNull().default(false),
  // Which budget plan drives the dashboard. May point at a plan shared with
  // this user (via account_members), so it can't be a flag on the plan row —
  // the is_main unique index belongs to the plan's owner. Null = own main plan.
  mainBudgetPlanId: text("main_budget_plan_id").references(() => budgetPlans.id, { onDelete: "set null" }),
  // "All budgets": the explicit cross-budget scope, which no plan id can
  // express — main_budget_plan_id's null already means "fall back to my own
  // is_main plan", so it can't double as "no budget at all". When true it
  // wins over main_budget_plan_id.
  budgetScopeAll: integer("budget_scope_all", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

// ─── Statistics Resets ───────────────────────────────────────────────────────
// A dated line in the sand: backward-looking maths (budget averages, auto-budget
// suggestions, vs-previous comparisons) ignores everything before the newest
// reset. Transactions and the charts that plot them are untouched — the past
// stays visible, it just stops feeding the averages.
export const statResets = sqliteTable("stat_resets", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  // ISO YYYY-MM-DD. Averages count from this date, inclusive.
  date: text("date").notNull(),
  // Optional user note, e.g. "moved house".
  note: text("note"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_stat_resets_user_date").on(table.userId, table.date),
]);

// ─── Recurring Transactions ──────────────────────────────────────────────────
// Expected recurring incomes and expenses
export const recurringTransactions = sqliteTable("recurring_transactions", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  description: text("description").notNull(),
  amount: real("amount").notNull(),
  type: text("type", { enum: ["income", "expense"] }).notNull(),
  categoryId: text("category_id").references(() => categories.id),
  // Recurrence configuration
  frequency: text("frequency", {
    enum: ["weekly", "biweekly", "monthly", "yearly"],
  }).notNull(),
  dayOfWeek: integer("day_of_week"), // 0=Sun, 1=Mon, ... 6=Sat (for weekly)
  dayOfMonth: integer("day_of_month"), // 1-31 (for monthly)
  monthOfYear: integer("month_of_year"), // 1-12 (for yearly)
  startDate: text("start_date").notNull(),
  endDate: text("end_date"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  // The auto-link rule: a transaction whose `matchField` text contains this
  // pattern (case-insensitive) belongs to this plan, whatever its amount — a
  // price change is still the same subscription. Learned from the first
  // transaction linked by hand (see src/lib/recurring-match.ts), editable on
  // the plan's detail page. Null until then; the plan still auto-links by
  // description + amount the way it always did.
  matchPattern: text("match_pattern"),
  matchField: text("match_field", {
    enum: ["both", "name", "description"],
  })
    .notNull()
    .default("name"),
  // An optional second condition, ANDed with the first: the transaction's
  // description must also contain this. Tells apart two plans paid to the same
  // payee ("J. de Vries" for iCloud and for Spotify) by what the memo says.
  // Only set by hand; meaningless without `matchPattern`.
  matchDescriptionPattern: text("match_description_pattern"),
  // The company's logo, re-encoded and kept in the private file store
  // (`logos/<id>-<random>.webp`, see src/lib/merchant-logo.ts) and served by
  // /api/recurring/[id]/logo. `logoSource` is the domain or image link it came
  // from. `logoCheckedAt` is when the automatic name lookup last ran, so a plan
  // it found nothing for (or whose logo was removed) isn't looked up again on
  // every list read; null = not tried yet.
  logoKey: text("logo_key"),
  logoSource: text("logo_source"),
  logoCheckedAt: text("logo_checked_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

// ─── Import Batches ──────────────────────────────────────────────────────────
// Track CSV imports for audit trail
export const importBatches = sqliteTable("import_batches", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  // The CSV file name, or a label like "Bank sync · ING" for a sync run.
  fileName: text("file_name").notNull(),
  source: text("source", { enum: ["csv", "bank_sync"] }).notNull().default("csv"),
  transactionCount: integer("transaction_count").notNull(),
  importedAt: text("imported_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

// ─── Transaction Groups (Pots) ──────────────────────────────────────────────
// Named groups of transactions (e.g. "Weekend trip") with a category.
// The pot's net amount counts in summaries instead of individual transactions.
// When targetAmount + targetDate are set, the pot is a "spike": a planned
// irregular event that surfaces on the dashboard and forecast.
export const transactionGroups = sqliteTable("transaction_groups", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  categoryId: text("category_id").references(() => categories.id),
  targetAmount: real("target_amount"),
  targetDate: text("target_date"),
  fundedAmount: real("funded_amount").notNull().default(0),
  // Set when the user archives the pot to hide it from the active list; null = active.
  archivedAt: text("archived_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

// ─── Pot Budget Lines ───────────────────────────────────────────────────────
// A pot's spending plan (e.g. Vacation → Flights, Hotel, Food). Top-level
// lines sum to the pot's targetAmount, which doubles as the budget total; a
// line may have one level of sub-lines, and then its amount is their sum.
// Cascades are declared but not relied on (hosted libsql doesn't guarantee
// `foreign_keys=ON`): pot, category and user deletes clean these up in code.
export const potBudgetLines = sqliteTable("pot_budget_lines", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  potId: text("pot_id")
    .notNull()
    .references(() => transactionGroups.id, { onDelete: "cascade" }),
  // null = top-level line
  parentId: text("parent_id").references((): AnySQLiteColumn => potBudgetLines.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  amount: real("amount").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_pot_budget_lines_pot").on(table.userId, table.potId),
]);

// Which categories a pot budget line collects. A pot transaction counts toward
// the line holding its own category; the unique index keeps that unambiguous
// (one line per category within a pot). potId is denormalised for that index.
export const potBudgetLineCategories = sqliteTable("pot_budget_line_categories", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  potId: text("pot_id")
    .notNull()
    .references(() => transactionGroups.id, { onDelete: "cascade" }),
  lineId: text("line_id")
    .notNull()
    .references(() => potBudgetLines.id, { onDelete: "cascade" }),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "cascade" }),
}, (table) => [
  uniqueIndex("idx_pot_budget_line_categories_pot_category").on(table.potId, table.categoryId),
  index("idx_pot_budget_line_categories_line").on(table.lineId),
  index("idx_pot_budget_line_categories_category").on(table.userId, table.categoryId),
]);

// ─── Pot Categories ─────────────────────────────────────────────────────────
// Categories that exist inside one pot only, each a child of one of the
// user's own categories (Costa Rica → Transport › Flight). A pot transaction
// in Transport can be narrowed to Flight; nothing outside the pot ever sees
// it, so the global category list stays clean. The row's own category stays
// Transport — every monthly budget and insight keeps counting it there.
export const potCategories = sqliteTable("pot_categories", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  potId: text("pot_id")
    .notNull()
    .references(() => transactionGroups.id, { onDelete: "cascade" }),
  parentCategoryId: text("parent_category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  uniqueIndex("idx_pot_categories_pot_parent_name").on(table.potId, table.parentCategoryId, table.name),
  index("idx_pot_categories_user_pot").on(table.userId, table.potId),
]);

// Which budget line collects a pot category — the pot-scoped twin of
// pot_budget_line_categories, one line per pot category.
export const potBudgetLinePotCategories = sqliteTable("pot_budget_line_pot_categories", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  potId: text("pot_id")
    .notNull()
    .references(() => transactionGroups.id, { onDelete: "cascade" }),
  lineId: text("line_id")
    .notNull()
    .references(() => potBudgetLines.id, { onDelete: "cascade" }),
  potCategoryId: text("pot_category_id")
    .notNull()
    .references(() => potCategories.id, { onDelete: "cascade" }),
}, (table) => [
  uniqueIndex("idx_pot_budget_line_pot_categories_category").on(table.potCategoryId),
  index("idx_pot_budget_line_pot_categories_pot").on(table.userId, table.potId),
]);

// ─── Reimbursement Links ────────────────────────────────────────────────────
// Junction table: links reimbursement transactions to the expenses they reimburse (many-to-many)
export const reimbursementLinks = sqliteTable("reimbursement_links", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  reimbursementId: text("reimbursement_id")
    .notNull()
    .references(() => transactions.id, { onDelete: "cascade" }),
  expenseId: text("expense_id")
    .notNull()
    .references(() => transactions.id, { onDelete: "cascade" }),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_reimbursement_expense").on(table.expenseId),
]);

// ─── Transaction Attachments ────────────────────────────────────────────────
// Receipts, invoices and the like. The bytes live in the private file
// store (src/lib/file-store.ts) under `attachments/`; this row holds the pathname plus what the UI
// needs to render a tile without fetching the file.
export const transactionAttachments = sqliteTable("transaction_attachments", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  // The ACCOUNT OWNER's user id, exactly like transactions.user_id — sharing
  // widens who may read a row, never who owns it. Present so the tenant guard
  // in src/db/index.ts has something to check every query against.
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  // Null while a CSV import is still in review: the transaction it belongs to
  // does not exist yet, so the commit claims the row by id afterwards. A row
  // that is never claimed is garbage the next upload collects (see
  // POST /api/attachments).
  //
  // As with parentTransactionId, the `ON DELETE cascade` the migration
  // declares is a backstop, not the mechanism: hosted libsql doesn't guarantee
  // `foreign_keys=ON`, and the blob has to be deleted by code anyway, so
  // DELETE /api/transactions removes these rows explicitly.
  transactionId: text("transaction_id").references(() => transactions.id, {
    onDelete: "cascade",
  }),
  /** Key inside the blob store, e.g. `attachments/<uuid>.webp`. */
  pathname: text("pathname").notNull(),
  /** The name from the user's disk, for display and download only. */
  fileName: text("file_name").notNull(),
  contentType: text("content_type").notNull(),
  size: integer("size").notNull(),
  uploadedBy: text("uploaded_by").references(() => user.id, { onDelete: "set null" }),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_attachments_transaction").on(table.transactionId),
  index("idx_attachments_user_unclaimed").on(table.userId, table.transactionId),
]);

// ─── Tags ───────────────────────────────────────────────────────────────────
// Free-form labels a transaction can carry any number of, alongside its one
// category. A category answers "which budget line"; a tag answers anything
// else the user wants to slice on later — "holiday 2026", "deductible",
// "shared with Anna" — without disturbing a single budget figure. Nothing
// sums on a tag; it exists to be filtered by.
//
// Owned like categories: the row lives in the ACCOUNT OWNER's space, so a
// shared account's rows all draw from one tag vocabulary and a member's own
// tag ids are refused on them (see POST /api/transactions/[id]/tags).
export const tags = sqliteTable("tags", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  // One "Holiday" per user: the picker creates on the fly from typed text, so
  // without this every near-miss spelling would become its own tag.
  uniqueIndex("idx_tags_user_name").on(table.userId, table.name),
]);

// Junction: which tags a transaction carries. `userId` is the row owner's,
// matching transactions.user_id, so the tenant guard has a column to check.
//
// As everywhere else in this schema, the migration's `ON DELETE cascade` is a
// backstop rather than the mechanism — hosted libsql doesn't guarantee
// `foreign_keys=ON`. Rows are removed explicitly by the paths that delete a
// transaction or its split children (see clearTransactionTags).
export const transactionTags = sqliteTable("transaction_tags", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  transactionId: text("transaction_id")
    .notNull()
    .references(() => transactions.id, { onDelete: "cascade" }),
  tagId: text("tag_id")
    .notNull()
    .references(() => tags.id, { onDelete: "cascade" }),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  // Tagging the same row twice is a no-op, not a second badge.
  uniqueIndex("idx_transaction_tags_transaction_tag").on(table.transactionId, table.tagId),
  // The filter's direction of travel: tag → the rows carrying it.
  index("idx_transaction_tags_tag").on(table.userId, table.tagId),
]);

// ─── Split Rules ────────────────────────────────────────────────────────────
// Auto-split rules (e.g. "Hypotheek" -> 30% aflossing / 70% rente), matched
// like category rules. Lines live in split_rule_lines; `mode` decides whether
// lines carry percentages (summing to 100) or fixed amounts plus exactly one
// remainder line that absorbs whatever the fixed amounts don't cover.
export const splitRules = sqliteTable("split_rules", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  pattern: text("pattern").notNull(),
  matchType: text("match_type", {
    enum: ["contains", "exact", "starts_with"],
  })
    .notNull()
    .default("contains"),
  matchField: text("match_field", {
    enum: ["both", "name", "description"],
  })
    .notNull()
    .default("both"),
  mode: text("mode", { enum: ["percentage", "fixed"] }).notNull(),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

export const splitRuleLines = sqliteTable("split_rule_lines", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  ruleId: text("rule_id")
    .notNull()
    .references(() => splitRules.id, { onDelete: "cascade" }),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id, { onDelete: "cascade" }),
  // percentage mode: 0–100 share of the transaction amount. Null in fixed mode.
  percentage: real("percentage"),
  // fixed mode: absolute money amount for this line. Null in percentage mode
  // and on the remainder line.
  amount: real("amount"),
  isRemainder: integer("is_remainder", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
}, (table) => [
  index("idx_split_rule_lines_rule").on(table.ruleId),
]);

// ─── Relations ───────────────────────────────────────────────────────────────

export const usersRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  authAccounts: many(account),
  passkeys: many(passkey),
  accounts: many(accounts),
  transactions: many(transactions),
  categories: many(categories),
  budgets: many(budgets),
  recurringTransactions: many(recurringTransactions),
}));

export const accountsRelations = relations(accounts, ({ one, many }) => ({
  user: one(user, { fields: [accounts.userId], references: [user.id] }),
  budgetPlan: one(budgetPlans, {
    fields: [accounts.budgetId],
    references: [budgetPlans.id],
  }),
  transactions: many(transactions),
  recurringTransactions: many(recurringTransactions),
  importBatches: many(importBatches),
  valuations: many(assetValuations),
  trades: many(trades),
}));

export const budgetPlansRelations = relations(budgetPlans, ({ one, many }) => ({
  user: one(user, { fields: [budgetPlans.userId], references: [user.id] }),
  accounts: many(accounts),
  budgets: many(budgets),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  user: one(user, { fields: [transactions.userId], references: [user.id] }),
  account: one(accounts, {
    fields: [transactions.accountId],
    references: [accounts.id],
  }),
  category: one(categories, {
    fields: [transactions.categoryId],
    references: [categories.id],
  }),
  group: one(transactionGroups, {
    fields: [transactions.groupId],
    references: [transactionGroups.id],
  }),
  recurringTransaction: one(recurringTransactions, {
    fields: [transactions.recurringTransactionId],
    references: [recurringTransactions.id],
  }),
}));

export const instrumentsRelations = relations(instruments, ({ one, many }) => ({
  user: one(user, { fields: [instruments.userId], references: [user.id] }),
  trades: many(trades),
  prices: many(instrumentPrices),
}));

export const tradesRelations = relations(trades, ({ one }) => ({
  user: one(user, { fields: [trades.userId], references: [user.id] }),
  account: one(accounts, { fields: [trades.accountId], references: [accounts.id] }),
  instrument: one(instruments, {
    fields: [trades.instrumentId],
    references: [instruments.id],
  }),
}));

export const instrumentPricesRelations = relations(instrumentPrices, ({ one }) => ({
  user: one(user, { fields: [instrumentPrices.userId], references: [user.id] }),
  instrument: one(instruments, {
    fields: [instrumentPrices.instrumentId],
    references: [instruments.id],
  }),
}));

export const assetValuationsRelations = relations(assetValuations, ({ one }) => ({
  user: one(user, { fields: [assetValuations.userId], references: [user.id] }),
  account: one(accounts, {
    fields: [assetValuations.accountId],
    references: [accounts.id],
  }),
}));

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  user: one(user, { fields: [categories.userId], references: [user.id] }),
  transactions: many(transactions),
  rules: many(categoryRules),
  budgets: many(budgets),
}));

export const categoryRulesRelations = relations(categoryRules, ({ one }) => ({
  user: one(user, { fields: [categoryRules.userId], references: [user.id] }),
  category: one(categories, {
    fields: [categoryRules.categoryId],
    references: [categories.id],
  }),
}));

export const budgetsRelations = relations(budgets, ({ one }) => ({
  user: one(user, { fields: [budgets.userId], references: [user.id] }),
  plan: one(budgetPlans, {
    fields: [budgets.budgetId],
    references: [budgetPlans.id],
  }),
  category: one(categories, {
    fields: [budgets.categoryId],
    references: [categories.id],
  }),
}));

export const recurringTransactionsRelations = relations(
  recurringTransactions,
  ({ one, many }) => ({
    user: one(user, { fields: [recurringTransactions.userId], references: [user.id] }),
    account: one(accounts, {
      fields: [recurringTransactions.accountId],
      references: [accounts.id],
    }),
    category: one(categories, {
      fields: [recurringTransactions.categoryId],
      references: [categories.id],
    }),
    transactions: many(transactions),
  })
);

export const importBatchesRelations = relations(importBatches, ({ one }) => ({
  user: one(user, { fields: [importBatches.userId], references: [user.id] }),
  account: one(accounts, {
    fields: [importBatches.accountId],
    references: [accounts.id],
  }),
}));

export const transactionGroupsRelations = relations(
  transactionGroups,
  ({ one, many }) => ({
    user: one(user, { fields: [transactionGroups.userId], references: [user.id] }),
    category: one(categories, {
      fields: [transactionGroups.categoryId],
      references: [categories.id],
    }),
    transactions: many(transactions),
  })
);

// ─── Audit Log ──────────────────────────────────────────────────────────
// Unified audit log for auth events, data mutations, and admin actions
export const auditLog = sqliteTable("audit_log", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id"), // nullable — failed login attempts may not have a resolved userId
  category: text("category").notNull(), // "auth" | "data" | "admin"
  action: text("action").notNull(),
  targetId: text("target_id"),
  targetType: text("target_type"), // e.g. "transaction", "account", "budget", "category", "user"
  details: text("details"), // JSON string with extra context
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_audit_log_user_created").on(table.userId, table.createdAt),
  index("idx_audit_log_category_created").on(table.category, table.createdAt),
  index("idx_audit_log_created").on(table.createdAt),
]);

// ─── App Settings ────────────────────────────────────────────────────────
// Global key-value settings toggled from the backoffice (e.g. signups_enabled)
export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

// ─── Invites ─────────────────────────────────────────────────────────────
// Invite-only onboarding. The recipient's link carries the raw token; only its
// SHA-256 is stored, so a database leak hands out no usable invites.
export const invites = sqliteTable(
  "invites",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    role: text("role").notNull().default("user"),
    displayName: text("display_name"),
    invitedBy: text("invited_by").references(() => user.id, {
      onDelete: "set null",
    }),
    expiresAt: text("expires_at").notNull(),
    acceptedAt: text("accepted_at"),
    acceptedUserId: text("accepted_user_id"),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => [index("idx_invites_email").on(table.email)],
);

// ─── Account Members (shared accounts) ───────────────────────────────────
// One row per invite/membership on a bank account. Pending invite and active
// membership live in the same row: userId is null until the invitee accepts
// (they may not have a FinTrack account yet), and status is derived —
// revokedAt set = revoked, acceptedAt null = pending, else active. Same
// token-hash pattern as `invites`: the emailed link carries the raw token,
// only its SHA-256 is stored.
export const accountMembers = sqliteTable(
  "account_members",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    // The member. Null while the invite is pending.
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    // Invitee address, lowercased. Kept after accept for the members list.
    email: text("email").notNull(),
    role: text("role", { enum: ["viewer", "editor"] }).notNull(),
    tokenHash: text("token_hash").unique(),
    expiresAt: text("expires_at"),
    acceptedAt: text("accepted_at"),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at")
      .notNull()
      .$defaultFn(() => new Date().toISOString()),
  },
  (table) => [
    index("idx_account_members_user").on(table.userId),
    index("idx_account_members_account").on(table.accountId),
    // One live (pending or active) invite per address per account.
    uniqueIndex("idx_account_members_account_email")
      .on(table.accountId, table.email)
      .where(sql`revoked_at IS NULL`),
  ],
);

export const accountMembersRelations = relations(accountMembers, ({ one }) => ({
  account: one(accounts, {
    fields: [accountMembers.accountId],
    references: [accounts.id],
  }),
  member: one(user, {
    fields: [accountMembers.userId],
    references: [user.id],
  }),
}));

// ─── Background jobs ─────────────────────────────────────────────────────
// The work queue between the web app and the bank-sync worker (a separate
// container). The web app only ever INSERTS jobs and reads their results; the
// worker claims, runs and finishes them. A job carries ids only — never a key,
// a bank session or bank data — and its payload is wiped once it finishes.
//
// Lifecycle: queued → running → succeeded | failed | dead | cancelled.
// A failed attempt that may succeed later goes back to queued with a later
// run_at. "failed" is final and expected: the USER has to act (consent
// expired, key rejected) and the connection or credential says so — retrying
// can't help and it isn't a bug. "dead" is the dead-letter queue: retries ran
// out or something unexpected broke, and an admin should look.
export const JOB_TYPES = [
  "bank.generate_credential",
  "bank.verify_credential",
  "bank.list_aspsps",
  "bank.start_auth",
  "bank.complete_auth",
  "bank.sync_link",
  "bank.revoke_session",
  "bank.delete_credential",
  "notifications.evaluate",
  "prices.refresh",
] as const;
export const JOB_STATUSES = ["queued", "running", "succeeded", "failed", "dead", "cancelled"] as const;

export const jobs = sqliteTable("jobs", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  type: text("type", { enum: JOB_TYPES }).notNull(),
  // JSON, ids only. Emptied ("{}") when the job finishes.
  payload: text("payload").notNull().default("{}"),
  // Lower runs first: 0 for a person waiting on the screen, 10 for background.
  priority: integer("priority").notNull().default(10),
  // At most one queued-or-running job per key (partial unique index below):
  // the scheduler can enqueue "sync link X" every tick without piling up.
  dedupeKey: text("dedupe_key"),
  status: text("status", { enum: JOB_STATUSES }).notNull().default("queued"),
  runAt: text("run_at").notNull(),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(5),
  // The lease: which worker holds the job and until when. A worker that dies
  // mid-job lets it lapse, and the reaper hands the job back to the queue.
  lockedBy: text("locked_by"),
  lockedUntil: text("locked_until"),
  // A stable code from the worker's error classes, and a scrubbed, truncated
  // message — never a raw provider response.
  lastErrorCode: text("last_error_code"),
  lastError: text("last_error"),
  // JSON the web app polls for (interactive jobs only).
  result: text("result"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  finishedAt: text("finished_at"),
}, (table) => [
  index("idx_jobs_claim").on(table.status, table.priority, table.runAt),
  index("idx_jobs_user").on(table.userId, table.createdAt),
  uniqueIndex("idx_jobs_dedupe_active")
    .on(table.dedupeKey)
    .where(sql`status IN ('queued', 'running') AND dedupe_key IS NOT NULL`),
]);

// One row per worker process, refreshed every 30 s. The web app reads it to
// tell the user bank sync is down instead of leaving jobs to sit silently.
export const workerHeartbeat = sqliteTable("worker_heartbeat", {
  workerId: text("worker_id").primaryKey(),
  startedAt: text("started_at").notNull(),
  seenAt: text("seen_at").notNull(),
});

// ─── Bank sync (Enable Banking, one application per user) ───────────────
// Each user brings their own Enable Banking application. The worker generates
// the RSA key and its self-signed certificate; the user pastes the certificate
// into Enable Banking and the application id back here. The private key is
// only ever stored encrypted with a key that exists in the worker container
// alone — the web app can read this row but cannot use it.
export const bankCredentials = sqliteTable("bank_credentials", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  // Enable Banking application id (the JWT `kid`). Not secret. Null until the
  // user has created the application and pasted it back.
  appId: text("app_id"),
  // Public: shown to the user to paste into Enable Banking.
  certificatePem: text("certificate_pem").notNull(),
  certificateFingerprint: text("certificate_fingerprint").notNull(),
  certificateNotAfter: text("certificate_not_after").notNull(),
  // AES-256-GCM ciphertext ("v1:…"), bound to this row's id and user.
  privateKeyEnc: text("private_key_enc").notNull(),
  status: text("status", {
    enum: ["pending_app_id", "verifying", "verified", "invalid"],
  }).notNull().default("pending_app_id"),
  lastErrorCode: text("last_error_code"),
  verifiedAt: text("verified_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
});

// One consent at one bank. The Enable Banking session id is encrypted like the
// key (useless without it, but cheap to protect).
export const bankConnections = sqliteTable("bank_connections", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  credentialId: text("credential_id")
    .notNull()
    .references(() => bankCredentials.id, { onDelete: "cascade" }),
  aspspName: text("aspsp_name").notNull(),
  aspspCountry: text("aspsp_country").notNull(),
  sessionIdEnc: text("session_id_enc"),
  // Consent end as the bank granted it (at most ~180 days).
  validUntil: text("valid_until"),
  status: text("status", {
    enum: ["active", "expired", "revoked", "error"],
  }).notNull().default("active"),
  // JSON: the accounts the consent covers ({uid, iban, name, currency}[]),
  // shown on the mapping screen and used to re-bind links on reconnect.
  availableAccounts: text("available_accounts").notNull().default("[]"),
  lastErrorCode: text("last_error_code"),
  // When the expiry warning mail went out, so it goes out once.
  expiryNotifiedAt: text("expiry_notified_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_bank_connections_user").on(table.userId),
]);

// The OAuth `state` of one trip to the bank. Only its SHA-256 is stored (the
// raw value exists in the redirect URL alone), it is single-use, bound to the
// user AND the session that started the trip, and short-lived.
export const bankAuthStates = sqliteTable("bank_auth_states", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  sessionId: text("session_id").notNull(),
  stateHash: text("state_hash").notNull().unique(),
  purpose: text("purpose", { enum: ["connect", "reconnect"] }).notNull(),
  aspspName: text("aspsp_name").notNull(),
  aspspCountry: text("aspsp_country").notNull(),
  // The connection a reconnect renews; for a new connection, the one the
  // callback created (the mapping screen is only open for that one).
  connectionId: text("connection_id"),
  expiresAt: text("expires_at").notNull(),
  // Callback consumed the state (single use).
  usedAt: text("used_at"),
  // Mapping saved: the state can no longer authorise anything.
  completedAt: text("completed_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_bank_auth_states_user").on(table.userId),
]);

// A FinTrack account fed by one bank account of a connection.
export const bankAccountLinks = sqliteTable("bank_account_links", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id")
    .notNull()
    .unique()
    .references(() => accounts.id, { onDelete: "cascade" }),
  connectionId: text("connection_id")
    .notNull()
    .references(() => bankConnections.id, { onDelete: "cascade" }),
  // Enable Banking's account uid within the session. Changes on reconnect;
  // the IBAN is what re-binds it.
  externalUid: text("external_uid").notNull(),
  iban: text("iban"),
  // First day to import. Defaults to the day after the newest row already in
  // the account, so a sync never re-imports CSV history.
  syncFrom: text("sync_from").notNull(),
  // Newest booking date seen; each sync re-reads a few days before it.
  lastBookedDate: text("last_booked_date"),
  lastSyncedAt: text("last_synced_at"),
  // Balance as the bank reports it, for the "does FinTrack agree" check.
  bankBalance: real("bank_balance"),
  bankBalanceAt: text("bank_balance_at"),
  lastErrorCode: text("last_error_code"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_bank_account_links_user").on(table.userId),
  index("idx_bank_account_links_connection").on(table.connectionId),
]);

// ─── Pending (not yet booked) bank entries ───────────────────────────────
// A card payment the bank has authorised but not booked yet — what George
// calls "planned for tomorrow". Deliberately NOT rows in `transactions`:
// pending money is not spent money, and keeping it out of that table is what
// lets every balance, budget, insight and reconciliation stay exactly as it
// was. Nothing sums this table.
//
// The set is replaced wholesale by each sync, so an entry that books (the
// bank moves it from PDNG to BOOK) or is simply dropped disappears here by
// itself. There is no pending→booked matching, and so nothing to get wrong:
// what we show as pending is precisely what the bank currently calls pending.
export const pendingTransactions = sqliteTable("pending_transactions", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accountId: text("account_id")
    .notNull()
    .references(() => accounts.id, { onDelete: "cascade" }),
  // The link whose sync owns this row's lifetime.
  linkId: text("link_id")
    .notNull()
    .references(() => bankAccountLinks.id, { onDelete: "cascade" }),
  // Same shape as `transactions.external_id` but in its own namespace
  // ("pdng:…"), so a pending entry can never be confused with a booked one.
  externalId: text("external_id").notNull(),
  // Value or transaction date — a pending entry has no booking date yet.
  date: text("date").notNull(),
  name: text("name"),
  description: text("description").notNull(),
  amount: real("amount").notNull(), // Positive = income, Negative = expense
  counterpartyIban: text("counterparty_iban"),
  // When this entry first showed up, so the UI can say "since yesterday".
  firstSeenAt: text("first_seen_at").notNull(),
  // Stamped by every sync that still sees the entry. Rows older than
  // PENDING_STALE_MS are hidden from the page and swept by the next sync, so
  // a link whose worker has stopped goes quiet instead of showing yesterday's
  // guesses as today's.
  lastSeenAt: text("last_seen_at").notNull(),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  uniqueIndex("idx_pending_tx_account_external").on(table.accountId, table.externalId),
  index("idx_pending_tx_user_date").on(table.userId, table.date),
  index("idx_pending_tx_link").on(table.linkId),
]);

// The ASPSP (bank) list per country, as Enable Banking publishes it. Public
// data, cached so the bank picker doesn't cost a provider call per visit.
export const bankAspspCache = sqliteTable("bank_aspsp_cache", {
  country: text("country").primaryKey(),
  data: text("data").notNull(),
  fetchedAt: text("fetched_at").notNull(),
});

// ─── Step-up (re-authentication for sensitive actions) ──────────────────
// "Confirm it's you": a fresh second factor (TOTP, backup code or passkey)
// unlocks sensitive actions for five minutes — for this session only.
export const stepUpGrants = sqliteTable("step_up_grants", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  sessionId: text("session_id").notNull(),
  method: text("method", { enum: ["totp", "backup_code", "passkey"] }).notNull(),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_step_up_grants_session").on(table.userId, table.sessionId),
]);

// WebAuthn challenges for a passkey step-up: single use, two minutes, bound to
// the session that asked for one.
export const stepUpChallenges = sqliteTable("step_up_challenges", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  sessionId: text("session_id").notNull(),
  challenge: text("challenge").notNull(),
  expiresAt: text("expires_at").notNull(),
  usedAt: text("used_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_step_up_challenges_session").on(table.userId, table.sessionId),
]);

// When a session was last used, for the idle lock (src/lib/session-lock.ts).
// Kept out of better-auth's own session table so `auth:generate` can't drop
// it; the row dies with its session. No row = never touched since sign-in.
export const sessionActivity = sqliteTable("session_activity", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => session.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  lastActiveAt: integer("last_active_at", { mode: "timestamp_ms" }).notNull(),
  // Wrong passwords on the lock screen since the last unlock.
  unlockFailures: integer("unlock_failures").notNull().default(0),
});

// ─── Notifications ──────────────────────────────────────────────────────
// One browser (or installed PWA) that may receive Web Push for this user. The
// endpoint is the push service's URL for that browser — validated against the
// known push services before it is stored, because the server POSTs to it.
export const pushSubscriptions = sqliteTable("push_subscriptions", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  // "Safari on iPhone" — derived from the user agent, for the device list.
  label: text("label"),
  // Consecutive failed sends that weren't a clear "gone" (404/410); the row is
  // dropped once this runs out.
  failureCount: integer("failure_count").notNull().default(0),
  lastSuccessAt: text("last_success_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  index("idx_push_subscriptions_user").on(table.userId),
]);

// The user's deviations from a notification type's defaults. Only overrides
// are stored: the defaults live in the registry (src/lib/notifications), so a
// new type needs no backfill.
export const notificationPreferences = sqliteTable("notification_preferences", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  channel: text("channel", { enum: ["push", "email"] }).notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull(),
  updatedAt: text("updated_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  uniqueIndex("idx_notification_preferences_user_type_channel").on(table.userId, table.type, table.channel),
]);

// Every notification that was raised, once. The (user, dedupe key) pair is
// what keeps "Groceries is over budget" to one message per month — a second
// raise of the same key is a no-op. `data` is what the renderer needs.
export const notifications = sqliteTable("notifications", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  dedupeKey: text("dedupe_key").notNull(),
  data: text("data").notNull().default("{}"),
  pushedAt: text("pushed_at"),
  emailedAt: text("emailed_at"),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  uniqueIndex("idx_notifications_user_dedupe").on(table.userId, table.dedupeKey),
  index("idx_notifications_created").on(table.createdAt),
]);

// ─── Wrapped snapshots ───────────────────────────────────────────────────────
// One finished "year in money" story per (user, financial year), kept whole so
// opening it is one read instead of ten aggregates. See docs/wrapped-design.md.
//
// `payload` is JSON rather than columns on purpose: it is a rendered story,
// not a fact table — nothing queries inside it, and the only read is "give me
// this user's 2026", which the unique index below serves.
//
// Derived, never authored. Every row can be thrown away and rebuilt from the
// transactions it was summed from, which is exactly what a fingerprint or
// version mismatch does.
export const wrappedSnapshots = sqliteTable("wrapped_snapshots", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  // The VIEWING user, not an account owner: a shared account's rows appear in
  // both people's stories, each built through their own visibility, so the two
  // snapshots are genuinely different documents.
  //
  // The cascade is declared but not relied on — hosted libsql doesn't
  // guarantee `foreign_keys=ON`, like everywhere else in this file. The admin
  // user-delete path sweeps this table by hand.
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  // Financial year, named after the calendar year its first financial month
  // starts in (see @/lib/financial-year).
  year: integer("year").notNull(),
  // Bumped when the payload SHAPE changes. A snapshot written by an older
  // build is ignored and rebuilt, so adding a slide needs no migration and no
  // backfill.
  payloadVersion: integer("payload_version").notNull(),
  payload: text("payload").notNull(),
  // Cheap signature of the rows this payload was summed from. A mismatch
  // rebuilds. See @/lib/wrapped/fingerprint for what it does and doesn't
  // catch — it is a change detector, not a hash.
  fingerprint: text("fingerprint").notNull(),
  // When the story was computed. Drives the TTL, is shown to the user on the
  // final card, and fences the upsert so a slow build can't overwrite a newer
  // snapshot with its own stale fingerprint.
  generatedAt: text("generated_at").notNull(),
  createdAt: text("created_at")
    .notNull()
    .$defaultFn(() => new Date().toISOString()),
}, (table) => [
  uniqueIndex("idx_wrapped_snapshots_user_year").on(table.userId, table.year),
]);

// ─── Type Exports ────────────────────────────────────────────────────────────
export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;
export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;
export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;
export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;
export type CategoryRule = typeof categoryRules.$inferSelect;
export type NewCategoryRule = typeof categoryRules.$inferInsert;
export type Budget = typeof budgets.$inferSelect;
export type NewBudget = typeof budgets.$inferInsert;
export type BudgetPlan = typeof budgetPlans.$inferSelect;
export type NewBudgetPlan = typeof budgetPlans.$inferInsert;
export type BudgetMonthTarget = typeof budgetMonthTargets.$inferSelect;
export type NewBudgetMonthTarget = typeof budgetMonthTargets.$inferInsert;
export type RecurringTransaction = typeof recurringTransactions.$inferSelect;
export type NewRecurringTransaction = typeof recurringTransactions.$inferInsert;
export type ImportBatch = typeof importBatches.$inferSelect;
export type NewImportBatch = typeof importBatches.$inferInsert;
export type ReimbursementLink = typeof reimbursementLinks.$inferSelect;
export type NewReimbursementLink = typeof reimbursementLinks.$inferInsert;
export type TransactionGroup = typeof transactionGroups.$inferSelect;
export type NewTransactionGroup = typeof transactionGroups.$inferInsert;
export type AuditLog = typeof auditLog.$inferSelect;
export type NewAuditLog = typeof auditLog.$inferInsert;
export type Passkey = typeof passkey.$inferSelect;
export type UserPreferences = typeof userPreferences.$inferSelect;
export type NewUserPreferences = typeof userPreferences.$inferInsert;
export type StatReset = typeof statResets.$inferSelect;
export type NewStatReset = typeof statResets.$inferInsert;
export type AccountMember = typeof accountMembers.$inferSelect;
export type NewAccountMember = typeof accountMembers.$inferInsert;
export type Job = typeof jobs.$inferSelect;
export type JobType = (typeof JOB_TYPES)[number];
export type BankCredential = typeof bankCredentials.$inferSelect;
export type BankConnection = typeof bankConnections.$inferSelect;
export type BankAuthState = typeof bankAuthStates.$inferSelect;
export type BankAccountLink = typeof bankAccountLinks.$inferSelect;
export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type NotificationPreference = typeof notificationPreferences.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type WrappedSnapshot = typeof wrappedSnapshots.$inferSelect;
