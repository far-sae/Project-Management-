// Leads whose email failed the check (MillionVerifier said invalid or
// throw-away) are never written to: they are left out of every audience taken
// from the CRM, and the page says how many.
import { describe, expect, it, vi } from 'vitest';
import { EMAIL_CHECK_FIELD, emailCheckOf, failsEmailCheck, withoutFailedChecks } from '@/lib/email/emailCheck';

const row = (email: string, check?: string) => ({ email, custom_fields: check ? { [EMAIL_CHECK_FIELD]: check } : {} });

describe('the email check on a lead', () => {
  it('fails for an invalid or throw-away address, and for nothing else', () => {
    expect(failsEmailCheck({ [EMAIL_CHECK_FIELD]: 'invalid' })).toBe(true);
    expect(failsEmailCheck({ [EMAIL_CHECK_FIELD]: 'Disposable' })).toBe(true);
    for (const ok of ['valid', 'catch_all', 'unknown', 'not checked']) expect(failsEmailCheck({ [EMAIL_CHECK_FIELD]: ok })).toBe(false);
    expect(failsEmailCheck({})).toBe(false);
    expect(failsEmailCheck(null)).toBe(false);
    expect(failsEmailCheck('not an object')).toBe(false);
  });

  it('is read in our words', () => {
    expect(emailCheckOf({ [EMAIL_CHECK_FIELD]: 'catch_all' })).toBe('catch_all');
    expect(emailCheckOf({ [EMAIL_CHECK_FIELD]: 'something else' })).toBeNull();
    expect(emailCheckOf(undefined)).toBeNull();
  });

  it('goes by the check kept on the lead itself, while it is for the address the lead has now', () => {
    const checked = (email: string, status: string, address = email, legacy?: string) =>
      ({ ...row(email, legacy), email_status: status, email_checked_at: '2026-12-09T09:00:00Z', email_checked_address: address });
    const rows = [
      checked('a@x.example', 'invalid'),
      checked('b@x.example', 'valid', 'b@x.example', 'invalid'),
      checked('c@x.example', 'invalid', 'old@x.example'),
      checked('D@x.example', 'disposable', 'd@x.example'),
      checked('e@x.example', 'invalid', 'old@x.example', 'invalid'),
    ];
    const { kept, leftOut } = withoutFailedChecks(rows);
    // b: checked again and good now. c: the failed check was for an older address.
    expect(kept.map((r) => r.email)).toEqual(['b@x.example', 'c@x.example']);
    expect(leftOut).toBe(3);
  });

  it('takes the failed ones out of a list, and counts them', () => {
    const rows = [row('a@x.example', 'valid'), row('b@x.example', 'invalid'), row('c@x.example'), row('d@x.example', 'disposable')];
    const { kept, leftOut } = withoutFailedChecks(rows);
    expect(kept.map((r) => r.email)).toEqual(['a@x.example', 'c@x.example']);
    expect(leftOut).toBe(2);
  });
});

describe('the audience taken from the CRM', () => {
  it('leaves out leads whose email failed the check, and says how many', async () => {
    vi.resetModules();
    const rows = [
      { id: 'c1', first_name: 'Priya', last_name: 'Nair', email: 'priya@harbour.example', custom_fields: { [EMAIL_CHECK_FIELD]: 'valid' } },
      { id: 'c2', first_name: 'Tom', last_name: null, email: 'tom@harbour.example', custom_fields: { [EMAIL_CHECK_FIELD]: 'invalid' } },
      { id: 'c3', first_name: 'Dana', last_name: null, email: 'dana@harbour.example', custom_fields: {} },
    ];
    const chain: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'not', 'in', 'or', 'order']) chain[m] = () => chain;
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok);
    vi.doMock('@/services/supabase/config', () => ({ supabase: { from: () => chain } }));
    const { contactsForCampaign } = await import('@/services/supabase/email');
    const onLeftOut = vi.fn();
    const people = await contactsForCampaign('org-1', 'ws-1', onLeftOut);
    expect(people.map((p) => p.email)).toEqual(['priya@harbour.example', 'dana@harbour.example']);
    expect(onLeftOut).toHaveBeenCalledWith(1);
    vi.doUnmock('@/services/supabase/config');
  });
});
