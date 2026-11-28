// @vitest-environment node
// Pay lines for any country: what is taken off a payslip and what the
// employer pays on top, the pay year of each country, and the year-to-date file.
import { describe, expect, it } from 'vitest';
import {
  COUNTRY_LINES, PAY_YEAR_STARTS, lineChanges, lineTotals, linesFor, payLinesCsv, payYearOf, tidyLines, yearStartFor, yearToDateLines,
  type LinePayslip, type PayLine,
} from '@/lib/payLines';

const line = (label: string, kind: PayLine['kind'], amount: number): PayLine => ({ label, kind, amount });
const slip = (over: Partial<LinePayslip> = {}): LinePayslip => ({
  userId: 'u1', name: 'Elena Rossi', payDate: '2026-11-30', grossPay: 3000, taxPaid: 400, netPay: 2300, lines: [], ...over,
});

describe('the pay year', () => {
  it('starts on the day each country counts from', () => {
    expect(yearStartFor('GB')).toBe('04-06');
    expect(yearStartFor('IN')).toBe('04-01');
    expect(yearStartFor('PK')).toBe('07-01');
    expect(yearStartFor('AU')).toBe('07-01');
    expect(yearStartFor('US')).toBe('01-01');
    expect(yearStartFor('DE')).toBe('01-01');
    expect(yearStartFor(undefined)).toBe('01-01');
  });

  it('offers only real starts, and each is a month and a day', () => {
    for (const start of PAY_YEAR_STARTS) expect(start.value).toMatch(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
    expect(PAY_YEAR_STARTS.map((s) => s.value)).toContain('01-01');
  });

  it('is the twelve months from that day', () => {
    expect(payYearOf('2026-11-30', '01-01')).toEqual({ start: '2026-01-01', end: '2026-12-31', label: '2026' });
    expect(payYearOf('2026-11-30', '07-01')).toEqual({ start: '2026-07-01', end: '2027-06-30', label: '2026/27' });
    expect(payYearOf('2026-06-30', '07-01').label).toBe('2025/26');
    expect(payYearOf('2026-04-05', '04-06')).toEqual({ start: '2025-04-06', end: '2026-04-05', label: '2025/26' });
    // A start that is not one falls back to the calendar year.
    expect(payYearOf('2026-11-30', 'soon').label).toBe('2026');
  });
});

describe('the usual lines of a country', () => {
  it('are offered for many countries, and for any other country too', () => {
    for (const code of ['GB', 'US', 'PK', 'IN', 'AE', 'SA', 'CA', 'AU', 'DE', 'FR']) expect(COUNTRY_LINES[code]?.lines.length, code).toBeGreaterThan(0);
    expect(linesFor('BR').length).toBeGreaterThan(0);
    expect(linesFor('BR')).toEqual(linesFor(undefined));
  });

  it('name what is taken off the pay and what the employer pays, with no amount: amounts are typed', () => {
    const uk = linesFor('GB');
    expect(uk).toContainEqual({ label: 'National Insurance (employee)', kind: 'deduction', amount: 0 });
    expect(uk).toContainEqual({ label: 'National Insurance (employer)', kind: 'employer', amount: 0 });
    expect(linesFor('PK').map((l) => l.label)).toContain('EOBI (employee)');
    expect(linesFor('US').map((l) => l.label)).toContain('Social Security (employee)');
    for (const code of Object.keys(COUNTRY_LINES)) for (const l of COUNTRY_LINES[code].lines) expect(['deduction', 'employer']).toContain(l.kind);
  });
});

describe('the lines of a payslip', () => {
  it('are added up by what they are', () => {
    expect(lineTotals([line('Social security (employee)', 'deduction', 210.4), line('Pension (employee)', 'deduction', 150), line('Social security (employer)', 'employer', 380)]))
      .toEqual({ deductions: 360.4, employer: 380 });
    expect(lineTotals([])).toEqual({ deductions: 0, employer: 0 });
  });

  it('are tidied before they are kept: no empty names, no amounts below zero, one of a name and kind', () => {
    expect(tidyLines([
      line('  Pension (employee) ', 'deduction', 150.456), line('', 'deduction', 10), line('Health insurance', 'deduction', -5),
      line('pension (employee)', 'deduction', 20), line('Pension (employee)', 'employer', 90),
    ])).toEqual([line('Pension (employee)', 'deduction', 170.46), line('Health insurance', 'deduction', 0), line('Pension (employee)', 'employer', 90)]);
  });
});

describe('saving the lines of a payslip', () => {
  const stored = [
    { lineId: 'a', ...line('EOBI (employee)', 'deduction', 10), position: 0 },
    { lineId: 'b', ...line('EOBI (employer)', 'employer', 50), position: 1 },
    { lineId: 'c', ...line('Health insurance', 'deduction', 30), position: 2 },
  ];

  it('changes the lines that differ, adds the new ones and removes the ones that are gone', () => {
    const changes = lineChanges(stored, [line('EOBI (employee)', 'deduction', 12), line('EOBI (employer)', 'employer', 50), line('Provident fund (employee)', 'deduction', 160)]);
    expect(changes.change).toEqual([{ lineId: 'a', label: 'EOBI (employee)', amount: 12, position: 0 }]);
    expect(changes.add).toEqual([{ label: 'Provident fund (employee)', kind: 'deduction', amount: 160, position: 2 }]);
    expect(changes.remove).toEqual(['c']);
  });

  it('does nothing when nothing changed', () => {
    expect(lineChanges(stored, stored.map(({ label, kind, amount }) => ({ label, kind, amount })))).toEqual({ change: [], add: [], remove: [] });
  });

  it('knows a line by its name and kind whatever the capitals, and keeps the new spelling and place', () => {
    const changes = lineChanges(stored, [line('Health Insurance', 'deduction', 30), line('eobi (employee)', 'employer', 5)]);
    expect(changes.change).toEqual([{ lineId: 'c', label: 'Health Insurance', amount: 30, position: 0 }]);
    // Same name, other kind: a line of its own.
    expect(changes.add).toEqual([{ label: 'eobi (employee)', kind: 'employer', amount: 5, position: 1 }]);
    expect(changes.remove).toEqual(['a', 'b']);
  });

  it('tidies what is to be kept first', () => {
    expect(lineChanges([], [line(' Pension ', 'deduction', 10), line('pension', 'deduction', 5), line('', 'employer', 9)]).add)
      .toEqual([{ label: 'Pension', kind: 'deduction', amount: 15, position: 0 }]);
  });
});

describe('the year to date', () => {
  const year = [
    slip({ payDate: '2026-07-31', grossPay: 3000, taxPaid: 400, lines: [line('EOBI (employee)', 'deduction', 10), line('EOBI (employer)', 'employer', 50)] }),
    slip({ payDate: '2026-08-31', grossPay: 3200, taxPaid: 440, lines: [line('EOBI (employee)', 'deduction', 10), line('Provident fund (employee)', 'deduction', 160)] }),
    slip({ payDate: '2026-06-30', grossPay: 9999, taxPaid: 999, lines: [line('EOBI (employee)', 'deduction', 999)] }),
    slip({ userId: 'u2', name: 'Tom', payDate: '2026-08-31', grossPay: 1000, taxPaid: 50 }),
  ];

  it('adds up one person’s payslips of the pay year, up to the pay day asked for', () => {
    const ytd = yearToDateLines(year, 'u1', '2026-08-31', '07-01');
    expect(ytd.grossPay).toBe(6200);
    expect(ytd.taxPaid).toBe(840);
    expect(ytd.payslips).toBe(2);
    expect(ytd.lines).toEqual({ 'deduction|EOBI (employee)': 20, 'employer|EOBI (employer)': 50, 'deduction|Provident fund (employee)': 160 });
  });

  it('counts from the country’s own first day', () => {
    // With a calendar year the June payslip is in the same year.
    expect(yearToDateLines(year, 'u1', '2026-08-31', '01-01').grossPay).toBe(16199);
  });
});

describe('the year-to-date file', () => {
  it('has a column for each line the run uses, for this pay day and for the year so far', () => {
    const july = slip({ payDate: '2026-07-31', grossPay: 3000, taxPaid: 400, netPay: 2590, lines: [line('EOBI (employee)', 'deduction', 10), line('EOBI (employer)', 'employer', 50)] });
    const august = slip({ payDate: '2026-08-31', grossPay: 3200, taxPaid: 440, netPay: 2590, lines: [line('EOBI (employee)', 'deduction', 10), line('Provident fund (employee)', 'deduction', 160)] });
    const lines = payLinesCsv([august], [july, august], '07-01').split('\r\n');
    expect(lines[0]).toBe('Employee,Pay date,Pay year,Gross pay,Gross pay YTD,Tax,Tax YTD,Net pay,EOBI (employee),EOBI (employee) YTD,Provident fund (employee),Provident fund (employee) YTD');
    expect(lines[1]).toBe('Elena Rossi,2026-08-31,2026/27,3200.00,6200.00,440.00,840.00,2590.00,10.00,20.00,160.00,160.00');
  });

  it('marks what the employer pays, quotes a name with a comma, and cannot be made to run a formula', () => {
    const one = slip({ name: '=Rossi, Elena', lines: [line('Pension', 'employer', 90)] });
    const lines = payLinesCsv([one], [one], '01-01').split('\r\n');
    expect(lines[0].endsWith('Pension (employer pays),Pension (employer pays) YTD')).toBe(true);
    expect(lines[1].startsWith(`"'=Rossi, Elena",`)).toBe(true);
  });
});
