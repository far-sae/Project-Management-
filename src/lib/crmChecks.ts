// The email and phone checks of leads and companies: the words that say what
// a check found, and the remembered choice about the paid checks.
import { emailBadge, emailFails } from '../../api/_prospect/shared/emailCheck';
import { phoneBadge } from '../../api/_prospect/shared/phone';
import type { RecordCheck } from '../../api/_prospect/shared/types';

/** Where the choice about the paid checks is remembered, on this computer. */
export const PAID_CHECKS_KEY = 'pm_crm_paid_checks';

/** Whether the owner or admin wants the paid checks when adding and importing. On until they switch it off. */
export function paidChecksWanted(): boolean {
  try {
    return localStorage.getItem(PAID_CHECKS_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function rememberPaidChecks(on: boolean): void {
  try {
    localStorage.setItem(PAID_CHECKS_KEY, on ? 'on' : 'off');
  } catch {
    /* the choice is then asked again next time */
  }
}

const NOUN = { lead: ['lead', 'leads'], company: ['company', 'companies'] } as const;

/** "1 good, 2 would bounce": only the parts that are not zero. */
const counted = (parts: Array<[number, string]>): string =>
  parts.filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`).join(', ');

/**
 * What the checks found, as one or two short sentences for a message on
 * screen. One record: what its email and phone are. Several: how many are
 * good, would bounce, or could not be told. Empty when nothing was checked.
 */
export function checkSummary(results: RecordCheck[], kind: 'lead' | 'company'): string {
  if (results.length === 0) return '';
  if (results.length === 1) {
    const [r] = results;
    const parts = [
      r.email?.status ? `Email: ${emailBadge(r.email).text}.` : '',
      r.phone?.status ? `Phone: ${phoneBadge(r.phone).text}.` : '',
    ].filter(Boolean);
    return parts.join(' ');
  }
  const emails = results.flatMap((r) => (r.email?.status ? [r.email.status] : []));
  const phones = results.flatMap((r) => (r.phone?.status ? [r.phone.status] : []));
  if (emails.length === 0 && phones.length === 0) return '';
  const out = [`Checked ${results.length} ${NOUN[kind][1]}.`];
  if (emails.length > 0) {
    const bad = emails.filter((s) => emailFails(s)).length;
    const good = emails.filter((s) => s === 'valid' || s === 'domain_ok').length;
    out.push(`Emails: ${counted([[good, 'good'], [bad, 'would bounce'], [emails.length - good - bad, 'not sure']])}.`);
  }
  if (phones.length > 0) {
    const real = phones.filter((s) => s === 'valid').length;
    const notReal = phones.filter((s) => s === 'invalid').length;
    out.push(`Phone numbers: ${counted([[real, 'real'], [notReal, 'not real'], [phones.length - real - notReal, 'not sure']])}.`);
  }
  return out.join(' ');
}
