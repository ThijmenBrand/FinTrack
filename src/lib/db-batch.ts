import type { BatchItem } from "drizzle-orm/batch";
import { db } from "@/db";

type Slot = BatchItem<"sqlite"> | null;

/**
 * `db.batch` with optional slots.
 *
 * `db.batch` runs a route's independent reads together, but it takes a
 * non-empty list, and a route often has a query it only *sometimes* needs
 * (a comparison period the caller didn't ask for, labels for a breakdown that
 * came back empty).
 *
 * Pass `null` for a slot that isn't wanted and `null` comes back in its place,
 * positionally, so callers can keep destructuring. Whatever is left travels in
 * one batch; a call with nothing in it never touches the database.
 */
export async function batchOptional<T extends readonly Slot[]>(
  ...slots: T
): Promise<{ -readonly [K in keyof T]: Awaited<NonNullable<T[K]>> | null }> {
  const present = slots.filter((q): q is BatchItem<"sqlite"> => q != null);
  if (present.length === 0) {
    return slots.map(() => null) as never;
  }
  const results = await db.batch(
    present as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
  );
  let next = 0;
  return slots.map((q) => (q == null ? null : results[next++])) as never;
}
