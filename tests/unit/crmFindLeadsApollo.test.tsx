// Find leads laid out like a people-search tool: filters in a column, in
// parts; more filters; the AI that fills them in from plain words; searches
// that can be saved; and more to see about each person found.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ProspectSearch } from '../../api/_prospect/shared/types';

const h = vi.hoisted(() => ({
  prospectSetup: vi.fn(), searchProspects: vi.fn(), assistProspects: vi.fn(),
  listLeadSearches: vi.fn(), createLeadSearch: vi.fn(), updateLeadSearch: vi.fn(), deleteLeadSearch: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ isAdmin: true, isOwner: true, organization: { organizationId: 'org-1' } }) }));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmContacts: () => ({ items: [], loading: false, error: null, refresh: vi.fn() }), useWorkspaceForCreate: () => 'ws-1' }));
vi.mock('@/services/prospects/client', () => ({
  prospectSetup: h.prospectSetup, searchProspects: h.searchProspects, assistProspects: h.assistProspects, revealProspects: vi.fn(), prospectPhones: vi.fn(),
  errorSentence: (e: unknown) => (e instanceof Error && e.message ? e.message : 'The request could not be completed. Please try again.'),
}));
vi.mock('@/services/supabase/crmHub/contacts', () => ({ listLeadEmails: vi.fn(), createContact: vi.fn(), updateContact: vi.fn() }));
vi.mock('@/services/supabase/crmHub/companies', () => ({ ensureCompaniesByName: vi.fn() }));
vi.mock('@/services/supabase/crmHub/leadSearches', () => ({
  SEARCH_NAME_MAX: 80, AUTO_DAILY_MAX: 50,
  listLeadSearches: h.listLeadSearches, createLeadSearch: h.createLeadSearch, updateLeadSearch: h.updateLeadSearch, deleteLeadSearch: h.deleteLeadSearch,
}));

import { setInternalsVisible } from '@/lib/publicError';
import { CrmFindLeadsPage } from '@/pages/crmHub/FindLeads';

const FOUND: ProspectSearch = {
  total: 240, page: 1, perPage: 25,
  people: [
    { id: 'p1', firstName: 'Elena', lastNameHidden: 'Ro***i', title: 'Practice Manager', company: 'Harbour Dental', hasEmail: true, hasPhone: 'yes', refreshedAt: '2026-11-04', hasLocation: true },
    { id: 'p2', firstName: 'Tom', lastNameHidden: 'Ok***r', title: 'Clinic Manager', company: 'Northwind Studio', hasEmail: true, hasPhone: 'maybe', refreshedAt: null, hasLocation: false },
    { id: 'p3', firstName: 'Priya', lastNameHidden: 'Na***r', title: 'Owner', company: 'Fieldway Logistics', hasEmail: true },
  ],
};
const saved = (id: string, name: string, filters: Record<string, unknown>) => ({
  id, name, filters, autoEnabled: false, autoDailyLimit: 10, autoCategory: '', lastRunAt: null, lastRunAdded: 0, lastRunNote: '', totalAdded: 0,
});
const DENTISTS = { titles: ['Practice Manager'], locations: ['United Kingdom'], keywords: '', domains: [], sizes: ['11,50'], seniorities: [], verifiedOnly: true, industries: ['hospital & health care'] };

const show = async () => {
  render(<MemoryRouter><CrmFindLeadsPage pollDelay={() => 0} /></MemoryRouter>);
  await waitFor(() => expect(screen.queryByLabelText('Checking')).toBeNull());
  await waitFor(() => expect(h.listLeadSearches).toHaveBeenCalled());
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;
const pressSearch = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('table');
};

beforeEach(() => {
  for (const fn of [h.prospectSetup, h.searchProspects, h.assistProspects, h.listLeadSearches, h.createLeadSearch, h.updateLeadSearch, h.deleteLeadSearch, h.toast.success, h.toast.error, h.toast.warning]) fn.mockReset();
  window.localStorage.clear();
  window.localStorage.setItem('crm.findLeads.withPhones', 'off');
  h.prospectSetup.mockResolvedValue({ configured: true, ready: true, problem: null });
  h.searchProspects.mockResolvedValue(FOUND);
  h.listLeadSearches.mockResolvedValue({ searches: [saved('s1', 'UK dentists', DENTISTS)], ready: true });
});
afterEach(() => { cleanup(); setInternalsVisible(true); });

describe('the page', () => {
  it('has the filters in a column, in parts, with the AI help and the saved searches', async () => {
    await show();
    const filters = screen.getByRole('form', { name: 'Filters' });
    expect(Array.from(filters.querySelectorAll('summary')).map((s) => s.textContent?.replace(/Show|Hide/g, '').trim())).toEqual(['People', 'Company', 'Hiring', 'Email and phone']);
    expect(screen.getByRole('region', { name: 'AI help' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Saved searches' })).toBeTruthy();
    // Before a search: what to do, and no table.
    // Before a search: where to start, with example searches that fill the filters in.
    expect(screen.getByRole('heading', { name: 'Who do you want to reach?' })).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'Example searches' })).getAllByRole('button')).toHaveLength(4);
    // The top bar says where people come from, and the quick search is above the results.
    expect(within(screen.getByRole('region', { name: 'Lead source' })).getByText('Source: Apollo')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Quick search' })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('the filters', () => {
  it('send everything that was filled in, and nothing that was not', async () => {
    await show();
    type('Job titles', 'CEO, Founder');
    fireEvent.click(screen.getByRole('checkbox', { name: /Only these exact titles/ }));
    type('Job titles to leave out', 'Intern');
    type('Name', 'Elena');
    type('Head office in', 'Leeds');
    type('Companies to leave out', 'harbour.example');
    type('Revenue from', '1m');
    type('Hiring for these jobs', 'Sales Manager');
    fireEvent.click(within(screen.getByRole('group', { name: 'Seniority' })).getByRole('button', { name: 'Intern' }));
    type('Search industries', 'retai');
    fireEvent.click(within(screen.getByRole('group', { name: 'Industry' })).getByRole('checkbox', { name: 'Retail' }));
    await pressSearch();
    expect(h.searchProspects).toHaveBeenCalledWith('ws-1', {
      titles: ['CEO', 'Founder'], locations: [], keywords: '', domains: [], sizes: [], seniorities: ['intern'], verifiedOnly: true,
      name: 'Elena', exactTitles: true, notTitles: ['Intern'], notDomains: ['harbour.example'], companyLocations: ['Leeds'],
      industries: ['retail'], revenueMin: 1000000, hiringTitles: ['Sales Manager'],
    }, 1);
  });

  it('say how many are on, in all and in each part', async () => {
    await show();
    type('Job titles', 'CEO, Founder');
    type('Head office in', 'Leeds');
    const filters = screen.getByRole('form', { name: 'Filters' });
    expect(within(filters).getByRole('heading', { name: /Filters/ }).textContent).toBe('Filters3');
    expect(Array.from(filters.querySelectorAll('summary')).map((s) => s.textContent?.replace(/Show|Hide/g, '').trim())).toEqual(['People2', 'Company1', 'Hiring', 'Email and phone']);
  });

  it('show what is on beside the results, and take one off with one press', async () => {
    await show();
    type('Job titles', 'CEO, Founder');
    type('Where they live', 'Leeds');
    const on = screen.getByRole('list', { name: 'Filters that are on' });
    expect(within(on).getAllByRole('button').map((b) => b.textContent)).toEqual(['Title: CEO', 'Title: Founder', 'Lives in: Leeds']);
    fireEvent.click(within(on).getByRole('button', { name: 'Remove Title: CEO' }));
    expect(value('Job titles')).toBe('Founder');
    expect(within(screen.getByRole('list', { name: 'Filters that are on' })).getAllByRole('button')).toHaveLength(2);
  });

  it('are all emptied with "Clear all"', async () => {
    await show();
    type('Job titles', 'CEO');
    type('Revenue up to', '5m');
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(value('Job titles')).toBe('');
    expect(value('Revenue up to')).toBe('');
    expect(screen.queryByRole('list', { name: 'Filters that are on' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
  });

  it('do not search on what only leaves people out', async () => {
    await show();
    type('Job titles to leave out', 'Intern');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('alert').textContent).toContain('Add at least one thing to search by');
    expect(h.searchProspects).not.toHaveBeenCalled();
  });
});

describe('the people found', () => {
  it('say whether there is a phone number and when the person was last checked', async () => {
    await show();
    type('Job titles', 'Practice Manager');
    await pressSearch();
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent).slice(1)).toEqual(['Name', 'Job title', 'Company', 'Email', 'Phone', 'Checked']);
    const cells = (name: string) => within(screen.getByText(name).closest('tr') as HTMLElement).getAllByRole('cell').map((c) => c.textContent);
    expect(cells('Elena Ro***i').slice(5)).toEqual(['Has a number', '2026-11-04']);
    expect(cells('Tom Ok***r').slice(5)).toEqual(['May have one', '—']);
    expect(cells('Priya Na***r').slice(5)).toEqual(['—', '—']);
  });

  it('can be shown a hundred to a page, from the first page again', async () => {
    await show();
    type('Job titles', 'Practice Manager');
    await pressSearch();
    h.searchProspects.mockClear();
    h.searchProspects.mockResolvedValue({ ...FOUND, perPage: 100 });
    fireEvent.change(screen.getByLabelText('People on a page'), { target: { value: '100' } });
    await waitFor(() => expect(h.searchProspects).toHaveBeenCalledTimes(1));
    expect(h.searchProspects).toHaveBeenCalledWith('ws-1', expect.objectContaining({ titles: ['Practice Manager'] }), 1, 100);
    // The next page keeps the hundred.
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(h.searchProspects).toHaveBeenCalledTimes(2));
    expect(h.searchProspects.mock.calls[1]).toEqual(['ws-1', expect.objectContaining({ titles: ['Practice Manager'] }), 2, 100]);
  });
});

describe('the AI help', () => {
  const describeIt = (text: string) => fireEvent.change(screen.getByLabelText('Describe who you are looking for'), { target: { value: text } });

  it('fills the filters in from plain words, and searches nothing by itself', async () => {
    h.assistProspects.mockResolvedValue({
      filters: { ...DENTISTS, titles: ['Practice Manager', 'Clinic Manager'], revenueMin: 500000 },
      note: 'Managers of health practices of 11 to 50 people in the United Kingdom.',
    });
    await show();
    type('Keywords', 'something typed before');
    describeIt('practice managers at dental clinics in the UK, 11-50 staff');
    fireEvent.click(screen.getByRole('button', { name: 'Fill in the filters' }));
    await waitFor(() => expect(value('Job titles')).toBe('Practice Manager, Clinic Manager'));
    expect(h.assistProspects).toHaveBeenCalledWith('ws-1', 'practice managers at dental clinics in the UK, 11-50 staff');
    expect(value('Where they live')).toBe('United Kingdom');
    expect(value('Revenue from')).toBe('500000');
    expect((within(screen.getByRole('group', { name: 'Industry' })).getByRole('checkbox', { name: 'Hospital & Health Care' }) as HTMLInputElement).checked).toBe(true);
    // What was typed before is replaced: the filters are what the AI understood, and nothing else.
    expect(value('Keywords')).toBe('');
    expect(within(screen.getByRole('region', { name: 'AI help' })).getByRole('status').textContent).toContain('Managers of health practices of 11 to 50 people in the United Kingdom.');
    expect(h.searchProspects).not.toHaveBeenCalled();
  });

  it('wants a few words before it can be asked', async () => {
    await show();
    expect((screen.getByRole('button', { name: 'Fill in the filters' }) as HTMLButtonElement).disabled).toBe(true);
    describeIt('dentists in Leeds');
    expect((screen.getByRole('button', { name: 'Fill in the filters' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps the filters as they were, and says so in plain words, when it cannot answer', async () => {
    setInternalsVisible(false);
    h.assistProspects.mockRejectedValue(new Error("The automation's AI is not set up yet: ANTHROPIC_API_KEY is missing in Vercel's environment variables."));
    await show();
    type('Job titles', 'CEO');
    describeIt('dentists in Leeds');
    fireEvent.click(screen.getByRole('button', { name: 'Fill in the filters' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls[0][0])).not.toMatch(/ANTHROPIC|Vercel|environment/);
    expect(value('Job titles')).toBe('CEO');
  });
});

describe('saved searches', () => {
  it('bring their filters back when one is chosen, without searching', async () => {
    await show();
    fireEvent.change(screen.getByLabelText('Choose a saved search'), { target: { value: 's1' } });
    expect(h.listLeadSearches).toHaveBeenCalledWith('ws-1');
    expect(value('Job titles')).toBe('Practice Manager');
    expect(value('Where they live')).toBe('United Kingdom');
    expect(within(screen.getByRole('group', { name: 'Company size (people)' })).getByRole('button', { name: '11–50' }).getAttribute('aria-pressed')).toBe('true');
    expect(h.searchProspects).not.toHaveBeenCalled();
  });

  it('keep the filters on the page under a name', async () => {
    h.createLeadSearch.mockImplementation(async (_org: string, _ws: string, name: string, filters: Record<string, unknown>) => saved('s2', name, filters));
    await show();
    // Nothing to save while nothing is filled in.
    expect((screen.getByRole('button', { name: 'Save this search' }) as HTMLButtonElement).disabled).toBe(true);
    type('Job titles', 'CEO');
    type('Head office in', 'Leeds');
    fireEvent.click(screen.getByRole('button', { name: 'Save this search' }));
    type('Name of the search', 'Leeds CEOs');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.createLeadSearch).toHaveBeenCalledTimes(1));
    expect(h.createLeadSearch).toHaveBeenCalledWith('org-1', 'ws-1', 'Leeds CEOs', {
      titles: ['CEO'], locations: [], keywords: '', domains: [], sizes: [], seniorities: [], verifiedOnly: true, companyLocations: ['Leeds'],
    });
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Saved as “Leeds CEOs”.'));
    expect((screen.getByLabelText('Choose a saved search') as HTMLSelectElement).value).toBe('s2');
  });

  it('can be saved over, and deleted', async () => {
    h.updateLeadSearch.mockImplementation(async (id: string, patch: { filters: Record<string, unknown> }) => saved(id, 'UK dentists', patch.filters));
    h.deleteLeadSearch.mockResolvedValue(undefined);
    await show();
    fireEvent.change(screen.getByLabelText('Choose a saved search'), { target: { value: 's1' } });
    type('Job titles', 'Practice Manager, Dentist');
    fireEvent.click(screen.getByRole('button', { name: 'Save over “UK dentists”' }));
    await waitFor(() => expect(h.updateLeadSearch).toHaveBeenCalledWith('s1', { filters: expect.objectContaining({ titles: ['Practice Manager', 'Dentist'] }) }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete the saved search UK dentists' }));
    await waitFor(() => expect(h.deleteLeadSearch).toHaveBeenCalledWith('s1'));
    await waitFor(() => expect((screen.getByLabelText('Choose a saved search') as HTMLSelectElement).value).toBe(''));
  });

  it('say so in plain words when the name is taken', async () => {
    h.createLeadSearch.mockRejectedValue(new Error('There is already a saved search with that name. Choose another name.'));
    await show();
    type('Job titles', 'CEO');
    fireEvent.click(screen.getByRole('button', { name: 'Save this search' }));
    type('Name of the search', 'UK dentists');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('There is already a saved search with that name. Choose another name.'));
  });

  it('are not offered, without set-up words, while their table is not there', async () => {
    setInternalsVisible(false);
    h.listLeadSearches.mockResolvedValue({ searches: [], ready: false });
    await show();
    await waitFor(() => expect(screen.getByText('Saving searches is not switched on yet.')).toBeTruthy());
    expect(screen.queryByRole('region', { name: 'Saved searches' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/crm_setup|SQL/);
    // The search itself still works.
    type('Job titles', 'CEO');
    await pressSearch();
  });
});

describe('a saved search that finds leads by itself', () => {
  const openSaved = async (over: Record<string, unknown> = {}) => {
    h.listLeadSearches.mockResolvedValue({ searches: [{ ...saved('s1', 'UK dentists', DENTISTS), ...over }], ready: true });
    h.updateLeadSearch.mockImplementation(async (id: string, patch: Record<string, unknown>) => ({ ...saved(id, 'UK dentists', DENTISTS), ...over, ...patch }));
    await show();
    fireEvent.change(screen.getByLabelText('Choose a saved search'), { target: { value: 's1' } });
    return screen.getByRole('group', { name: 'Find leads by itself: UK dentists' });
  };
  const box = (group: HTMLElement) => within(group).getByRole('checkbox') as HTMLInputElement;

  it('is off until somebody switches it on, and has never run', async () => {
    const group = await openSaved();
    expect(box(group).checked).toBe(false);
    expect((within(group).getByLabelText('New people a day, at most') as HTMLInputElement).value).toBe('10');
    expect(within(group).getByRole('status').textContent).toBe('It has never run by itself.');
  });

  it('says what it will cost before it is switched on, and spends nothing when that is refused', async () => {
    const group = await openSaved();
    fireEvent.click(box(group));
    const ask = within(group).getByRole('alertdialog', { name: 'Switch on finding leads by itself' });
    expect(ask.textContent).toContain('This uses up to 10 Apollo credits a day, every day, without asking again');
    expect(ask.textContent).toContain('No phone numbers are fetched');
    expect(h.updateLeadSearch).not.toHaveBeenCalled();
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(within(group).queryByRole('alertdialog')).toBeNull();
    expect(h.updateLeadSearch).not.toHaveBeenCalled();
    expect(box(group).checked).toBe(false);
  });

  it('is switched on with the number for a day and the category that are on the page', async () => {
    const group = await openSaved();
    fireEvent.change(within(group).getByLabelText('New people a day, at most'), { target: { value: '25' } });
    fireEvent.change(within(group).getByLabelText('Category for the new leads'), { target: { value: 'Dentists' } });
    fireEvent.click(box(group));
    expect(within(group).getByRole('alertdialog').textContent).toContain('up to 25 Apollo credits a day');
    fireEvent.click(within(group).getByRole('button', { name: 'Switch on' }));
    await waitFor(() => expect(h.updateLeadSearch).toHaveBeenCalledWith('s1', { autoEnabled: true, autoDailyLimit: 25, autoCategory: 'Dentists' }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('“UK dentists” now finds leads by itself, up to 25 a day.'));
    await waitFor(() => expect(box(screen.getByRole('group', { name: 'Find leads by itself: UK dentists' })).checked).toBe(true));
  });

  it('never asks for more than a search may add in a day', async () => {
    const group = await openSaved();
    fireEvent.change(within(group).getByLabelText('New people a day, at most'), { target: { value: '5000' } });
    fireEvent.click(box(group));
    expect(within(group).getByRole('alertdialog').textContent).toContain('up to 50 Apollo credits a day');
  });

  it('is switched off at once, without being asked', async () => {
    const group = await openSaved({ autoEnabled: true });
    expect(box(group).checked).toBe(true);
    fireEvent.click(box(group));
    await waitFor(() => expect(h.updateLeadSearch).toHaveBeenCalledWith('s1', { autoEnabled: false }));
    expect(within(group).queryByRole('alertdialog')).toBeNull();
  });

  it('says what the last run did', async () => {
    const group = await openSaved({ autoEnabled: true, lastRunAt: new Date(2026, 10, 28, 9, 0), lastRunAdded: 3, lastRunNote: 'Added 3 new leads, using 3 Apollo credits.', totalAdded: 15 });
    expect(within(group).getByRole('status').textContent).toBe('Last run 28 Nov 2026, 09:00: Added 3 new leads, using 3 Apollo credits. 15 added in all.');
  });

  it('keeps a changed number for a day when the box is left', async () => {
    const group = await openSaved({ autoEnabled: true });
    const limit = within(group).getByLabelText('New people a day, at most');
    fireEvent.change(limit, { target: { value: '30' } });
    fireEvent.blur(limit);
    await waitFor(() => expect(h.updateLeadSearch).toHaveBeenCalledWith('s1', { autoDailyLimit: 30 }));
  });
});
