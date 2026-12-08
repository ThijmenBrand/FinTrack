import { drizzle } from "drizzle-orm/libsql";
import { createClient, type Client, type InStatement } from "@libsql/client";
import * as schema from "./schema";
import path from "path";

// Every table that carries a user_id column. reimbursement_links is absent —
// it has no user_id and is scoped through the transactions it references;
// split_rule_lines likewise, scoped through its rule.
const TENANT_TABLES = [
  "accounts",
  "account_members",
  "transactions",
  "asset_valuations",
  "instruments",
  "trades",
  "instrument_prices",
  "transaction_attachments",
  "categories",
  "category_rules",
  "tags",
  "transaction_tags",
  "split_rules",
  "budgets",
  "budget_plans",
  "budget_month_targets",
  "budget_sub_lines",
  "user_preferences",
  "recurring_transactions",
  "import_batches",
  "transaction_groups",
  "pot_budget_lines",
  "pot_budget_line_categories",
  "pot_categories",
  "pot_budget_line_pot_categories",
  "stat_resets",
  "audit_log",
  "jobs",
  "bank_credentials",
  "bank_connections",
  "bank_auth_states",
  "bank_account_links",
  "pending_transactions",
  "step_up_grants",
  "step_up_challenges",
  "push_subscriptions",
  "notification_preferences",
  "notifications",
  "wrapped_snapshots",
];

const TENANT_RE = new RegExp(`\\b(${TENANT_TABLES.join("|")})\\b`, "i");
const DML_RE = /^\s*(select|insert|update|delete|with)\b/i;
const USER_ID_RE = /\buser_id\b/i;

/**
 * Tripwire for the single-database tenant model: any DML that touches a
 * user-owned table must name user_id somewhere in the statement, or it is
 * refused before it reaches SQLite. Textual, not semantic — it cannot tell a
 * right user_id from a wrong one — but it turns the "forgot to scope at all"
 * class of bug from a silent cross-user leak into a thrown error the first
 * time the query runs, in dev, tests, and prod alike. Cross-user access that
 * is meant to exist (backoffice, bootstrap/migrations) uses `adminDb`.
 */
export function assertTenantScoped(stmt: InStatement): void {
  const text = typeof stmt === "string" ? stmt : stmt.sql;
  if (!DML_RE.test(text) || !TENANT_RE.test(text) || USER_ID_RE.test(text)) return;
  throw new Error(
    "Refusing unscoped query on a tenant table (no user_id in statement). " +
      "Scope it to the session user, or use adminDb for legitimate cross-user access. " +
      `SQL: ${text}`,
  );
}

/**
 * Wrap a libsql Client (or the Transaction it hands out) so every statement
 * passes the tripwire. Drizzle reaches the database exclusively through
 * execute/batch/transaction, so guarding these three covers every query.
 */
function guarded<T extends object>(target: T): T {
  return new Proxy(target, {
    get(obj, prop) {
      if (prop === "execute") {
        return (stmt: InStatement) => {
          assertTenantScoped(stmt);
          return (obj as Client).execute(stmt);
        };
      }
      if (prop === "batch") {
        return (stmts: InStatement[], mode?: unknown) => {
          for (const s of stmts) assertTenantScoped(s);
          return (obj as Client).batch(stmts, mode as never);
        };
      }
      if (prop === "transaction" && "transaction" in obj) {
        return async (mode?: unknown) =>
          guarded(await (obj as unknown as Client).transaction(mode as never));
      }
      const value = Reflect.get(obj, prop);
      return typeof value === "function" ? value.bind(obj) : value;
    },
  });
}

let _client: Client | null = null;

function getClient(): Client {
  if (_client) return _client;

  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim();
  const isProduction = Boolean(tursoUrl);

  // Don't log the Turso URL: logs ship to Sentry and the URL is effectively a secret.
  console.log(
    `Using database: ${isProduction ? "Turso" : "SQLite (local file)"}`,
    isProduction ? "" : `File: ${path.join(process.cwd(), "data", "finance.db")}`,
  );

  _client = createClient(
    isProduction
      ? {
          url: tursoUrl!,
          authToken: process.env.TURSO_AUTH_TOKEN,
          timeout: 5_000,
        }
      : {
          url: `file:${path.join(process.cwd(), "data", "finance.db")}`,
          // The web app and the bank-sync worker share this file: wait out
          // the other process's write lock instead of failing with BUSY.
          // (Only local files use it; ignored for a remote Turso URL.)
          timeout: 5_000,
        },
  );
  return _client;
}

// Defer createClient — and the file handle or connection it opens — until the
// first statement runs, so simply importing this module (e.g. for a pure
// helper that lives next to a query function) doesn't try to open the
// database. drizzle() only wraps the client and never talks to it, so the
// laziness belongs here rather than around the drizzle instance: callers such
// as better-auth's drizzle adapter read `db._` while constructing.
const lazyClient = new Proxy({} as Client, {
  get(_target, prop) {
    const client = getClient();
    const value = Reflect.get(client, prop);
    return typeof value === "function" ? value.bind(client) : value;
  },
  // Only reached once someone reaches for a client method, by which point the
  // connection is wanted anyway.
  has: (_target, prop) => prop in getClient(),
});

// Passed as `{ client }` rather than positionally: the positional form runs
// drizzle's client-vs-config sniffing, which reads `.constructor` off the
// proxy and would open the database at import time.
/** Tenant-guarded handle: refuses DML on user-owned tables without user_id. */
export const db = drizzle({ client: guarded(lazyClient), schema });

/** The handle `db.transaction` passes its callback: same queries, one transaction. */
export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Unguarded handle for code that legitimately crosses users: backoffice
 * routes and bootstrap/migrations. ESLint refuses this import outside
 * src/app/api/admin and src/db.
 */
export const adminDb = drizzle({ client: lazyClient, schema });

