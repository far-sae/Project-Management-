// The lead page: where the lead is in the flow, its deals, and follow-ups
// that do not need a project.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { leadName, leadStepPatch } from '@/lib/crmFlow';

const state = vi.hoisted(() => ({
  lead: null as Record<string, unknown> | null,
  deals: [] as Record<string, unknown>[],
  tasks: [] as Record<string, unknown>[],
  projects: [] as Record<string, unknown>[],
  updateContact: vi.fn(async () => ({})),
  logActivity: vi.fn(async () => ({})),
  createTask: vi.fn(async () => ({})),
  createCompany: vi.fn(async (input: { name: string; workspaceId: string }) => ({ id: 'co-new', name: input.name, workspaceId: input.workspaceId })),
  categories: ['Clients', 'Leads', 'Warm intro'] as string[],
  closed: new Set<string>(),
}));

vi.mock('@/hooks/useSelectedWorkspace', () => {
  const same = <T,>(list: T[]) => list;
  const scope = {
    selectedId: 'w', selected: { workspaceId: 'w', name: 'Studio' }, select: () => {},
    filterProjects: same, filterTasks: same, projectIds: null,
  };
  return { useSelectedWorkspace: () => scope };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'u1', displayName: 'Sam Carter', email: 'sam@example.com' } }),
}));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    organization: {
      organizationId: 'org-1',
      members: [{ userId: 'u1', displayName: 'Sam Carter', email: 'sam@example.com', status: 'active' }],
    },
    // A plain member nothing was given to: the Call button hands the number to the device's own phone app.
    areaLevel: () => 'none',
    partOpen: (key: string) => !state.closed.has(key),
  }),
}));
vi.mock('@/context/CrmCurrencyContext', () => {
  // The company works in pounds.
  const currency = { code: 'GBP', def: { code: 'GBP' }, format: (n: number) => `£${n}` };
  return { useCrmCurrency: () => currency };
});
vi.mock('@/lib/fxRates', async (original) => {
  // 1 USD = 0.8 GBP
  const fx = { rates: { USD: 1, GBP: 0.8 }, usingFallback: false, fetchedAt: 1 };
  return { ...(await original<typeof import('@/lib/fxRates')>()), useFxRates: () => fx };
});
vi.mock('@/services/supabase/config', () => {
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: () => undefined };
  return { supabase: { channel: () => channel } };
});
vi.mock('@/services/supabase/crmHub/contacts', () => ({
  getContact: async () => state.lead,
  updateContact: state.updateContact,
  deleteContact: vi.fn(),
  listLeadCategories: async () => state.categories,
}));
vi.mock('@/services/supabase/crmHub/activities', () => ({ listActivities: async () => [], logActivity: state.logActivity }));
vi.mock('@/services/supabase/crmHub/notes', () => ({ listNotes: async () => [], createNote: vi.fn() }));
vi.mock('@/services/supabase/crmHub/tasks', () => ({
  listTasks: async () => state.tasks,
  createTask: state.createTask,
}));
vi.mock('@/services/supabase/crmHub/deals', () => ({ listDeals: async () => state.deals }));
vi.mock('@/services/supabase/crmHub/dealStages', () => ({
  listDealStages: async () => [{ id: 's1', name: 'Qualified', sortOrder: 1, probability: 20, status: 'open' }],
  seedDefaultDealStages: vi.fn(),
}));
vi.mock('@/services/supabase/crmHub/companies', () => ({
  getCompany: async () => ({ id: 'co-1', name: 'Northwind', workspaceId: 'ws-1' }),
  createCompany: state.createCompany,
  updateCompany: vi.fn(),
}));
vi.mock('@/hooks/useCrmHub', () => ({
  useCrmCompanies: () => ({ items: [], loading: false, error: null, refresh: vi.fn() }),
  // The sidebar is on another workspace than the lead's: a company made from the lead goes to the lead's.
  useWorkspaceForCreate: () => 'ws-other',
}));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: state.projects }) }));
vi.mock('@/components/crmHub/ContactTagPicker', () => ({ ContactTagPicker: () => <div>tag picker</div> }));
vi.mock('@/components/crmHub/ClientAccountsTab', () => ({ ClientAccountsTab: () => <div>accounts</div> }));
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

// The agreements card has its own tests; here only which company it is given.
vi.mock('@/components/signroom/agreements/AgreementsPanel', () => ({
  AgreementsPanel: (props: { companyId?: string }) => <div data-testid="lead-agreements">{props.companyId}</div>,
}));
// The invoices card has its own tests too; here only which company it is given.
vi.mock('@/components/signroom/billing/InvoicesPanel', () => ({
  InvoicesPanel: (props: { companyId?: string; person?: { name: string; email: string } }) => (
    <div data-testid="lead-invoices">{props.companyId ?? (props.person ? `${props.person.name} <${props.person.email}>` : '')}</div>
  ),
}));

vi.mock('@/components/crmHub/ConvertLeadDialog', () => ({
  ConvertLeadDialog: ({ open, lead }: { open: boolean; lead: { firstName: string } }) =>
    (open ? <div data-testid="convert-dialog">Converting {lead.firstName}</div> : null),
}));

import { CrmContactDetailPage } from '@/pages/crmHub/ContactDetail';

const makeLead = (lifecycleStage: string, leadStatus: string) => ({
  id: 'lead-1',
  organizationId: 'org-1',
  workspaceId: 'ws-1',
  ownerId: 'u1',
  companyId: 'co-1',
  firstName: 'Priya',
  lastName: 'Shah',
  email: 'priya@northwind.test',
  phone: '020 7946 0000',
  jobTitle: 'Head of Operations',
  lifecycleStage,
  leadStatus,
  source: 'Referral',
  notes: null,
  category: 'Warm intro',
  customFields: {},
  lastContactedAt: null,
  createdAt: new Date('2026-11-01T09:00:00Z'),
  updatedAt: new Date('2026-11-01T09:00:00Z'),
});

const renderPage = async () => {
  render(
    <MemoryRouter initialEntries={['/crm/contacts/lead-1']}>
      <Routes>
        <Route path="/crm/contacts/:id" element={<CrmContactDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByRole('heading', { level: 1, name: 'Priya Shah' });
};

const stepBar = () => screen.getByRole('list', { name: 'Lead steps' });

beforeEach(() => {
  state.lead = makeLead('lead', 'connected');
  state.deals = [];
  state.tasks = [];
  state.projects = [];
  state.updateContact.mockClear();
  state.logActivity.mockClear();
  state.createTask.mockClear();
  state.createCompany.mockClear();
  state.categories = ['Clients', 'Leads', 'Warm intro'];
  state.closed = new Set();
});
afterEach(cleanup);

describe('lead page', () => {
  it('shows the step the lead is on and offers to convert it', async () => {
    await renderPage();
    const current = within(stepBar()).getByText('Contacted').closest('li');
    expect(current?.getAttribute('aria-current')).toBe('step');
    expect(within(stepBar()).getByText('New').closest('li')?.getAttribute('data-state')).toBe('done');
    expect(within(stepBar()).getByText('Qualified').closest('li')?.getAttribute('data-state')).toBe('todo');

    expect(screen.getByText('No deals yet.')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Convert to deal' })[0]);
    expect(screen.getByTestId('convert-dialog').textContent).toBe('Converting Priya');
  });

  it('moves the lead on when a step is clicked', async () => {
    await renderPage();
    fireEvent.click(within(stepBar()).getByRole('button', { name: 'Qualified' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledWith('lead-1', leadStepPatch('qualified')));
  });

  it('does not let "Deal open" be set by hand: that happens by converting the lead', async () => {
    await renderPage();
    expect(within(stepBar()).queryByRole('button', { name: 'Deal open' })).toBeNull();
  });

  it('marks somebody who is a client already as one, with no deal needed', async () => {
    await renderPage();
    fireEvent.click(within(stepBar()).getByRole('button', { name: 'Customer' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledWith('lead-1', { lifecycleStage: 'evangelist', leadStatus: 'connected' }));
    expect(leadStepPatch('customer')).toEqual({ lifecycleStage: 'evangelist', leadStatus: 'connected' });
  });

  it('never asks an existing client to be converted to a deal', async () => {
    state.lead = makeLead('evangelist', 'connected');
    await renderPage();
    expect(within(stepBar()).getByText('Customer').closest('li')?.getAttribute('aria-current')).toBe('step');
    expect(screen.getByText('An existing client, with no deal here.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Convert to deal' })).toBeNull();
    // New work for them is still one press away, said as what it is.
    fireEvent.click(screen.getByRole('button', { name: 'New deal' }));
    expect(screen.getByTestId('convert-dialog')).toBeTruthy();
  });

  it('puts what happened with the person first, and the deals last', async () => {
    await renderPage();
    const tabs = screen.getByRole('tablist');
    const followUps = screen.getByRole('heading', { name: /Follow-ups/ });
    const deals = screen.getByRole('heading', { name: /Deals/ });
    const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(tabs, followUps)).toBe(true);
    expect(before(followUps, deals)).toBe(true);
  });

  it('marks a lead unqualified and can re-open it', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Mark unqualified' }));
    // It asks why first, and will not go on without a reason.
    const ask = await screen.findByRole('dialog', { name: 'Mark Priya Shah unqualified' });
    expect(state.updateContact).not.toHaveBeenCalled();
    expect(within(ask).getByRole('button', { name: 'Mark unqualified' }).hasAttribute('disabled')).toBe(true);
    fireEvent.click(within(ask).getByRole('button', { name: 'No budget' }));
    fireEvent.click(within(ask).getByRole('button', { name: 'Mark unqualified' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledWith('lead-1', leadStepPatch('unqualified')));
    // The reason is written on the lead's timeline.
    await waitFor(() => expect(state.logActivity).toHaveBeenCalledTimes(1));
    expect(state.logActivity.mock.calls[0]).toMatchObject([
      { type: 'note', contactId: 'lead-1', description: 'Marked unqualified: No budget', metadata: { unqualifiedReason: 'No budget' } },
      'u1',
    ]);

    cleanup();
    state.updateContact.mockClear();
    state.lead = makeLead('lead', 'unqualified');
    await renderPage();
    expect(stepBar().querySelector('[aria-current]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Convert to deal' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Re-open lead' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledWith('lead-1', leadStepPatch('contacted')));
  });

  it('logs a call with how it went, even with nothing written, and can put it on a deal', async () => {
    state.deals = [{ id: 'd1', name: 'Booking site', value: 4000, currency: 'GBP', status: 'open', stageId: 's1', projectId: null, probability: 20 }];
    await renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Log activity' })[0]);
    const form = await screen.findByRole('dialog');
    // A call needs no words; the outcome is enough.
    expect(within(form).getByRole('button', { name: 'Log' }).hasAttribute('disabled')).toBe(false);
    fireEvent.keyDown(within(form).getByRole('combobox', { name: 'How did it go?' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'No answer' }), { key: 'Enter' });
    fireEvent.keyDown(within(form).getByRole('combobox', { name: 'About which deal' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Booking site' }), { key: 'Enter' });
    fireEvent.click(within(form).getByRole('button', { name: 'Log' }));

    await waitFor(() => expect(state.logActivity).toHaveBeenCalledTimes(1));
    const [saved, by] = state.logActivity.mock.calls[0] as unknown as [Record<string, unknown>, string];
    expect(saved).toMatchObject({ type: 'call', description: 'No answer.', contactId: 'lead-1', dealId: 'd1', metadata: { outcome: 'no_answer' } });
    // Logged as "now": no date is sent, so the database's own clock is used.
    expect(saved).not.toHaveProperty('occurredAt');
    expect(by).toBe('u1');
  });

  it('logs something that happened earlier with the time it happened', async () => {
    await renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: 'Log activity' })[0]);
    const form = await screen.findByRole('dialog');
    fireEvent.change(within(form).getByLabelText('When'), { target: { value: '2026-11-10T15:45' } });
    fireEvent.change(within(form).getByLabelText('What happened'), { target: { value: 'Met at the trade show' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Log' }));
    await waitFor(() => expect(state.logActivity).toHaveBeenCalledTimes(1));
    const [saved] = state.logActivity.mock.calls[0] as unknown as [{ occurredAt: Date; description: string }];
    expect(saved.description).toBe('Spoke to them. Met at the trade show');
    expect(saved.occurredAt.getTime()).toBe(new Date(2026, 10, 10, 15, 45).getTime());
  });

  it('writes an email to the lead on this page, instead of opening the computer’s mail program', async () => {
    await renderPage();
    expect(screen.queryByTestId('lead-email')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Email' }));
    expect((await screen.findByTestId('lead-email')).textContent).toMatch(/@/);
  });

  it('writes an email from the Emails tab too, and still lets one sent elsewhere be written down', async () => {
    await renderPage();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Emails' }), { button: 0 });
    // The tab is empty: the first thing offered is to write one.
    const write = await screen.findAllByRole('button', { name: 'Write email' });
    expect(write.length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Log email' }).length).toBeGreaterThan(0);
    fireEvent.click(write[0]);
    expect((await screen.findByTestId('lead-email')).textContent).toBe('priya@northwind.test');
    expect(state.logActivity).not.toHaveBeenCalled();
  });

  it('rings from the Calls tab too, and still lets a call made elsewhere be written down', async () => {
    await renderPage();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Calls' }), { button: 0 });
    expect((await screen.findAllByRole('button', { name: 'Call now' })).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Log call' })[0]);
    expect((await screen.findByRole('dialog')).textContent).toContain('Log call');
  });

  it('asks for the email address of a lead that has none, keeps it, and then opens the email', async () => {
    state.lead = { ...makeLead('lead', 'connected'), email: null };
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Email' }));
    const ask = await screen.findByRole('dialog', { name: 'Add an email address' });
    expect(screen.queryByTestId('lead-email')).toBeNull();
    const save = within(ask).getByRole('button', { name: 'Save and write email' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(ask).getByLabelText('Email address'), { target: { value: 'not an address' } });
    expect(save.disabled).toBe(true);
    fireEvent.change(within(ask).getByLabelText('Email address'), { target: { value: ' priya@northwind.test ' } });
    fireEvent.click(save);
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledWith('lead-1', { email: 'priya@northwind.test' }));
    expect((await screen.findByTestId('lead-email')).textContent).toBe('priya@northwind.test');
    expect(screen.queryByRole('dialog', { name: 'Add an email address' })).toBeNull();
  });

  it('asks for the phone number of a lead that has none, and keeps it', async () => {
    state.lead = { ...makeLead('lead', 'connected'), phone: null };
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Call' }));
    const ask = await screen.findByRole('dialog', { name: 'Add a phone number' });
    fireEvent.change(within(ask).getByLabelText('Phone number'), { target: { value: ' +44 20 7946 0000 ' } });
    fireEvent.click(within(ask).getByRole('button', { name: 'Save and call' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledWith('lead-1', { phone: '+44 20 7946 0000' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a phone number' })).toBeNull());
  });

  it('still lets an email sent elsewhere be written down for a lead without an address', async () => {
    state.lead = { ...makeLead('lead', 'connected'), email: null };
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Email' }));
    const ask = await screen.findByRole('dialog', { name: 'Add an email address' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Log an email instead' }));
    expect((await screen.findByRole('dialog')).textContent).toContain('Log email');
    expect(state.updateContact).not.toHaveBeenCalled();
  });

  it('writes to another email address kept in a custom field, from the app', async () => {
    state.lead = { ...makeLead('lead', 'connected'), customFields: { other_email: 'accounts@northwind.test' } };
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Email: accounts@northwind.test' }));
    expect((await screen.findByTestId('lead-email')).textContent).toBe('accounts@northwind.test');
    // The Email button still writes to the lead's own address.
    cleanup();
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Email' }));
    expect((await screen.findByTestId('lead-email')).textContent).toBe('priya@northwind.test');
  });

  it('shows a link in a custom field as something to press', async () => {
    state.lead = { ...makeLead('lead', 'connected'), customFields: { linkedin: 'https://www.linkedin.com/in/priya-shah', industry: 'Retail' } };
    await renderPage();
    const link = screen.getByRole('link', { name: 'LinkedIn: in/priya-shah' }) as HTMLAnchorElement;
    expect(link.href).toBe('https://www.linkedin.com/in/priya-shah');
    expect(screen.getByText('Retail')).toBeTruthy();
  });

  it('offers to plan a meeting with a link from the Log window, for a meeting that has not happened yet', async () => {
    await renderPage();
    const card = () => JSON.parse(screen.getByTestId('lead-meetings').textContent ?? '{}') as { planning: boolean };
    expect(card().planning).toBe(false);
    fireEvent.click(screen.getAllByRole('button', { name: 'Log activity' })[0]);
    const form = await screen.findByRole('dialog');
    // A call is not a meeting: the offer is not there.
    expect(within(form).queryByRole('button', { name: 'Plan a meeting with a link' })).toBeNull();
    fireEvent.keyDown(within(form).getByRole('combobox', { name: 'Type' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Meeting' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: 'Plan a meeting with a link' }));
    // The Log window closes and the planner opens: nothing is logged.
    await waitFor(() => expect(card().planning).toBe(true));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(state.logActivity).not.toHaveBeenCalled();
  });

  it('lists the lead’s deals with their status and project', async () => {
    state.lead = makeLead('customer', 'open_deal');
    state.deals = [
      { id: 'd1', name: 'Northwind retainer', value: 12000, status: 'won', projectId: 'p1' },
      { id: 'd2', name: 'Northwind audit', value: 3000, status: 'open', projectId: null },
    ];
    await renderPage();
    const won = screen.getByRole('link', { name: 'Northwind retainer' }).closest('tr')!;
    expect(screen.getByRole('link', { name: 'Northwind retainer' }).getAttribute('href')).toBe('/crm/deals/d1');
    expect(within(won).getByText('£12000')).toBeTruthy();
    expect(within(won).getByText('Won · in delivery')).toBeTruthy();
    expect(within(won).getByRole('link', { name: 'Open project' }).getAttribute('href')).toBe('/project/p1');
    const open = screen.getByRole('link', { name: 'Northwind audit' }).closest('tr')!;
    expect(within(open).getByText('Open')).toBeTruthy();
    expect(within(open).queryByRole('link', { name: 'Open project' })).toBeNull();

    expect(screen.queryByRole('button', { name: 'Convert to deal' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Open another deal' })).toBeTruthy();
  });

  it('shows a deal in its own currency, with the company amount beside a foreign one', async () => {
    state.lead = makeLead('opportunity', 'open_deal');
    state.deals = [
      { id: 'd1', name: 'Northwind retainer', value: 3000, currency: 'USD', status: 'open', projectId: null },
      { id: 'd2', name: 'Northwind audit', value: 1500, currency: null, status: 'open', projectId: null },
    ];
    await renderPage();
    const dollars = screen.getByRole('link', { name: 'Northwind retainer' }).closest('tr')!;
    expect(within(dollars).getByText('$3,000')).toBeTruthy();
    expect(within(dollars).getByText('≈ £2400')).toBeTruthy();
    const pounds = screen.getByRole('link', { name: 'Northwind audit' }).closest('tr')!;
    expect(within(pounds).getByText('£1500')).toBeTruthy();
    expect(within(pounds).queryByText(/≈/)).toBeNull();
  });

  it('asks before stepping a customer back', async () => {
    state.lead = makeLead('customer', 'open_deal');
    await renderPage();
    fireEvent.click(within(stepBar()).getByRole('button', { name: /New/ }));
    expect(state.updateContact).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move back' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledWith('lead-1', leadStepPatch('new')));
  });

  it('creates a follow-up without a project, even when the workspace has none', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'New follow-up' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('No project (sales follow-up)')).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Send the proposal' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create follow-up' }));
    await waitFor(() => expect(state.createTask).toHaveBeenCalledTimes(1));
    const [input] = state.createTask.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(input).toMatchObject({
      organizationId: 'org-1',
      workspaceId: 'ws-1',
      projectId: null,
      title: 'Send the proposal',
      contactId: 'lead-1',
      companyId: 'co-1',
    });
  });

  it('shows the lead’s custom fields and lets them be edited', async () => {
    state.lead = { ...makeLead('lead', 'connected'), customFields: { budget_range: '£5k', industry: 'Dental' } };
    await renderPage();
    expect(screen.getByText('Budget Range')).toBeTruthy();
    expect(screen.getByText('£5k')).toBeTruthy();

    fireEvent.click(screen.getAllByRole('button', { name: /^Edit/ })[0]);
    const form = await screen.findByRole('dialog');
    expect((within(form).getByLabelText('Custom field 1 name') as HTMLInputElement).value).toBe('Budget Range');
    fireEvent.change(within(form).getByLabelText('Custom field 1 value'), { target: { value: '£8k' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Remove custom field Industry' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Add custom field' }));
    fireEvent.change(within(form).getByLabelText('Custom field 2 name'), { target: { value: 'Team size' } });
    fireEvent.change(within(form).getByLabelText('Custom field 2 value'), { target: { value: '12' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(state.updateContact).toHaveBeenCalled());
    expect(state.updateContact.mock.calls[0]).toMatchObject([
      'lead-1', { customFields: { budget_range: '£8k', team_size: '12' } },
    ]);
  });

  it('lets the owner of the lead be changed, and does not touch it otherwise', async () => {
    await renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit/ })[0]);
    const form = await screen.findByRole('dialog');
    expect(within(form).getByRole('combobox', { name: 'Owner' }).textContent).toContain('Sam Carter');
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledTimes(1));
    expect(state.updateContact.mock.calls[0][1]).not.toHaveProperty('ownerId');

    fireEvent.click(screen.getAllByRole('button', { name: /^Edit/ })[0]);
    const again = await screen.findByRole('dialog');
    fireEvent.keyDown(within(again).getByRole('combobox', { name: 'Owner' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'Nobody' }), { key: 'Enter' });
    fireEvent.click(within(again).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledTimes(2));
    expect(state.updateContact.mock.calls[1][1]).toMatchObject({ ownerId: null });
  });

  it('makes a new company from the Company list and puts the lead in it', async () => {
    await renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit/ })[0]);
    const form = await screen.findByRole('dialog', { name: 'Edit lead' });
    fireEvent.keyDown(within(form).getByRole('combobox', { name: 'Company' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'New company…' }), { key: 'Enter' });

    const made = await screen.findByRole('dialog', { name: 'New company' });
    fireEvent.change(within(made).getByLabelText('Company name'), { target: { value: 'Harbour Dental' } });
    fireEvent.click(within(made).getByRole('button', { name: 'Add company' }));

    await waitFor(() => expect(state.createCompany).toHaveBeenCalledTimes(1));
    // Made in the lead's own workspace, not the one the sidebar is on.
    expect(state.createCompany.mock.calls[0][0]).toMatchObject({ organizationId: 'org-1', workspaceId: 'ws-1', name: 'Harbour Dental' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New company' })).toBeNull());
    const back = screen.getByRole('dialog', { name: 'Edit lead' });
    expect(within(back).getByRole('combobox', { name: 'Company' }).textContent).toContain('Harbour Dental');

    fireEvent.click(within(back).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledTimes(1));
    expect(state.updateContact.mock.calls[0][1]).toMatchObject({ companyId: 'co-new' });
  });

  it('moves the lead to another category from a list of the team’s categories', async () => {
    await renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit/ })[0]);
    const form = await screen.findByRole('dialog', { name: 'Edit lead' });
    const category = within(form).getByRole('combobox', { name: 'Category' });
    expect(category.textContent).toContain('Warm intro');
    fireEvent.keyDown(category, { key: 'ArrowDown' });
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual(['No category', 'Clients', 'Leads', 'Warm intro', 'New category…']);
    fireEvent.keyDown(screen.getByRole('option', { name: 'Clients' }), { key: 'Enter' });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledTimes(1));
    expect(state.updateContact.mock.calls[0][1]).toMatchObject({ category: 'Clients' });
  });

  it('puts the lead in a new category typed in the form', async () => {
    await renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit/ })[0]);
    const form = await screen.findByRole('dialog', { name: 'Edit lead' });
    fireEvent.keyDown(within(form).getByRole('combobox', { name: 'Category' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'New category…' }), { key: 'Enter' });
    fireEvent.change(within(form).getByLabelText('New category name'), { target: { value: '  Partners ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledTimes(1));
    expect(state.updateContact.mock.calls[0][1]).toMatchObject({ category: 'Partners' });
  });

  it('keeps a category the list does not know, and can take the lead out of its category', async () => {
    state.categories = [];
    await renderPage();
    fireEvent.click(screen.getAllByRole('button', { name: /^Edit/ })[0]);
    const form = await screen.findByRole('dialog', { name: 'Edit lead' });
    expect(within(form).getByRole('combobox', { name: 'Category' }).textContent).toContain('Warm intro');
    fireEvent.keyDown(within(form).getByRole('combobox', { name: 'Category' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'No category' }), { key: 'Enter' });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.updateContact).toHaveBeenCalledTimes(1));
    expect(state.updateContact.mock.calls[0][1]).toMatchObject({ category: null });
  });

  it('shows the agreements of the lead’s company under the lead', async () => {
    await renderPage();
    expect(screen.getByTestId('lead-agreements').textContent).toBe('co-1');
  });

  it('says how to start an agreement when the lead has no company yet', async () => {
    state.lead = { ...makeLead('lead', 'connected'), companyId: null };
    await renderPage();
    expect(screen.queryByTestId('lead-agreements')).toBeNull();
    expect(screen.getByText(/Put this lead in a company to start an agreement/)).toBeTruthy();
  });

  it('shows the invoices and receipts of the lead’s company under the lead', async () => {
    await renderPage();
    expect(screen.getByTestId('lead-invoices').textContent).toBe('co-1');
  });

  it('bills a lead with no company as one person, by its own name and email', async () => {
    state.lead = { ...makeLead('lead', 'connected'), companyId: null };
    await renderPage();
    expect(screen.getByTestId('lead-invoices').textContent).toBe(`${leadName(state.lead)} <${state.lead.email}>`);
  });

  it('asks for an email first when a lead with no company has none', async () => {
    state.lead = { ...makeLead('lead', 'connected'), companyId: null, email: '' };
    await renderPage();
    expect(screen.queryByTestId('lead-invoices')).toBeNull();
    expect(screen.getByText(/Add an email address to this lead to send it invoices and receipts/)).toBeTruthy();
  });

  it('shows the single step pill instead of the two raw fields', async () => {
    await renderPage();
    expect(screen.queryByText('Lead status')).toBeNull();
    expect(screen.queryByText('Lifecycle stage')).toBeNull();
    expect(screen.getByText('Step')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Leads' }).getAttribute('href')).toBe('/crm/contacts');
  });
});

describe('what the owner closed for this person', () => {
  const ALL = ['crm_lead_calls', 'crm_lead_email', 'crm_lead_meetings', 'crm_lead_accounts', 'crm_lead_agreements', 'crm_lead_invoices', 'crm_lead_notes', 'action_delete'];

  it('is gone from the lead page: the buttons, the tabs and the windows', async () => {
    state.closed = new Set(ALL);
    await renderPage();
    for (const name of ['Call', 'Email', 'Note', 'Meeting', 'Delete']) expect(screen.queryByRole('button', { name })).toBeNull();
    for (const name of ['Notes', 'Meetings', 'Accounts']) expect(screen.queryByRole('tab', { name })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Calls' })).toBeTruthy();
    expect(screen.queryByTestId('lead-meetings')).toBeNull();
    expect(screen.queryByTestId('lead-agreements')).toBeNull();
    expect(screen.queryByTestId('lead-invoices')).toBeNull();
  });

  it('stays for somebody nothing was closed for (the owner sees everything)', async () => {
    await renderPage();
    for (const name of ['Call', 'Email', 'Note', 'Meeting', 'Delete']) expect(screen.getByRole('button', { name })).toBeTruthy();
    for (const name of ['Notes', 'Meetings', 'Accounts']) expect(screen.getByRole('tab', { name })).toBeTruthy();
    expect(screen.getByTestId('lead-meetings')).toBeTruthy();
    expect(screen.getByTestId('lead-agreements')).toBeTruthy();
    expect(screen.getByTestId('lead-invoices')).toBeTruthy();
  });

  it('closes one thing and leaves the rest', async () => {
    state.closed = new Set(['crm_lead_invoices']);
    await renderPage();
    expect(screen.queryByTestId('lead-invoices')).toBeNull();
    expect(screen.getByTestId('lead-agreements')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Call' })).toBeTruthy();
  });
});
