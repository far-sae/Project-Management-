// A pay run as payroll tools run it (Xero, BrightPay, Zoho, Gusto): checks
// before it is finalised, where errors stop it and warnings are for a look;
// summary cards; the change against the last run; a list for the bank; and
// what goes on each payslip. Nothing here works out tax: the amounts are the
// ones on the run.
import type { PayLine } from '@/lib/payLines';
import { ESTIMATE_LABEL, PARTNER_FILING_COUNTRIES, filingStateFor } from '@/lib/payrollFiling';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';

export interface RunCheck {
  /** An error stops the run being finalised; a warning does not. */
  level: 'error' | 'warning';
  userId?: string;
  text: string;
}

/** What the checks need of a person's HR record. */
export interface PayProfile {
  userId: string;
  bankLast4?: string | null;
  taxIdLast4?: string | null;
  department?: string | null;
}

const nameOf = (i: Pick<PayrollItem, 'userName'>): string => i.userName?.trim() || 'Someone';
const isoDay = (d: Date): string => d.toISOString().slice(0, 10);
/** "28 Nov 2026", read in UTC as the run's dates are stored. */
export const dayText = (d: Date): string =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The latest run that ended before this one started. */
export function previousRunOf(runs: PayrollRun[], run: PayrollRun): PayrollRun | null {
  const before = runs.filter((r) => r.runId !== run.runId && r.periodEnd.getTime() < run.periodStart.getTime());
  before.sort((a, b) => b.periodEnd.getTime() - a.periodEnd.getTime());
  return before[0] ?? null;
}

/** The change from `before` to `now` in whole percent; null when there was nothing before to compare with. */
export function variance(now: number, before: number | null | undefined): number | null {
  if (!before) return null;
  return Math.round(((now - before) / Math.abs(before)) * 100);
}

/** How far net pay may move against the last run before it is worth a look. */
const BIG_CHANGE = 20;

export function runChecks(input: {
  run: Pick<PayrollRun, 'currency' | 'payDate' | 'status'>;
  items: PayrollItem[];
  /** The payslips of the run before, or null when there is none. */
  previous: PayrollItem[] | null;
  money: (amount: number, currency: string) => string;
  profiles?: PayProfile[];
  now?: Date;
}): RunCheck[] {
  const { run, items, previous, money, profiles } = input;
  const now = input.now ?? new Date();
  const out: RunCheck[] = [];
  const before = new Map((previous ?? []).map((i) => [i.userId, i]));
  for (const i of items) {
    const name = nameOf(i);
    const pay = i.grossPay + i.bonus;
    const off = i.deduction + i.taxWithholding;
    if (i.netPay < 0) {
      out.push({ level: 'error', userId: i.userId, text: `${name}: net pay is below zero (${money(i.netPay, i.currency)}). Lower the deductions or add pay.` });
    }
    if (pay <= 0 && i.expenseReimbursementTotal <= 0) out.push({ level: 'warning', userId: i.userId, text: `${name} is paid nothing on this run.` });
    else if (pay > 0 && off > pay / 2) {
      out.push({ level: 'warning', userId: i.userId, text: `${name}: more than half of the pay is taken off (${money(off, i.currency)} of ${money(pay, i.currency)}).` });
    }
    if (i.currency !== run.currency) out.push({ level: 'warning', userId: i.userId, text: `${name} is paid in ${i.currency}, but the run is in ${run.currency}.` });
    const profile = profiles?.find((p) => p.userId === i.userId);
    if (profile && !profile.bankLast4) out.push({ level: 'warning', userId: i.userId, text: `${name} has no bank account on file.` });
    if (previous) {
      const last = before.get(i.userId);
      if (!last) out.push({ level: 'warning', userId: i.userId, text: `${name} is new on this run.` });
      else {
        const change = i.netPay > 0 && last.netPay > 0 ? variance(i.netPay, last.netPay) : null;
        if (change !== null && Math.abs(change) > BIG_CHANGE) {
          out.push({ level: 'warning', userId: i.userId, text: `${name}: net pay is ${change > 0 ? 'up' : 'down'} ${Math.abs(change)}% on the last run.` });
        }
      }
    }
  }
  if (previous) {
    const here = new Set(items.map((i) => i.userId));
    for (const last of previous) {
      if (!here.has(last.userId)) out.push({ level: 'warning', userId: last.userId, text: `${nameOf(last)} was on the last run but is not on this one.` });
    }
  }
  if (!run.payDate) out.push({ level: 'warning', text: 'No pay date is set.' });
  else if (run.status === 'draft' && isoDay(run.payDate) < isoDay(now)) {
    out.push({ level: 'warning', text: `The pay date (${dayText(run.payDate)}) has passed.` });
  }
  return [...out.filter((c) => c.level === 'error'), ...out.filter((c) => c.level === 'warning')];
}

export interface RunSummary {
  people: number;
  /** Earnings before anything is taken off, bonuses included. */
  gross: number;
  tax: number;
  otherDeductions: number;
  deductions: number;
  reimbursements: number;
  net: number;
  /** What the employer pays on top (employer pension, social security…), from the pay lines. */
  employer: number;
  /** Gross + employer contributions + reimbursements: what the run costs the company. */
  cost: number;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

export function runSummary(items: PayrollItem[], linesByItem?: Map<string, PayLine[]>): RunSummary {
  const s: RunSummary = { people: items.length, gross: 0, tax: 0, otherDeductions: 0, deductions: 0, reimbursements: 0, net: 0, employer: 0, cost: 0 };
  for (const i of items) {
    s.gross += i.grossPay + i.bonus;
    s.tax += i.taxWithholding;
    s.otherDeductions += i.deduction;
    s.reimbursements += i.expenseReimbursementTotal;
    s.net += i.netPay;
    for (const l of linesByItem?.get(i.itemId) ?? []) if (l.kind === 'employer') s.employer += l.amount;
  }
  s.deductions = s.tax + s.otherDeductions;
  s.cost = s.gross + s.employer + s.reimbursements;
  for (const k of Object.keys(s) as Array<keyof RunSummary>) s[k] = round2(s[k]);
  return s;
}

const cell = (v: string): string => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const monthText = (d: Date): string => d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * One row for each person paid on the run: the net pay, the payment reference
 * and the last digits of the bank account on file. The last column says on
 * every row whether the pay is an estimate or filed by a payroll partner for
 * the employer's country (lib/payrollFiling.ts).
 */
export function paymentListCsv(
  run: PayrollRun, items: PayrollItem[], profiles: PayProfile[] = [], country?: string | null,
  partnerCountries: ReadonlySet<string> = PARTNER_FILING_COUNTRIES,
): string {
  const rows = [['Name', 'Amount', 'Currency', 'Reference', 'Pay date', 'Bank account', 'Filing status']];
  const reference = `Pay ${monthText(run.periodEnd)}`;
  const filing = filingStateFor(country, partnerCountries) === 'estimate' ? ESTIMATE_LABEL : 'Filed by a licensed payroll partner';
  for (const i of items) {
    if (i.netPay <= 0) continue;
    const last4 = profiles.find((p) => p.userId === i.userId)?.bankLast4;
    rows.push([nameOf(i), i.netPay.toFixed(2), i.currency, reference, run.payDate ? isoDay(run.payDate) : '', last4 ? `****${last4}` : '', filing]);
  }
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

export interface PayslipLine {
  label: string;
  units?: number;
  rate?: number;
  amount: number;
}

export interface Payslip {
  company: string;
  currency: string;
  /** A payslip of a run that is not finalised yet. */
  draft: boolean;
  title: string;
  details: Array<[string, string]>;
  earnings: PayslipLine[];
  grossPay: number;
  deductions: PayslipLine[];
  totalDeductions: number;
  reimbursements: number;
  netPay: number;
  employer: PayslipLine[];
  ytd: { gross: number; tax: number; net: number } | null;
  notes: string | null;
}

/**
 * The company an employee reads at the top of a payslip: the name the owner
 * set for payslips, else the name of the organisation. (An organisation often
 * still has the name it got at sign-up, "…'s Workspace".)
 */
export const payslipCompany = (organization: { name?: string | null; settings?: { payrollCompanyName?: string | null } | null } | null | undefined): string =>
  organization?.settings?.payrollCompanyName?.trim() || organization?.name?.trim() || '';

/** What goes on one person's payslip, in the order payslips print it: earnings, deductions, reimbursements, net pay, employer contributions, year to date. */
export function payslipOf(input: {
  company: string;
  run: PayrollRun;
  item: PayrollItem;
  lines: PayLine[];
  profile: Omit<PayProfile, 'userId'> | null;
  ytd: { gross: number; tax: number; net: number } | null;
  /** The employer's country (the organisation's). */
  country?: string | null;
  /** The countries a payroll partner files for, when it is not the usual list. */
  partnerCountries?: ReadonlySet<string>;
}): Payslip {
  const { run, item: i, lines, profile } = input;
  const earnings: PayslipLine[] = [];
  if (i.payType === 'hourly') {
    earnings.push({ label: 'Regular hours', units: i.regularHours, rate: i.hourlyRate, amount: round2(i.regularHours * i.hourlyRate) });
    if (i.overtimeHours > 0) {
      const rate = round2(i.hourlyRate * (i.overtimeMultiplier || 1.5));
      earnings.push({ label: `Overtime (x${i.overtimeMultiplier || 1.5})`, units: i.overtimeHours, rate, amount: round2(i.overtimeHours * rate) });
    }
  } else {
    earnings.push({ label: 'Salary', amount: i.salaryAmount });
  }
  if (i.bonus > 0) earnings.push({ label: 'Bonus', amount: i.bonus });

  const deductions: PayslipLine[] = [];
  if (i.taxWithholding > 0) deductions.push({ label: 'Income tax', amount: i.taxWithholding });
  const named = lines.filter((l) => l.kind === 'deduction' && l.amount > 0);
  for (const l of named) deductions.push({ label: l.label, amount: l.amount });
  const rest = round2(i.deduction - named.reduce((n, l) => n + l.amount, 0));
  if (rest > 0.004) deductions.push({ label: named.length ? 'Other deductions' : 'Deductions', amount: rest });

  const details: Array<[string, string]> = [['Employee', nameOf(i)]];
  if (i.jobTitle) details.push(['Job title', i.jobTitle]);
  if (profile?.department) details.push(['Department', profile.department]);
  details.push(['Pay type', i.payType === 'hourly' ? 'Hourly' : 'Salary']);
  details.push(['Pay period', `${dayText(run.periodStart)} – ${dayText(run.periodEnd)}`]);
  if (run.payDate) details.push(['Pay date', dayText(run.payDate)]);
  if (profile?.bankLast4) details.push(['Bank account', `****${profile.bankLast4}`]);
  if (profile?.taxIdLast4) details.push(['Tax ID', `****${profile.taxIdLast4}`]);

  const draft = run.status === 'draft';
  return {
    company: input.company,
    currency: i.currency,
    draft,
    title: draft ? 'PAYSLIP (DRAFT)' : 'PAYSLIP',
    details,
    earnings,
    grossPay: round2(i.grossPay + i.bonus),
    deductions,
    totalDeductions: round2(deductions.reduce((n, d) => n + d.amount, 0)),
    reimbursements: i.expenseReimbursementTotal,
    netPay: i.netPay,
    employer: lines.filter((l) => l.kind === 'employer' && l.amount > 0).map((l) => ({ label: l.label, amount: l.amount })),
    ytd: input.ytd,
    notes: i.notes?.trim() || null,
  };
}

/** One person's pay added up over the runs given (the runs of the pay year so far). */
export function yearToDate(runs: Array<{ run: PayrollRun; items: PayrollItem[] }>, userId: string): { gross: number; tax: number; net: number } {
  const out = { gross: 0, tax: 0, net: 0 };
  for (const { items } of runs) {
    for (const i of items) {
      if (i.userId !== userId) continue;
      out.gross += i.grossPay + i.bonus;
      out.tax += i.taxWithholding;
      out.net += i.netPay;
    }
  }
  return { gross: round2(out.gross), tax: round2(out.tax), net: round2(out.net) };
}
