import { useCallback } from 'react';
import { useOrgCurrency } from './useOrgCurrency';
import { formatCurrency } from '@/lib/crmCurrency';

/**
 * Writes an amount in its own currency: an expense entered in dollars shows
 * in dollars, a salary in euros in euros. An amount is never moved to another
 * currency. A row with no currency of its own is in the company currency.
 *
 * Totals must not add amounts in two currencies: use sumByCurrency or
 * formatMoneyGroups from '@/lib/crmCurrency' for those.
 */
export const useFormatMoney = () => {
  const orgCurrency = useOrgCurrency();
  return useCallback(
    (amount: number, rowCurrency?: string | null): string => {
      // Defensive: callers occasionally bind this directly to library
      // formatters (e.g. Recharts tickFormatter) that pass a numeric tick
      // index as the second arg. Treat anything non-string as "use the
      // org currency" so .trim() does not crash the render.
      const raw = typeof rowCurrency === 'string' ? rowCurrency : '';
      return formatCurrency(amount, raw.trim().toUpperCase() || orgCurrency, { maximumFractionDigits: 2 });
    },
    [orgCurrency],
  );
};

/**
 * Convenience: returns just the symbol (e.g. "£") that goes with the
 * resolved display currency. Used in places that prefix amounts manually
 * (Contracts list).
 */
export const useDisplayCurrencySymbol = () => {
  const orgCurrency = useOrgCurrency();
  return useCallback(
    (rowCurrency?: string | null): string => {
      const raw = typeof rowCurrency === 'string' ? rowCurrency : '';
      const trimmed = raw.trim().toUpperCase();
      const useCurrency = trimmed || orgCurrency;
      try {
        const parts = new Intl.NumberFormat(undefined, {
          style: 'currency',
          currency: useCurrency,
          currencyDisplay: 'narrowSymbol',
        }).formatToParts(0);
        const sym = parts.find((p) => p.type === 'currency');
        return sym?.value ?? useCurrency;
      } catch {
        return useCurrency;
      }
    },
    [orgCurrency],
  );
};

export default useFormatMoney;
