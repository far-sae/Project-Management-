// UK payroll figures: what a payslip holds besides gross, tax and net, the
// year-to-date sums of the tax year, and the "Employee YTD" file.
//
// Nothing here works out tax or National Insurance. Those figures follow
// rules and thresholds that change every tax year; they are typed in from the
// payroll calculation, and this code only keeps, adds up and writes them out.

/** The figures of one payslip that UK payroll reports ask for. Amounts are in pounds. */
export interface UkFigures {
  /** The employee's number in the payroll. */
  payrollId: string;
  /** National Insurance category letter (A, B, C, H, J, M, V, Z ...). */
  niCategory: string;
  taxablePay: number;
  /** The pay National Insurance is worked out on. */
  nicablePay: number;
  employeeNi: number;
  employerNi: number;
  employeePension: number;
  employerPension: number;
  studentLoan: number;
  postgraduateLoan: number;
  mileageClaim: number;
  /** Statutory maternity, sick, paternity (ordinary and additional), adoption, neonatal care and parental bereavement pay. */
  smp: number;
  ssp: number;
  ospp: number;
  aspp: number;
  sap: number;
  sncp: number;
  spbp: number;
  /** The column "SPBPYTDNIRE" of the file, kept as its own figure. */
  spbpNire: number;
  /** Earnings in each National Insurance band: up to the lower limit, from there to the primary threshold, from there to the upper limit. */
  atLel: number;
  lelToPt: number;
  ptToUel: number;
}

export const EMPTY_UK_FIGURES: UkFigures = {
  payrollId: '', niCategory: 'A', taxablePay: 0, nicablePay: 0, employeeNi: 0, employerNi: 0, employeePension: 0, employerPension: 0,
  studentLoan: 0, postgraduateLoan: 0, mileageClaim: 0, smp: 0, ssp: 0, ospp: 0, aspp: 0, sap: 0, sncp: 0, spbp: 0, spbpNire: 0,
  atLel: 0, lelToPt: 0, ptToUel: 0,
};

/** The amounts of UkFigures, for adding up. */
export const UK_AMOUNTS = [
  'taxablePay', 'nicablePay', 'employeeNi', 'employerNi', 'employeePension', 'employerPension', 'studentLoan', 'postgraduateLoan',
  'mileageClaim', 'smp', 'ssp', 'ospp', 'aspp', 'sap', 'sncp', 'spbp', 'spbpNire', 'atLel', 'lelToPt', 'ptToUel',
] as const satisfies ReadonlyArray<keyof UkFigures>;
export type UkAmount = (typeof UK_AMOUNTS)[number];

/** National Insurance category letters in use. */
export const NI_CATEGORIES = ['A', 'B', 'C', 'D', 'E', 'F', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'S', 'V', 'X', 'Z'];

/** One person's payslip of one run, with everything the file needs. Dates are "2026-11-30". */
export interface UkPayslip {
  userId: string;
  name: string;
  /** The day it is paid. Without one, the last day of the period counts. */
  payDate: string;
  periodStart: string;
  periodEnd: string;
  grossPay: number;
  /** Income tax taken off this payslip. */
  taxPaid: number;
  /** Expenses paid back with this payslip. */
  expensesClaim: number;
  figures: UkFigures;
}

const round = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const two = (n: number): string => String(n).padStart(2, '0');

/** The tax year a day falls in: 6 April to 5 April. */
export function taxYearOf(day: string): { start: string; end: string; label: string } {
  const year = Number(day.slice(0, 4));
  const first = day >= `${year}-04-06` ? year : year - 1;
  return { start: `${first}-04-06`, end: `${first + 1}-04-05`, label: `${first}/${two((first + 1) % 100)}` };
}

export type PayFrequency = 'weekly' | 'monthly';

/** How often a run pays, from the length of its period: up to a fortnight counts in weeks, longer in months. */
export function runFrequency(periodStart: string, periodEnd: string): PayFrequency {
  const days = Math.round((Date.parse(`${periodEnd}T00:00:00Z`) - Date.parse(`${periodStart}T00:00:00Z`)) / 86_400_000) + 1;
  return days <= 14 ? 'weekly' : 'monthly';
}

/**
 * The period of the tax year a pay day is in: the tax month (1 to 12, each
 * from the 6th to the 5th) for monthly pay, the tax week (1 to 53, from
 * 6 April) for weekly pay.
 */
export function periodNumber(payDate: string, frequency: PayFrequency): number {
  const { start } = taxYearOf(payDate);
  if (frequency === 'weekly') {
    const days = Math.round((Date.parse(`${payDate}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
    return Math.floor(days / 7) + 1;
  }
  const month = Number(payDate.slice(5, 7));
  const day = Number(payDate.slice(8, 10));
  // April the 6th starts month 1; a day before the 6th still belongs to the month before.
  const sinceApril = (month - 4 + 12) % 12;
  return day >= 6 ? sinceApril + 1 : sinceApril === 0 ? 12 : sinceApril;
}

/** What is taken off the employee's pay besides tax: their own NI, pension and loan payments. */
export function ukDeductions(f: UkFigures): number {
  return round(f.employeeNi + f.employeePension + f.studentLoan + f.postgraduateLoan);
}

export type YearToDate = Record<UkAmount, number> & { grossPay: number; taxPaid: number; expensesClaim: number; payslips: number };

const sameSlip = (a: UkPayslip, b: UkPayslip): boolean =>
  a.userId === b.userId && a.payDate === b.payDate && a.periodStart === b.periodStart && a.periodEnd === b.periodEnd;

/**
 * One person's figures added up over the tax year of `payDate`, up to and
 * including that day. A payslip that is in the list twice counts once.
 */
export function yearToDate(payslips: UkPayslip[], userId: string, payDate: string): YearToDate {
  const year = taxYearOf(payDate);
  const total = { grossPay: 0, taxPaid: 0, expensesClaim: 0, payslips: 0 } as YearToDate;
  for (const key of UK_AMOUNTS) total[key] = 0;
  const counted: UkPayslip[] = [];
  for (const p of payslips) {
    if (p.userId !== userId || p.payDate < year.start || p.payDate > payDate) continue;
    if (counted.some((c) => sameSlip(c, p))) continue;
    counted.push(p);
    total.grossPay += p.grossPay;
    total.taxPaid += p.taxPaid;
    total.expensesClaim += p.expensesClaim;
    total.payslips += 1;
    for (const key of UK_AMOUNTS) total[key] += Number(p.figures[key]) || 0;
  }
  total.grossPay = round(total.grossPay);
  total.taxPaid = round(total.taxPaid);
  total.expensesClaim = round(total.expensesClaim);
  for (const key of UK_AMOUNTS) total[key] = round(total[key]);
  return total;
}

/** The columns of the "Employee YTD" sheet, in its order and with its own spellings. */
export const EMPLOYEE_YTD_HEADER = [
  'Payroll ID', 'Employee Name', 'Current Gross Pay', 'Gross Pay YTD', 'Taxable Pay YTD', 'Current Tax Paid', 'Tax Paid YTD',
  'YTD figures upto period number', 'Student Loan Payment', 'SMP YTD', 'SSP YTD', 'OSPP YTD', 'ASPP YTD', 'SAP YTD',
  'Employee Pension Contribution', 'Employer Pension Contribution', 'Mileage Claim', 'Expenses Claim', 'NI Category',
  'NIC-able Pay YTD', 'Employee NI YTD', 'Employer NI YTD', 'At LEL', 'LEL To PT', 'PT To UEL', 'PostGraduate Loan Payment',
  'SNCP YTD', 'SPBPYTD', 'SPBPYTDNIRE',
];

const money = (n: number): string => round(n).toFixed(2);
/** Words a person typed: quoted when they need it, and never the start of a formula in a spreadsheet. */
const words = (value: string): string => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n']/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/**
 * The "Employee YTD" file of one run: one row for each of its payslips, with
 * this pay day's gross pay and tax and everything else added up over the tax
 * year so far. `year` is every payslip that may count (the run's own may be
 * in it too).
 */
export function employeeYtdCsv(run: UkPayslip[], year: UkPayslip[]): string {
  const rows = run.map((p) => {
    const ytd = yearToDate([...year, p], p.userId, p.payDate);
    return [
      words(p.figures.payrollId), words(p.name), money(p.grossPay), money(ytd.grossPay), money(ytd.taxablePay), money(p.taxPaid), money(ytd.taxPaid),
      String(periodNumber(p.payDate, runFrequency(p.periodStart, p.periodEnd))), money(ytd.studentLoan), money(ytd.smp), money(ytd.ssp), money(ytd.ospp),
      money(ytd.aspp), money(ytd.sap), money(ytd.employeePension), money(ytd.employerPension), money(ytd.mileageClaim), money(ytd.expensesClaim),
      words(p.figures.niCategory || 'A'), money(ytd.nicablePay), money(ytd.employeeNi), money(ytd.employerNi), money(ytd.atLel), money(ytd.lelToPt),
      money(ytd.ptToUel), money(ytd.postgraduateLoan), money(ytd.sncp), money(ytd.spbp), money(ytd.spbpNire),
    ].join(',');
  });
  return [EMPLOYEE_YTD_HEADER.join(','), ...rows].join('\r\n');
}
