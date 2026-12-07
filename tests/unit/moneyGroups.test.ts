import { describe, expect, it } from 'vitest';
import { formatMoneyGroups, itemCurrency, sumByCurrency } from '@/lib/crmCurrency';

describe('sumByCurrency: totals that never add two currencies', () => {
  it('adds amounts of one currency together', () => {
    expect(sumByCurrency([
      { amount: 700, currency: 'GBP' }, { amount: 500, currency: 'GBP' },
    ], 'GBP')).toEqual([{ currency: 'GBP', amount: 1200 }]);
  });

  it('keeps each currency apart, the company currency first, then by code', () => {
    expect(sumByCurrency([
      { amount: 200, currency: 'USD' }, { amount: 700, currency: 'GBP' },
      { amount: 50, currency: 'EUR' }, { amount: 300, currency: 'USD' },
    ], 'GBP')).toEqual([
      { currency: 'GBP', amount: 700 },
      { currency: 'EUR', amount: 50 },
      { currency: 'USD', amount: 500 },
    ]);
  });

  it('takes an item without a currency as being in the company currency', () => {
    expect(sumByCurrency([
      { amount: 100, currency: null }, { amount: 50 }, { amount: 25, currency: '' }, { amount: 5, currency: 'GBP' },
    ], 'GBP')).toEqual([{ currency: 'GBP', amount: 180 }]);
  });

  it('reads codes the same way whatever their case or spaces', () => {
    expect(sumByCurrency([
      { amount: 10, currency: ' usd ' }, { amount: 5, currency: 'USD' },
    ], 'gbp')).toEqual([{ currency: 'USD', amount: 15 }]);
  });

  it('leaves out a currency that comes to nothing', () => {
    expect(sumByCurrency([
      { amount: 40, currency: 'USD' }, { amount: -40, currency: 'USD' }, { amount: 3, currency: 'GBP' },
    ], 'GBP')).toEqual([{ currency: 'GBP', amount: 3 }]);
    expect(sumByCurrency([], 'GBP')).toEqual([]);
  });

  it('skips amounts that are not numbers', () => {
    expect(sumByCurrency([
      { amount: Number.NaN, currency: 'USD' }, { amount: 9, currency: 'USD' },
    ], 'GBP')).toEqual([{ currency: 'USD', amount: 9 }]);
  });

  it('does not lose pennies when adding many small amounts', () => {
    const parts = Array.from({ length: 10 }, () => ({ amount: 0.1, currency: 'GBP' }));
    expect(sumByCurrency(parts, 'GBP')).toEqual([{ currency: 'GBP', amount: 1 }]);
  });
});

describe('formatMoneyGroups: one text for money in many currencies', () => {
  it('writes each currency with its own sign, joined with a plus', () => {
    expect(formatMoneyGroups([
      { amount: 4200, currency: 'GBP' }, { amount: 1150, currency: 'USD' },
    ], 'GBP')).toBe('£4,200 + $1,150');
  });

  it('writes nothing at all as zero in the company currency', () => {
    expect(formatMoneyGroups([], 'EUR')).toBe('€0');
  });

  it('can show pennies', () => {
    expect(formatMoneyGroups([{ amount: 12.5, currency: 'GBP' }], 'GBP', { maximumFractionDigits: 2 })).toBe('£12.50');
  });
});

describe('itemCurrency: the currency one item is in', () => {
  it('uses the item\'s own currency, or the company one when it has none', () => {
    expect(itemCurrency({ currency: 'eur' }, 'GBP')).toBe('EUR');
    expect(itemCurrency({ currency: null }, 'GBP')).toBe('GBP');
    expect(itemCurrency({}, 'gbp')).toBe('GBP');
    expect(itemCurrency(null, 'GBP')).toBe('GBP');
  });
});
