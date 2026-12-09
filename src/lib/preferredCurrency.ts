import { COMMON_CURRENCIES, currencyForCountry } from '@/lib/countries';

/**
 * The currency somebody chooses when they sign up. It becomes their company's
 * currency, so deals, invoices, expenses and pay all start in it.
 *
 * It travels two ways: with the new account (so it is known after the email
 * is confirmed on another device), and in this browser (a Google sign-up has
 * no place to carry it).
 */
export const PREFERRED_CURRENCY_KEY = 'pm_preferred_currency';

/** One of the currencies the sign-up form offers, in capitals; null for anything else. */
export function currencyCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return COMMON_CURRENCIES.includes(code) ? code : null;
}

/** The currency of the country the browser is set to ("en-GB" → GBP); USD when it names none, or one we do not offer. */
export function localeCurrency(locales: readonly string[] = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []): string {
  for (const locale of locales) {
    const region = /[-_]([A-Za-z]{2})\b/.exec(locale ?? '')?.[1];
    const code = currencyCode(currencyForCountry(region));
    if (code) return code;
  }
  return 'USD';
}

/** What goes with a new account: the name, and the chosen currency when it is one. */
export function signUpMetadata(displayName: string, currency?: string): { display_name: string; preferred_currency?: string } {
  const code = currencyCode(currency);
  return code ? { display_name: displayName, preferred_currency: code } : { display_name: displayName };
}

const stored = (): string | null => {
  try {
    return currencyCode(localStorage.getItem(PREFERRED_CURRENCY_KEY));
  } catch {
    return null;
  }
};

/** The currency this person chose at sign-up: from their account first, else from this browser; null when they chose none. */
export function chosenCurrency(metadata: Record<string, unknown> | null | undefined): string | null {
  return currencyCode(metadata?.preferred_currency) ?? stored();
}

/**
 * For a company made before the choice was kept: the currency to save on it
 * now, or null. Only its owner's choice counts, and only while the company
 * has no currency and no country that says one.
 */
export function currencyToSave(
  organization: { settings?: { currency?: string | null } | null; country?: string | null } | null | undefined,
  who: { isOwner: boolean; chosen: string | null },
): string | null {
  if (!organization || !who.isOwner || !who.chosen) return null;
  if (organization.settings?.currency?.trim()) return null;
  if (currencyForCountry(organization.country)) return null;
  return who.chosen;
}
