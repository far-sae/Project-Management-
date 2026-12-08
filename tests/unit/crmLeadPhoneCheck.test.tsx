// The phone number on a lead's page: a badge that says what the last check
// found, and a "Check number" button for the owner and admins.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CrmContact } from '@/types/crmHub';

const h = vi.hoisted(() => ({
  setup: vi.fn(), check: vi.fn(), org: { isAdmin: true }, internals: { visible: false },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/services/prospects/client', () => ({
  prospectSetup: h.setup, checkLeadPhone: h.check,
  errorSentence: (error: unknown) => (error instanceof Error ? error.message : 'The request could not be completed. Please try again.'),
}));

import { LeadPhoneCheck, PhoneCheckBadge } from '@/components/crmHub/PhoneCheck';

const WS = '0a000000-0000-4000-8000-000000000001';
const contact = (over: Partial<CrmContact> = {}): CrmContact => ({
  id: '0d000000-0000-4000-8000-000000000001', organizationId: 'org', workspaceId: WS, ownerId: null, companyId: null,
  firstName: 'Priya', lastName: 'Nair', email: 'priya@harbour.example', phone: '+44 20 7946 0958', jobTitle: null,
  lifecycleStage: 'lead', leadStatus: 'new', source: null, notes: null, category: null, customFields: {},
  lastContactedAt: null, createdAt: new Date(), updatedAt: new Date(), ...over,
});

beforeEach(() => {
  for (const f of [h.setup, h.check, h.toast.success, h.toast.error]) f.mockReset();
  h.org.isAdmin = true;
  h.internals.visible = false;
  h.setup.mockResolvedValue({ configured: true, ready: true, problem: null, phoneCheck: true, phoneProblem: null });
});
afterEach(cleanup);

describe('the phone check on a lead page', () => {
  it('says "Not checked" until the number is checked', () => {
    render(<PhoneCheckBadge check={null} />);
    expect(screen.getByText('Not checked')).toBeTruthy();
  });

  it('shows the last check, only while it is for the number the lead has now', () => {
    const stored = { status: 'valid' as const, lineType: 'landline' as const, carrier: 'BT', checkedAt: '2026-12-01T09:00:00Z', e164: '+442079460958' };
    const { rerender } = render(<LeadPhoneCheck contact={contact({ phoneCheck: stored })} onChecked={() => {}} />);
    expect(screen.getByText('Landline')).toBeTruthy();
    rerender(<LeadPhoneCheck contact={contact({ phone: '07700 900123', phoneCheck: stored })} onChecked={() => {}} />);
    expect(screen.queryByText('Landline')).toBeNull();
    expect(screen.getByText('Not checked')).toBeTruthy();
  });

  it('lets the owner and admins check the number, and hands the result back to be kept on the page', async () => {
    const onChecked = vi.fn();
    h.check.mockResolvedValue({
      results: [{ number: '+44 20 7946 0958', e164: '+442079460958', status: 'valid', lineType: 'mobile', carrier: 'Vodafone UK', country: 'GB', checkedAt: '2026-12-07T09:00:00Z' }],
      saved: true,
    });
    render(<LeadPhoneCheck contact={contact()} onChecked={onChecked} />);
    fireEvent.click(await screen.findByRole('button', { name: /Check number/ }));
    await waitFor(() => expect(h.check).toHaveBeenCalledWith(WS, contact().id));
    expect(onChecked).toHaveBeenCalledWith({ status: 'valid', lineType: 'mobile', carrier: 'Vodafone UK', checkedAt: '2026-12-07T09:00:00Z', e164: '+442079460958' });
    expect(screen.getByRole('button', { name: /Check number/ }).getAttribute('title')).toMatch(/1 credit/);
  });

  it('shows no button to anybody else, and none while checking is not switched on', async () => {
    h.org.isAdmin = false;
    render(<LeadPhoneCheck contact={contact()} onChecked={() => {}} />);
    expect(screen.queryByRole('button', { name: /Check number/ })).toBeNull();
    expect(h.setup).not.toHaveBeenCalled();
    cleanup();
    h.org.isAdmin = true;
    h.setup.mockResolvedValue({ configured: true, ready: true, problem: null, phoneCheck: false, phoneProblem: 'Checking phone numbers is not set up yet: TWILIO_ACCOUNT_SID is missing in Vercel.' });
    render(<LeadPhoneCheck contact={contact()} onChecked={() => {}} />);
    await waitFor(() => expect(h.setup).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Check number/ })).toBeNull();
    // A customer is told nothing about how the site is set up.
    expect(document.body.textContent).not.toMatch(/twilio|vercel/i);
  });

  it('says when the team is out of credits', async () => {
    h.check.mockRejectedValue(new Error('Your team is out of credits. Top up to continue.'));
    render(<LeadPhoneCheck contact={contact()} onChecked={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Check number/ }));
    expect((await screen.findByRole('alert')).textContent).toContain('Your team is out of credits.');
  });
});
