import { useMemo } from 'react';
import { useCrmCurrency } from '@/context/CrmCurrencyContext';
import { formatCurrency, formatMoneyGroups } from '@/lib/crmCurrency';
import {
  dealCurrency, dealHasConversion, dealValueInCompany, dealsByCurrency, dealsInCompanyCurrency, type DealMoney,
} from '@/lib/crmDealMoney';
import { useFxRates } from '@/lib/fxRates';

export interface DealMoneyTools {
  companyCurrency: string;
  /** "$12,000": the deal in its own currency. */
  formatDeal: (deal: DealMoney) => string;
  /** "≈ £9,480" when the deal is in another currency, otherwise null. */
  formatDealConverted: (deal: DealMoney) => string | null;
  /** The deal's value in the company currency, only for rough shares and sorting. Never shown as a total. */
  inCompany: (deal: DealMoney) => number;
  /** Deals with values converted, only for rough shares and sorting. Never shown as a total. */
  allInCompany: <T extends DealMoney>(deals: T[]) => T[];
  /** "£6,000 + $10,000": the deals added up one currency at a time. */
  formatTotal: <T extends DealMoney>(deals: T[], amountOf?: (deal: T) => number) => string;
  /** Runs `measure` on the deals of each currency on their own, the company currency first. */
  perCurrency: <T extends DealMoney, R>(deals: T[], measure: (deals: T[]) => R) => { currency: string; result: R }[];
  /** One amount out of each currency's result, written as "£900 + $2,500". */
  formatResults: <R>(results: { currency: string; result: R }[], pick: (result: R) => number) => string;
}

/**
 * Money on deals. A deal is written in its own currency. Totals are added up
 * one currency at a time ("£6,000 + $10,000"); two currencies are never added.
 *
 * Call it once per page or dialog and hand the result down to rows and cards:
 * every call keeps its own copy of the exchange rates.
 */
export function useDealMoney(): DealMoneyTools {
  const { code: companyCurrency, format } = useCrmCurrency();
  const { rates } = useFxRates();

  return useMemo(() => {
    const inCompany = (deal: DealMoney) => dealValueInCompany(deal, companyCurrency, rates);
    return {
      companyCurrency,
      formatDeal: (deal) => {
        const currency = dealCurrency(deal, companyCurrency);
        return currency === dealCurrency({ currency: null }, companyCurrency)
          ? format(deal.value)
          : formatCurrency(deal.value, currency);
      },
      formatDealConverted: (deal) =>
        dealHasConversion(deal, companyCurrency, rates) ? `≈ ${format(inCompany(deal))}` : null,
      inCompany,
      allInCompany: (deals) => dealsInCompanyCurrency(deals, companyCurrency, rates),
      formatTotal: (deals, amountOf) => formatMoneyGroups(
        deals.map((deal) => ({ amount: amountOf ? amountOf(deal) : deal.value, currency: dealCurrency(deal, companyCurrency) })),
        companyCurrency,
      ),
      perCurrency: (deals, measure) =>
        dealsByCurrency(deals, companyCurrency).map((g) => ({ currency: g.currency, result: measure(g.deals) })),
      formatResults: (results, pick) =>
        formatMoneyGroups(results.map((r) => ({ amount: pick(r.result), currency: r.currency })), companyCurrency),
    };
  }, [companyCurrency, format, rates]);
}

export default useDealMoney;
