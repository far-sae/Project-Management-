// The currencies the app knows by name, and how money is written in any currency.

export type CurrencyCode =
  | 'USD' | 'GBP' | 'EUR' | 'INR' | 'AUD' | 'CAD' | 'JPY' | 'AED'
  | 'SGD' | 'CHF' | 'ZAR' | 'BRL' | 'CNY' | 'MXN' | 'NZD' | 'SEK'
  | 'NOK' | 'DKK' | 'HKD' | 'PLN';

export interface CurrencyDef {
  /** ISO code. One of the listed currencies, or any other code the company chose. */
  code: string;
  symbol: string;
  label: string;
  locale?: string;
}

export const CURRENCIES: CurrencyDef[] = [
  { code: 'USD', symbol: '$',  label: 'US Dollar',       locale: 'en-US' },
  { code: 'GBP', symbol: '£',  label: 'British Pound',   locale: 'en-GB' },
  { code: 'EUR', symbol: '€',  label: 'Euro',            locale: 'en-IE' },
  { code: 'INR', symbol: '₹',  label: 'Indian Rupee',    locale: 'en-IN' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar', locale: 'en-AU' },
  { code: 'CAD', symbol: 'C$', label: 'Canadian Dollar', locale: 'en-CA' },
  { code: 'JPY', symbol: '¥',  label: 'Japanese Yen',    locale: 'ja-JP' },
  { code: 'AED', symbol: 'د.إ', label: 'UAE Dirham',      locale: 'ar-AE' },
  { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar', locale: 'en-SG' },
  { code: 'CHF', symbol: 'CHF', label: 'Swiss Franc',    locale: 'de-CH' },
  { code: 'ZAR', symbol: 'R',  label: 'South African Rand', locale: 'en-ZA' },
  { code: 'BRL', symbol: 'R$', label: 'Brazilian Real',  locale: 'pt-BR' },
  { code: 'CNY', symbol: '¥',  label: 'Chinese Yuan',    locale: 'zh-CN' },
  { code: 'MXN', symbol: 'Mex$', label: 'Mexican Peso',  locale: 'es-MX' },
  { code: 'NZD', symbol: 'NZ$', label: 'New Zealand Dollar', locale: 'en-NZ' },
  { code: 'SEK', symbol: 'kr', label: 'Swedish Krona',   locale: 'sv-SE' },
  { code: 'NOK', symbol: 'kr', label: 'Norwegian Krone', locale: 'nb-NO' },
  { code: 'DKK', symbol: 'kr', label: 'Danish Krone',    locale: 'da-DK' },
  { code: 'HKD', symbol: 'HK$', label: 'Hong Kong Dollar', locale: 'en-HK' },
  { code: 'PLN', symbol: 'zł', label: 'Polish Zloty',    locale: 'pl-PL' },
];

export const CURRENCY_BY_CODE: Record<string, CurrencyDef> = Object.fromEntries(
  CURRENCIES.map((c) => [c.code, c]),
);

export const DEFAULT_CURRENCY: CurrencyCode = 'USD';

/**
 * What is known about a currency. Listed currencies come with their name and
 * locale; any other ISO code still gets its own symbol, so the company's
 * currency is never swapped for a default one.
 */
export function currencyDef(code: string | null | undefined): CurrencyDef {
  const wanted = (code ?? '').trim().toUpperCase();
  const known = CURRENCY_BY_CODE[wanted];
  if (known) return known;
  if (!wanted) return CURRENCY_BY_CODE[DEFAULT_CURRENCY]!;
  try {
    const parts = new Intl.NumberFormat(undefined, {
      style: 'currency', currency: wanted, currencyDisplay: 'narrowSymbol',
    }).formatToParts(0);
    return { code: wanted, symbol: parts.find((p) => p.type === 'currency')?.value ?? wanted, label: wanted };
  } catch {
    // Not a currency code at all.
    return CURRENCY_BY_CODE[DEFAULT_CURRENCY]!;
  }
}

export function formatCurrency(amount: number, code: string = DEFAULT_CURRENCY, opts: { maximumFractionDigits?: number } = {}): string {
  const def = currencyDef(code);
  try {
    return new Intl.NumberFormat(def.locale, {
      style: 'currency',
      currency: def.code,
      currencyDisplay: 'narrowSymbol',
      maximumFractionDigits: opts.maximumFractionDigits ?? 0,
    }).format(amount);
  } catch {
    return `${def.symbol}${Math.round(amount).toLocaleString()}`;
  }
}

const tidyCode = (code: string | null | undefined): string => (code ?? '').trim().toUpperCase();

/**
 * The currency one item is in (a deal, an invoice, an expense, a salary...):
 * its own when it was given one, otherwise the company's.
 */
export function itemCurrency(item: { currency?: string | null } | null | undefined, companyCurrency: string): string {
  return tidyCode(item?.currency) || tidyCode(companyCurrency);
}

/**
 * The currency a service's amounts are in: its own when it was given one,
 * otherwise the company's.
 */
export function accountCurrency(account: { currency?: string | null }, companyCurrency: string): string {
  return itemCurrency(account, companyCurrency);
}

/** One amount in one currency. A missing currency means the company's. */
export interface MoneyPart {
  amount: number;
  currency?: string | null;
}

/** A total in one currency. */
export interface MoneyGroup {
  currency: string;
  amount: number;
}

/**
 * Adds money up without ever adding two currencies together: one total per
 * currency. The company's own currency comes first, the others by code, and a
 * currency that comes to nothing is left out.
 */
export function sumByCurrency(parts: MoneyPart[], companyCurrency: string): MoneyGroup[] {
  const company = tidyCode(companyCurrency);
  // Added up in hundredths so many small amounts do not drift.
  const cents = new Map<string, number>();
  for (const part of parts) {
    const amount = Number(part.amount);
    if (!Number.isFinite(amount)) continue;
    const code = tidyCode(part.currency) || company;
    cents.set(code, (cents.get(code) ?? 0) + Math.round(amount * 100));
  }
  return [...cents.entries()]
    .filter(([, total]) => total !== 0)
    .sort(([a], [b]) => (a === company ? -1 : b === company ? 1 : a.localeCompare(b)))
    .map(([currency, total]) => ({ currency, amount: total / 100 }));
}

/**
 * Amounts that may be in more than one currency, as one text: "£4,200 + $1,150".
 * Two currencies are never added together. Nothing at all is zero in the
 * company's currency.
 */
export function formatMoneyGroups(
  parts: MoneyPart[],
  companyCurrency: string,
  opts: { maximumFractionDigits?: number } = {},
): string {
  return formatMoneyGroupsWith(parts, companyCurrency, (amount, code) => formatCurrency(amount, code, opts));
}

/**
 * The same as formatMoneyGroups, written with a page's own money formatter
 * (`fmt(amount, currency)`), so totals look like the amounts beside them.
 */
export function formatMoneyGroupsWith(
  parts: MoneyPart[],
  companyCurrency: string,
  fmt: (amount: number, currency: string) => string,
): string {
  const groups = sumByCurrency(parts, companyCurrency);
  if (groups.length === 0) return fmt(0, tidyCode(companyCurrency) || DEFAULT_CURRENCY);
  return groups.map((g) => fmt(g.amount, g.currency)).join(' + ');
}

/** The older name of formatMoneyGroups. */
export function formatByCurrency(
  parts: MoneyPart[],
  companyCurrency: string,
  opts: { maximumFractionDigits?: number } = {},
): string {
  return formatMoneyGroups(parts, companyCurrency, opts);
}
