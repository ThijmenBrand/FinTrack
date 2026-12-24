import type { BatchItem } from "drizzle-orm/batch";
import { db } from "@/db";

/**
 * Run a list of writes as one atomic batch; an empty list is a no-op.
 *
 * Awaited one by one, every statement is its own transaction — a disk sync
 * each — and a failure halfway leaves the first half applied.
 */
export async function runBatch(
  statements: BatchItem<"sqlite">[],
  handle: typeof db = db,
): Promise<void> {
  if (!statements.length) return;
  await handle.batch(statements as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
}
