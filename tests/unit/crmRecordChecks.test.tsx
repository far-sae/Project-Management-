// The email and phone checks of leads and companies on screen: the badge that
// says what a check found, the "Check email" and "Check number" buttons, the
// choice about the paid checks when adding or importing, and the run that
// checks many records a few at a time.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ProspectRecordCheck, RecordCheck } from '../../api/_prospect/shared/types';

const h = vi.hoisted(() => ({
  setup: vi.fn(), check: vi.fn(), org: { isAdmin: true }, internals: { visible: false },
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/services/prospects/client', () => ({
  prospectSetup: h.setup, checkRecords: h.check,
  errorSentence: (error: unknown) => (error instanceof Error ? error.message : 'The request could not be completed. Please try again.'),
}));

import { CheckChoice, EmailCheckBadge, RecordEmailCheck, RecordPhoneCheck, forgetCheckSetups } from '@/components/crmHub/RecordChecks';
import { PAID_CHECKS_KEY, checkSummary, paidChecksWanted, rememberPaidChecks } from '@/lib/crmChecks';
import { CHECK_BATCH, checkAll } from '@/services/prospects/recordChecks';

const WS = '0a000000-0000-4000-8000-000000000001';
const LEAD = '0d000000-0000-4000-8000-000000000001';
const COMPANY = '0e000000-0000-4000-8000-000000000001';
const AT = '2026-12-09T09:00:00.000Z';

const answer = (results: RecordCheck[], over: Partial<ProspectRecordCheck> = {}): ProspectRecordCheck => ({
  results, saved: true, deepEmail: false, phones: false, problem: null, ...over,
});
const leadResult = (over: Partial<RecordCheck> = {}): RecordCheck => ({
  kind: 'lead', id: LEAD, email: { status: 'domain_ok', checkedAt: AT, address: 'elena@northwind.example' }, phone: null, ...over,
});

beforeEach(() => {
  for (const f of [h.setup, h.check, h.toast.success, h.toast.error, h.toast.message]) f.mockReset();
  h.org.isAdmin = true;
  h.internals.visible = false;
  h.setup.mockResolvedValue({ configured: true, ready: true, problem: null, deepVerify: true, phoneCheck: true, phoneProblem: null });
  forgetCheckSetups();
  localStorage.clear();
});
afterEach(cleanup);

describe('the words about a check', () => {
  it('say what was found for one lead', () => {
    expect(checkSummary([leadResult({ email: { status: 'valid', checkedAt: AT, address: 'a@b.example' }, phone: { status: 'valid', lineType: 'mobile', carrier: null, checkedAt: AT, e164: '+447700900123' } })], 'lead'))
      .toBe('Email: Verified ✓. Phone: Mobile ✓.');
    expect(checkSummary([leadResult()], 'lead')).toBe('Email: Looks right.');
    expect(checkSummary([leadResult({ email: null })], 'lead')).toBe('');
    expect(checkSummary([], 'lead')).toBe('');
  });

  it('count what was found for many', () => {
    const many: RecordCheck[] = [
      leadResult({ id: 'a', email: { status: 'valid', checkedAt: AT, address: 'a@b.example' }, phone: { status: 'valid', lineType: 'mobile', carrier: null, checkedAt: AT, e164: '+447700900123' } }),
      leadResult({ id: 'b', email: { status: 'invalid', checkedAt: AT, address: 'b@b.example' }, phone: { status: 'invalid', lineType: 'unknown', carrier: null, checkedAt: AT, e164: '+447700900999' } }),
      leadResult({ id: 'c', email: { status: 'catch_all', checkedAt: AT, address: 'c@b.example' } }),
      leadResult({ id: 'd', email: null }),
    ];
    expect(checkSummary(many, 'lead')).toBe('Checked 4 leads. Emails: 1 good, 1 would bounce, 1 not sure. Phone numbers: 1 real, 1 not real.');
    expect(checkSummary([leadResult({ id: 'a' }), leadResult({ id: 'b' })], 'company')).toBe('Checked 2 companies. Emails: 2 good.');
  });

  it('remember whether the paid checks are wanted, on until switched off', () => {
    expect(paidChecksWanted()).toBe(true);
    rememberPaidChecks(false);
    expect(localStorage.getItem(PAID_CHECKS_KEY)).toBe('off');
    expect(paidChecksWanted()).toBe(false);
    rememberPaidChecks(true);
    expect(paidChecksWanted()).toBe(true);
  });
});

describe('checking many records', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `0d000000-0000-4000-8000-${String(i).padStart(12, '0')}`);

  it('sends them a few at a time and tells how far it is', async () => {
    h.check.mockImplementation(async (_ws: string, body: { contactIds?: string[] }) => answer((body.contactIds ?? []).map((id) => leadResult({ id }))));
    const progress: Array<[number, number]> = [];
    const out = await checkAll(WS, { contactIds: ids(45) }, { paid: true, onProgress: (done, total) => progress.push([done, total]) });
    expect(CHECK_BATCH).toBe(20);
    expect(h.check.mock.calls.map((c) => [c[1].contactIds.length, c[1].paid])).toEqual([[20, true], [20, true], [5, true]]);
    expect(progress).toEqual([[20, 45], [40, 45], [45, 45]]);
    expect(out.results).toHaveLength(45);
    expect(out).toMatchObject({ failed: false, saved: true, problem: null });
  });

  it('goes on with the free check once the team is out of credits, and says so once', async () => {
    h.check
      .mockResolvedValueOnce(answer([leadResult()], { problem: 'Your team is out of credits. Top up to continue.' }))
      .mockResolvedValue(answer([leadResult()]));
    const out = await checkAll(WS, { contactIds: ids(45) }, { paid: true });
    expect(h.check.mock.calls.map((c) => c[1].paid)).toEqual([true, false, false]);
    expect(out.problem).toBe('Your team is out of credits. Top up to continue.');
  });

  it('stops quietly when a request fails, keeping what it has', async () => {
    h.check.mockResolvedValueOnce(answer([leadResult()])).mockRejectedValue(new Error('down'));
    const out = await checkAll(WS, { contactIds: ids(45) }, { paid: false });
    expect(h.check).toHaveBeenCalledTimes(2);
    expect(out.failed).toBe(true);
    expect(out.results).toHaveLength(1);
  });

  it('stops when asked to', async () => {
    h.check.mockResolvedValue(answer([leadResult()]));
    let calls = 0;
    await checkAll(WS, { contactIds: ids(45) }, { paid: false, stop: () => ++calls > 1 });
    expect(h.check).toHaveBeenCalledTimes(1);
  });

  it('sends leads and companies together, and nothing when there is nothing to check', async () => {
    h.check.mockResolvedValue(answer([]));
    await checkAll(WS, { contactIds: [LEAD], companyIds: [COMPANY] }, { paid: false });
    expect(h.check).toHaveBeenCalledWith(WS, { contactIds: [LEAD], companyIds: [COMPANY], paid: false });
    h.check.mockClear();
    expect(await checkAll(WS, {}, { paid: true })).toMatchObject({ results: [], failed: false });
    expect(h.check).not.toHaveBeenCalled();
  });
});

describe('the email check on a lead or company page', () => {
  const props = { kind: 'lead' as const, id: LEAD, workspaceId: WS, email: 'elena@northwind.example', onChecked: () => {} };

  it('says "Not checked" until the address is checked', () => {
    render(<EmailCheckBadge check={null} />);
    expect(screen.getByText('Not checked')).toBeTruthy();
  });

  it('shows the last check, only while it is for the address there is now', () => {
    const stored = { status: 'valid' as const, checkedAt: AT, address: 'elena@northwind.example' };
    const { rerender } = render(<RecordEmailCheck {...props} check={stored} />);
    expect(screen.getByText('Verified ✓')).toBeTruthy();
    rerender(<RecordEmailCheck {...props} email="priya@northwind.example" check={stored} />);
    expect(screen.queryByText('Verified ✓')).toBeNull();
    expect(screen.getByText('Not checked')).toBeTruthy();
  });

  it('shows what Find leads wrote down for a lead that has no newer check', () => {
    render(<RecordEmailCheck {...props} check={null} legacy="invalid" />);
    expect(screen.getByText('Invalid')).toBeTruthy();
  });

  it('is nothing at all without an email address', () => {
    const { container } = render(<RecordEmailCheck {...props} email={null} />);
    expect(container.textContent).toBe('');
  });

  it('lets a member run the free check, and hands the result back to the page', async () => {
    h.org.isAdmin = false;
    const onChecked = vi.fn();
    h.check.mockResolvedValue(answer([leadResult()]));
    render(<RecordEmailCheck {...props} onChecked={onChecked} />);
    fireEvent.click(screen.getByRole('button', { name: /Check email/ }));
    await waitFor(() => expect(onChecked).toHaveBeenCalledWith(leadResult()));
    expect(h.check).toHaveBeenCalledWith(WS, { contactIds: [LEAD], paid: false, only: 'email' });
    expect(h.setup).not.toHaveBeenCalled();
    expect(h.toast.success).toHaveBeenCalledWith('Email checked: Looks right.');
  });

  it('asks the mailbox itself for the owner and admins, and says it uses a credit', async () => {
    const company = { status: 'valid' as const, checkedAt: AT, address: 'hello@northwind.example' };
    h.check.mockResolvedValue(answer([{ kind: 'company', id: COMPANY, email: company, phone: null }], { deepEmail: true }));
    render(<RecordEmailCheck kind="company" id={COMPANY} workspaceId={WS} email="hello@northwind.example" onChecked={() => {}} />);
    const button = await screen.findByRole('button', { name: /Check email/ });
    await waitFor(() => expect(button.getAttribute('title')).toMatch(/1 credit/));
    fireEvent.click(button);
    await waitFor(() => expect(h.check).toHaveBeenCalledWith(WS, { companyIds: [COMPANY], paid: true, only: 'email' }));
  });

  it('checks by itself, once, when asked to and nothing is known about the address', async () => {
    const onChecked = vi.fn();
    h.check.mockResolvedValue(answer([leadResult()]));
    const { rerender } = render(<RecordEmailCheck {...props} auto onChecked={onChecked} />);
    await waitFor(() => expect(onChecked).toHaveBeenCalledTimes(1));
    expect(h.check).toHaveBeenCalledWith(WS, { contactIds: [LEAD], paid: false, only: 'email' });
    rerender(<RecordEmailCheck {...props} auto onChecked={onChecked} />);
    expect(h.check).toHaveBeenCalledTimes(1);
    // Nothing is said about a check nobody asked for.
    expect(h.toast.success).not.toHaveBeenCalled();
  });

  it('does not check by itself what has a check already', () => {
    render(<RecordEmailCheck {...props} auto check={{ status: 'valid', checkedAt: AT, address: 'elena@northwind.example' }} />);
    render(<RecordEmailCheck {...props} id="0d000000-0000-4000-8000-000000000007" auto legacy="valid" />);
    expect(h.check).not.toHaveBeenCalled();
  });

  it('says why the mailbox was not asked when the team is out of credits', async () => {
    h.check.mockResolvedValue(answer([leadResult()], { problem: 'Your team is out of credits. Top up to continue.' }));
    render(<RecordEmailCheck {...props} />);
    fireEvent.click(await screen.findByRole('button', { name: /Check email/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('out of credits');
  });

  it('says in plain words that a check failed', async () => {
    h.check.mockRejectedValue(new Error('The request could not be completed. Please try again.'));
    render(<RecordEmailCheck {...props} />);
    fireEvent.click(await screen.findByRole('button', { name: /Check email/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('could not be completed');
  });
});

describe('the phone check on a company page', () => {
  const props = { kind: 'company' as const, id: COMPANY, workspaceId: WS, phone: '+44 20 7946 0958', onChecked: () => {} };
  const stored = { status: 'valid' as const, lineType: 'landline' as const, carrier: 'BT', checkedAt: AT, e164: '+442079460958' };

  it('shows the last check for the number there is now', () => {
    const { rerender } = render(<RecordPhoneCheck {...props} check={stored} />);
    expect(screen.getByText('Landline')).toBeTruthy();
    rerender(<RecordPhoneCheck {...props} phone="07700 900123" check={stored} />);
    expect(screen.getByText('Not checked')).toBeTruthy();
  });

  it('lets the owner and admins check the number', async () => {
    const onChecked = vi.fn();
    const result: RecordCheck = { kind: 'company', id: COMPANY, email: null, phone: stored };
    h.check.mockResolvedValue(answer([result], { phones: true }));
    render(<RecordPhoneCheck {...props} onChecked={onChecked} />);
    fireEvent.click(await screen.findByRole('button', { name: /Check number/ }));
    await waitFor(() => expect(onChecked).toHaveBeenCalledWith(result));
    expect(h.check).toHaveBeenCalledWith(WS, { companyIds: [COMPANY], paid: true, only: 'phone' });
    expect(h.toast.success).toHaveBeenCalledWith('Number checked: Landline.');
  });

  it('has no button for a member', async () => {
    h.org.isAdmin = false;
    render(<RecordPhoneCheck {...props} />);
    expect(screen.getByText('Not checked')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Check number/ })).toBeNull();
    expect(h.setup).not.toHaveBeenCalled();
  });
});

describe('the choice about the paid checks', () => {
  it('tells a member only that emails are checked for them', () => {
    h.org.isAdmin = false;
    render(<CheckChoice workspaceId={WS} value onChange={() => {}} />);
    expect(screen.getByText(/checked for you/)).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('lets the owner and admins switch the paid checks off, says what they cost, and remembers it', async () => {
    const onChange = vi.fn();
    render(<CheckChoice workspaceId={WS} value onChange={onChange} emails={120} phones={80} />);
    const box = await screen.findByRole('checkbox', { name: /mailbox exists/ });
    expect((box as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Up to 200 credits/)).toBeTruthy();
    fireEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(false);
    expect(paidChecksWanted()).toBe(false);
  });

  it('counts only what can be checked here', async () => {
    h.setup.mockResolvedValue({ configured: true, ready: true, problem: null, deepVerify: false, phoneCheck: true, phoneProblem: null });
    render(<CheckChoice workspaceId={WS} value onChange={() => {}} emails={120} phones={80} />);
    expect(await screen.findByText(/Up to 80 credits/)).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /what kind of line/ })).toBeTruthy();
  });

  it('has no box when no paid check can be made here', async () => {
    h.setup.mockResolvedValue({ configured: false, ready: false, problem: null, phoneCheck: false, phoneProblem: null });
    render(<CheckChoice workspaceId={WS} value onChange={() => {}} />);
    await waitFor(() => expect(h.setup).toHaveBeenCalled());
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(/checked for you/)).toBeTruthy();
  });
});
