/**
 * One rule for the surfaces that ADD amounts from several accounts together:
 * a pot, and a budget plan, each hold exactly one currency.
 *
 * Nothing in FinTrack converts between currencies — there is no rate anywhere
 * in the app — and every pot and budget total is drawn by `formatCurrency`,
 * whose default is EUR (@/lib/utils); only a handful of account-level call
 * sites pass a real currency. So a dollar row summed into a euro pot is not a
 * rounding error: it is a number wrong by the exchange rate, wearing a euro
 * sign, with nothing on screen to say so. Refuse the mix where there is still
 * someone to tell, the way a currency-mismatched bank link is refused
 * (@/lib/bank-sync/currency) rather than left to fail silently forever.
 *
 * No server imports here on purpose — a client component may want the rule too.
 */

/**
 * An account's currency folded to the one spelling this rule compares.
 *
 * Empty falls back to EUR because `accounts.currency` is NOT NULL DEFAULT
 * 'EUR': a blank is the column's own default showing through, not an unknown
 * that should be allowed to join anything.
 */
export function normalizeCurrency(currency: string | null | undefined): string {
  return (currency || "EUR").toUpperCase();
}

export interface CurrencyClash {
  /** The currency the pot or plan already holds. */
  held: string;
  /** The currency that cannot join it. */
  incoming: string;
}

/**
 * The first disagreement in `currencies`, in order, or null when they all
 * agree. Both currencies come back rather than a bare boolean — "they don't
 * match" is not a message anyone can act on.
 *
 * An empty list agrees, and so does a list of one: a pot with nothing in it
 * takes whatever arrives first, and that row's currency is the one every
 * later row has to match. Pass the currencies already held first and the one
 * being added last, so `held` names what is established and `incoming` the
 * newcomer.
 */
export function firstCurrencyClash(
  currencies: Iterable<string | null | undefined>,
): CurrencyClash | null {
  let held: string | null = null;
  for (const raw of currencies) {
    const currency = normalizeCurrency(raw);
    if (held === null) held = currency;
    else if (held !== currency) return { held, incoming: currency };
  }
  return null;
}
