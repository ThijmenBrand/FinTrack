import path from "path";

/**
 * The SQLite file everything opens: the web app, the bank-sync worker, the
 * migration runner and the scripts. `DATABASE_PATH` exists so tests can
 * redirect all of them at a temp file; read on every call, because tests set
 * it after this module may already have been loaded.
 */
export function databasePath(): string {
  return process.env.DATABASE_PATH?.trim() || path.join(process.cwd(), "data", "finance.db");
}
