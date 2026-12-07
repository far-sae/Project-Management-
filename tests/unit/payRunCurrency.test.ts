// A pay run where people are paid in different currencies: the totals keep
// each currency apart, they are never added together.
import { describe, expect, it } from 'vitest';
import { formatMoneyGroupsWith } from '@/lib/crmCurrency';
import { runCurrencies, runTotalsByCurrency } from '@/lib/payRunCurrency';
import type { PayrollItem } from '@/services/supabase/payroll';
import type { PayLine } from '@/lib/payLines';

const item = (userId: string, over: Partial<PayrollItem> = {}): PayrollItem => ({
  itemId: `i-${userId}`, runId: 'r1', organizationId: 'o', userId, userName: userId, jobTitle: null, payType: 'salary',
  hourlyRate: 0, salaryAmount: 3000, regularHours: 0, overtimeHours: 0, overtimeMultiplier: 1.5, grossPay: 3000,
  expenseReimbursementTotal: 0, bonus: 0, deduction: 200, taxWithholding: 400, netPay: 2400, currency: 'GBP',
  createdAt: new Date(), updatedAt: new Date(), ...over,
} as PayrollItem);

describe('runTotalsByCurrency', () => {
  it('works the totals out for each currency on its own, the run currency first', () => {
    const items = [
      item('sam'),
      item('dana', { currency: 'EUR', grossPay: 4000, expenseReimbursementTotal: 50, deduction: 100, taxWithholding: 900, netPay: 3050 }),
      item('priya', { grossPay: 1000, bonus: 100, deduction: 0, taxWithholding: 100, netPay: 1000 }),
    ];
    const lines = new Map<string, PayLine[]>([
      ['i-dana', [{ kind: 'employer', amount: 300 } as PayLine]],
    ]);
    expect(runTotalsByCurrency(items, lines, 'GBP')).toEqual([
      { currency: 'GBP', people: 2, gross: 4000, reimbursements: 0, deductions: 700, net: 3400, employer: 0, cost: 4100 },
      { currency: 'EUR', people: 1, gross: 4000, reimbursements: 50, deductions: 1000, net: 3050, employer: 300, cost: 4350 },
    ]);
  });

  it('takes a payslip with no currency as being in the run currency', () => {
    const out = runTotalsByCurrency([item('sam', { currency: '' })], undefined, 'gbp');
    expect(out.map((g) => g.currency)).toEqual(['GBP']);
  });

  it('gives nothing for a run with nobody on it', () => {
    expect(runTotalsByCurrency([], undefined, 'GBP')).toEqual([]);
  });
});

describe('runCurrencies', () => {
  it('lists each currency once, the run currency first', () => {
    expect(runCurrencies([item('a', { currency: 'USD' }), item('b'), item('c', { currency: 'usd' })], 'GBP')).toEqual(['GBP', 'USD']);
    expect(runCurrencies([], 'GBP')).toEqual([]);
  });
});

describe('formatMoneyGroupsWith: the page\'s own way of writing money', () => {
  const fmt = (n: number, c: string) => `${c} ${n}`;
  it('writes each currency with the formatter given', () => {
    expect(formatMoneyGroupsWith([{ amount: 5, currency: 'EUR' }, { amount: 7, currency: 'GBP' }, { amount: 1, currency: 'EUR' }], 'GBP', fmt))
      .toBe('GBP 7 + EUR 6');
  });
  it('writes zero in the company currency when there is nothing', () => {
    expect(formatMoneyGroupsWith([], 'GBP', fmt)).toBe('GBP 0');
  });
});
