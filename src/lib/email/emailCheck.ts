// What the email check (MillionVerifier, run when a lead is added from Find
// leads) found, as it is kept on the lead's custom fields. A lead whose email
// failed is never written to: writing to an address that does not exist
// bounces, and bounces get a mailbox paused and its domain distrusted.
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

/** The rows whose email did not fail the check, and how many did. */
export function withoutFailedChecks<T extends { custom_fields?: unknown }>(rows: T[]): { kept: T[]; leftOut: number } {
  const kept = rows.filter((r) => !failsEmailCheck(r.custom_fields));
  return { kept, leftOut: rows.length - kept.length };
}
