// The lead page's timeline: a page of entries at a time, and a day can be
// chosen, so the page does not grow down the screen without end.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const state = vi.hoisted(() => {
  const off = { setup: { configured: false, ready: false, problem: null, numbers: { US: false, GB: false } }, inApp: false, mayListen: false };
  const on = { setup: { configured: true, ready: true, problem: null, numbers: { US: true, GB: true } }, inApp: true, mayListen: true };
  return {
    off,
    on,
    calling: off,
    activities: [] as Record<string, unknown>[],
    asked: [] as Array<Record<string, unknown>>,
    customFields: {} as Record<string, string>,
    fetchRecording: vi.fn(async () => new Blob(['audio'], { type: 'audio/mpeg' })),
    organization: {
      organization: {
        organizationId: 'org-1',
        members: [{ userId: 'u1', displayName: 'Sam Carter', email: 'sam@example.com', status: 'active' }],
      },
      isAdmin: true,
    },
  };
});

vi.mock('@/hooks/useSelectedWorkspace', () => {
  const same = <T,>(list: T[]) => list;
  const scope = {
    selectedId: 'w', selected: { workspaceId: 'w', name: 'Studio' }, select: () => {},
    filterProjects: same, filterTasks: same, projectIds: null,
  };
  return { useSelectedWorkspace: () => scope };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/context/AuthContext', () => {
  const auth = { user: { userId: 'u1', displayName: 'Sam Carter', email: 'sam@example.com' } };
  return { useAuth: () => auth };
});
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => state.organization }));
vi.mock('@/context/CrmCurrencyContext', () => {
  const currency = { code: 'GBP', format: (n: number) => `£${n}` };
  return { useCrmCurrency: () => currency };
});
vi.mock('@/lib/fxRates', async (original) => {
  const fx = { rates: { USD: 1, GBP: 0.8 }, usingFallback: false, fetchedAt: 1 };
  return { ...(await original<typeof import('@/lib/fxRates')>()), useFxRates: () => fx };
});
vi.mock('@/services/supabase/config', () => {
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: () => undefined };
  return { supabase: { channel: () => channel } };
});
vi.mock('@/services/supabase/crmHub/contacts', () => ({
  getContact: async () => ({
    id: 'lead-1', organizationId: 'org-1', workspaceId: 'ws-1', ownerId: 'u1', companyId: null,
    firstName: 'Elena', lastName: 'Rossi', email: 'elena@harbour.test', phone: '020 7946 0958', jobTitle: null,
    lifecycleStage: 'lead', leadStatus: 'connected', source: null, notes: null, category: null, customFields: state.customFields,
    lastContactedAt: null, createdAt: new Date('2026-11-01T09:00:00Z'), updatedAt: new Date('2026-11-01T09:00:00Z'),
  }),
  updateContact: vi.fn(),
  deleteContact: vi.fn(),
}));
vi.mock('@/services/supabase/crmHub/activities', () => ({
  // Like the database: the newest first, a limit, and the moments asked for.
  listActivities: async (_org: string, opts: { limit?: number; before?: Date; from?: Date; to?: Date } = {}) => {
    state.asked.push(opts);
    let rows = state.activities as Array<{ createdAt: Date }>;
    if (opts.before) return [];
    if (opts.from && opts.to) rows = rows.filter((a) => a.createdAt >= opts.from! && a.createdAt < opts.to!);
    return opts.limit ? rows.slice(0, opts.limit) : rows;
  },
  logActivity: vi.fn(),
}));
vi.mock('@/services/supabase/crmHub/notes', () => ({ listNotes: async () => [], createNote: vi.fn() }));
// The email window has its own tests; here only that the page opens it for the lead.
vi.mock('@/components/crmHub/LeadEmailDialog', () => ({
  LeadEmailDialog: (props: { open: boolean; lead: { email: string } }) => (props.open ? <div data-testid="lead-email">{props.lead.email}</div> : null),
}));
// The meetings card has its own tests; here only what the page hands it is looked at.
vi.mock('@/components/crmHub/LeadMeetings', () => ({
  LeadMeetings: (props: { lead: { name: string; email: string | null }; planning: boolean }) => (
    <div data-testid="lead-meetings">{JSON.stringify({ lead: props.lead.name, email: props.lead.email, planning: props.planning })}</div>
  ),
}));

vi.mock('@/services/supabase/crmHub/tasks', () => ({ listTasks: async () => [], createTask: vi.fn() }));
vi.mock('@/services/supabase/crmHub/deals', () => ({ listDeals: async () => [] }));
vi.mock('@/services/supabase/crmHub/dealStages', () => ({ listDealStages: async () => [], seedDefaultDealStages: vi.fn() }));
vi.mock('@/services/supabase/crmHub/companies', () => ({ getCompany: async () => null }));
vi.mock('@/hooks/useCrmHub', () => {
  const companies = { items: [], loading: false, error: null, refresh: vi.fn() };
  return { useCrmCompanies: () => companies, useWorkspaceForCreate: () => 'ws-1' };
});
vi.mock('@/hooks/useProjects', () => {
  const projects = { projects: [] };
  return { useProjects: () => projects };
});
vi.mock('@/components/crmHub/ContactTagPicker', () => ({ ContactTagPicker: () => null }));
vi.mock('@/components/crmHub/ClientAccountsTab', () => ({ ClientAccountsTab: () => null }));
vi.mock('@/components/signroom/billing/InvoicesPanel', () => ({ InvoicesPanel: () => null }));
vi.mock('@/components/signroom/agreements/AgreementsPanel', () => ({ AgreementsPanel: () => null }));
vi.mock('@/components/crmHub/ConvertLeadDialog', () => ({ ConvertLeadDialog: () => null }));
vi.mock('@/components/automation/LeadAutomationCard', () => ({ LeadAutomationCard: () => null }));
vi.mock('@/hooks/useCalling', () => ({ useCalling: () => state.calling }));
vi.mock('@/services/voice/client', () => ({
  fetchRecording: state.fetchRecording,
  errorSentence: () => 'The recording could not be loaded. Please try again.',
}));
vi.mock('@/components/crmHub/CallDialog', () => ({
  CallDialog: ({ open, name, phone, target }: { open: boolean; name: string; phone: string; target: { contactId: string } }) =>
    (open ? <div role="dialog" aria-label="Call window">{name} · {phone} · {target.contactId}</div> : null),
}));

import { CrmContactDetailPage } from '@/pages/crmHub/ContactDetail';

const renderPage = async () => {
  render(
    <MemoryRouter initialEntries={['/crm/contacts/lead-1']}>
      <Routes>
        <Route path="/crm/contacts/:id" element={<CrmContactDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole('heading', { level: 1, name: 'Elena Rossi' });
};

/** Entry number `n`: one hour older than the one before it, starting on 3 December 2026 at noon. */
const NOON = new Date(2026, 11, 3, 12, 0, 0).getTime();
const entry = (n: number, type = 'note') => ({
  id: `a${n}`, organizationId: 'org-1', workspaceId: 'ws-1', userId: 'u1', type, description: `Entry ${n} here`,
  contactId: 'lead-1', companyId: null, dealId: null, taskId: null, metadata: {}, createdAt: new Date(NOON - n * 3_600_000),
});
const entries = (count: number, type = 'note') => Array.from({ length: count }, (_, i) => entry(i, type));

const shownEntries = (): string[] =>
  screen.queryAllByText(/^Entry \d+ here$/).map((el) => el.textContent ?? '');
const pages = () => screen.getByRole('navigation', { name: 'Activity pages' });
const chooseDay = (ymd: string) => fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: ymd } });

beforeEach(() => {
  state.calling = state.off;
  state.activities = [];
  state.asked.length = 0;
  state.customFields = {};
});
afterEach(cleanup);

describe('lead page: the timeline in pages', () => {
  it('shows ten entries and says which page of how many', async () => {
    state.activities = entries(23);
    await renderPage();
    await screen.findByText('Entry 0 here');
    expect(shownEntries()).toEqual(Array.from({ length: 10 }, (_, i) => `Entry ${i} here`));
    expect(within(pages()).getByText('Page 1 of 3')).toBeTruthy();
    expect((within(pages()).getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(pages()).getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('goes to the next page and back', async () => {
    state.activities = entries(23);
    await renderPage();
    await screen.findByText('Entry 0 here');
    fireEvent.click(within(pages()).getByRole('button', { name: 'Next' }));
    expect(shownEntries()[0]).toBe('Entry 10 here');
    expect(within(pages()).getByText('Page 2 of 3')).toBeTruthy();
    fireEvent.click(within(pages()).getByRole('button', { name: 'Next' }));
    expect(shownEntries()).toEqual(['Entry 20 here', 'Entry 21 here', 'Entry 22 here']);
    expect((within(pages()).getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(pages()).getByRole('button', { name: 'Previous' }));
    expect(within(pages()).getByText('Page 2 of 3')).toBeTruthy();
  });

  it('has no page buttons when everything fits on one page', async () => {
    state.activities = entries(4);
    await renderPage();
    await screen.findByText('Entry 0 here');
    expect(screen.queryByRole('navigation', { name: 'Activity pages' })).toBeNull();
    // A day can still be chosen.
    expect(screen.getByLabelText('Show a day')).toBeTruthy();
  });

  it('offers no day to choose while nothing has happened yet', async () => {
    await renderPage();
    expect(await screen.findByText('No activity yet.')).toBeTruthy();
    expect(screen.queryByLabelText('Show a day')).toBeNull();
  });

  it('pages each tab on its own, from its first page', async () => {
    state.activities = [...entries(23), ...Array.from({ length: 12 }, (_, i) => entry(100 + i, 'call'))];
    await renderPage();
    await screen.findByText('Entry 0 here');
    fireEvent.click(within(pages()).getByRole('button', { name: 'Next' }));
    expect(within(pages()).getByText('Page 2 of 4')).toBeTruthy();
    const callsTab = screen.getByRole('tab', { name: /^Calls/ });
    fireEvent.mouseDown(callsTab);
    fireEvent.click(callsTab);
    expect(await screen.findByText('Entry 100 here')).toBeTruthy();
    expect(within(pages()).getByText('Page 1 of 2')).toBeTruthy();
    expect(shownEntries()).toHaveLength(10);
  });
});

describe('lead page: one chosen day of the timeline', () => {
  it('shows only what happened on the chosen day', async () => {
    // Entries 0 to 12 are on 3 December; the rest are on the days before.
    state.activities = entries(60);
    await renderPage();
    await screen.findByText('Entry 0 here');
    chooseDay('2026-12-02');
    expect(await screen.findByText('Entry 13 here')).toBeTruthy();
    expect(screen.queryByText('Entry 0 here')).toBeNull();
    expect(within(pages()).getByText('Page 1 of 3')).toBeTruthy();
    // The day was asked from the database too, so nothing older is missed.
    expect(state.asked.some((o) => o.from instanceof Date && o.to instanceof Date)).toBe(true);
  });

  it('goes back to every day with "Show all days"', async () => {
    state.activities = entries(60);
    await renderPage();
    await screen.findByText('Entry 0 here');
    expect(screen.queryByRole('button', { name: 'Show all days' })).toBeNull();
    chooseDay('2026-12-02');
    await screen.findByText('Entry 13 here');
    fireEvent.click(screen.getByRole('button', { name: 'Show all days' }));
    expect(screen.getByText('Entry 0 here')).toBeTruthy();
    expect(within(pages()).getByText('Page 1 of 6')).toBeTruthy();
    expect((screen.getByLabelText('Show a day') as HTMLInputElement).value).toBe('');
  });

  it('says in plain words that nothing happened on an empty day', async () => {
    state.activities = entries(23);
    await renderPage();
    await screen.findByText('Entry 0 here');
    chooseDay('2026-10-01');
    expect(await screen.findByText('Nothing happened on 1 Oct 2026.')).toBeTruthy();
    expect(shownEntries()).toEqual([]);
    expect(screen.queryByRole('navigation', { name: 'Activity pages' })).toBeNull();
    // The way back is there, and the "log something" empty state of a new lead is not.
    expect(screen.getByRole('button', { name: 'Show all days' })).toBeTruthy();
    expect(screen.queryByText('No activity yet.')).toBeNull();
  });

  it('does not let a day after today be chosen', async () => {
    state.activities = entries(3);
    await renderPage();
    await screen.findByText('Entry 0 here');
    const box = screen.getByLabelText('Show a day') as HTMLInputElement;
    expect(box.type).toBe('date');
    expect(box.max).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
