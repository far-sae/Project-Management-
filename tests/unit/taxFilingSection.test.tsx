// HR → Payroll → "Tax and filing": who sees it, choosing the employer's
// country, the format checks, the masked numbers, the list of what the law
// needs, and that it follows the workspace. Names and numbers are made up.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setInternalsVisible } from '@/lib/publicError';
import type { TaxEmployer } from '@/services/supabase/payrollTax';

const h = vi.hoisted(() => ({
  org: {} as Record<string, unknown>,
  workspace: {} as Record<string, unknown>,
  listTaxEmployers: vi.fn(), saveTaxEmployer: vi.fn(), saveTaxChecklist: vi.fn(), removeTaxEmployer: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/components/time/HeaderClock', () => ({ HeaderClock: () => null }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u-owner', displayName: 'Mara Lindqvist', email: 'mara@kestrelgym.example' } }) }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => h.workspace }));
vi.mock('@/hooks/useCompanyTimeZone', () => ({ useCompanyTimeZone: () => ({ timeZone: 'UTC', saved: true }) }));
vi.mock('@/services/supabase/payrollTax', async (original) => ({
  ...(await original<typeof import('@/services/supabase/payrollTax')>()),
  listTaxEmployers: h.listTaxEmployers, saveTaxEmployer: h.saveTaxEmployer, saveTaxChecklist: h.saveTaxChecklist, removeTaxEmployer: h.removeTaxEmployer,
}));

import { TaxFilingSection } from '@/components/payroll/tax/TaxFilingSection';

const gym = { workspaceId: 'w-gym', name: 'Kestrel Gym', organizationId: 'org-1' };
const cafe = { workspaceId: 'w-cafe', name: 'Harbour Café', organizationId: 'org-1' };
const owner = () => ({ organization: { organizationId: 'org-1', name: 'Kestrel Gym', country: 'IN', settings: {} }, isOwner: true, isAdmin: true, hrAccess: 'manage', partOpen: () => true });
const scope = (selected: typeof gym | null, workspaces = [gym, cafe]) => ({
  selected, selectedId: selected?.workspaceId ?? '__ALL_WORKSPACES__', isAll: !selected, isUnassigned: false, workspaces, workspacesKnown: true,
});

const employer = (over: Partial<TaxEmployer> = {}): TaxEmployer => ({
  id: 'e1', organizationId: 'org-1', workspaceId: 'w-gym', country: 'GB', numbers: { paye_reference: '123/AB456', accounts_office_reference: '123PA00012345' },
  states: [], checklist: { employer_registered: { done: true, date: '2026-11-02' }, agent_authorised: { done: false, date: null } },
  updatedAt: new Date('2026-12-01T10:00:00Z'), updatedByName: 'Mara Lindqvist', ...over,
});

const show = async () => {
  const view = render(<TaxFilingSection />);
  await waitFor(() => expect(screen.queryByLabelText('Loading the tax set-up')).toBeNull());
  return view;
};
const type = (box: HTMLElement, label: string | RegExp, value: string) => fireEvent.change(within(box).getByLabelText(label), { target: { value } });

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  for (const fn of [h.listTaxEmployers, h.saveTaxEmployer, h.saveTaxChecklist, h.removeTaxEmployer, h.toast.success, h.toast.error]) fn.mockReset();
  h.org = owner();
  h.workspace = scope(gym);
  h.listTaxEmployers.mockResolvedValue({ employers: [], ready: true });
  h.saveTaxEmployer.mockImplementation(async (input: { country: TaxEmployer['country']; numbers: Record<string, string>; checklist?: TaxEmployer['checklist'] }) =>
    employer({ country: input.country, numbers: input.numbers, checklist: input.checklist ?? {}, updatedAt: new Date('2026-12-11T09:00:00Z') }));
  h.saveTaxChecklist.mockResolvedValue(undefined);
  h.removeTaxEmployer.mockResolvedValue(undefined);
  setInternalsVisible(false);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
});
afterEach(() => { cleanup(); vi.useRealTimers(); setInternalsVisible(true); });

describe('who sees Tax and filing', () => {
  it('the owner does', async () => {
    await show();
    expect(screen.getByRole('heading', { level: 1, name: 'Tax and filing' })).toBeTruthy();
    expect(h.listTaxEmployers).toHaveBeenCalledWith('org-1', 'w-gym');
  });

  it('an admin, a member with all of HR and a client do not, until the owner gives the part', async () => {
    const closed = (key: string) => key !== 'hr_payroll_tax';
    for (const who of [
      { isOwner: false, isAdmin: true, hrAccess: 'manage', partOpen: closed },
      { isOwner: false, isAdmin: false, hrAccess: 'manage', partOpen: closed },
      { isOwner: false, isAdmin: false, hrAccess: 'none', partOpen: () => true },
      { isOwner: false, isAdmin: true, hrAccess: 'manage' }, // a screen that was not told: closed
    ]) {
      h.org = { ...owner(), ...who, partOpen: (who as { partOpen?: unknown }).partOpen };
      const view = render(<TaxFilingSection />);
      expect(view.container.textContent).toBe('');
      view.unmount();
    }
    expect(h.listTaxEmployers).not.toHaveBeenCalled();
  });

  it('an admin the owner gave the part to does', async () => {
    h.org = { ...owner(), isOwner: false, isAdmin: true, hrAccess: 'manage', partOpen: () => true };
    await show();
    expect(screen.getByRole('heading', { level: 1, name: 'Tax and filing' })).toBeTruthy();
  });
});

describe('choosing the country of the employer', () => {
  it('offers the eleven countries, and says the app files nothing yet', async () => {
    await show();
    const select = screen.getByLabelText('Country of the employer') as HTMLSelectElement;
    expect([...select.options].map((o) => o.text)).toEqual([
      'Choose a country', 'United Kingdom', 'United States', 'India', 'Ireland', 'Germany', 'France', 'Netherlands', 'Spain', 'Italy', 'Poland', 'Switzerland',
    ]);
    expect(screen.getByRole('note', { name: 'Filing status' }).textContent).toContain('Estimate — not filed with the tax office');
  });

  it('brings in that country’s numbers, each with where to find it, and its list', async () => {
    await show();
    fireEvent.change(screen.getByLabelText('Country of the employer'), { target: { value: 'IN' } });
    const card = screen.getByRole('region', { name: 'Tax set-up for India' });
    expect(within(card).getByText('Filing: Estimate only — a licensed payroll partner is not connected for India yet.')).toBeTruthy();
    for (const label of ['TAN', 'PAN of the business', 'EPF establishment code', 'ESIC employer code', /^Professional tax: state/, /^Professional tax: number/]) {
      expect(within(card).getByLabelText(label)).toBeTruthy();
    }
    expect(within(card).getByText(/On your TAN allotment letter/)).toBeTruthy();
    // The fields come in one after another (the shared ai-rise-sm), not all at once.
    const tan = within(card).getByLabelText('TAN').closest('div')!;
    const pan = within(card).getByLabelText('PAN of the business').closest('div')!;
    expect(tan.className).toContain('ai-rise-sm');
    expect(tan.style.animationDelay).toBe('0ms');
    expect(pan.style.animationDelay).toBe('45ms');
    expect(within(card).getByRole('checkbox', { name: /TRACES-registered mobile, every quarter/ })).toBeTruthy();
    expect(within(card).getByRole('checkbox', { name: /Upload the PF \(ECR\) and ESIC files/ })).toBeTruthy();
    // A country is offered once.
    expect([...(screen.getByLabelText('Add another country') as HTMLSelectElement).options].map((o) => o.text)).not.toContain('India');
  });

  it('never shows a partner’s name or a key to a customer; the people who run the site read the recommended partner', async () => {
    h.listTaxEmployers.mockResolvedValue({ employers: [employer()], ready: true });
    const view = await show();
    expect(view.container.textContent).not.toMatch(/Moonworkers|Staffology|Check \(|Remote Embedded|Sandbox\.co\.in|API|key/);
    cleanup();
    setInternalsVisible(true);
    await show();
    const card = screen.getByRole('region', { name: 'Tax set-up for United Kingdom' });
    expect(within(card).getByText(/The research report recommends: Moonworkers/)).toBeTruthy();
    expect(within(card).getByText('Only you see this')).toBeTruthy();
  });
});

describe('the legal numbers', () => {
  it('checks the format before anything is saved', async () => {
    await show();
    fireEvent.change(screen.getByLabelText('Country of the employer'), { target: { value: 'GB' } });
    const card = screen.getByRole('region', { name: 'Tax set-up for United Kingdom' });
    type(card, 'Employer PAYE reference', '123AB456');
    type(card, 'Accounts Office reference', '123PA00012345');
    fireEvent.click(within(card).getByRole('button', { name: 'Save numbers' }));
    expect(within(card).getByRole('alert').textContent).toMatch(/3 numbers, a slash/);
    expect(h.saveTaxEmployer).not.toHaveBeenCalled();

    type(card, 'Employer PAYE reference', '123/AB456');
    fireEvent.click(within(card).getByRole('button', { name: 'Save numbers' }));
    await waitFor(() => expect(h.saveTaxEmployer).toHaveBeenCalledTimes(1));
    expect(h.saveTaxEmployer.mock.calls[0]![0]).toMatchObject({
      organizationId: 'org-1', workspaceId: 'w-gym', country: 'GB', byName: 'Mara Lindqvist',
      numbers: { paye_reference: '123/AB456', accounts_office_reference: '123PA00012345' },
    });
  });

  it('shows saved numbers masked, with a Show press, and confirms a save quietly', async () => {
    await show();
    fireEvent.change(screen.getByLabelText('Country of the employer'), { target: { value: 'GB' } });
    const card = screen.getByRole('region', { name: 'Tax set-up for United Kingdom' });
    type(card, 'Employer PAYE reference', '123/AB456');
    type(card, 'Accounts Office reference', '123PA00012345');
    fireEvent.click(within(card).getByRole('button', { name: 'Save numbers' }));
    await waitFor(() => expect(within(card).queryByRole('button', { name: 'Save numbers' })).toBeNull());

    // Saved: a small "Saved" next to the numbers, no toast.
    expect(within(card).getByRole('status').textContent).toBe('Saved');
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(card.textContent).toContain('•••••B456');
    expect(card.textContent).toContain('•••••••••2345');
    expect(card.textContent).not.toContain('123PA00012345');
    expect(card.textContent).toContain('Last changed by Mara Lindqvist on 11 Dec 2026');

    fireEvent.click(within(card).getByRole('button', { name: 'Show the numbers of United Kingdom' }));
    expect(card.textContent).toContain('123PA00012345');
    fireEvent.click(within(card).getByRole('button', { name: 'Hide the numbers of United Kingdom' }));
    expect(card.textContent).not.toContain('123PA00012345');
  });

  it('keeps one row for each US state, with its two numbers', async () => {
    await show();
    fireEvent.change(screen.getByLabelText('Country of the employer'), { target: { value: 'US' } });
    const card = screen.getByRole('region', { name: 'Tax set-up for United States' });
    type(card, 'EIN (Employer Identification Number)', '123456789');
    fireEvent.click(within(card).getByRole('button', { name: 'Add a state' }));
    fireEvent.change(within(card).getByLabelText('State'), { target: { value: 'CA' } });
    type(card, 'State tax ID', '123-4567-8');
    type(card, 'Unemployment ID', '123-4567-8');
    fireEvent.click(within(card).getByRole('button', { name: 'Save numbers' }));
    await waitFor(() => expect(h.saveTaxEmployer).toHaveBeenCalledTimes(1));
    expect(h.saveTaxEmployer.mock.calls[0]![0]).toMatchObject({ country: 'US', states: [{ state: 'CA', taxId: '123-4567-8', unemploymentId: '123-4567-8' }] });
  });

  it('says so plainly when saving fails, without the raw error', async () => {
    h.saveTaxEmployer.mockRejectedValue(new Error('new row violates row-level security policy for table "payroll_tax_employers"'));
    await show();
    fireEvent.change(screen.getByLabelText('Country of the employer'), { target: { value: 'IE' } });
    const card = screen.getByRole('region', { name: 'Tax set-up for Ireland' });
    type(card, 'Employer registered number', '1234567T');
    fireEvent.click(within(card).getByRole('button', { name: 'Save numbers' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledTimes(1));
    expect(String(h.toast.error.mock.calls[0]![0])).not.toMatch(/row-level|payroll_tax_employers/);
  });
});

describe('what the law needs from you', () => {
  it('a tick is kept at once with today’s date, lands with a small pop, and can be taken back', async () => {
    h.listTaxEmployers.mockResolvedValue({ employers: [employer()], ready: true });
    await show();
    const card = screen.getByRole('region', { name: 'Tax set-up for United Kingdom' });
    expect(within(card).getByText('1 of 2 done')).toBeTruthy();
    // A set-up that was already saved does not animate when the page opens.
    expect(card.className).not.toContain('ai-rise-sm');

    const agent = within(card).getByRole('checkbox', { name: /Authorise the payroll agent with HMRC/ });
    expect(agent.getAttribute('aria-checked')).toBe('false');
    await act(async () => { fireEvent.click(agent); });
    expect(agent.getAttribute('aria-checked')).toBe('true');
    expect(agent.querySelector('svg')?.getAttribute('class')).toContain('ai-pop');
    expect(h.saveTaxChecklist).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e1' }),
      { employer_registered: { done: true, date: '2026-11-02' }, agent_authorised: { done: true, date: '2026-12-11' } },
      'Mara Lindqvist',
    );
    expect(within(card).getByText('2 of 2 done')).toBeTruthy();
    expect((within(card).getAllByLabelText('Done on')[1] as HTMLInputElement).value).toBe('2026-12-11');

    await act(async () => { fireEvent.click(agent); });
    expect(h.saveTaxChecklist.mock.calls[1]![1]).toMatchObject({ agent_authorised: { done: false, date: null } });
  });

  it('puts a tick back when it could not be saved', async () => {
    h.listTaxEmployers.mockResolvedValue({ employers: [employer()], ready: true });
    h.saveTaxChecklist.mockRejectedValue(new Error('network'));
    await show();
    const agent = screen.getByRole('checkbox', { name: /Authorise the payroll agent with HMRC/ });
    await act(async () => { fireEvent.click(agent); });
    expect(agent.getAttribute('aria-checked')).toBe('false');
    expect(h.toast.error).toHaveBeenCalledTimes(1);
  });
});

describe('the page follows the workspace', () => {
  it('shows only the set-up of the workspace chosen in the menu', async () => {
    h.listTaxEmployers.mockImplementation(async (_org: string, workspaceId: string) => ({
      employers: workspaceId === 'w-gym' ? [employer()] : [employer({ id: 'e2', workspaceId: 'w-cafe', country: 'IE', numbers: { employer_number: '7654321TW' }, checklist: {} })],
      ready: true,
    }));
    const view = await show();
    expect(screen.getByRole('region', { name: 'Tax set-up for United Kingdom' })).toBeTruthy();
    expect(screen.getByText(/for Kestrel Gym\./)).toBeTruthy();

    h.workspace = scope(cafe);
    view.rerender(<TaxFilingSection />);
    // At once: nothing of the workspace before stays while the new one is read.
    expect(screen.queryByRole('region', { name: 'Tax set-up for United Kingdom' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('region', { name: 'Tax set-up for Ireland' })).toBeTruthy());
    expect(h.listTaxEmployers).toHaveBeenLastCalledWith('org-1', 'w-cafe');
    expect(screen.queryByRole('region', { name: 'Tax set-up for United Kingdom' })).toBeNull();
  });

  it('with All workspaces and several of them, asks for one and reads nothing', async () => {
    h.workspace = scope(null);
    render(<TaxFilingSection />);
    expect(screen.getByText('Choose a workspace in the menu.')).toBeTruthy();
    expect(h.listTaxEmployers).not.toHaveBeenCalled();
  });

  it('with All workspaces and only one workspace, that one is used', async () => {
    h.workspace = scope(null, [gym]);
    await show();
    expect(h.listTaxEmployers).toHaveBeenCalledWith('org-1', 'w-gym');
  });

  it('waits for the list of workspaces before it shows anything of one', async () => {
    h.workspace = { ...scope(gym), workspacesKnown: false };
    render(<TaxFilingSection />);
    expect(screen.getByLabelText('Loading the tax set-up')).toBeTruthy();
    expect(h.listTaxEmployers).not.toHaveBeenCalled();
  });
});

describe('before the database update has been run', () => {
  it('a customer reads that it is not switched on; the people who run the site read which file to run', async () => {
    h.listTaxEmployers.mockResolvedValue({ employers: [], ready: false });
    const view = await show();
    expect(view.container.textContent).toContain('Tax and filing is not switched on yet');
    expect(view.container.textContent).not.toMatch(/supabase|278_payroll_tax/);
    expect(screen.queryByLabelText('Country of the employer')).toBeNull();
    cleanup();
    setInternalsVisible(true);
    const again = await show();
    expect(again.container.textContent).toContain('supabase/migrations/278_payroll_tax.sql');
  });
});
