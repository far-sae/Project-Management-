// Is the payroll of a country only an estimate, or is it filed with the tax
// office by a licensed payroll partner?
//
// The app does not work out or file tax itself. The owner's decision (see
// reports/Payroll tax APIs by country.md): tax is to be calculated and filed
// by licensed payroll partners. Until a partner is connected for a country,
// every pay run, payslip and payroll export of that country says it is an
// estimate. This file is the one place that says which it is: when a partner
// is connected for a country, add the country to PARTNER_FILING_COUNTRIES (or
// pass the connected countries in) and every label follows.
import { countryName } from '@/lib/countries';

export type FilingState = 'estimate' | 'filed-by-partner';

/**
 * The countries (ISO codes, as the organisation's country) where a licensed
 * payroll partner is connected and files for the employer. None yet.
 */
export const PARTNER_FILING_COUNTRIES: ReadonlySet<string> = new Set<string>();

export function filingStateFor(country: string | null | undefined, connected: ReadonlySet<string> = PARTNER_FILING_COUNTRIES): FilingState {
  const code = (country ?? '').trim().toUpperCase();
  return code && connected.has(code) ? 'filed-by-partner' : 'estimate';
}

/** What every pay run, payslip and payroll export says while nothing is filed. */
export const ESTIMATE_LABEL = 'Estimate — not filed with the tax office';
/** One line on what that means. */
export const ESTIMATE_NOTE = 'The tax and deductions here are your own figures. Nothing has been sent to the tax office: you still file and pay it yourself.';
/** The same for the person reading their own payslip. */
export const ESTIMATE_NOTE_PAYSLIP = 'The tax and deductions are your employer’s own figures. This payslip has not been sent to the tax office.';

/** The label and its one line, or null once a partner files for the country. */
export function filingNotice(
  country: string | null | undefined, connected: ReadonlySet<string> = PARTNER_FILING_COUNTRIES,
): { label: string; note: string } | null {
  return filingStateFor(country, connected) === 'estimate' ? { label: ESTIMATE_LABEL, note: ESTIMATE_NOTE } : null;
}

/** The status line of the tax set-up of one country. */
export function filingStatusLine(country: string, connected: ReadonlySet<string> = PARTNER_FILING_COUNTRIES): string {
  const name = countryName(country) || 'this country';
  return filingStateFor(country, connected) === 'estimate'
    ? `Filing: Estimate only — a licensed payroll partner is not connected for ${name} yet.`
    : `Filing: a licensed payroll partner files for ${name}.`;
}

/** "payment-list-2026-11.csv" becomes "payment-list-2026-11-estimate.csv" while nothing is filed. */
export function estimateFileName(name: string, country: string | null | undefined, connected: ReadonlySet<string> = PARTNER_FILING_COUNTRIES): string {
  if (filingStateFor(country, connected) !== 'estimate') return name;
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)}-estimate${name.slice(dot)}` : `${name}-estimate`;
}

const EUROPE = ['IE', 'DE', 'FR', 'NL', 'ES', 'IT', 'PL', 'CH'];

/**
 * The partner the research report recommends for a country. Only for the
 * people who run the site (show it inside SetupHint): a customer never reads
 * a partner's name as a step to do.
 */
export function recommendedPartner(country: string | null | undefined): string | null {
  const code = (country ?? '').trim().toUpperCase();
  if (code === 'GB') return 'Moonworkers (fallback: Staffology by IRIS)';
  if (code === 'US') return 'Check (fallbacks: Everee, Gusto Embedded)';
  if (code === 'IN') return 'Sandbox.co.in for TDS returns; PF and ESIC files are made here and uploaded by the owner (no full partner exists)';
  if (EUROPE.includes(code)) return 'Remote Embedded (fallback: Deel Embedded); its country list must be confirmed first';
  return null;
}
