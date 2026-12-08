import type { Transaction } from "@/types/api";

/**
 * The pot a split belongs to as a whole: set when every one of its parts sits
 * in the SAME pot, null otherwise (no parts, a part outside, parts spread over
 * several pots).
 *
 * A split parent never carries a pot of its own — the pot endpoint refuses a
 * wrapper, and the parts are what a pot counts. But once all of them are in
 * one pot the whole transaction is, and the row has to read like any other
 * row in a pot: struck through, muted, badged. This is what tells it so.
 *
 * Always read from `tx.splits` whole — a list narrowed by a category filter
 * would call a half-potted split "in a pot" as soon as the parts outside the
 * pot were filtered away.
 */
export function wholeSplitPot(tx: Transaction): { id: string; name: string } | null {
  if (!tx.isSplitParent) return null;
  const parts = tx.splits ?? [];
  const first = parts[0];
  if (!first?.groupId || !first.groupName) return null;
  return parts.every((p) => p.groupId === first.groupId)
    ? { id: first.groupId, name: first.groupName }
    : null;
}

/**
 * The pot to SHOW on a row: its own, or — for a split parent — the one all of
 * its parts share. Membership itself still belongs to the rows that carry it,
 * so nothing here is a handle to add or remove with.
 */
export function displayPot(tx: Transaction): { id: string; name: string } | null {
  if (tx.groupId && tx.groupName) return { id: tx.groupId, name: tx.groupName };
  return wholeSplitPot(tx);
}
