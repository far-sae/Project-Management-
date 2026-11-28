// Pay lines: what is taken off a payslip and what the employer pays on top,
// for any country. A line is a name and an amount ("Social security
// (employee)", 210.40). Every country names its own lines; the usual ones of
// some countries are offered as a start.
//
// Nothing here works out an amount. Rates and thresholds differ by country
// and change every year: the amounts are typed in from the payroll
// calculation, and this code keeps them, adds them up and writes them out.

/** 'deduction' is taken off the employee's pay. 'employer' is paid by the employer on top, and is never taken off. */
export type PayLineKind = 'deduction' | 'employer';

export interface PayLine {
  label: string;
  kind: PayLineKind;
  /** In the payslip's own currency. */
  amount: number;
}

export const KIND_LABEL: Record<PayLineKind, string> = { deduction: 'Taken off the pay', employer: 'Paid by the employer' };
export const LINE_LABEL_MAX = 80;

const round = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;
const two = (n: number): string => String(n).padStart(2, '0');

// ── the pay year ────────────────────────────────────────────────────────────

/** The days a pay (tax) year can start on, as "month-day". */
export const PAY_YEAR_STARTS: Array<{ value: string; label: string }> = [
  { value: '01-01', label: '1 January' },
  { value: '03-01', label: '1 March' },
  { value: '04-01', label: '1 April' },
  { value: '04-06', label: '6 April' },
  { value: '07-01', label: '1 July' },
  { value: '10-01', label: '1 October' },
];

/** Countries whose tax year does not start on 1 January. */
const YEAR_START: Record<string, string> = {
  GB: '04-06', IN: '04-01', NZ: '04-01', HK: '04-01', JP: '04-01', SG: '01-01', ZA: '03-01',
  AU: '07-01', PK: '07-01', BD: '07-01', EG: '07-01', KE: '07-01', NP: '07-16',
};

/** The day the pay year of a country starts on. A country that is not listed counts from 1 January. */
export function yearStartFor(country: string | null | undefined): string {
  const start = YEAR_START[(country ?? '').trim().toUpperCase()];
  // Only starts the page can show are used: an unusual one falls back to the nearest listed month.
  return start && PAY_YEAR_STARTS.some((s) => s.value === start) ? start : start ? `${start.slice(0, 2)}-01` : '01-01';
}

const START = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** The pay year a day falls in, for a year that starts on `start` ("04-06"). */
export function payYearOf(day: string, start: string): { start: string; end: string; label: string } {
  const from = START.test(start) ? start : '01-01';
  const year = Number(day.slice(0, 4));
  const first = day >= `${year}-${from}` ? year : year - 1;
  const begins = `${first}-${from}`;
  const ends = new Date(Date.UTC(first + 1, Number(from.slice(0, 2)) - 1, Number(from.slice(3, 5))) - 86_400_000);
  const end = `${ends.getUTCFullYear()}-${two(ends.getUTCMonth() + 1)}-${two(ends.getUTCDate())}`;
  return { start: begins, end, label: from === '01-01' ? String(first) : `${first}/${two((first + 1) % 100)}` };
}

// ── the usual lines of a country ────────────────────────────────────────────

const d = (label: string): PayLine => ({ label, kind: 'deduction', amount: 0 });
const e = (label: string): PayLine => ({ label, kind: 'employer', amount: 0 });

/**
 * Lines a payslip usually has in a country: names only. Income tax is not
 * among them: it is the payslip's own tax field. They are a start to change,
 * not a statement of what the law asks.
 */
export const COUNTRY_LINES: Record<string, { name: string; lines: PayLine[] }> = {
  GB: { name: 'United Kingdom', lines: [d('National Insurance (employee)'), e('National Insurance (employer)'), d('Pension (employee)'), e('Pension (employer)'), d('Student loan')] },
  US: { name: 'United States', lines: [d('State income tax'), d('Social Security (employee)'), d('Medicare (employee)'), e('Social Security (employer)'), e('Medicare (employer)'), e('Unemployment tax (employer)'), d('401(k) (employee)'), e('401(k) (employer)'), d('Health insurance')] },
  CA: { name: 'Canada', lines: [d('Provincial income tax'), d('CPP (employee)'), e('CPP (employer)'), d('EI (employee)'), e('EI (employer)')] },
  PK: { name: 'Pakistan', lines: [d('EOBI (employee)'), e('EOBI (employer)'), d('Provident fund (employee)'), e('Provident fund (employer)'), e('Social security (employer)')] },
  IN: { name: 'India', lines: [d('Provident fund (employee)'), e('Provident fund (employer)'), d('ESI (employee)'), e('ESI (employer)'), d('Professional tax')] },
  BD: { name: 'Bangladesh', lines: [d('Provident fund (employee)'), e('Provident fund (employer)')] },
  AE: { name: 'United Arab Emirates', lines: [d('Pension, GPSSA (employee)'), e('Pension, GPSSA (employer)'), e('End of service gratuity (set aside)')] },
  SA: { name: 'Saudi Arabia', lines: [d('GOSI (employee)'), e('GOSI (employer)')] },
  AU: { name: 'Australia', lines: [e('Superannuation (employer)'), d('Salary sacrifice')] },
  NZ: { name: 'New Zealand', lines: [d('KiwiSaver (employee)'), e('KiwiSaver (employer)'), d('ACC levy')] },
  IE: { name: 'Ireland', lines: [d('PRSI (employee)'), e('PRSI (employer)'), d('USC'), d('Pension (employee)'), e('Pension (employer)')] },
  DE: { name: 'Germany', lines: [d('Pension insurance (employee)'), e('Pension insurance (employer)'), d('Health insurance (employee)'), e('Health insurance (employer)'), d('Unemployment insurance (employee)'), e('Unemployment insurance (employer)'), d('Care insurance (employee)'), e('Care insurance (employer)'), d('Solidarity surcharge'), d('Church tax')] },
  FR: { name: 'France', lines: [d('Social contributions (employee)'), e('Social contributions (employer)')] },
  ES: { name: 'Spain', lines: [d('Social security (employee)'), e('Social security (employer)')] },
  IT: { name: 'Italy', lines: [d('INPS (employee)'), e('INPS (employer)'), e('TFR (set aside)')] },
  NL: { name: 'Netherlands', lines: [d('Pension (employee)'), e('Pension (employer)'), e('Employee insurance (employer)'), e('Health insurance act (employer)')] },
  ZA: { name: 'South Africa', lines: [d('UIF (employee)'), e('UIF (employer)'), e('Skills development levy (employer)'), d('Pension (employee)'), e('Pension (employer)')] },
  NG: { name: 'Nigeria', lines: [d('Pension (employee)'), e('Pension (employer)'), d('National Housing Fund')] },
  PH: { name: 'Philippines', lines: [d('SSS (employee)'), e('SSS (employer)'), d('PhilHealth (employee)'), e('PhilHealth (employer)'), d('Pag-IBIG (employee)'), e('Pag-IBIG (employer)')] },
  SG: { name: 'Singapore', lines: [d('CPF (employee)'), e('CPF (employer)'), e('Skills development levy (employer)')] },
  MY: { name: 'Malaysia', lines: [d('EPF (employee)'), e('EPF (employer)'), d('SOCSO (employee)'), e('SOCSO (employer)'), d('EIS (employee)'), e('EIS (employer)')] },
};

/** For a country that is not listed: the lines most countries have in some form. */
const ANY_COUNTRY: PayLine[] = [d('Social security (employee)'), e('Social security (employer)'), d('Pension (employee)'), e('Pension (employer)'), d('Health insurance')];

/** The usual lines of a country (a fresh copy each time), or the general ones. */
export function linesFor(country: string | null | undefined): PayLine[] {
  const found = COUNTRY_LINES[(country ?? '').trim().toUpperCase()];
  return (found ? found.lines : ANY_COUNTRY).map((line) => ({ ...line }));
}

// ── the lines of one payslip ────────────────────────────────────────────────

export function lineTotals(lines: PayLine[]): { deductions: number; employer: number } {
  let deductions = 0;
  let employer = 0;
  for (const line of lines) {
    if (line.kind === 'deduction') deductions += Number(line.amount) || 0;
    else employer += Number(line.amount) || 0;
  }
  return { deductions: round(deductions), employer: round(employer) };
}

const keyOf = (line: Pick<PayLine, 'label' | 'kind'>): string => `${line.kind}|${line.label}`;

/**
 * The lines as they are kept: names trimmed, a line without a name left out,
 * no amount below zero, and two lines of the same name and kind (whatever the
 * capitals) made one.
 */
export function tidyLines(lines: PayLine[]): PayLine[] {
  const out: PayLine[] = [];
  for (const line of lines) {
    const label = line.label.replace(/\s+/g, ' ').trim().slice(0, LINE_LABEL_MAX);
    if (!label) continue;
    const kind: PayLineKind = line.kind === 'employer' ? 'employer' : 'deduction';
    const amount = Math.max(0, Number(line.amount) || 0);
    const same = out.find((o) => o.kind === kind && o.label.toLowerCase() === label.toLowerCase());
    if (same) same.amount = round(same.amount + amount);
    else out.push({ label, kind, amount: round(amount) });
  }
  return out;
}

/** A line as it is kept: with its own id and its place on the payslip. */
export interface StoredLine extends PayLine {
  lineId: string;
  position: number;
}

export interface LineChanges {
  /** Kept lines whose amount, spelling or place is different now. */
  change: Array<{ lineId: string; label: string; amount: number; position: number }>;
  add: Array<PayLine & { position: number }>;
  /** Ids of the kept lines that are gone. */
  remove: string[];
}

/**
 * What has to be written so the kept lines of a payslip become `next`. A line
 * is known by its name and kind, whatever the capitals, so a changed amount
 * changes the line it was typed on. No line is taken away and put back.
 */
export function lineChanges(stored: StoredLine[], next: PayLine[]): LineChanges {
  const same = (a: Pick<PayLine, 'label' | 'kind'>, b: Pick<PayLine, 'label' | 'kind'>): boolean => a.kind === b.kind && a.label.toLowerCase() === b.label.toLowerCase();
  const wanted = tidyLines(next);
  const out: LineChanges = { change: [], add: [], remove: [] };
  wanted.forEach((line, position) => {
    const kept = stored.find((s) => same(s, line));
    if (!kept) out.add.push({ ...line, position });
    else if (kept.label !== line.label || Math.abs(kept.amount - line.amount) > 0.004 || kept.position !== position) {
      out.change.push({ lineId: kept.lineId, label: line.label, amount: line.amount, position });
    }
  });
  out.remove = stored.filter((s) => !wanted.some((line) => same(s, line))).map((s) => s.lineId);
  return out;
}

// ── the year to date ────────────────────────────────────────────────────────

/** One person's payslip of one run, as the sums read it. `payDate` is "2026-11-30". */
export interface LinePayslip {
  userId: string;
  name: string;
  payDate: string;
  grossPay: number;
  taxPaid: number;
  netPay: number;
  lines: PayLine[];
}

export interface YearToDateLines {
  grossPay: number;
  taxPaid: number;
  payslips: number;
  /** Each line added up, by "kind|label". */
  lines: Record<string, number>;
}

/** One person's figures added up over the pay year of `payDate`, up to and including that day. A payslip in the list twice counts once. */
export function yearToDateLines(payslips: LinePayslip[], userId: string, payDate: string, start: string): YearToDateLines {
  const year = payYearOf(payDate, start);
  const total: YearToDateLines = { grossPay: 0, taxPaid: 0, payslips: 0, lines: {} };
  const seen = new Set<string>();
  for (const p of payslips) {
    if (p.userId !== userId || p.payDate < year.start || p.payDate > payDate) continue;
    if (seen.has(p.payDate)) continue;
    seen.add(p.payDate);
    total.grossPay += p.grossPay;
    total.taxPaid += p.taxPaid;
    total.payslips += 1;
    for (const line of p.lines) total.lines[keyOf(line)] = (total.lines[keyOf(line)] ?? 0) + (Number(line.amount) || 0);
  }
  total.grossPay = round(total.grossPay);
  total.taxPaid = round(total.taxPaid);
  for (const key of Object.keys(total.lines)) total.lines[key] = round(total.lines[key]);
  return total;
}

const money = (n: number): string => round(n).toFixed(2);
/** Words a person typed: quoted when they need it, and never the start of a formula in a spreadsheet. */
const words = (value: string): string => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n']/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/**
 * The year-to-date file of one run: a row for each of its payslips, with gross
 * pay and tax, and for every line the run uses the amount of this pay day and
 * the sum of the pay year so far. `year` is every payslip that may count.
 */
export function payLinesCsv(run: LinePayslip[], year: LinePayslip[], start: string): string {
  // The lines the run uses, in the order they first appear: what is taken off the pay first, then what the employer pays.
  const columns: Array<Pick<PayLine, 'label' | 'kind'>> = [];
  for (const kind of ['deduction', 'employer'] as const) {
    for (const p of run) for (const line of p.lines) {
      if (line.kind === kind && !columns.some((c) => keyOf(c) === keyOf(line))) columns.push({ label: line.label, kind });
    }
  }
  const title = (c: Pick<PayLine, 'label' | 'kind'>): string => (c.kind === 'employer' && !/employer/i.test(c.label) ? `${c.label} (employer pays)` : c.label);
  const header = [
    'Employee', 'Pay date', 'Pay year', 'Gross pay', 'Gross pay YTD', 'Tax', 'Tax YTD', 'Net pay',
    ...columns.flatMap((c) => [words(title(c)), words(`${title(c)} YTD`)]),
  ];
  const rows = run.map((p) => {
    const ytd = yearToDateLines([...year, p], p.userId, p.payDate, start);
    const own = new Map(p.lines.map((line) => [keyOf(line), Number(line.amount) || 0]));
    return [
      words(p.name), p.payDate, payYearOf(p.payDate, start).label, money(p.grossPay), money(ytd.grossPay), money(p.taxPaid), money(ytd.taxPaid), money(p.netPay),
      ...columns.flatMap((c) => [money(own.get(keyOf(c)) ?? 0), money(ytd.lines[keyOf(c)] ?? 0)]),
    ].join(',');
  });
  return [header.join(','), ...rows].join('\r\n');
}
