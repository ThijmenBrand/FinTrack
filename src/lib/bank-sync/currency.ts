/**
 * One rule about currency, shared by the three places that need it: the
 * mapping screen offering accounts, the link API refusing them, and the status
 * read suggesting one. Three copies of a regex is how the screen and the API
 * come to disagree about what they allow.
 *
 * No server imports here on purpose — the mapping panel is a client component.
 */

import { isCurrencyCode } from "@/lib/validation";

/**
 * The currency a bank told us an account is in, when it sent one in a shape we
 * can trust. Null means "it didn't say", which must never rule an account out:
 * banks that send nothing have always been linkable and still are.
 */
export function bankCurrency(currency: string | null | undefined): string | null {
  return isCurrencyCode(currency) ? currency.toUpperCase() : null;
}

/**
 * The bank account's currency when it is one a FinTrack account in
 * `accountCurrency` cannot be fed from, else null for "these two agree".
 *
 * A sync drops every row whose currency isn't the account's
 * (see normalizeTransactions in the worker), so a link across currencies syncs
 * forever and imports nothing. Rather than let that be discovered months
 * later, the two have to agree up front — and the caller gets back the
 * currency that clashed, because "it doesn't match" is not a message anyone
 * can act on.
 */
export function currencyClash(accountCurrency: string, currency: string | null): string | null {
  if (currency === null) return null;
  return accountCurrency.toUpperCase() === currency ? null : currency;
}

/** Whether a FinTrack account can be fed by a bank account in `currency`. */
export function feedable(accountCurrency: string, currency: string | null): boolean {
  return currencyClash(accountCurrency, currency) === null;
}
