// HR settings: the company time zone. Until the owner saves one, the
// browser's zone is offered (and used); saving keeps the other settings.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  org: {
    organization: {
      organizationId: 'org1',
      settings: { currency: 'GBP', payrollYearStart: '04-06' } as Record<string, unknown>,
    },
    isOwner: true,
    refreshOrganization: vi.fn(),
  },
  update: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: h.toastError } }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/services/supabase/organizations', () => ({ updateOrganization: (...a: unknown[]) => h.update(...a) }));

import { HrSettingsButton } from '@/components/hr/HrSettingsDialog';
import { browserTimeZone } from '@/lib/companyTime';

beforeEach(() => {
  h.org.isOwner = true;
  h.org.organization.settings = { currency: 'GBP', payrollYearStart: '04-06' };
  h.update.mockReset().mockResolvedValue(undefined);
  h.org.refreshOrganization.mockReset().mockResolvedValue(undefined);
  h.toastError.mockReset();
});
afterEach(cleanup);

const open = () => {
  render(<HrSettingsButton />);
  fireEvent.click(screen.getByRole('button', { name: /hr settings/i }));
  return screen.getByRole('dialog');
};

describe('HR settings', () => {
  it("offers the browser's zone until the owner saves one", () => {
    const dialog = open();
    const select = within(dialog).getByLabelText('Company time zone') as HTMLSelectElement;
    expect(select.value).toBe(browserTimeZone());
    expect(within(dialog).getByText(/not saved yet/i)).toBeTruthy();
    // The weekly limit for overtime is set per person.
    expect(within(dialog).getByText(/40 hours/)).toBeTruthy();
  });

  it('saves the zone and keeps the other settings', async () => {
    const dialog = open();
    fireEvent.change(within(dialog).getByLabelText('Company time zone'), { target: { value: 'Asia/Karachi' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(1));
    expect(h.update).toHaveBeenCalledWith('org1', {
      settings: { currency: 'GBP', payrollYearStart: '04-06', companyTimeZone: 'Asia/Karachi' },
    });
    await waitFor(() => expect(h.org.refreshOrganization).toHaveBeenCalled());
  });

  it('shows the saved zone', () => {
    h.org.organization.settings = { companyTimeZone: 'Europe/London' };
    const dialog = open();
    expect((within(dialog).getByLabelText('Company time zone') as HTMLSelectElement).value).toBe('Europe/London');
    expect(within(dialog).queryByText(/not saved yet/i)).toBeNull();
  });

  it('only the owner can change it', () => {
    h.org.isOwner = false;
    const dialog = open();
    expect((within(dialog).getByLabelText('Company time zone') as HTMLSelectElement).disabled).toBe(true);
    expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('never shows a raw error', async () => {
    h.update.mockRejectedValue(new Error('relation "organizations" does not exist'));
    const dialog = open();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.toastError).toHaveBeenCalled());
    expect(String(h.toastError.mock.calls[0][0])).not.toMatch(/relation|organizations/);
  });
});
