// Find leads: search Apollo for people (free), tick the ones wanted, and add
// them as leads (one credit each). Nobody is bought twice.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ProspectReveal, ProspectSearch, RevealedPerson } from '../../api/_prospect/shared/types';

const h = vi.hoisted(() => ({
  organization: { isAdmin: true, isOwner: true, organization: { organizationId: 'org-1' } as { organizationId: string } | null },
  workspaceId: 'ws-1' as string | null,
  leads: { items: [] as Array<{ id: string; customFields: Record<string, string> }>, loading: false, error: null, refresh: vi.fn() },
  prospectSetup: vi.fn(),
  searchProspects: vi.fn(),
  revealProspects: vi.fn(),
  prospectPhones: vi.fn(),
  listLeadEmails: vi.fn(),
  createContact: vi.fn(),
  updateContact: vi.fn(),
  ensureCompaniesByName: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.organization }));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmContacts: () => h.leads, useWorkspaceForCreate: () => h.workspaceId }));
vi.mock('@/services/prospects/client', () => ({
  prospectSetup: h.prospectSetup,
  searchProspects: h.searchProspects,
  revealProspects: h.revealProspects,
  prospectPhones: h.prospectPhones,
  errorSentence: (e: unknown) => (e instanceof Error && e.message ? e.message : 'The request could not be completed. Please try again.'),
}));
vi.mock('@/services/supabase/crmHub/contacts', () => ({ listLeadEmails: h.listLeadEmails, createContact: h.createContact, updateContact: h.updateContact }));
vi.mock('@/services/supabase/crmHub/companies', () => ({ ensureCompaniesByName: h.ensureCompaniesByName }));

import { setInternalsVisible } from '@/lib/publicError';
import { CrmFindLeadsPage } from '@/pages/crmHub/FindLeads';

const found = (id: string, firstName: string, company = 'Northwind Studio') =>
  ({ id, firstName, lastNameHidden: 'Ro***i', title: 'Head of Operations', company, hasEmail: true });
const FOUND: ProspectSearch = { total: 60, page: 1, perPage: 25, people: [found('p1', 'Elena'), found('p2', 'Priya', 'Fieldway Logistics'), found('p3', 'Tom', 'Harbour Dental')] };

const revealed = (id: string, firstName: string, email: string, companyName = 'Northwind Studio'): RevealedPerson => ({
  id, firstName, lastName: 'Rossi', title: 'Head of Operations', email, emailStatus: 'verified',
  linkedinUrl: `http://www.linkedin.com/in/${id}`, city: 'Leeds', state: '', country: 'United Kingdom',
  company: { name: companyName, website: '', industry: 'design', size: 40, city: 'Leeds', state: '', country: 'United Kingdom', phone: '' },
});

const show = async () => {
  // No waiting between looks for phone numbers.
  render(<MemoryRouter><CrmFindLeadsPage pollDelay={() => 0} /></MemoryRouter>);
  await waitFor(() => expect(screen.queryByLabelText('Checking')).toBeNull());
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const search = async () => {
  type('Job titles', 'Head of Operations, COO');
  type('Where they live', 'United Kingdom');
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  await screen.findByRole('table');
};
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name: `Choose ${name}` }));
const row = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

beforeEach(() => {
  for (const fn of [h.prospectSetup, h.searchProspects, h.revealProspects, h.prospectPhones, h.listLeadEmails, h.createContact, h.updateContact, h.ensureCompaniesByName, h.toast.success, h.toast.error, h.toast.warning, h.leads.refresh]) fn.mockReset();
  window.localStorage.clear();
  // Most of these tests are about the email only; the phone tests switch this on again.
  window.localStorage.setItem('crm.findLeads.withPhones', 'off');
  h.updateContact.mockResolvedValue(undefined);
  h.organization = { isAdmin: true, isOwner: true, organization: { organizationId: 'org-1' } };
  h.workspaceId = 'ws-1';
  h.leads.items = [];
  h.prospectSetup.mockResolvedValue({ configured: true, ready: true, problem: null });
  h.searchProspects.mockResolvedValue(FOUND);
  h.listLeadEmails.mockResolvedValue([]);
  h.ensureCompaniesByName.mockImplementation(async (_org: string, _ws: string, companies: Array<{ name: string }>) =>
    new Map(companies.map((c) => [c.name.toLowerCase(), `co-${c.name.split(' ')[0]!.toLowerCase()}`])));
  h.createContact.mockImplementation(async (input: { firstName: string }) => ({ id: `lead-${input.firstName}` }));
});
afterEach(() => { cleanup(); setInternalsVisible(true); });

describe('who may find leads', () => {
  it('is the owner and admins: anybody else is told so, and nothing is asked of the server', async () => {
    h.organization = { ...h.organization, isAdmin: false, isOwner: false };
    await show();
    expect(screen.getByText('Only the owner and admins can find leads.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
    expect(h.prospectSetup).not.toHaveBeenCalled();
  });

  it('needs a workspace to put the leads in', async () => {
    h.workspaceId = null;
    await show();
    expect(screen.getByText(/Pick a workspace in the sidebar first/)).toBeTruthy();
    expect(h.prospectSetup).not.toHaveBeenCalled();
  });
});

describe('while it is not switched on', () => {
  const problem = "Finding leads is not set up yet: APOLLO_API_KEY is missing in Vercel's environment variables.";

  it('tells the people who run the site exactly what is missing', async () => {
    h.prospectSetup.mockResolvedValue({ configured: false, ready: false, problem });
    await show();
    expect(screen.getByText(problem)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
  });

  it('tells everybody else only that it is not switched on', async () => {
    setInternalsVisible(false);
    h.prospectSetup.mockResolvedValue({ configured: false, ready: false, problem });
    await show();
    expect(document.body.textContent).not.toMatch(/APOLLO_API_KEY|Vercel/);
    expect(screen.getByText('This is not switched on yet. Please contact support.')).toBeTruthy();
  });
});

describe('searching', () => {
  it('says what is free and what costs, before anything is pressed', async () => {
    await show();
    expect(screen.getByText(/Searching is free/)).toBeTruthy();
    expect(screen.getByText(/1 Apollo credit/)).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'Only people with a verified email' }) as HTMLInputElement).checked).toBe(true);
  });

  it('sends what was typed, for this workspace, and lists who was found', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Director' }));
    fireEvent.click(screen.getByRole('button', { name: '11–50' }));
    await search();
    expect(h.searchProspects).toHaveBeenCalledWith('ws-1', {
      titles: ['Head of Operations', 'COO'], locations: ['United Kingdom'], keywords: '', domains: [], sizes: ['11,50'], seniorities: ['director'], verifiedOnly: true,
    }, 1);
    expect(screen.getByText('60 people found')).toBeTruthy();
    // The free search shows only part of the last name, and no email.
    expect(within(row('Elena Ro***i')).getByText('Northwind Studio')).toBeTruthy();
    expect(within(row('Priya Ro***i')).getByText('Fieldway Logistics')).toBeTruthy();
    expect(document.body.textContent).not.toContain('@');
  });

  it('asks for something to search by before it asks the server', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(h.searchProspects).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Add at least one thing to search by');
  });

  it('goes to the next page, and back', async () => {
    await show();
    await search();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    await waitFor(() => expect(h.searchProspects).toHaveBeenLastCalledWith('ws-1', expect.anything(), 2));
  });

  it('says when nobody matches', async () => {
    h.searchProspects.mockResolvedValue({ total: 0, page: 1, perPage: 25, people: [] });
    await show();
    type('Job titles', 'Lion tamer');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Nobody matches. Try fewer or wider filters.')).toBeTruthy();
  });

  it('says so in plain words when the search fails', async () => {
    h.searchProspects.mockRejectedValue(new Error("Apollo's limit for this hour is reached. Try again in a few minutes."));
    await show();
    type('Job titles', 'CEO');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith("Apollo's limit for this hour is reached. Try again in a few minutes."));
  });
});

describe('adding people as leads', () => {
  const reveal = (people: RevealedPerson[], over: Partial<ProspectReveal> = {}) =>
    h.revealProspects.mockResolvedValue({ people, credits: people.length, notFound: 0, unverified: 0, phoneRequests: [], ...over });

  it('marks a person who is a lead already, and does not let them be bought again', async () => {
    h.leads.items = [{ id: 'lead-9', customFields: { 'Apollo ID': 'p2' } }];
    await show();
    await search();
    expect(within(row('Priya Ro***i')).getByText('Already a lead')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Choose Priya Ro***i' })).toBeNull();
    // "Choose everyone" skips them too.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Choose everyone on this page' }));
    expect(screen.getByRole('button', { name: 'Add 2 to leads' })).toBeTruthy();
  });

  it('says what it will cost, and buys nothing until that is confirmed', async () => {
    reveal([revealed('p1', 'Elena', 'elena@northwind.example'), revealed('p3', 'Tom', 'tom@harbour.example', 'Harbour Dental')]);
    await show();
    await search();
    expect((screen.getByRole('button', { name: 'Add to leads' }) as HTMLButtonElement).disabled).toBe(true);
    tick('Elena Ro***i');
    tick('Tom Ro***i');
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 to leads' }));
    const confirm = screen.getByRole('alertdialog');
    expect(confirm.textContent).toContain('up to 2 Apollo credits');
    expect(confirm.textContent).toContain('Phone numbers are not fetched');
    expect(h.revealProspects).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(h.revealProspects).not.toHaveBeenCalled();
  });

  it('adds them with their company, their job and where they came from', async () => {
    reveal([revealed('p1', 'Elena', 'elena@northwind.example'), revealed('p3', 'Tom', 'tom@harbour.example', 'Harbour Dental')]);
    await show();
    await search();
    tick('Elena Ro***i');
    tick('Tom Ro***i');
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 to leads' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Add 2 leads' }));

    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Added 2 leads. 2 Apollo credits used.'));
    expect(h.revealProspects).toHaveBeenCalledWith('ws-1', ['p1', 'p3'], true, false);
    expect(h.ensureCompaniesByName).toHaveBeenCalledWith('org-1', 'ws-1', [
      expect.objectContaining({ name: 'Northwind Studio', industry: 'design', company_size: '40' }),
      expect.objectContaining({ name: 'Harbour Dental' }),
    ], 'u1');
    expect(h.createContact).toHaveBeenCalledTimes(2);
    expect(h.createContact).toHaveBeenCalledWith({
      organizationId: 'org-1', workspaceId: 'ws-1', firstName: 'Elena', lastName: 'Rossi', email: 'elena@northwind.example', phone: null,
      jobTitle: 'Head of Operations', companyId: 'co-northwind', source: 'Apollo',
      customFields: { 'Apollo ID': 'p1', LinkedIn: 'http://www.linkedin.com/in/p1', Location: 'Leeds, United Kingdom', 'Email status': 'verified' },
    }, 'u1');
    // They cannot be bought a second time from this list.
    expect(within(row('Elena Ro***i')).getByText('Added')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Choose Elena Ro***i' })).toBeNull();
    expect(h.leads.refresh).toHaveBeenCalled();
  });

  it('does not add somebody whose email is in the CRM already, and says so', async () => {
    h.listLeadEmails.mockResolvedValue(['ELENA@northwind.example']);
    reveal([revealed('p1', 'Elena', 'elena@northwind.example'), revealed('p3', 'Tom', 'tom@harbour.example', 'Harbour Dental')], { unverified: 1 });
    await show();
    await search();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Choose everyone on this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add 3 to leads' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Add 3 leads' }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Added 1 lead. 2 Apollo credits used. 1 was already a lead. 1 had no verified email.'));
    expect(h.createContact).toHaveBeenCalledTimes(1);
    expect(h.createContact.mock.calls[0]![0]).toMatchObject({ firstName: 'Tom' });
  });

  it('says why it stopped part-way, after adding who was paid for', async () => {
    reveal([revealed('p1', 'Elena', 'elena@northwind.example')], { stopped: "Apollo's limit for this hour is reached. Try again in a few minutes." });
    await show();
    await search();
    tick('Elena Ro***i');
    tick('Tom Ro***i');
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 to leads' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Add 2 leads' }));
    await waitFor(() => expect(h.createContact).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(h.toast.warning).toHaveBeenCalledWith("Apollo's limit for this hour is reached. Try again in a few minutes."));
    // Tom was not bought: he can still be chosen.
    expect(screen.getByRole('checkbox', { name: 'Choose Tom Ro***i' })).toBeTruthy();
  });

  it('says so in plain words when nothing could be bought', async () => {
    h.revealProspects.mockRejectedValue(new Error('Apollo could not be reached. Please try again.'));
    await show();
    await search();
    tick('Elena Ro***i');
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 to leads' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Add 1 lead' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('Apollo could not be reached. Please try again.'));
    expect(h.createContact).not.toHaveBeenCalled();
  });
});

describe('phone numbers', () => {
  const withCompanyPhone = (person: RevealedPerson, phone: string): RevealedPerson =>
    ({ ...person, company: person.company ? { ...person.company, phone } : null });
  const addTwo = async () => {
    await show();
    await search();
    tick('Elena Ro***i');
    tick('Tom Ro***i');
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 to leads' }));
  };
  const confirm = () => fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Add 2 leads' }));

  beforeEach(() => {
    window.localStorage.removeItem('crm.findLeads.withPhones');
    h.revealProspects.mockResolvedValue({
      people: [withCompanyPhone(revealed('p1', 'Elena', 'elena@northwind.example'), '+44 113 496 0000'), revealed('p3', 'Tom', 'tom@harbour.example', 'Harbour Dental')],
      credits: 2, notFound: 0, unverified: 0, phoneRequests: ['900000000000000001'],
    });
    h.prospectPhones.mockResolvedValue({ phones: [{ id: 'p1', number: '+447700900123', type: 'mobile' }], credits: 8, pending: [], retryAfter: 0 });
  });

  it('are asked for unless that is switched off, and the choice is remembered', async () => {
    await show();
    const box = screen.getByRole('checkbox', { name: /Also get phone numbers/ }) as HTMLInputElement;
    expect(box.checked).toBe(true);
    expect(screen.getByText(/Only numbers Apollo marks as valid are kept/)).toBeTruthy();
    fireEvent.click(box);
    cleanup();
    await show();
    expect((screen.getByRole('checkbox', { name: /Also get phone numbers/ }) as HTMLInputElement).checked).toBe(false);
  });

  it('are counted in what it will cost, before anything is bought', async () => {
    await addTwo();
    const text = screen.getByRole('alertdialog').textContent ?? '';
    expect(text).toContain('up to 18 Apollo credits');
    expect(text).toContain('8 more for each person a phone number is found for');
    expect(h.revealProspects).not.toHaveBeenCalled();
  });

  it('start with the company’s number, which costs nothing more', async () => {
    await addTwo();
    confirm();
    await waitFor(() => expect(h.createContact).toHaveBeenCalledTimes(2));
    expect(h.revealProspects).toHaveBeenCalledWith('ws-1', ['p1', 'p3'], true, true);
    expect(h.createContact.mock.calls[0]![0]).toMatchObject({ firstName: 'Elena', phone: '+44 113 496 0000', customFields: { 'Phone type': 'Company' } });
    expect(h.createContact.mock.calls[1]![0]).toMatchObject({ firstName: 'Tom', phone: null });
  });

  it('are saved on the lead when Apollo has found the person’s own number', async () => {
    await addTwo();
    confirm();
    await waitFor(() => expect(h.updateContact).toHaveBeenCalledTimes(1));
    expect(h.prospectPhones).toHaveBeenCalledWith('ws-1', ['900000000000000001']);
    expect(h.updateContact).toHaveBeenCalledWith('lead-Elena', {
      phone: '+447700900123',
      customFields: { 'Apollo ID': 'p1', LinkedIn: 'http://www.linkedin.com/in/p1', Location: 'Leeds, United Kingdom', 'Email status': 'verified', 'Phone type': 'Mobile' },
    });
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Phone numbers added to 1 lead. 8 Apollo credits used.'));
    // Nothing is left waiting, here or for the next visit.
    await waitFor(() => expect(screen.queryByText(/Looking up phone numbers/)).toBeNull());
    expect(window.localStorage.getItem('crm.findLeads.pendingPhones.ws-1')).toBeNull();
  });

  it('are asked for again while Apollo is still looking', async () => {
    h.prospectPhones
      .mockResolvedValueOnce({ phones: [], credits: 0, pending: ['900000000000000001'], retryAfter: 10 })
      .mockResolvedValueOnce({ phones: [{ id: 'p3', number: '+14155550132', type: 'direct' }], credits: 8, pending: [], retryAfter: 0 });
    await addTwo();
    confirm();
    expect(await screen.findByText(/Looking up phone numbers for 2 leads/)).toBeTruthy();
    await waitFor(() => expect(h.prospectPhones).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(h.updateContact).toHaveBeenCalledWith('lead-Tom', expect.objectContaining({ phone: '+14155550132', customFields: expect.objectContaining({ 'Phone type': 'Direct line' }) })));
  });

  it('are still collected when the page is opened again later', async () => {
    window.localStorage.setItem('crm.findLeads.pendingPhones.ws-1', JSON.stringify({
      requestIds: ['900000000000000007'], leads: { p1: { id: 'lead-9', customFields: { 'Apollo ID': 'p1' } } }, added: 0, credits: 0,
    }));
    await show();
    await waitFor(() => expect(h.prospectPhones).toHaveBeenCalledWith('ws-1', ['900000000000000007']));
    await waitFor(() => expect(h.updateContact).toHaveBeenCalledWith('lead-9', { phone: '+447700900123', customFields: { 'Apollo ID': 'p1', 'Phone type': 'Mobile' } }));
  });

  it('say so when Apollo found no valid number', async () => {
    h.prospectPhones.mockResolvedValue({ phones: [], credits: 0, pending: [], retryAfter: 0 });
    await addTwo();
    confirm();
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Apollo found no valid phone number for these leads. 0 Apollo credits used.'));
    expect(h.updateContact).not.toHaveBeenCalled();
  });

  it('are not asked for at all once the box is unticked', async () => {
    await show();
    fireEvent.click(screen.getByRole('checkbox', { name: /Also get phone numbers/ }));
    await search();
    tick('Elena Ro***i');
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 to leads' }));
    expect(screen.getByRole('alertdialog').textContent).toContain('Phone numbers are not fetched');
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Add 1 lead' }));
    await waitFor(() => expect(h.revealProspects).toHaveBeenCalledWith('ws-1', ['p1'], true, false));
  });
});

describe('a category for the people who are added', () => {
  it('puts every added lead in the category that was typed, and none when it is left empty', async () => {
    h.revealProspects.mockResolvedValue({ people: [revealed('p1', 'Elena', 'elena@northwind.example')], credits: 1, notFound: 0, unverified: 0, phoneRequests: [] });
    await show();
    await search();
    tick('Elena Ro***i');
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 to leads' }));
    const ask = screen.getByRole('alertdialog');
    fireEvent.change(within(ask).getByLabelText('Category for these leads (optional)'), { target: { value: ' Dentists ' } });
    fireEvent.click(within(ask).getByRole('button', { name: 'Add 1 lead' }));
    await waitFor(() => expect(h.createContact).toHaveBeenCalledTimes(1));
    expect((h.createContact.mock.calls[0] as unknown as [{ category?: string }])[0].category).toBe('Dentists');
  });

  it('offers the categories the workspace already has', async () => {
    h.leads.items = [{ id: 'lead-1', customFields: {}, category: 'Dentists' } as never, { id: 'lead-2', customFields: {}, category: ' Dentists ' } as never, { id: 'lead-3', customFields: {}, category: 'Agencies' } as never];
    await show();
    await search();
    tick('Elena Ro***i');
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 to leads' }));
    const box = within(screen.getByRole('alertdialog')).getByLabelText('Category for these leads (optional)') as HTMLInputElement;
    const offered = [...(document.getElementById(box.getAttribute('list') ?? '')?.querySelectorAll('option') ?? [])].map((o) => o.getAttribute('value'));
    expect(offered).toEqual(['Agencies', 'Dentists']);
  });
});

describe('the new layout', () => {
  it('searches from the quick search at the top, with the same filters as the column', async () => {
    await show();
    type('Quick search: job title', 'Practice Manager');
    type('Quick search: place', 'Leeds');
    type('Quick search: company', 'harbour.example');
    expect((screen.getByLabelText('Job titles') as HTMLInputElement).value).toBe('Practice Manager');
    fireEvent.click(screen.getByRole('button', { name: 'Find people' }));
    await screen.findByRole('table');
    expect(h.searchProspects).toHaveBeenCalledWith('ws-1', expect.objectContaining({ titles: ['Practice Manager'], locations: ['Leeds'], domains: ['harbour.example'] }), 1);
  });

  it('starts from an example search, which fills the filters in and searches nothing', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Practice managers at dental clinics in the UK' }));
    expect((screen.getByLabelText('Job titles') as HTMLInputElement).value).toBe('Practice Manager');
    expect((screen.getByLabelText('Where they live') as HTMLInputElement).value).toBe('United Kingdom');
    expect(h.searchProspects).not.toHaveBeenCalled();
  });

  it('shows the people found in figures, and keeps the chosen ones in a bar with what to do', async () => {
    await show();
    await search();
    const figures = screen.getAllByText('People found').find((el) => el.tagName === 'DT')!.parentElement!;
    expect(figures.textContent).toContain('60');
    const bar = screen.getByRole('region', { name: 'Chosen people' });
    expect(within(bar).getByText('Tick people to add them')).toBeTruthy();
    tick('Elena Ro***i');
    expect(within(bar).getByText('1 chosen')).toBeTruthy();
    expect(within(bar).getByRole('button', { name: 'Add 1 to leads' })).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Clear' }));
    expect((screen.getByRole('checkbox', { name: 'Choose Elena Ro***i' }) as HTMLInputElement).checked).toBe(false);
  });
});
