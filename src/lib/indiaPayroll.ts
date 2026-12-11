// India: the provident fund (PF) and employees' state insurance (ESI) figures
// of a payslip, the amounts the app can suggest for them, and the two files
// the owner uploads on the government portals each month.
//
// No official upload API exists (see reports/Payroll tax APIs by country.md):
// the app makes the files, the owner uploads them and pays on the portals.
// The suggested amounts are a help for typing. They are never filed by the
// app, every figure stays editable, and the screen says "suggested — check
// before filing".

// ── The rules in use: one dated block ──────────────────────────────────────
//
// Read on 11 December 2026 in the Gazette of India (egazette.gov.in). Change
// this block, and only this block, when a rule changes; give the new block
// the wage month it starts with.
//
// What is NOT here because it could not be read on an official page, and so
// is not suggested: PF administration charges, the EDLI contribution amount,
// the lower 10% PF rate of some industries, the ESI exemption for low daily
// wages, and the split of September 2026 between the old and new ceiling.
export const INDIA_RULES = {
  checkedOn: '2026-12-11',
  /** The first wage month these rules are used for. Earlier months had another wage ceiling (and September 2026 was split): no suggestion. */
  fromWageMonth: '2026-10',
  pf: {
    /** Rs 25,000 a month from 17 September 2026 (S.O. 5109(E)); Rs 15,000 before. */
    wageCeiling: 25000,
    /** Employee and employer each (S.O. 3582(E)). */
    employeePercent: 12,
    /**
     * Of the employer's 12%, the part for the pension scheme (EPS), on wages up
     * to the ceiling. The notification says "eight and one-third per cent"
     * (S.O. 3580(E)); EPFO's ECR and its own examples use 8.33% (Rs 2,083 on
     * Rs 25,000, Rs 1,666 on Rs 20,000), so the file does too.
     */
    epsPercent: 8.33,
  },
  esi: {
    /** Of the wages, each "rounded to the next higher rupee" (Social Security (Central) Rules 2026, rule 19). */
    employeePercent: 0.75,
    employerPercent: 3.25,
    /** Covered up to Rs 21,000 a month (Rs 25,000 for a person with a disability): S.O. 6339(E). */
    wageLimit: 21000,
    wageLimitDisability: 25000,
  },
  sources: [
    { what: 'PF wage ceiling of Rs 25,000 a month, from 17 September 2026 (S.O. 5109(E))', url: 'https://egazette.gov.in/WriteReadData/2026/276299.pdf' },
    { what: 'PF: 12% from the employee and from the employer (S.O. 3582(E))', url: 'https://egazette.gov.in/WriteReadData/2026/274112.pdf' },
    { what: 'Pension (EPS): eight and one-third per cent of wages up to the ceiling (S.O. 3580(E); EPS 2026, paragraph 4)', url: 'https://egazette.gov.in/WriteReadData/2026/274111.pdf' },
    { what: 'PF amounts to the nearest rupee, fifty paise or more counted as the next rupee; contribution limited to the wage ceiling (EPF Scheme 2026, paragraph 18)', url: 'https://egazette.gov.in/WriteReadData/2026/273957.pdf' },
    { what: 'ESI: 0.75% from the employee, 3.25% from the employer, each rounded to the next higher rupee (Social Security (Central) Rules 2026, rule 19)', url: 'https://egazette.gov.in/WriteReadData/2026/272366.pdf' },
    { what: 'ESI wage limit of Rs 21,000 a month (S.O. 6339(E))', url: 'https://egazette.gov.in/WriteReadData/2026/278112.pdf' },
  ],
} as const;

export type IndiaRules = typeof INDIA_RULES;

/** "2026-11" for a run whose period ends in November 2026 (the run's dates are kept as midnight UTC). */
export const wageMonthOf = (periodEnd: Date): string => periodEnd.toISOString().slice(0, 7);

/** The rules for a wage month ("2026-11"), or null when the month is before the rules that are known. */
export function indiaRulesFor(wageMonth: string): IndiaRules | null {
  return wageMonth >= INDIA_RULES.fromWageMonth ? INDIA_RULES : null;
}

// ── What is kept ───────────────────────────────────────────────────────────

/** One employee's India details, kept with the person and used on every run. */
export interface IndiaStaff {
  /** Universal Account Number of EPFO: 12 digits. */
  uan: string;
  /** PF member ID (optional; the ECR file goes by UAN). */
  pfMemberId: string;
  /** ESIC insurance (IP) number: 10 digits. */
  esicIpNumber: string;
  pfApplicable: boolean;
  /** In the pension scheme (EPS). Somebody who joined PF above the wage ceiling is not. */
  epsMember: boolean;
  esiApplicable: boolean;
}

export const EMPTY_INDIA_STAFF: IndiaStaff = { uan: '', pfMemberId: '', esicIpNumber: '', pfApplicable: true, epsMember: true, esiApplicable: false };

/** What is wrong with a person's India details, by field. */
export function indiaStaffProblems(staff: IndiaStaff): Partial<Record<'uan' | 'pfMemberId' | 'esicIpNumber', string>> {
  const out: Partial<Record<'uan' | 'pfMemberId' | 'esicIpNumber', string>> = {};
  if (staff.uan && !/^\d{12}$/.test(staff.uan)) out.uan = 'A UAN is 12 numbers.';
  if (staff.pfMemberId && !/^[A-Za-z0-9][A-Za-z0-9 /-]{0,39}$/.test(staff.pfMemberId)) out.pfMemberId = 'Use letters and numbers only, up to 40 characters.';
  if (staff.esicIpNumber && !/^\d{10}$/.test(staff.esicIpNumber)) out.esicIpNumber = 'An ESIC IP number is 10 numbers.';
  return out;
}

/** The India figures of one payslip. Amounts are in rupees. */
export interface IndiaFigures {
  grossWages: number;
  epfWages: number;
  epsWages: number;
  edliWages: number;
  /** Employee's PF contribution (EE share). */
  epfEe: number;
  /** Employer's pension contribution (EPS). */
  epsEr: number;
  /** The rest of the employer's share, to PF (the "EPF and EPS difference"). */
  epfErDiff: number;
  /** Days with no pay in the month (non-contributory period). */
  ncpDays: number;
  refundOfAdvances: number;
  /** Days wages were paid or payable for. */
  esiDays: number;
  esiWages: number;
  /** Why nothing was paid, for a month with no paid days: one of ESI_REASONS. */
  esiReasonCode: number;
  /** "2026-11-14", for the reasons that need it. */
  esiLastWorkingDay: string | null;
  /** The employee's ESI contribution. The portal works it out itself; it is kept for the payslip. */
  esiIpContribution: number;
}

export const EMPTY_INDIA_FIGURES: IndiaFigures = {
  grossWages: 0, epfWages: 0, epsWages: 0, edliWages: 0, epfEe: 0, epsEr: 0, epfErDiff: 0, ncpDays: 0, refundOfAdvances: 0,
  esiDays: 0, esiWages: 0, esiReasonCode: 0, esiLastWorkingDay: null, esiIpContribution: 0,
};

// ── Suggested amounts ──────────────────────────────────────────────────────

/** To the nearest rupee, fifty paise or more counted as the next rupee. */
const rupee = (amount: number): number => Math.floor(Math.round(Math.max(0, amount) * 100) / 100 + 0.5);
/** `percent` of a whole-rupee amount, to the nearest rupee, without the slips of floating point. */
const share = (rupees: number, percent: number): number => {
  const hundredths = Math.round(percent * 100); // 12 → 1200, 8.33 → 833
  return Math.floor((rupees * hundredths + 5000) / 10000);
};
/** `percent` of an amount, rounded to the next higher rupee. */
const shareUp = (amount: number, percent: number): number => {
  const paise = Math.round(Math.max(0, amount) * 100);
  const tenThousandths = Math.round(percent * 100); // 0.75 → 75, 3.25 → 325
  return Math.ceil((paise * tenThousandths) / 1_000_000 - 1e-9);
};

export type PfSuggestion = Pick<IndiaFigures, 'grossWages' | 'epfWages' | 'epsWages' | 'edliWages' | 'epfEe' | 'epsEr' | 'epfErDiff'>;

/**
 * The PF figures of one payslip by the rules. PF wages are basic pay and
 * dearness allowance, which the app does not know apart from gross pay: when
 * none are given they start from the gross wages, up to the wage ceiling, and
 * the person changes them where basic pay is lower.
 */
export function suggestPf(
  input: { grossWages: number; epfWages?: number; pfApplicable: boolean; epsMember: boolean }, rules: IndiaRules,
): PfSuggestion {
  const grossWages = rupee(input.grossWages);
  if (!input.pfApplicable) return { grossWages, epfWages: 0, epsWages: 0, edliWages: 0, epfEe: 0, epsEr: 0, epfErDiff: 0 };
  const ceiling = rules.pf.wageCeiling;
  const epfWages = Math.min(input.epfWages && input.epfWages > 0 ? rupee(input.epfWages) : grossWages, ceiling, grossWages);
  const epsWages = input.epsMember ? Math.min(epfWages, ceiling) : 0;
  const edliWages = Math.min(epfWages, ceiling);
  const epfEe = share(epfWages, rules.pf.employeePercent);
  const epsEr = share(epsWages, rules.pf.epsPercent);
  // The employer pays the same 12%: what does not go to pension goes to PF.
  return { grossWages, epfWages, epsWages, edliWages, epfEe, epsEr, epfErDiff: epfEe - epsEr };
}

export interface EsiSuggestion {
  ipContribution: number;
  employerContribution: number;
  /** The wages are above the limit ESI covers. Somebody already covered stays covered to the end of the contribution period, so nothing is decided here. */
  aboveLimit: boolean;
}

export function suggestEsi(input: { wages: number; esiApplicable: boolean }, rules: IndiaRules): EsiSuggestion {
  if (!input.esiApplicable) return { ipContribution: 0, employerContribution: 0, aboveLimit: false };
  return {
    ipContribution: shareUp(input.wages, rules.esi.employeePercent),
    employerContribution: shareUp(input.wages, rules.esi.employerPercent),
    aboveLimit: input.wages > rules.esi.wageLimit,
  };
}

// ── The PF ECR file ────────────────────────────────────────────────────────
//
// EPFO's Electronic Challan cum Return, a text file: one line for each member,
// eleven fields with "#~#" between them, no heading, whole rupees. EPFO's
// circular of 26 September 2025 on the new return filing says the format of
// the file did not change. The layout was cross-checked on copies of EPFO's
// ECR help file (EPFO's own site refused the visit on 11 December 2026).

export const ECR_SEPARATOR = '#~#';

/** The fields of one line, in EPFO's order. */
export const ECR_FIELDS = [
  'UAN', 'Member Name', 'Gross Wages', 'EPF Wages', 'EPS Wages', 'EDLI Wages', 'EPF Contribution remitted',
  'EPS Contribution remitted', 'EPF and EPS Diff remitted', 'NCP Days', 'Refund of Advances',
] as const;

export interface EcrRow {
  uan: string;
  name: string;
  grossWages: number;
  epfWages: number;
  epsWages: number;
  edliWages: number;
  epfEe: number;
  epsEr: number;
  epfErDiff: number;
  ncpDays: number;
  refundOfAdvances: number;
}

/** Only unaccented letters and spaces (and, for the ECR, dots): what the two portals take in a name. */
const plainName = (name: string, dots: boolean): string =>
  (name ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(dots ? /[^A-Za-z. ]/g : /[^A-Za-z ]/g, '').replace(/\s+/g, ' ').trim();

const ecrName = (name: string): string => plainName(name, true).toUpperCase().slice(0, 85);
const whoOf = (name: string): string => (name ?? '').trim() || 'A member';

/** The ECR line of one payslip, or null when PF does not apply to the person or no figures were typed. */
export function ecrRowOf(name: string, staff: IndiaStaff | undefined, figures: IndiaFigures | undefined): EcrRow | null {
  if (!staff || !figures || !staff.pfApplicable) return null;
  return {
    uan: staff.uan, name, grossWages: figures.grossWages, epfWages: figures.epfWages, epsWages: figures.epsWages, edliWages: figures.edliWages,
    epfEe: figures.epfEe, epsEr: figures.epsEr, epfErDiff: figures.epfErDiff, ncpDays: figures.ncpDays, refundOfAdvances: figures.refundOfAdvances,
  };
}

/** What EPFO would refuse, in plain words. Empty when the file can be made. */
export function ecrProblems(rows: EcrRow[]): string[] {
  if (rows.length === 0) return ['Nobody on this run has PF figures.'];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!/[A-Za-z]/.test(plainName(row.name, true))) {
      out.push('A member has no name.');
      continue;
    }
    const who = whoOf(row.name);
    if (!/^\d{12}$/.test(row.uan)) out.push(`${who}: the UAN must be 12 digits.`);
    else if (seen.has(row.uan)) out.push(`${who}: the UAN ${row.uan} is in the file twice.`);
    else seen.add(row.uan);
    if (rupee(row.epfWages) > rupee(row.grossWages)) out.push(`${who}: EPF wages are higher than gross wages.`);
    if (rupee(row.epsWages) > rupee(row.epfWages)) out.push(`${who}: EPS wages are higher than EPF wages.`);
    if (!Number.isInteger(row.ncpDays) || row.ncpDays < 0 || row.ncpDays > 31) out.push(`${who}: NCP days must be a whole number from 0 to 31.`);
  }
  return out;
}

/** The ECR text file: one line for each member. Plain letters and digits only, so it is the same file in any encoding. */
export function pfEcrText(rows: EcrRow[]): string {
  return rows
    .map((row) => [
      row.uan.replace(/\D/g, ''), ecrName(row.name), rupee(row.grossWages), rupee(row.epfWages), rupee(row.epsWages), rupee(row.edliWages),
      rupee(row.epfEe), rupee(row.epsEr), rupee(row.epfErDiff), Math.max(0, Math.round(row.ncpDays)), rupee(row.refundOfAdvances),
    ].join(ECR_SEPARATOR))
    .join('\r\n');
}

// ── The ESI contribution file ──────────────────────────────────────────────
//
// ESIC's monthly contribution template ("MC Template"): six columns. The
// headings, the reason codes and the rules were read from a copy of ESIC's
// own template (ESIC's site refused the visit on 11 December 2026). The
// portal works out the contributions itself: they are not in the file.
// The portal takes an Excel 97-2003 (.xls) sheet with every column as text;
// this file is a CSV with the same columns, to copy into ESIC's template.

export const ESI_HEADER = [
  'IP Number (10 Digits)',
  'IP Name ( Only alphabets and space )',
  'No of Days for which wages paid/payable during the month',
  'Total Monthly Wages',
  'Reason Code for Zero workings days(numeric only; provide 0 for all other reasons- Click on the link for reference)',
  'Last Working Day ( Format DD/MM/YYYY  or DD-MM-YYYY)',
] as const;

/** ESIC's reason codes for a month with no paid days. `lastDay`: the last working day must be given. */
export const ESI_REASONS: Array<{ code: number; label: string; lastDay?: boolean }> = [
  { code: 0, label: 'Without reason' },
  { code: 1, label: 'On leave' },
  { code: 2, label: 'Left service', lastDay: true },
  { code: 3, label: 'Retired', lastDay: true },
  { code: 4, label: 'Out of coverage', lastDay: true },
  { code: 5, label: 'Expired', lastDay: true },
  { code: 6, label: 'Non-implemented area', lastDay: true },
  { code: 7, label: 'Compliance by immediate employer' },
  { code: 8, label: 'Suspension of work' },
  { code: 9, label: 'Strike or lockout' },
  { code: 10, label: 'Retrenchment', lastDay: true },
  { code: 11, label: 'No work' },
  { code: 12, label: 'Does not belong to this employer' },
  { code: 13, label: 'Duplicate IP' },
];

export interface EsiRow {
  ipNumber: string;
  name: string;
  days: number;
  wages: number;
  reasonCode: number;
  /** "2026-11-14" */
  lastWorkingDay: string | null;
}

/** The ESI row of one payslip, or null when ESI does not apply to the person or no figures were typed. */
export function esiRowOf(name: string, staff: IndiaStaff | undefined, figures: IndiaFigures | undefined): EsiRow | null {
  if (!staff || !figures || !staff.esiApplicable) return null;
  return {
    ipNumber: staff.esicIpNumber, name, days: figures.esiDays, wages: figures.esiWages, reasonCode: figures.esiReasonCode,
    lastWorkingDay: figures.esiLastWorkingDay,
  };
}

/** Part of a day counts as a day ("Fractions should be rounded up to next higher whole number"). */
const wholeDays = (days: number): number => Math.max(0, Math.ceil(days - 1e-9));
const reasonOf = (code: number) => ESI_REASONS.find((r) => r.code === code);

/** What ESIC would refuse, in plain words. Empty when the file can be made. */
export function esiProblems(rows: EsiRow[]): string[] {
  if (rows.length === 0) return ['Nobody on this run has ESI figures.'];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const who = whoOf(row.name);
    if (!/^\d{10}$/.test(row.ipNumber)) out.push(`${who}: the IP number must be 10 digits.`);
    else if (seen.has(row.ipNumber)) out.push(`${who}: the IP number ${row.ipNumber} is in the file twice.`);
    else seen.add(row.ipNumber);
    const days = wholeDays(row.days);
    if (!Number.isFinite(row.days) || row.days < 0 || days > 31) out.push(`${who}: the days must be from 0 to 31.`);
    if (days === 0) {
      const reason = reasonOf(row.reasonCode);
      if (!reason) out.push(`${who}: the reason code is not one of ESIC’s.`);
      else if (reason.lastDay && !/^\d{4}-\d{2}-\d{2}$/.test(row.lastWorkingDay ?? '')) out.push(`${who}: give the last working day for this reason.`);
    }
  }
  return out;
}

/** Words for a spreadsheet: quoted when they need it, and never the start of a formula. */
const cell = (value: string): string => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n']/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const wagesText = (wages: number): string => {
  const paise = Math.round(Math.max(0, wages) * 100);
  return paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2);
};
const dayMonthYear = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;

/**
 * The ESI contribution sheet as a CSV: ESIC's six columns, one row for each
 * insured person. A reason and a last working day are only written for a
 * month with no paid days, as ESIC's template asks.
 */
export function esiContributionCsv(rows: EsiRow[]): string {
  const lines = rows.map((row) => {
    const days = wholeDays(row.days);
    const reason = days === 0 ? reasonOf(row.reasonCode) : undefined;
    const lastDay = reason?.lastDay && row.lastWorkingDay && /^\d{4}-\d{2}-\d{2}$/.test(row.lastWorkingDay) ? dayMonthYear(row.lastWorkingDay) : '';
    return [
      row.ipNumber.replace(/\D/g, ''), plainName(row.name, false), String(days), wagesText(row.wages), String(reason?.code ?? 0), lastDay,
    ].map(cell).join(',');
  });
  return [ESI_HEADER.map(cell).join(','), ...lines].join('\r\n');
}
