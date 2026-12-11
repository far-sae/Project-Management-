// A pay run as payroll tools run it: checks before it is finalised (errors
// stop it, warnings are for a look), the summary cards, the change against
// the last run, the list for the bank, and what goes on each payslip.
import { describe, expect, it } from 'vitest';
import {
  paymentListCsv, payslipCompany, payslipOf, previousRunOf, runChecks, runSummary, variance,
} from '@/lib/payRun';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';

const run = (over: Partial<PayrollRun> = {}): PayrollRun => ({
  runId: 'r2', organizationId: 'o', periodStart: new Date('2026-11-01T00:00:00Z'), periodEnd: new Date('2026-11-30T00:00:00Z'),
  payDate: new Date('2026-11-28T00:00:00Z'), status: 'draft', currency: 'GBP', totalGross: 0, totalReimbursement: 0, totalDeduction: 0, totalNet: 0,
  createdAt: new Date(), updatedAt: new Date(), ...over,
});
const item = (userId: string, name: string, over: Partial<PayrollItem> = {}): PayrollItem => ({
  itemId: `i-${userId}`, runId: 'r2', organizationId: 'o', userId, userName: name, jobTitle: 'Designer', payType: 'salary',
  hourlyRate: 0, salaryAmount: 3000, regularHours: 0, overtimeHours: 0, overtimeMultiplier: 1.5, grossPay: 3000,
  expenseReimbursementTotal: 0, bonus: 0, deduction: 200, taxWithholding: 400, netPay: 2400, currency: 'GBP',
  createdAt: new Date(), updatedAt: new Date(), ...over,
});
const money = (n: number, c: string) => `${c} ${n.toFixed(2)}`;

describe('the run before this one', () => {
  it('is the latest run that ended before this one started', () => {
    const runs = [
      run({ runId: 'r0', periodStart: new Date('2026-09-01'), periodEnd: new Date('2026-09-30') }),
      run({ runId: 'r1', periodStart: new Date('2026-10-01'), periodEnd: new Date('2026-10-31') }),
      run(),
      run({ runId: 'r3', periodStart: new Date('2026-12-01'), periodEnd: new Date('2026-12-31') }),
    ];
    expect(previousRunOf(runs, runs[2]!)?.runId).toBe('r1');
    expect(previousRunOf(runs, runs[0]!)).toBeNull();
  });
});

describe('checks before finalising', () => {
  const now = new Date('2026-11-20T12:00:00Z');

  it('stop the run when someone would get less than nothing', () => {
    const checks = runChecks({ run: run(), items: [item('u1', 'Sam', { netPay: -50 })], previous: null, money, now });
    expect(checks).toContainEqual({ level: 'error', userId: 'u1', text: 'Sam: net pay is below zero (GBP -50.00). Lower the deductions or add pay.' });
  });

  it('warn about pay that moved a lot, joiners, leavers and pay of nothing', () => {
    const previous = [item('u1', 'Sam', { netPay: 2000 }), item('u2', 'Dana', { netPay: 2400 }), item('u9', 'Tom', { netPay: 1000 })];
    const items = [
      item('u1', 'Sam', { netPay: 2600 }),
      item('u2', 'Dana', { netPay: 2420 }),
      item('u3', 'Priya', { grossPay: 0, salaryAmount: 0, netPay: 0, deduction: 0, taxWithholding: 0 }),
    ];
    const texts = runChecks({ run: run(), items, previous, money, now }).map((c) => `${c.level}: ${c.text}`);
    expect(texts).toContain('warning: Sam: net pay is up 30% on the last run.');
    expect(texts.some((t) => t.startsWith('warning: Dana'))).toBe(false);
    expect(texts).toContain('warning: Priya is new on this run.');
    expect(texts).toContain('warning: Priya is paid nothing on this run.');
    expect(texts).toContain('warning: Tom was on the last run but is not on this one.');
  });

  it('warn when more than half the pay is taken off, the money differs, or there is no bank account or pay date', () => {
    const items = [
      item('u1', 'Sam', { deduction: 1200, taxWithholding: 400, netPay: 1400 }),
      item('u2', 'Dana', { currency: 'EUR' }),
    ];
    const profiles = [{ userId: 'u1', bankLast4: '1234' }, { userId: 'u2', bankLast4: null }];
    const texts = runChecks({ run: run({ payDate: null }), items, previous: null, money, profiles, now }).map((c) => c.text);
    expect(texts).toContain('Sam: more than half of the pay is taken off (GBP 1600.00 of GBP 3000.00).');
    expect(texts).toContain('Dana is paid in EUR, but the run is in GBP.');
    expect(texts).toContain('Dana has no bank account on file.');
    expect(texts).toContain('No pay date is set.');
  });

  it('say when the pay date has passed on a draft, and put errors first', () => {
    const checks = runChecks({ run: run({ payDate: new Date('2026-11-10T00:00:00Z') }), items: [item('u1', 'Sam'), item('u2', 'Dana', { netPay: -1 })], previous: null, money, now });
    expect(checks[0]!.level).toBe('error');
    expect(checks.map((c) => c.text)).toContain('The pay date (10 Nov 2026) has passed.');
  });

  it('find nothing on a clean run', () => {
    expect(runChecks({ run: run(), items: [item('u1', 'Sam')], previous: [item('u1', 'Sam')], money, profiles: [{ userId: 'u1', bankLast4: '1234' }], now })).toEqual([]);
  });
});

describe('the summary', () => {
  it('adds up people, pay, deductions, what the employer adds and the cost', () => {
    const items = [item('u1', 'Sam', { bonus: 100, netPay: 2500, expenseReimbursementTotal: 50 }), item('u2', 'Dana')];
    const lines = new Map([['i-u1', [{ kind: 'employer' as const, label: 'Employer pension', amount: 90 }, { kind: 'deduction' as const, label: 'Pension', amount: 150 }]]]);
    expect(runSummary(items, lines)).toEqual({
      people: 2, gross: 6100, tax: 800, otherDeductions: 400, deductions: 1200, reimbursements: 50, net: 4900, employer: 90, cost: 6240,
    });
  });
});

describe('change against the last run', () => {
  it('is a whole percent, or nothing when there was no pay before', () => {
    expect(variance(2600, 2000)).toBe(30);
    expect(variance(1900, 2000)).toBe(-5);
    expect(variance(100, 0)).toBeNull();
    expect(variance(100, null)).toBeNull();
  });
});

describe('the list for the bank', () => {
  it('has one row for each person paid, with the net pay and a reference', () => {
    const csv = paymentListCsv(run(), [item('u1', 'Sam, Jr.'), item('u2', 'Dana', { netPay: 0 })], [{ userId: 'u1', bankLast4: '1234' }]);
    expect(csv.split('\r\n')).toEqual([
      'Name,Amount,Currency,Reference,Pay date,Bank account,Filing status',
      '"Sam, Jr.",2400.00,GBP,Pay November 2026,2026-11-28,****1234,Estimate — not filed with the tax office',
    ]);
  });

  it('says on every row that it is an estimate, until a partner files for the country', () => {
    const row = (csv: string) => csv.split('\r\n')[1]!;
    expect(row(paymentListCsv(run(), [item('u1', 'Sam')], [], 'IN'))).toMatch(/,Estimate — not filed with the tax office$/);
    expect(row(paymentListCsv(run(), [item('u1', 'Sam')], [], 'GB', new Set(['GB'])))).toMatch(/,Filed by a licensed payroll partner$/);
  });
});

describe('what an employee reads on a payslip', () => {
  it('has no line about the tax office: that is for the people who run payroll, on their own pages', () => {
    const input = { company: 'Kestrel Gym', run: run(), item: item('u1', 'Priya Nair'), lines: [], profile: null, ytd: null };
    expect('filing' in payslipOf(input)).toBe(false);
    expect(JSON.stringify(payslipOf({ ...input, country: 'IN' }))).not.toMatch(/estimate|tax office/i);
  });

  it('names the company: the name set for payslips, else the name of the organisation', () => {
    expect(payslipCompany({ name: 'Sam Carter’s Workspace', settings: { payrollCompanyName: '  Kestrel Gym Ltd ' } })).toBe('Kestrel Gym Ltd');
    expect(payslipCompany({ name: 'Kestrel Gym', settings: {} })).toBe('Kestrel Gym');
    expect(payslipCompany({ name: 'Kestrel Gym', settings: { payrollCompanyName: '   ' } })).toBe('Kestrel Gym');
    expect(payslipCompany(null)).toBe('');
  });
});

describe('a payslip', () => {
  it('lists hourly earnings with hours and rate, then the deductions line by line', () => {
    const slip = payslipOf({
      company: 'Fieldway Logistics Ltd',
      run: run(),
      item: item('u1', 'Sam', { payType: 'hourly', hourlyRate: 15, regularHours: 160, overtimeHours: 10, grossPay: 2625, bonus: 100, salaryAmount: 0, expenseReimbursementTotal: 40, deduction: 230, taxWithholding: 300, netPay: 2235 }),
      lines: [{ kind: 'deduction', label: 'Pension', amount: 130 }, { kind: 'employer', label: 'Employer pension', amount: 80 }],
      profile: { department: 'Operations', bankLast4: '1234', taxIdLast4: '987C' },
      ytd: { gross: 9000, tax: 1100, net: 7000 },
    });
    expect(slip.earnings).toEqual([
      { label: 'Regular hours', units: 160, rate: 15, amount: 2400 },
      { label: 'Overtime (x1.5)', units: 10, rate: 22.5, amount: 225 },
      { label: 'Bonus', amount: 100 },
    ]);
    expect(slip.grossPay).toBe(2725);
    expect(slip.deductions).toEqual([
      { label: 'Income tax', amount: 300 },
      { label: 'Pension', amount: 130 },
      { label: 'Other deductions', amount: 100 },
    ]);
    expect(slip.totalDeductions).toBe(530);
    expect(slip.reimbursements).toBe(40);
    expect(slip.employer).toEqual([{ label: 'Employer pension', amount: 80 }]);
    expect(slip.netPay).toBe(2235);
    expect(slip.details).toEqual([
      ['Employee', 'Sam'], ['Job title', 'Designer'], ['Department', 'Operations'], ['Pay type', 'Hourly'],
      ['Pay period', '1 Nov 2026 – 30 Nov 2026'], ['Pay date', '28 Nov 2026'], ['Bank account', '****1234'], ['Tax ID', '****987C'],
    ]);
    expect(slip.ytd).toEqual({ gross: 9000, tax: 1100, net: 7000 });
    expect(slip.draft).toBe(true);
  });

  it('shows a salary as one line and the deductions as one sum when there are no lines', () => {
    const slip = payslipOf({ company: 'Fieldway', run: run({ status: 'finalized' }), item: item('u2', 'Dana'), lines: [], profile: null, ytd: null });
    expect(slip.earnings).toEqual([{ label: 'Salary', amount: 3000 }]);
    expect(slip.deductions).toEqual([{ label: 'Income tax', amount: 400 }, { label: 'Deductions', amount: 200 }]);
    expect(slip.details.map((d) => d[0])).toEqual(['Employee', 'Job title', 'Pay type', 'Pay period', 'Pay date']);
    expect(slip.draft).toBe(false);
  });
});

describe('the year to date on a payslip', () => {
  it('adds up one person over the runs given, bonuses in the gross', async () => {
    const { yearToDate } = await import('@/lib/payRun');
    const runs = [
      { run: run({ runId: 'r1' }), items: [item('u1', 'Sam', { bonus: 50 }), item('u2', 'Dana')] },
      { run: run(), items: [item('u1', 'Sam')] },
    ];
    expect(yearToDate(runs, 'u1')).toEqual({ gross: 6050, tax: 800, net: 4800 });
    expect(yearToDate(runs, 'nobody')).toEqual({ gross: 0, tax: 0, net: 0 });
  });
});
