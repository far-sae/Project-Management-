// Expense totals: one total for each currency the expenses are in, never added together.
import { describe, expect, it } from 'vitest';
import { expenseTotals } from '@/lib/expenseTotals';

describe('expenseTotals', () => {
  it('keeps each currency apart and leaves out rejected expenses', () => {
    expect(expenseTotals([
      { amount: 100, currency: 'USD', status: 'approved' },
      { amount: 40, currency: 'GBP', status: 'pending' },
      { amount: 60, currency: 'GBP', status: 'approved' },
      { amount: 999, currency: 'EUR', status: 'rejected' },
    ], 'GBP')).toEqual([
      { currency: 'GBP', amount: 100 },
      { currency: 'USD', amount: 100 },
    ]);
  });

  it('takes each expense in the currency it was entered in, even dollars in a pounds company', () => {
    expect(expenseTotals([{ amount: 10, currency: 'USD', status: 'pending' }], 'GBP')).toEqual([{ currency: 'USD', amount: 10 }]);
  });

  it('takes an expense with no currency as being in the company currency', () => {
    expect(expenseTotals([{ amount: 10, currency: '', status: 'pending' }], 'GBP')).toEqual([{ currency: 'GBP', amount: 10 }]);
  });
});
