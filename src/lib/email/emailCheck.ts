// What the email check (MillionVerifier, run when a lead is added from Find
// leads) found, as it is kept on the lead's custom fields. A lead whose email
// failed is never written to: writing to an address that does not exist
// bounces, and bounces get a mailbox paused and its domain distrusted.
import { currentEmailCheck, emailFails, storedEmailCheckOf } from '../../../api/_prospect/shared/emailCheck';
import type { EmailCheck } from '../../../api/_prospect/shared/types';

/** The custom field the check is kept in (the same name the server writes). */
export const EMAIL_CHECK_FIELD = 'Email check';

const CHECKS: readonly EmailCheck[] = ['valid', 'domain_ok', 'catch_all', 'unknown', 'invalid', 'disposable'];
const FAILED: readonly EmailCheck[] = ['invalid', 'disposable'];

/** What the check found, or null when it was not checked. */
export function emailCheckOf(customFields: unknown): EmailCheck | null {
  if (!customFields || typeof customFields !== 'object' || Array.isArray(customFields)) return null;
  const raw = (customFields as Record<string, unknown>)[EMAIL_CHECK_FIELD];
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return (CHECKS as readonly string[]).includes(value) ? (value as EmailCheck) : null;
}

/** True when the check said the address does not exist or is a throw-away one. */
export const failsEmailCheck = (customFields: unknown): boolean => {
  const check = emailCheckOf(customFields);
  return check !== null && FAILED.includes(check);
};

/**
 * True when this lead must not be written to. The check kept on the lead
 * itself (email_status, migration 264) decides while it is for the address
 * the lead has now; without one, what Find leads wrote in "Email check" does.
 */
export function rowFailsEmailCheck(row: { email?: string | null; custom_fields?: unknown }): boolean {
  const stored = currentEmailCheck(row.email, storedEmailCheckOf(row as Record<string, unknown>));
  return stored ? emailFails(stored.status) : failsEmailCheck(row.custom_fields);
}

/** The rows whose email did not fail the check, and how many did. */
export function withoutFailedChecks<T extends { email?: string | null; custom_fields?: unknown }>(rows: T[]): { kept: T[]; leftOut: number } {
  const kept = rows.filter((r) => !rowFailsEmailCheck(r));
  return { kept, leftOut: rows.length - kept.length };
}
