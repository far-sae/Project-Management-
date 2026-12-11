// Which payroll figures a pay run shows: the pay lines of any country, or the
// UK format when the pay year starts on 6 April, and the choice of that day.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';

const h = vi.hoisted(() => ({
  org: { organizationId: 'org-1', name: 'Sam Carter’s Workspace', country: 'PK' as string | undefined, settings: { timezone: 'UTC', currency: 'PKR', locale: 'en' } as Record<string, unknown> },
  updateOrganization: vi.fn(), refreshOrganization: vi.fn(), toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: h.org, refreshOrganization: h.refreshOrganization }) }));
vi.mock('@/services/supabase/organizations', () => ({ updateOrganization: h.updateOrganization }));
// Each panel has its own tests; here only which one is shown, and with what.
vi.mock('@/components/payroll/PayLinesPanel', () => ({
  PayLinesPanel: (props: { country?: string | null; yearStart: string }) => <div data-testid="lines">{props.country ?? 'none'} {props.yearStart}</div>,
}));
vi.mock('@/components/payroll/UkPayrollPanel', () => ({ UkPayrollPanel: () => <div data-testid="uk">UK</div> }));

import { PayrollFigures } from '@/components/payroll/PayrollFigures';

const run = { runId: 'r1', organizationId: 'org-1' } as PayrollRun;
const show = () => render(<PayrollFigures run={run} items={[] as PayrollItem[]} canEdit money={(n) => String(n)} onDeductions={async () => {}} />);
const select = () => screen.getByLabelText('Pay year starts on') as HTMLSelectElement;

beforeEach(() => {
  for (const fn of [h.updateOrganization, h.refreshOrganization, h.toast.success, h.toast.error]) fn.mockReset();
  h.updateOrganization.mockResolvedValue(undefined);
  h.refreshOrganization.mockResolvedValue(undefined);
  h.org = { organizationId: 'org-1', name: 'Sam Carter’s Workspace', country: 'PK', settings: { timezone: 'UTC', currency: 'PKR', locale: 'en' } };
});
afterEach(cleanup);

describe('the payroll figures of a pay run', () => {
  it('counts the pay year from the day the organisation’s country does, and shows the pay lines', () => {
    show();
    expect(select().value).toBe('07-01');
    expect(screen.getByTestId('lines').textContent).toBe('PK 07-01');
    expect(screen.queryByTestId('uk')).toBeNull();
  });

  it('shows the UK format for a pay year that starts on 6 April', () => {
    h.org.country = 'GB';
    show();
    expect(select().value).toBe('04-06');
    expect(screen.getByTestId('uk')).toBeTruthy();
    expect(screen.queryByTestId('lines')).toBeNull();
  });

  it('counts from 1 January when no country is set', () => {
    h.org.country = undefined;
    show();
    expect(select().value).toBe('01-01');
    expect(screen.getByTestId('lines').textContent).toBe('none 01-01');
  });

  it('keeps to the day that was chosen, whatever the country', () => {
    h.org.country = 'GB';
    h.org.settings.payrollYearStart = '04-01';
    show();
    expect(select().value).toBe('04-01');
    expect(screen.getByTestId('lines').textContent).toBe('GB 04-01');
  });

  it('keeps a chosen day with the organisation’s other settings, and shows the figures of that pay year at once', async () => {
    show();
    fireEvent.change(select(), { target: { value: '04-06' } });
    expect(screen.getByTestId('uk')).toBeTruthy();
    await waitFor(() => expect(h.updateOrganization).toHaveBeenCalledTimes(1));
    expect(h.updateOrganization).toHaveBeenCalledWith('org-1', { settings: { timezone: 'UTC', currency: 'PKR', locale: 'en', payrollYearStart: '04-06' } });
    await waitFor(() => expect(h.refreshOrganization).toHaveBeenCalledWith({ silent: true }));
    expect(h.toast.error).not.toHaveBeenCalled();
  });

  it('goes back, and says so in plain words, when the day could not be kept', async () => {
    h.updateOrganization.mockRejectedValue({ message: 'new row violates row-level security policy for table "organizations"' });
    show();
    fireEvent.change(select(), { target: { value: '01-01' } });
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls[0][0])).not.toMatch(/row-level|organizations/);
    await waitFor(() => expect(select().value).toBe('07-01'));
  });

  it('keeps the company name for payslips, and shows the organisation’s own name until one is set', async () => {
    show();
    const box = screen.getByLabelText('Company name on payslips') as HTMLInputElement;
    // Nothing set yet: the box is empty and says which name is printed now.
    expect(box.value).toBe('');
    expect(box.placeholder).toBe(String(h.org.name));
    fireEvent.change(box, { target: { value: '  Kestrel Gym Ltd ' } });
    fireEvent.blur(box);
    await waitFor(() => expect(h.updateOrganization).toHaveBeenCalledTimes(1));
    expect(h.updateOrganization.mock.calls[0][1].settings).toMatchObject({ payrollCompanyName: 'Kestrel Gym Ltd' });
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Saved. Payslips now say Kestrel Gym Ltd.'));
  });

  it('saves nothing when the company name was not changed', () => {
    h.org.settings.payrollCompanyName = 'Kestrel Gym Ltd';
    show();
    const box = screen.getByLabelText('Company name on payslips') as HTMLInputElement;
    expect(box.value).toBe('Kestrel Gym Ltd');
    fireEvent.blur(box);
    expect(h.updateOrganization).not.toHaveBeenCalled();
  });

  it('does not offer the choice to somebody who cannot change payslips', () => {
    render(<PayrollFigures run={run} items={[] as PayrollItem[]} canEdit={false} money={(n) => String(n)} onDeductions={async () => {}} />);
    expect(screen.queryByLabelText('Pay year starts on')).toBeNull();
    expect(screen.queryByLabelText('Company name on payslips')).toBeNull();
    expect(screen.getByTestId('lines')).toBeTruthy();
  });
});
