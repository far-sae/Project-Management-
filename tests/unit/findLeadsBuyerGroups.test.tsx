// Find leads → Buyer groups and Results: the AI names who to sell to (from the
// person's own website, or like the clients already won), says what each step
// costs before it is pressed, and saves only the groups the person ticked, as
// ordinary saved searches. The Results view shows what became of each saved
// search's people. The server and the database are pretend ones.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readFilters } from '../../api/_prospect/filters';
import { weakWords, type BuyerGroup, type GroupResult, type GroupResults as Board, type LookalikeFacts } from '../../api/_prospect/shared/groups';

const h = vi.hoisted(() => ({
  open: { crm_buyer_groups: true } as Record<string, boolean>,
  internals: { visible: false },
  prospectSetup: vi.fn(),
  buyerGroupsStart: vi.fn(),
  readOwnSite: vi.fn(),
  draftBuyerGroups: vi.fn(),
  countBuyerGroups: vi.fn(),
  lookalikeFacts: vi.fn(),
  draftLookalikes: vi.fn(),
  groupResults: vi.fn(),
  createLeadSearch: vi.fn(),
  updateLeadSearch: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({ isAdmin: true, isOwner: false, organization: { organizationId: 'org-1' }, partOpen: (key: string) => h.open[key] !== false }),
}));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmContacts: () => ({ items: [], loading: false, error: null, refresh: vi.fn() }), useWorkspaceForCreate: () => 'ws-1' }));
vi.mock('@/hooks/useCredits', () => ({
  useCredits: () => ({ credits: { costs: { ai_agent_web: 15, ai_big: 30, lead_found: 40 }, unlimited: false, balance: 900 }, drop: null, refresh: vi.fn() }),
}));
vi.mock('@/services/prospects/client', () => ({
  prospectSetup: h.prospectSetup, buyerGroupsStart: h.buyerGroupsStart, readOwnSite: h.readOwnSite, draftBuyerGroups: h.draftBuyerGroups,
  countBuyerGroups: h.countBuyerGroups, lookalikeFacts: h.lookalikeFacts, draftLookalikes: h.draftLookalikes, groupResults: h.groupResults,
  searchPdl: vi.fn(), verifyProspectEmails: vi.fn(), checkProspectPhones: vi.fn(),
  errorSentence: (e: unknown) => (e instanceof Error && e.message ? e.message : 'The request could not be completed. Please try again.'),
}));
vi.mock('@/services/supabase/crmHub/leadSearches', () => ({
  SEARCH_NAME_MAX: 80, AUTO_DAILY_MAX: 50, SEARCH_NAME_TAKEN_MESSAGE: 'There is already a saved search with that name. Choose another name.',
  createLeadSearch: h.createLeadSearch, updateLeadSearch: h.updateLeadSearch, listLeadSearches: vi.fn(async () => ({ searches: [], ready: true })), deleteLeadSearch: vi.fn(),
}));
vi.mock('@/components/credits/PageCredits', () => ({ PageCredits: () => null }));
vi.mock('@/components/crmHub/findLeads/PdlLeads', () => ({
  PdlLeads: (p: { incoming?: { filters: { titles?: string[] } } | null; savedKey?: number }) => (
    <div data-testid="search" data-saved={p.savedKey ?? 0}>{p.incoming ? `Loaded: ${(p.incoming.filters.titles ?? []).join(', ')}` : 'Search form'}</div>
  ),
}));

import { BuyerGroups } from '@/components/crmHub/findLeads/BuyerGroups';
import { GroupResults } from '@/components/crmHub/findLeads/GroupResults';
import { CrmFindLeadsPage } from '@/pages/crmHub/FindLeads';

const group = (name: string, titles: string[], over: Record<string, unknown> = {}): BuyerGroup => ({
  name, why: `${name} take bookings every day and need a simple booking page.`,
  filters: readFilters({ titles, locations: ['United Kingdom'], industries: ['hospital & health care'], sizes: ['11,50'], ...over }),
});
const GROUPS = [group('Dental clinics in the UK', ['Practice Manager']), group('Gyms and studios', ['Gym Manager']), group('Physiotherapy practices', ['Clinic Director'])];
const NOTES = 'Northwind Studio makes websites and booking pages for clinics and gyms in the UK.';

const FACTS: LookalikeFacts = {
  companies: [
    { id: 'c1', name: 'Harbour Dental', website: 'harbour.example', industry: 'hospital & health care', size: '11-50', country: 'United Kingdom', complete: true },
    { id: 'c2', name: 'Kestrel Gym', website: 'kestrel.example', industry: '', size: '', country: '', complete: false },
  ],
  shared: { industries: [{ value: 'hospital & health care', count: 1 }], sizes: [{ value: '11-50', count: 1 }], countries: [{ value: 'United Kingdom', count: 1 }], titles: [{ value: 'Practice Manager', count: 2 }] },
  canEnrich: 1,
  website: 'northwind.example',
};

const onSaved = vi.fn();
const onUse = vi.fn();
const showGroups = () => render(<BuyerGroups workspaceId="ws-1" organizationId="org-1" onSaved={onSaved} onUse={onUse} />);
const paidCalls = () => [h.readOwnSite, h.draftBuyerGroups, h.countBuyerGroups, h.draftLookalikes].reduce((n, f) => n + f.mock.calls.length, 0);

beforeEach(() => {
  for (const f of Object.values(h)) if (typeof f === 'function' && 'mockReset' in f) (f as ReturnType<typeof vi.fn>).mockReset();
  for (const f of Object.values(h.toast)) f.mockReset();
  onSaved.mockReset();
  onUse.mockReset();
  h.open = { crm_buyer_groups: true };
  h.internals.visible = false;
  h.prospectSetup.mockResolvedValue({ configured: true, ready: true, problem: null, source: 'pdl', verify: true });
  h.buyerGroupsStart.mockResolvedValue({ website: 'northwind.example' });
  h.readOwnSite.mockResolvedValue({ website: 'northwind.example', notes: NOTES });
  h.draftBuyerGroups.mockResolvedValue({ groups: GROUPS });
  h.countBuyerGroups.mockResolvedValue({ counts: [{ total: 1840, sample: { title: 'Practice Manager', company: 'Harbour Dental' } }, { total: 0, sample: null }, { total: null, sample: null }] });
  h.lookalikeFacts.mockResolvedValue(FACTS);
  h.draftLookalikes.mockResolvedValue({ groups: [group('Clinics like Harbour Dental', ['Practice Manager'], { notDomains: ['harbour.example'] })], shared: FACTS.shared, enriched: 1, leftOut: 2 });
  h.groupResults.mockResolvedValue({ groups: [], tracked: true, partial: false });
  h.createLeadSearch.mockImplementation(async (_o: string, _w: string, name: string) => ({ id: `s-${name}`, name }));
  h.updateLeadSearch.mockResolvedValue({});
});
afterEach(cleanup);

describe('buyer groups from your website', () => {
  it('starts from the website that is known, and says what each step costs before anything is pressed', async () => {
    showGroups();
    await waitFor(() => expect((screen.getByLabelText('Your website') as HTMLInputElement).value).toBe('northwind.example'));
    const costs = within(screen.getByLabelText('What this costs'));
    expect(costs.getByText(/Reading your website: 15 credits/)).toBeTruthy();
    expect(costs.getByText(/Making the groups: 30 credits/)).toBeTruthy();
    expect(costs.getByText(/40 credits for each group/)).toBeTruthy();
    // Opening the page asks nobody to do paid work.
    expect(paidCalls()).toBe(0);
  });

  it('reads the site, makes the groups, and counts only when asked', async () => {
    showGroups();
    await screen.findByDisplayValue('northwind.example');
    fireEvent.click(screen.getByRole('button', { name: 'Find my buyer groups' }));
    for (const g of GROUPS) expect(await screen.findByRole('article', { name: g.name })).toBeTruthy();
    expect(h.readOwnSite).toHaveBeenCalledWith('ws-1', 'northwind.example');
    expect(h.draftBuyerGroups).toHaveBeenCalledWith('ws-1', NOTES);
    // Counting costs credits: it is not done unless the box was ticked.
    expect(h.countBuyerGroups).not.toHaveBeenCalled();
    const card = within(screen.getByRole('article', { name: 'Dental clinics in the UK' }));
    expect(card.getByLabelText(GROUPS[0].why)).toBeTruthy();
    expect(card.getByText('Title: Practice Manager')).toBeTruthy();
    expect(card.getByText('Not counted yet')).toBeTruthy();
    // Nothing is saved or searched until the person says so.
    expect(h.createLeadSearch).not.toHaveBeenCalled();
  });

  it('counts the people of each group when the box is ticked, and says when a group could not be counted', async () => {
    showGroups();
    await screen.findByDisplayValue('northwind.example');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Count the people in each group' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find my buyer groups' }));
    const dental = within(await screen.findByRole('article', { name: 'Dental clinics in the UK' }));
    expect(h.countBuyerGroups).toHaveBeenCalledWith('ws-1', GROUPS.map((g) => g.filters));
    expect(dental.getByText('1,840 people match')).toBeTruthy();
    expect(dental.getByText(/Practice Manager at Harbour Dental/)).toBeTruthy();
    expect(within(screen.getByRole('article', { name: 'Gyms and studios' })).getByText('Nobody matches')).toBeTruthy();
    expect(within(screen.getByRole('article', { name: 'Physiotherapy practices' })).getByText('Could not be counted')).toBeTruthy();
  });

  it('saves only the groups that are ticked, as ordinary saved searches, and spends nothing doing so', async () => {
    showGroups();
    await screen.findByDisplayValue('northwind.example');
    fireEvent.click(screen.getByRole('button', { name: 'Find my buyer groups' }));
    await screen.findByRole('article', { name: 'Gyms and studios' });
    const before = paidCalls();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Choose Gyms and studios' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 groups' }));
    await waitFor(() => expect(h.createLeadSearch).toHaveBeenCalledTimes(2));
    expect(h.createLeadSearch.mock.calls.map((c) => [c[0], c[1], c[2]])).toEqual([['org-1', 'ws-1', 'Dental clinics in the UK'], ['org-1', 'ws-1', 'Physiotherapy practices']]);
    expect(h.createLeadSearch.mock.calls[0][3]).toEqual(GROUPS[0].filters);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(paidCalls()).toBe(before);
    expect(within(screen.getByRole('article', { name: 'Dental clinics in the UK' })).getByText('Saved')).toBeTruthy();
    // A saved group cannot be saved a second time.
    expect(screen.queryByRole('button', { name: /^Save \d/ })).toBeNull();
  });

  it('gives a group another name when the name is taken', async () => {
    h.createLeadSearch.mockRejectedValueOnce(new Error('There is already a saved search with that name. Choose another name.'));
    h.draftBuyerGroups.mockResolvedValue({ groups: [GROUPS[0]] });
    showGroups();
    await screen.findByDisplayValue('northwind.example');
    fireEvent.click(screen.getByRole('button', { name: 'Find my buyer groups' }));
    await screen.findByRole('article', { name: 'Dental clinics in the UK' });
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 group' }));
    await waitFor(() => expect(h.createLeadSearch).toHaveBeenCalledTimes(2));
    expect(h.createLeadSearch.mock.calls[1][2]).toBe('Dental clinics in the UK (2)');
  });

  it('opens a group in the search without saving it', async () => {
    showGroups();
    await screen.findByDisplayValue('northwind.example');
    fireEvent.click(screen.getByRole('button', { name: 'Find my buyer groups' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open Gyms and studios in the search' }));
    expect(onUse).toHaveBeenCalledWith(GROUPS[1].filters);
    expect(h.createLeadSearch).not.toHaveBeenCalled();
  });

  it('stops at the step that failed, in plain words, and goes no further', async () => {
    h.readOwnSite.mockRejectedValue(new Error('Your team is out of credits. Top up to continue.'));
    showGroups();
    await screen.findByDisplayValue('northwind.example');
    fireEvent.click(screen.getByRole('button', { name: 'Find my buyer groups' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Your team is out of credits');
    expect(h.draftBuyerGroups).not.toHaveBeenCalled();
    expect(screen.queryByRole('article')).toBeNull();
  });
});

describe('like the clients you won', () => {
  const openClients = async () => {
    showGroups();
    fireEvent.click(screen.getByRole('radio', { name: 'Like the clients you won' }));
    await screen.findByText('Harbour Dental');
  };

  it('shows the won companies and what they share for free, and the price of a look-up before it is chosen', async () => {
    await openClients();
    expect(h.lookalikeFacts).toHaveBeenCalledWith('ws-1');
    expect(screen.getByText('Kestrel Gym')).toBeTruthy();
    expect(screen.getByText(/Practice Manager \(2 of 2\)/)).toBeTruthy();
    const lookUp = screen.getByRole('checkbox', { name: 'Look up the missing facts' }) as HTMLInputElement;
    expect(lookUp.checked).toBe(false);
    expect(within(screen.getByLabelText('What this costs')).getByText(/15 credits for each company that is found/)).toBeTruthy();
    expect(paidCalls()).toBe(0);
  });

  it('looks companies up only when the box is ticked, then shows groups that leave out who is in the CRM already', async () => {
    await openClients();
    fireEvent.click(screen.getByRole('button', { name: 'Find companies like these' }));
    await screen.findByRole('article', { name: 'Clinics like Harbour Dental' });
    expect(h.draftLookalikes).toHaveBeenLastCalledWith('ws-1', false);
    expect(screen.getByText(/2 companies that are in your CRM already are left out/)).toBeTruthy();

    // What was looked up is kept on the companies, so the list is read again before the box can be ticked.
    await waitFor(() => expect(h.lookalikeFacts).toHaveBeenCalledTimes(2));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Look up the missing facts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find companies like these' }));
    await waitFor(() => expect(h.draftLookalikes).toHaveBeenLastCalledWith('ws-1', true));
  });

  it('says so when no deal was won yet, and offers nothing to press', async () => {
    h.lookalikeFacts.mockResolvedValue({ ...FACTS, companies: [], canEnrich: 0 });
    showGroups();
    fireEvent.click(screen.getByRole('radio', { name: 'Like the clients you won' }));
    expect(await screen.findByText(/no Won deal with a company in this workspace yet/i)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Find companies like these' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the results of each saved search', () => {
  const row = (over: Partial<GroupResult>): GroupResult => ({
    id: 's1', name: 'Dental clinics in the UK', autoEnabled: true, lastRunAt: '2026-12-10T06:00:00Z', leads: 4, emailed: 3, replied: 2, interested: null, meetings: 3, won: 1,
    credits: 200, perMeeting: 66.7, perWon: 200, state: 'working', suggestPause: null, ...over,
  });
  const BOARD: Board = {
    tracked: true, partial: false,
    groups: [row({}), row({ id: 's2', name: 'Gyms and studios', leads: 40, emailed: 35, replied: 0, meetings: 0, won: 0, credits: 1650, perMeeting: null, perWon: null, state: 'growing', suggestPause: weakWords(35) })],
  };
  const showBoard = () => render(<GroupResults workspaceId="ws-1" active />);

  it('shows the counts, the cost of a meeting and of a Won deal, and a dash for what is not known', async () => {
    h.groupResults.mockResolvedValue(BOARD);
    showBoard();
    const dental = within((await screen.findByText('Dental clinics in the UK')).closest('tr') as HTMLElement);
    expect(h.groupResults).toHaveBeenCalledWith('ws-1');
    expect(dental.getByText('Working')).toBeTruthy();
    expect(dental.getAllByRole('cell').map((c) => c.textContent)).toEqual(['4', '3', '2', '—', '3', '1', '200', '66.7', '200']);
    const gyms = within(screen.getByText('Gyms and studios').closest('tr') as HTMLElement);
    expect(gyms.getByText('Growing')).toBeTruthy();
    expect(gyms.getAllByRole('cell').slice(-2).map((c) => c.textContent)).toEqual(['—', '—']);
  });

  it('only suggests a pause: the search goes on until the person presses Pause', async () => {
    h.groupResults.mockResolvedValue(BOARD);
    showBoard();
    expect(await screen.findByText(weakWords(35))).toBeTruthy();
    expect(h.updateLeadSearch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Pause Gyms and studios' }));
    await waitFor(() => expect(h.updateLeadSearch).toHaveBeenCalledWith('s2', { autoEnabled: false }));
    await waitFor(() => expect(h.groupResults).toHaveBeenCalledTimes(2));
  });

  it('says what is missing to the people who run the site only, before the database can tell who found whom', async () => {
    h.groupResults.mockResolvedValue({ ...BOARD, tracked: false });
    showBoard();
    await screen.findByText('Dental clinics in the UK');
    expect(screen.queryByText(/crm_setup\.sql/)).toBeNull();
    cleanup();
    h.internals.visible = true;
    showBoard();
    expect(await screen.findByText(/crm_setup\.sql/)).toBeTruthy();
  });

  it('has a plain word for a workspace with no saved search yet', async () => {
    showBoard();
    expect(await screen.findByText(/No saved search yet/)).toBeTruthy();
  });
});

describe('the Find leads page', () => {
  const showPage = async () => {
    render(<MemoryRouter><CrmFindLeadsPage /></MemoryRouter>);
    await screen.findByTestId('search');
  };

  it('has Search, Buyer groups and Results; the search stays as it was while another tab is open', async () => {
    await showPage();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Search', 'Buyer groups', 'Results']);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Buyer groups' }), { button: 0 });
    expect(await screen.findByLabelText('Your website')).toBeTruthy();
    // Still there, only hidden: people that were paid for are not thrown away by looking at another tab.
    expect(screen.getByTestId('search')).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Results' }), { button: 0 });
    expect(await screen.findByText(/No saved search yet/)).toBeTruthy();
  });

  it('has no Buyer groups for somebody the owner did not give them to', async () => {
    h.open = { crm_buyer_groups: false };
    await showPage();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Search', 'Results']);
    expect(h.buyerGroupsStart).not.toHaveBeenCalled();
  });

  it('opens a group in the search form, and tells the saved searches when groups were saved', async () => {
    await showPage();
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Buyer groups' }), { button: 0 });
    await screen.findByDisplayValue('northwind.example');
    fireEvent.click(screen.getByRole('button', { name: 'Find my buyer groups' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save 3 groups' }));
    await waitFor(() => expect(screen.getByTestId('search').getAttribute('data-saved')).toBe('1'));
    fireEvent.click(screen.getByRole('button', { name: 'Open Gyms and studios in the search' }));
    await waitFor(() => expect(screen.getByTestId('search').textContent).toBe('Loaded: Gym Manager'));
    expect(screen.getByRole('tab', { name: 'Search' }).getAttribute('aria-selected')).toBe('true');
  });
});
