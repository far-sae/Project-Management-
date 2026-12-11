// Buying signals on the page: the list on the CRM overview, the line on a
// lead's page, the switch in CRM settings, and the do-not-contact list.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SIGNAL_DEFAULTS, type DoNotContactList, type SignalSetup } from '../../api/_prospect/shared/signals';
import type { Signal } from '@/services/signals/client';

const h = vi.hoisted(() => ({
  workspaceId: 'ws-1',
  isViewer: false,
  internals: false,
  listSignals: vi.fn(),
  dismissSignal: vi.fn(),
  makeTaskFromSignal: vi.fn(),
  signalSetup: vi.fn(),
  saveSignalSettings: vi.fn(),
  doNotContactList: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => ({ selected: { workspaceId: h.workspaceId, name: 'Sales' } }) }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'tom' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ isViewer: h.isViewer }) }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: { costs: { lead_found: 3 } }, drop: null, refresh: () => undefined }) }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals }));
vi.mock('@/services/signals/client', () => ({
  listSignals: h.listSignals,
  dismissSignal: h.dismissSignal,
  makeTaskFromSignal: h.makeTaskFromSignal,
  signalSetup: h.signalSetup,
  saveSignalSettings: h.saveSignalSettings,
  doNotContactList: h.doNotContactList,
  errorSentence: (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback),
}));

import { SignalsBox } from '@/components/crmHub/signals/SignalsBox';
import { SignalLine } from '@/components/crmHub/signals/SignalLine';
import { SignalSettingsCard } from '@/components/crmHub/signals/SignalSettingsCard';
import { DoNotContactCard } from '@/components/crmHub/DoNotContactCard';

const signal = (over: Partial<Signal>): Signal => ({
  id: 's1', organizationId: 'org', workspaceId: 'ws-1', kind: 'job_change', contactId: 'lead-elena', companyId: null,
  summary: 'Elena Rossi moved to Northwind Studio as Head of Sales', url: null, status: 'new', taskId: null, foundAt: new Date().toISOString(), ...over,
});
const JOB = signal({});
const HIRE = signal({ id: 's2', kind: 'hiring', contactId: null, companyId: 'co-kestrel', summary: 'Kestrel Gym is hiring a Marketing Manager', url: 'https://jobs.example/kestrel/1' });

const setup = (over: Partial<SignalSetup> = {}): SignalSetup => ({
  setUp: true, ready: true, mayChange: true, settings: SIGNAL_DEFAULTS, spent: { today: 2, month: 12 }, lastRunAt: null, lastRunNote: null, hiringAccess: null, ...over,
});

beforeEach(() => {
  h.workspaceId = 'ws-1';
  h.isViewer = false;
  h.internals = false;
  h.listSignals.mockReset().mockResolvedValue([JOB, HIRE]);
  h.dismissSignal.mockReset().mockResolvedValue(undefined);
  h.makeTaskFromSignal.mockReset().mockResolvedValue({ id: 't1' });
  h.signalSetup.mockReset().mockResolvedValue(setup());
  h.saveSignalSettings.mockReset().mockImplementation(async (_ws: string, settings: SignalSetup['settings']) => setup({ settings }));
  h.doNotContactList.mockReset();
  h.toast.success.mockClear();
  h.toast.error.mockClear();
});
afterEach(cleanup);

const box = () => render(<MemoryRouter><SignalsBox /></MemoryRouter>);

describe('Buying signals on the CRM overview', () => {
  it('shows nothing while there are no new signals', async () => {
    h.listSignals.mockResolvedValue([]);
    const { container } = box();
    await waitFor(() => expect(h.listSignals).toHaveBeenCalledWith('ws-1', { status: 'new', limit: 30 }));
    expect(container.textContent).toBe('');
  });

  it('lists the new signals of the workspace on screen, each with a link, and brings them in one after another', async () => {
    box();
    const elena = await screen.findByRole('link', { name: 'Elena Rossi moved to Northwind Studio as Head of Sales' });
    expect(elena.getAttribute('href')).toBe('/crm/contacts/lead-elena');
    expect(screen.getByRole('link', { name: 'Kestrel Gym is hiring a Marketing Manager' }).getAttribute('href')).toBe('/crm/companies/co-kestrel');
    expect(screen.getByRole('link', { name: /See the job posting/ }).getAttribute('href')).toBe('https://jobs.example/kestrel/1');
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    // The shared AI motion: a short rise, the second row a moment after the first.
    expect(rows[0].className).toContain('ai-rise-sm');
    expect(rows[0].style.animationDelay).toBe('0ms');
    expect(rows[1].style.animationDelay).toBe('45ms');
  });

  it('filters by kind', async () => {
    box();
    await screen.findByText('Kestrel Gym is hiring a Marketing Manager');
    fireEvent.click(screen.getByRole('button', { name: 'Hiring 1' }));
    expect(screen.queryByText('Elena Rossi moved to Northwind Studio as Head of Sales')).toBeNull();
    expect(screen.getByText('Kestrel Gym is hiring a Marketing Manager')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'All 2' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('makes a follow-up only when "Make a task" is pressed, and the signal leaves the list', async () => {
    box();
    const row = (await screen.findByText('Elena Rossi moved to Northwind Studio as Head of Sales')).closest('li') as HTMLElement;
    expect(h.makeTaskFromSignal).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole('button', { name: 'Make a task' }));
    await waitFor(() => expect(h.makeTaskFromSignal).toHaveBeenCalledWith(JOB, 'tom'));
    await waitFor(() => expect(screen.queryByText('Elena Rossi moved to Northwind Studio as Head of Sales')).toBeNull());
    expect(h.toast.success).toHaveBeenCalledWith('Follow-up made. You find it under CRM, Follow-ups.');
    expect(screen.getByText('Kestrel Gym is hiring a Marketing Manager')).toBeTruthy();
  });

  it('dismisses a signal, and keeps it when that failed', async () => {
    box();
    await screen.findByText('Kestrel Gym is hiring a Marketing Manager');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss: Kestrel Gym is hiring a Marketing Manager' }));
    await waitFor(() => expect(h.dismissSignal).toHaveBeenCalledWith('s2', 'tom'));
    await waitFor(() => expect(screen.queryByText('Kestrel Gym is hiring a Marketing Manager')).toBeNull());
    h.dismissSignal.mockRejectedValue(new Error('row-level security'));
    fireEvent.click(screen.getByRole('button', { name: /^Dismiss: Elena/ }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(screen.getByText('Elena Rossi moved to Northwind Studio as Head of Sales')).toBeTruthy();
  });

  it('lets a viewer read, with nothing to press', async () => {
    h.isViewer = true;
    box();
    await screen.findByText('Kestrel Gym is hiring a Marketing Manager');
    expect(screen.queryByRole('button', { name: 'Make a task' })).toBeNull();
  });

  it('reads again for another workspace, and shows nothing of the one before', async () => {
    const view = box();
    await screen.findByText('Kestrel Gym is hiring a Marketing Manager');
    h.workspaceId = 'ws-2';
    h.listSignals.mockResolvedValue([]);
    view.rerender(<MemoryRouter><SignalsBox /></MemoryRouter>);
    await waitFor(() => expect(h.listSignals).toHaveBeenLastCalledWith('ws-2', { status: 'new', limit: 30 }));
    expect(screen.queryByText('Kestrel Gym is hiring a Marketing Manager')).toBeNull();
  });
});

describe('The signal line on a lead or company page', () => {
  it('shows the newest signal that was not dismissed, and nothing when there is none', async () => {
    h.listSignals.mockResolvedValue([signal({ status: 'dismissed', summary: 'Old news' }), signal({ status: 'task' })]);
    const view = render(<SignalLine workspaceId="ws-1" contactId="lead-elena" />);
    const line = await screen.findByText(/Elena Rossi moved to Northwind Studio/);
    expect(h.listSignals).toHaveBeenCalledWith('ws-1', { contactId: 'lead-elena', companyId: undefined, limit: 5 });
    expect(line.textContent).toContain('Changed job:');
    expect(line.textContent).toContain('a follow-up was made');
    expect(screen.queryByText(/Old news/)).toBeNull();
    view.unmount();
    h.listSignals.mockResolvedValue([]);
    const none = render(<SignalLine workspaceId="ws-1" companyId="co-kestrel" />);
    await waitFor(() => expect(h.listSignals).toHaveBeenCalledTimes(2));
    expect(none.container.textContent).toBe('');
  });
});

describe('The switch in CRM settings', () => {
  it('is off until somebody switches it on, and says what it costs before that', async () => {
    render(<SignalSettingsCard />);
    const toggle = await screen.findByRole('switch', { name: 'Watch for buying signals' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByText(/Cost: 3 credits for each signal found/).textContent).toContain('A look that finds nothing costs nothing.');
    expect(screen.getByText(/at most 300 credits a month/)).toBeTruthy();
    expect(screen.getByText(/Found today: 2 · this month: 12 \(36 credits\)/)).toBeTruthy();
    expect(screen.getByText(/Nothing is emailed and no lead is changed/)).toBeTruthy();
    expect(h.saveSignalSettings).not.toHaveBeenCalled();
  });

  it('saves the switch with the limits and the job titles on screen', async () => {
    render(<SignalSettingsCard />);
    const toggle = await screen.findByRole('switch', { name: 'Watch for buying signals' });
    fireEvent.change(screen.getByLabelText('Job titles that matter for hiring'), { target: { value: 'Marketing Manager,  sales , ' } });
    fireEvent.change(screen.getByLabelText('Most signals a day'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Most signals a month'), { target: { value: '9999' } });
    fireEvent.click(toggle);
    await waitFor(() => expect(h.saveSignalSettings).toHaveBeenCalledWith('ws-1', {
      enabled: true, jobChanges: true, hiring: true, hiringTitles: ['Marketing Manager', 'sales'], autoTasks: false, dailyCap: 5, monthlyCap: 1000,
    }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Watching for buying signals. The first look is within a day.'));
    expect((await screen.findByRole('switch', { name: 'Watch for buying signals' })).getAttribute('aria-checked')).toBe('true');
  });

  it('is read-only for somebody who may not change it', async () => {
    h.signalSetup.mockResolvedValue(setup({ mayChange: false }));
    render(<SignalSettingsCard />);
    const toggle = await screen.findByRole('switch', { name: 'Watch for buying signals' });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Only the owner, and people the owner gave/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('cannot be switched on where signals are not available, and a customer reads no set-up words', async () => {
    h.signalSetup.mockResolvedValue(setup({ ready: false, hiringAccess: false }));
    const view = render(<SignalSettingsCard />);
    const toggle = await screen.findByRole('switch', { name: 'Watch for buying signals' });
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Buying signals are not available for your team yet.')).toBeTruthy();
    expect(view.container.textContent).not.toMatch(/PDL_API_KEY|People Data Labs|Job Posting Search/);
    view.unmount();
    // The people who run the site are told what to ask for.
    h.internals = true;
    render(<SignalSettingsCard />);
    expect(await screen.findByText(/Ask People Data Labs to switch on Job Posting Search/)).toBeTruthy();
    expect(screen.getByText(/PDL_API_KEY/)).toBeTruthy();
  });

  it('shows a customer nothing before the database part is there', async () => {
    h.signalSetup.mockResolvedValue(setup({ setUp: false }));
    const view = render(<SignalSettingsCard />);
    await waitFor(() => expect(view.container.textContent).toBe(''));
    view.unmount();
    h.internals = true;
    render(<SignalSettingsCard />);
    expect(await screen.findByText(/run supabase\/crm_setup\.sql/)).toBeTruthy();
  });
});

describe('The do-not-contact list in CRM settings', () => {
  const list = (over: Partial<DoNotContactList> = {}): DoNotContactList => ({
    setUp: true, count: 2,
    rows: [
      { id: 'r1', erasedAt: '2026-12-10T10:00:00Z', erasedBy: 'Tom Okafor', email: true, phone: true },
      { id: 'r2', erasedAt: '2026-12-01T10:00:00Z', erasedBy: null, email: true, phone: false },
    ],
    ...over,
  });

  it('shows how many, when and who, and explains that only a code is kept', async () => {
    h.doNotContactList.mockResolvedValue(list());
    render(<DoNotContactCard />);
    const rows = await screen.findAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(rows[1].textContent).toContain('Tom Okafor');
    expect(rows[1].textContent).toContain('Email and Phone number');
    expect(rows[2].textContent).toContain('Somebody who is no longer in the team');
    expect(screen.getByRole('heading', { name: /Do-not-contact list/ }).textContent).toContain('2');
    expect(screen.getByText(/We keep only a code made from their email and phone number/)).toBeTruthy();
    expect(h.doNotContactList).toHaveBeenCalledWith('ws-1');
  });

  it('says so when nobody was deleted yet, and shows a customer nothing before it is set up', async () => {
    h.doNotContactList.mockResolvedValue(list({ count: 0, rows: [] }));
    const view = render(<DoNotContactCard />);
    expect(await screen.findByText('Nobody was deleted yet.')).toBeTruthy();
    view.unmount();
    h.doNotContactList.mockResolvedValue(list({ setUp: false, count: 0, rows: [] }));
    const bare = render(<DoNotContactCard />);
    await waitFor(() => expect(bare.container.textContent).toBe(''));
  });
});
