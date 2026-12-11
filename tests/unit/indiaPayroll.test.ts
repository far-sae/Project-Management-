// India: the suggested PF and ESI amounts of a payslip, and the two files the
// owner uploads on the government portals (PF ECR text file, ESI contribution
// sheet). People and numbers are made up.
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  ECR_FIELDS, EMPTY_INDIA_FIGURES, ESI_HEADER, ESI_REASONS, INDIA_RULES, dayInWords, ecrProblems, ecrRowOf, esiContributionCsv, esiContributionRows,
  esiContributionXls, esiProblems, esiRowOf, indiaRulesFor, indiaRulesInWords, pfEcrText, suggestEsi, suggestPf, wageMonthOf,
  type EcrRow, type EsiRow, type IndiaStaff,
} from '@/lib/indiaPayroll';

const rules = INDIA_RULES;

describe('the rules in use', () => {
  it('are one dated block', () => {
    expect(rules.checkedOn).toBe('2026-12-11');
    expect(rules.fromWageMonth).toBe('2026-10');
    expect(rules.pf).toEqual({ wageCeiling: 25000, wageCeilingFrom: '2026-09-17', wageCeilingBefore: 15000, employeePercent: 12, epsPercent: 8.33, rounding: 'nearest-rupee' });
    expect(rules.esi).toEqual({ employeePercent: 0.75, employerPercent: 3.25, rounding: 'next-higher-rupee', wageLimit: 21000, wageLimitDisability: 25000 });
  });

  it('every value has its source, the day it was checked and how it was confirmed', () => {
    const values = ['fromWageMonth', ...Object.keys(rules.pf).map((key) => `pf.${key}`), ...Object.keys(rules.esi).map((key) => `esi.${key}`)];
    for (const value of values) {
      expect(rules.sources.filter((source) => source.values.includes(value)).length, value).toBeGreaterThan(0);
    }
    for (const source of rules.sources) {
      // Official pages first: the Gazette of India and the Government's press office.
      expect(source.url).toMatch(/^https:\/\/(egazette\.gov\.in|www\.pib\.gov\.in)\//);
      for (const url of source.also ?? []) expect(url).toMatch(/^https:\/\//);
      expect(source.checkedOn).toBe('2026-12-11');
      expect(['official', 'two-sources']).toContain(source.confirmed);
      // No source for a value that is not in the block.
      for (const value of source.values) expect(values).toContain(value);
    }
    // The wage ceiling is the one the Government's press release names, too.
    expect(rules.sources.find((source) => source.values.includes('pf.wageCeiling'))?.also).toContain('https://www.pib.gov.in/PressReleasePage.aspx?PRID=2313829');
  });

  it('are said in plain words for the screen: the limit, since when, and the day they were checked', () => {
    expect(dayInWords('2026-09-17')).toBe('17 September 2026');
    expect(dayInWords('2026-10')).toBe('October 2026');
    const now = indiaRulesInWords('2026-11');
    expect(now.suggested).toBe(true);
    expect(now.lines[0]).toBe('PF is worked out on wages up to ₹25,000 a month (the limit since 17 September 2026): 12% from the employee and 12% from the employer, of which 8.33% goes to pension.');
    expect(now.lines).toContain('ESI is 0.75% of wages from the employee, rounded up to the next rupee.');
    expect(now.lines).toContain('Check with your accountant before filing.');
    expect(now.lines.at(-1)).toBe('Rules last checked on 11 December 2026.');
  });

  it('say in one line why a month before October 2026 has no suggestion', () => {
    for (const month of ['2026-09', '2026-08', '2025-03']) {
      expect(indiaRulesInWords(month)).toEqual({
        suggested: false,
        lines: ['No suggested amounts for a pay period before October 2026: the PF wage limit was ₹15,000 a month until 16 September 2026, and September 2026 is split between the old limit and the new one. Type the figures from your own calculation.'],
      });
    }
  });

  it('are offered only for the wage months they are known for', () => {
    expect(indiaRulesFor('2026-10')).toBe(rules);
    expect(indiaRulesFor('2026-12')).toBe(rules);
    // Before October 2026 the wage ceiling was another one (and September was split): no suggestion.
    expect(indiaRulesFor('2026-09')).toBeNull();
    expect(indiaRulesFor('2025-03')).toBeNull();
    expect(wageMonthOf(new Date(Date.UTC(2026, 10, 30)))).toBe('2026-11');
  });
});

describe('suggested PF amounts', () => {
  it('at the wage ceiling: 12% from the employee, 8.33% of it to pension, the rest of the employer’s 12% to PF', () => {
    expect(suggestPf({ grossWages: 25000, pfApplicable: true, epsMember: true }, rules)).toEqual({
      grossWages: 25000, epfWages: 25000, epsWages: 25000, edliWages: 25000, epfEe: 3000, epsEr: 2083, epfErDiff: 917,
    });
  });

  it('below the ceiling, to the nearest rupee', () => {
    expect(suggestPf({ grossWages: 20000, pfApplicable: true, epsMember: true }, rules)).toEqual({
      grossWages: 20000, epfWages: 20000, epsWages: 20000, edliWages: 20000, epfEe: 2400, epsEr: 1666, epfErDiff: 734,
    });
    // 12% of 18,446 is 2,213.52: fifty paise or more counts as the next rupee.
    expect(suggestPf({ grossWages: 18446, pfApplicable: true, epsMember: true }, rules).epfEe).toBe(2214);
    expect(suggestPf({ grossWages: 18437, pfApplicable: true, epsMember: true }, rules).epfEe).toBe(2212);
  });

  it('above the ceiling the PF wages stop at the ceiling', () => {
    expect(suggestPf({ grossWages: 36000, pfApplicable: true, epsMember: true }, rules)).toEqual({
      grossWages: 36000, epfWages: 25000, epsWages: 25000, edliWages: 25000, epfEe: 3000, epsEr: 2083, epfErDiff: 917,
    });
  });

  it('somebody who is not in the pension scheme: no pension, all of the employer’s 12% goes to PF', () => {
    expect(suggestPf({ grossWages: 35000, pfApplicable: true, epsMember: false }, rules)).toEqual({
      grossWages: 35000, epfWages: 25000, epsWages: 0, edliWages: 25000, epfEe: 3000, epsEr: 0, epfErDiff: 3000,
    });
  });

  it('keeps PF wages that were typed (basic pay and DA can be lower than gross)', () => {
    expect(suggestPf({ grossWages: 30000, epfWages: 15000, pfApplicable: true, epsMember: true }, rules)).toEqual({
      grossWages: 30000, epfWages: 15000, epsWages: 15000, edliWages: 15000, epfEe: 1800, epsEr: 1250, epfErDiff: 550,
    });
  });

  it('PF does not apply: only the gross wages', () => {
    expect(suggestPf({ grossWages: 22000.4, pfApplicable: false, epsMember: true }, rules)).toEqual({
      grossWages: 22000, epfWages: 0, epsWages: 0, edliWages: 0, epfEe: 0, epsEr: 0, epfErDiff: 0,
    });
  });
});

describe('suggested ESI amount', () => {
  it('is 0.75% of the wages, always up to the next rupee', () => {
    expect(suggestEsi({ wages: 18000, esiApplicable: true }, rules)).toEqual({ ipContribution: 135, employerContribution: 585, aboveLimit: false });
    expect(suggestEsi({ wages: 18001, esiApplicable: true }, rules).ipContribution).toBe(136); // 135.0075
    expect(suggestEsi({ wages: 15750, esiApplicable: true }, rules).employerContribution).toBe(512); // 511.875
  });

  it('says when the wages are above the limit, and takes nothing when ESI does not apply', () => {
    expect(suggestEsi({ wages: 21000, esiApplicable: true }, rules).aboveLimit).toBe(false);
    expect(suggestEsi({ wages: 21001, esiApplicable: true }, rules).aboveLimit).toBe(true);
    expect(suggestEsi({ wages: 18000, esiApplicable: false }, rules)).toEqual({ ipContribution: 0, employerContribution: 0, aboveLimit: false });
  });
});

const ecr = (over: Partial<EcrRow> = {}): EcrRow => ({
  uan: '100234567890', name: 'Priya Nair', grossWages: 28000, epfWages: 25000, epsWages: 25000, edliWages: 25000,
  epfEe: 3000, epsEr: 2083, epfErDiff: 917, ncpDays: 0, refundOfAdvances: 0, ...over,
});

describe('the PF ECR file', () => {
  it('has the eleven fields of EPFO’s format, in its order', () => {
    expect(ECR_FIELDS).toEqual([
      'UAN', 'Member Name', 'Gross Wages', 'EPF Wages', 'EPS Wages', 'EDLI Wages', 'EPF Contribution remitted',
      'EPS Contribution remitted', 'EPF and EPS Diff remitted', 'NCP Days', 'Refund of Advances',
    ]);
  });

  it('writes one line for each member, fields apart by #~#, no heading and no decimals', () => {
    const text = pfEcrText([ecr(), ecr({ uan: '100234567891', name: 'Arjun Mehta', grossWages: 20000, epfWages: 20000, epsWages: 20000, edliWages: 20000, epfEe: 2400, epsEr: 1666, epfErDiff: 734, ncpDays: 2 })]);
    expect(text).toBe(
      '100234567890#~#PRIYA NAIR#~#28000#~#25000#~#25000#~#25000#~#3000#~#2083#~#917#~#0#~#0\r\n' +
      '100234567891#~#ARJUN MEHTA#~#20000#~#20000#~#20000#~#20000#~#2400#~#1666#~#734#~#2#~#0',
    );
  });

  it('keeps only letters, spaces and dots of a name, so a name can never break the line', () => {
    const line = pfEcrText([ecr({ name: '  =José  M. #~# D’Souza-Rao\r\n(2) ' })]);
    expect(line.split('#~#')).toHaveLength(11);
    expect(line.split('#~#')[1]).toBe('JOSE M. DSOUZARAO');
  });

  it('rounds amounts to whole rupees', () => {
    expect(pfEcrText([ecr({ grossWages: 28000.5, epfEe: 2999.5, refundOfAdvances: 10.2 })]).split('#~#').slice(2)).toEqual(
      ['28001', '25000', '25000', '25000', '3000', '2083', '917', '0', '10'],
    );
  });

  it('finds what EPFO would refuse', () => {
    expect(ecrProblems([ecr()])).toEqual([]);
    expect(ecrProblems([])).toEqual(['Nobody on this run has PF figures.']);
    expect(ecrProblems([ecr({ uan: '12345' })])).toEqual(['Priya Nair: the UAN must be 12 digits.']);
    expect(ecrProblems([ecr(), ecr({ name: 'Arjun Mehta' })])).toEqual(['Arjun Mehta: the UAN 100234567890 is in the file twice.']);
    expect(ecrProblems([ecr({ epfWages: 30000 })])).toEqual(['Priya Nair: EPF wages are higher than gross wages.']);
    expect(ecrProblems([ecr({ epsWages: 26000 })])).toEqual(['Priya Nair: EPS wages are higher than EPF wages.']);
    expect(ecrProblems([ecr({ ncpDays: 32 })])).toEqual(['Priya Nair: NCP days must be a whole number from 0 to 31.']);
    expect(ecrProblems([ecr({ name: '12345' })])).toEqual(['A member has no name.']);
  });

  it('is made from a payslip’s figures and the person’s staff details', () => {
    const staff: IndiaStaff = { uan: '100234567890', pfMemberId: '', esicIpNumber: '5112345678', pfApplicable: true, epsMember: true, esiApplicable: true };
    const figures = { ...EMPTY_INDIA_FIGURES, grossWages: 28000, epfWages: 25000, epsWages: 25000, edliWages: 25000, epfEe: 3000, epsEr: 2083, epfErDiff: 917 };
    expect(ecrRowOf('Priya Nair', staff, figures)).toEqual(ecr());
    expect(ecrRowOf('Priya Nair', { ...staff, pfApplicable: false }, figures)).toBeNull();
    expect(ecrRowOf('Priya Nair', staff, undefined)).toBeNull();
  });
});

const esi = (over: Partial<EsiRow> = {}): EsiRow => ({ ipNumber: '5112345678', name: 'Priya Nair', days: 26, wages: 18000, reasonCode: 0, lastWorkingDay: null, ...over });

describe('the ESI contribution file', () => {
  it('has the columns of ESIC’s monthly contribution template, in its order', () => {
    expect(ESI_HEADER).toHaveLength(6);
    expect(ESI_HEADER[0]).toBe('IP Number (10 Digits)');
    expect(ESI_HEADER[1]).toBe('IP Name ( Only alphabets and space )');
    expect(ESI_HEADER[2]).toBe('No of Days for which wages paid/payable during the month');
    expect(ESI_HEADER[3]).toBe('Total Monthly Wages');
    expect(ESI_HEADER[4]).toMatch(/^Reason Code for Zero workings days/);
    expect(ESI_HEADER[5]).toMatch(/^Last Working Day/);
    expect(ESI_REASONS.map((r) => r.code)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it('writes one row for each insured person', () => {
    const rows = esiContributionCsv([esi(), esi({ ipNumber: '5112345679', name: 'Arjun Mehta', days: 0, wages: 0, reasonCode: 2, lastWorkingDay: '2026-11-14' })]).split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toBe('5112345678,Priya Nair,26,18000,0,');
    expect(rows[2]).toBe('5112345679,Arjun Mehta,0,0,2,14/11/2026');
  });

  it('rounds part of a day up, and leaves out a reason and a last day that do not belong', () => {
    // A reason and a last working day are only for a month with no paid days.
    expect(esiContributionCsv([esi({ days: 12.5, reasonCode: 2, lastWorkingDay: '2026-11-14' })]).split('\r\n')[1]).toBe('5112345678,Priya Nair,13,18000,0,');
    // "On leave" has no last working day.
    expect(esiContributionCsv([esi({ days: 0, wages: 0, reasonCode: 1, lastWorkingDay: '2026-11-14' })]).split('\r\n')[1]).toBe('5112345678,Priya Nair,0,0,1,');
    expect(esiContributionCsv([esi({ wages: 18000.5 })]).split('\r\n')[1]).toBe('5112345678,Priya Nair,26,18000.50,0,');
  });

  it('can never start a formula in a spreadsheet', () => {
    const row = esiContributionCsv([esi({ name: '=HYPERLINK("http://x.example","Priya")', ipNumber: '+5112345678' })]).split('\r\n')[1]!;
    expect(row).toBe('5112345678,HYPERLINKhttpxexamplePriya,26,18000,0,');
    for (const cell of row.split(',')) expect(cell).not.toMatch(/^[=+\-@\t\r]/);
  });

  it('gives the same rows as plain values, the heading first, for the Excel file', () => {
    const rows = esiContributionRows([esi(), esi({ ipNumber: '5112345679', name: 'Arjun Mehta', days: 0, wages: 0, reasonCode: 2, lastWorkingDay: '2026-11-14' })]);
    expect(rows).toEqual([
      [...ESI_HEADER],
      ['5112345678', 'Priya Nair', '26', '18000', '0', ''],
      ['5112345679', 'Arjun Mehta', '0', '0', '2', '14/11/2026'],
    ]);
    // Never the start of a formula here either.
    const evil = esiContributionRows([esi({ name: '=HYPERLINK("http://x.example","Priya")', ipNumber: '+5112345678' })])[1]!;
    expect(evil).toEqual(['5112345678', 'HYPERLINKhttpxexamplePriya', '26', '18000', '0', '']);
  });

  it('finds what ESIC would refuse', () => {
    expect(esiProblems([esi()])).toEqual([]);
    expect(esiProblems([])).toEqual(['Nobody on this run has ESI figures.']);
    expect(esiProblems([esi({ ipNumber: '12345' })])).toEqual(['Priya Nair: the IP number must be 10 digits.']);
    expect(esiProblems([esi(), esi({ name: 'Arjun Mehta' })])).toEqual(['Arjun Mehta: the IP number 5112345678 is in the file twice.']);
    expect(esiProblems([esi({ days: 32 })])).toEqual(['Priya Nair: the days must be from 0 to 31.']);
    expect(esiProblems([esi({ days: 0, wages: 0, reasonCode: 2, lastWorkingDay: null })])).toEqual(['Priya Nair: give the last working day for this reason.']);
    expect(esiProblems([esi({ days: 0, wages: 0, reasonCode: 14 })])).toEqual(['Priya Nair: the reason code is not one of ESIC’s.']);
  });

  it('is made from a payslip’s figures and the person’s staff details', () => {
    const staff: IndiaStaff = { uan: '', pfMemberId: '', esicIpNumber: '5112345678', pfApplicable: false, epsMember: true, esiApplicable: true };
    const figures = { ...EMPTY_INDIA_FIGURES, esiDays: 26, esiWages: 18000, esiIpContribution: 135 };
    expect(esiRowOf('Priya Nair', staff, figures)).toEqual(esi());
    expect(esiRowOf('Priya Nair', { ...staff, esiApplicable: false }, figures)).toBeNull();
  });
});

describe('the ESI contribution file as Excel 97-2003 (.xls)', () => {
  const people = [
    // An IP number that starts with zeros: as a number it would lose them.
    esi({ ipNumber: '0012345678' }),
    esi({ ipNumber: '5112345679', name: 'Arjun Mehta', days: 0, wages: 0, reasonCode: 2, lastWorkingDay: '2026-11-14' }),
    esi({ ipNumber: '5112345680', name: 'Meera Pillai', days: 12.5, wages: 9000.5 }),
  ];
  const read = async (rows: EsiRow[]) => {
    const bytes = await esiContributionXls(rows);
    return { bytes, book: XLSX.read(bytes, { type: 'array', cellNF: true, cellFormula: true }) };
  };
  const cells = (sheet: XLSX.WorkSheet) => Object.keys(sheet).filter((key) => !key.startsWith('!')).map((key) => ({ at: key, ...(sheet[key] as XLSX.CellObject) }));

  it('is a real Excel 97-2003 file, not text with another name', async () => {
    const { bytes } = await read(people);
    expect(bytes).toBeInstanceOf(Uint8Array);
    // Every .xls starts with these eight bytes (the compound file that holds the workbook).
    expect([...bytes.slice(0, 8)]).toEqual([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  });

  it('has one sheet, with ESIC’s six headings in the first row', async () => {
    const { book } = await read(people);
    expect(book.SheetNames).toEqual(['Sheet1']);
    const sheet = book.Sheets.Sheet1!;
    expect(sheet['!ref']).toBe('A1:F4');
    expect(['A1', 'B1', 'C1', 'D1', 'E1', 'F1'].map((at) => (sheet[at] as XLSX.CellObject).v)).toEqual([...ESI_HEADER]);
  });

  it('keeps every cell as text, so an IP number keeps its zeros and all ten digits', async () => {
    const { book } = await read(people);
    const sheet = book.Sheets.Sheet1!;
    for (const cell of cells(sheet)) {
      expect(cell.t, cell.at).toBe('s'); // text, never a number or a date
      expect(cell.z, cell.at).toBe('@'); // the "Text" format of Excel
      expect(cell.f, cell.at).toBeUndefined(); // and never a formula
    }
    expect((sheet.A2 as XLSX.CellObject).v).toBe('0012345678');
    expect((sheet.A3 as XLSX.CellObject).v).toBe('5112345679');
  });

  it('has the right values in each row: days, wages, reason code and the last working day as DD/MM/YYYY', async () => {
    const { book } = await read(people);
    const rows = XLSX.utils.sheet_to_json<string[]>(book.Sheets.Sheet1!, { header: 1, raw: true, defval: '' });
    expect(rows.slice(1)).toEqual([
      ['0012345678', 'Priya Nair', '26', '18000', '0', ''],
      ['5112345679', 'Arjun Mehta', '0', '0', '2', '14/11/2026'],
      ['5112345680', 'Meera Pillai', '13', '9000.50', '0', ''],
    ]);
    // A last working day that is not given is an empty cell.
    expect(book.Sheets.Sheet1!.F2).toBeUndefined();
  });

  it('can never hold a formula, whatever a name looks like', async () => {
    const { book } = await read([esi({ name: '=HYPERLINK("http://x.example","Priya")', ipNumber: '+5112345678' })]);
    const sheet = book.Sheets.Sheet1!;
    expect((sheet.B2 as XLSX.CellObject).v).toBe('HYPERLINKhttpxexamplePriya');
    for (const cell of cells(sheet)) {
      expect(cell.f).toBeUndefined();
      expect(String(cell.v)).not.toMatch(/^[=+\-@\t\r]/);
    }
  });
});
