// Find leads with People Data Labs: many filters, a search that says what it
// costs before it runs (one credit for each person shown), the people with
// their details, emails checked with MillionVerifier, and only real emails
// added, with where they came from. They are added to the Email page's
// prospects, not to the CRM's leads (migration 235); "already added" looks at
// both, so nobody is paid for or added twice.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ProspectSearch, RevealedPerson } from '../../api/_prospect/shared/types';

const h = vi.hoisted(() => ({
  leads: { items: [] as Array<{ id: string; email?: string | null; customFields: Record<string, string> }>, loading: false, error: null, refresh: vi.fn() },
  /** Which people the page asked useCrmContacts for. */
  kinds: [] as unknown[],
  prospectSetup: vi.fn(),
  searchPdl: vi.fn(),
  verifyProspectEmails: vi.fn(),
  checkProspectPhones: vi.fn(),
  internals: { visible: false },
  listLeadEmails: vi.fn(),
  createContact: vi.fn(),
  ensureCompaniesByName: vi.fn(),
  downloadCSV: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ isAdmin: true, isOwner: true, organization: { organizationId: 'org-1' } }) }));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmContacts: (kind?: unknown) => { h.kinds.push(kind); return h.leads; }, useWorkspaceForCreate: () => 'ws-1' }));
vi.mock('@/services/prospects/client', () => ({
  prospectSetup: h.prospectSetup, searchPdl: h.searchPdl, verifyProspectEmails: h.verifyProspectEmails, checkProspectPhones: h.checkProspectPhones,
  searchProspects: vi.fn(), revealProspects: vi.fn(), prospectPhones: vi.fn(),
  errorSentence: (e: unknown) => (e instanceof Error && e.message ? e.message : 'The request could not be completed. Please try again.'),
}));
vi.mock('@/services/supabase/crmHub/contacts', () => ({ listLeadEmails: h.listLeadEmails, createContact: h.createContact, updateContact: vi.fn() }));
vi.mock('@/services/supabase/crmHub/companies', () => ({ ensureCompaniesByName: h.ensureCompaniesByName }));
vi.mock('@/lib/csv', async (orig) => ({ ...(await orig<typeof import('@/lib/csv')>()), downloadCSV: h.downloadCSV }));
vi.mock('@/components/crmHub/findLeads/SavedSearches', () => ({ SavedSearches: () => null }));
vi.mock('@/components/crmHub/findLeads/AiAssist', () => ({ AiAssist: () => null }));

import { CrmFindLeadsPage } from '@/pages/crmHub/FindLeads';

const person = (id: string, firstName: string, email: string, over: Partial<RevealedPerson> = {}): RevealedPerson => ({
  id, firstName, lastName: 'Nair', title: 'Practice Manager', email, emailStatus: '', linkedinUrl: `https://linkedin.com/in/${id}`,
  city: 'Leeds', state: 'England', country: 'United Kingdom', phone: '+447700900123',
  company: { name: 'Harbour Dental', website: 'harbour.example', industry: 'Hospital & Health Care', size: null, sizeRange: '11-50', city: 'Leeds', state: 'England', country: 'United Kingdom', phone: '' },
  ...over,
});
const PAGE: ProspectSearch = {
  source: 'pdl', total: 140, page: 1, perPage: 25, people: [], credits: 3, nextToken: 'next-1',
  found: [person('p1', 'Priya', 'priya@harbour.example'), person('p2', 'Tom', 'tom@harbour.example'), person('p3', 'Dana', 'dana@harbour.example', { phone: '' })],
};

const show = async () => {
  render(<MemoryRouter><CrmFindLeadsPage pollDelay={() => 0} /></MemoryRouter>);
  await waitFor(() => expect(screen.queryByLabelText('Checking')).toBeNull());
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const runSearch = async () => {
  type('Job titles', 'Practice Manager');
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Search' }));
  await screen.findByRole('table');
};
const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name: `Choose ${name}` }));
const row = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

beforeEach(() => {
  h.internals.visible = false;
  for (const fn of [h.checkProspectPhones, h.prospectSetup, h.searchPdl, h.verifyProspectEmails, h.listLeadEmails, h.createContact, h.ensureCompaniesByName, h.downloadCSV, h.toast.success, h.toast.error, h.toast.warning, h.leads.refresh]) fn.mockReset();
  h.leads.items = [];
  h.kinds.length = 0;
  h.prospectSetup.mockResolvedValue({ configured: true, ready: true, problem: null, source: 'pdl', verify: true, deepVerify: true });
  h.searchPdl.mockResolvedValue(PAGE);
  h.listLeadEmails.mockResolvedValue([]);
  h.ensureCompaniesByName.mockImplementation(async (_o: string, _w: string, companies: Array<{ name: string }>) => new Map(companies.map((c) => [c.name.toLowerCase(), 'co-1'])));
  h.createContact.mockImplementation(async (input: { firstName: string }) => ({ id: `lead-${input.firstName}` }));
  h.verifyProspectEmails.mockImplementation(async (_ws: string, emails: string[]) => ({
    results: emails.map((email) => ({ email, status: email.startsWith('tom') ? 'invalid' : email.startsWith('dana') ? 'catch_all' : 'valid', role: false, free: false })),
  }));
});
afterEach(cleanup);

describe('the filters, with People Data Labs', () => {
  it('offer job areas, experience, skills, schools, a recent job change, company names, mobile and LinkedIn, and no hiring or revenue', async () => {
    await show();
    expect(screen.getByText(/Search for the people you want to reach/)).toBeTruthy();
    expect(screen.getByText(/add them to your Email prospects/)).toBeTruthy();
    // The page does not say whose service finds the people.
    expect(document.body.textContent).not.toMatch(/People Data Labs|MillionVerifier/);
    expect(screen.getByRole('group', { name: 'Job area' })).toBeTruthy();
    for (const label of ['Years of experience from', 'Years of experience up to', 'Skills', 'Schools or universities', 'Company names', 'Started their job within']) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(screen.getByLabelText('Only people with a mobile number')).toBeTruthy();
    expect(screen.getByLabelText('Only people with a LinkedIn page')).toBeTruthy();
    expect(screen.queryByLabelText('Hiring for these jobs')).toBeNull();
    expect(screen.queryByLabelText('Revenue from')).toBeNull();
  });
});

describe('a search', () => {
  it('says what it costs first, leaves out leads already there, and sends every filter', async () => {
    h.leads.items = [{ id: 'l1', email: 'Old@Harbour.example', customFields: {} }];
    await show();
    fireEvent.click(within(screen.getByRole('group', { name: 'Job area' })).getByRole('button', { name: 'Sales' }));
    type('Years of experience from', '5');
    type('Skills', 'Salesforce, HubSpot');
    fireEvent.click(screen.getByLabelText('Only people with a mobile number'));
    type('Job titles', 'Practice Manager');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('This search shows up to 25 people. Each person shown is paid for with your credits');
    expect(dialog.textContent).toContain('People already added to this workspace are left out');
    // Leads and prospects alike, so nobody is paid for twice.
    expect(h.kinds.length).toBeGreaterThan(0);
    expect(h.kinds.every((kind) => kind === 'all')).toBe(true);
    expect(h.searchPdl).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Search' }));
    await screen.findByRole('table');
    expect(h.searchPdl).toHaveBeenCalledWith('ws-1', expect.objectContaining({
      titles: ['Practice Manager'], roles: ['sales'], yearsMin: 5, skills: ['Salesforce', 'HubSpot'], hasMobile: true,
    }), { perPage: 25, nextToken: null, excludeEmails: ['old@harbour.example'] });
  });

  it('shows each person with their name, email, phone, LinkedIn and place, and what it cost', async () => {
    await show();
    await runSearch();
    const priya = row('Priya Nair');
    expect(within(priya).getByText('priya@harbour.example')).toBeTruthy();
    expect(within(priya).getByText('+447700900123')).toBeTruthy();
    expect(within(priya).getByRole('link', { name: 'LinkedIn of Priya Nair' }).getAttribute('href')).toBe('https://linkedin.com/in/p1');
    expect(within(priya).getByText('Leeds, United Kingdom')).toBeTruthy();
    // The credits are shown once, at the top of the page: no second count on the lead source bar.
    expect(screen.queryByText(/credits? used this visit/)).toBeNull();
    expect(screen.getByText(/140 people found/)).toBeTruthy();
  });

  it('says so when the email addresses are hidden: nobody can be chosen, and nothing was charged', async () => {
    h.searchPdl.mockResolvedValue({ ...PAGE, credits: 0, nextToken: null, contactHidden: true, found: [person('p1', 'Priya', '', { phone: '' }), person('p2', 'Tom', '', { phone: '' })] });
    await show();
    await runSearch();
    const note = screen.getByRole('status', { name: 'Email addresses are hidden' });
    expect(note.textContent).toContain('Email addresses are not available right now');
    expect(note.textContent).toContain('You were not charged');
    // A customer reads nothing about the data provider or its plans.
    expect(note.textContent).not.toMatch(/plan/i);
    // The box of a person without an email is there, greyed out, and says why.
    const box = within(row('Priya Nair')).getByRole('checkbox') as HTMLInputElement;
    expect(box.disabled).toBe(true);
    expect(box.getAttribute('aria-label')).toBe('Priya Nair has no email and cannot be added');
    cleanup();

    // The people who run the site read what to do.
    h.internals.visible = true;
    await show();
    await runSearch();
    expect(screen.getByRole('status', { name: 'Email addresses are hidden' }).textContent).toMatch(/free plan.*contact data/);
  });

  it('brings more people from where it stopped, added below', async () => {
    h.searchPdl.mockResolvedValueOnce(PAGE).mockResolvedValueOnce({ ...PAGE, credits: 1, nextToken: null, found: [person('p4', 'Sam', 'sam@harbour.example')] });
    await show();
    await runSearch();
    fireEvent.click(screen.getByRole('button', { name: /Load 25 more/ }));
    await screen.findByText('Sam Nair');
    expect(h.searchPdl).toHaveBeenLastCalledWith('ws-1', expect.anything(), expect.objectContaining({ nextToken: 'next-1' }));
    expect(screen.getByText('Priya Nair')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Load 25 more/ })).toBeNull();
  });

  it('can be downloaded as a spreadsheet', async () => {
    await show();
    await runSearch();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(h.downloadCSV).toHaveBeenCalledWith(expect.stringMatching(/\.csv$/), expect.stringContaining('priya@harbour.example'));
  });
});

describe('checking emails and adding people to Email prospects', () => {
  it('checks the chosen emails and shows what each one is', async () => {
    await show();
    await runSearch();
    tick('Priya Nair'); tick('Tom Nair'); tick('Dana Nair');
    fireEvent.click(screen.getByRole('button', { name: 'Check emails' }));
    await waitFor(() => expect(h.verifyProspectEmails).toHaveBeenCalledWith('ws-1', ['priya@harbour.example', 'tom@harbour.example', 'dana@harbour.example']));
    expect(within(row('Priya Nair')).getByText('Valid')).toBeTruthy();
    expect(within(row('Tom Nair')).getByText('Invalid')).toBeTruthy();
    expect(within(row('Dana Nair')).getByText('Catch-all')).toBeTruthy();
  });

  it('adds only real emails, with where they came from and the check', async () => {
    await show();
    await runSearch();
    tick('Priya Nair'); tick('Tom Nair'); tick('Dana Nair');
    fireEvent.click(screen.getByRole('button', { name: /Add 3 to Email prospects/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Add 3 people to Email prospects?')).toBeTruthy();
    expect(dialog.textContent).toContain('They go to Prospects on the Email page, not to CRM leads.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to prospects' }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalled());
    expect(h.createContact).toHaveBeenCalledTimes(1);
    expect(h.createContact).toHaveBeenCalledWith(expect.objectContaining({
      // The lead says it came from the lead search; only the "Found" line keeps the real source (privacy law).
      email: 'priya@harbour.example', phone: '+447700900123', source: 'Lead search', isProspect: true,
      customFields: expect.objectContaining({ 'PDL ID': 'p1', 'Email check': 'valid', Found: expect.stringMatching(/^People Data Labs, \d{4}-\d{2}-\d{2}$/) }),
    }), 'u1');
    expect(h.toast.success).toHaveBeenCalledWith('Added 1 person to Email prospects. 2 were left out: their email is not safe to write to.');
  });

  it('can also add catch-all emails, marked as such', async () => {
    await show();
    await runSearch();
    tick('Priya Nair'); tick('Dana Nair');
    fireEvent.click(screen.getByRole('button', { name: /Add 2 to Email prospects/ }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByLabelText(/Also add catch-all emails/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to prospects' }));
    await waitFor(() => expect(h.createContact).toHaveBeenCalledTimes(2));
    expect(h.createContact).toHaveBeenLastCalledWith(expect.objectContaining({ email: 'dana@harbour.example', customFields: expect.objectContaining({ 'Email check': 'catch_all' }) }), 'u1');
  });

  it('marks people who are added already (a lead or a prospect), and does not let them be added', async () => {
    h.leads.items = [{ id: 'l1', email: 'tom@harbour.example', customFields: {} }, { id: 'l2', email: null, customFields: { 'PDL ID': 'p3' } }];
    await show();
    await runSearch();
    expect(within(row('Tom Nair')).getByText('Already added')).toBeTruthy();
    expect(within(row('Dana Nair')).getByText('Already added')).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Choose Tom Nair' })).toBeNull();
  });

  it('checks with our own check alone when MillionVerifier is not set up, and adds what passes', async () => {
    h.prospectSetup.mockResolvedValue({ configured: true, ready: true, problem: null, source: 'pdl', verify: true, deepVerify: false });
    h.verifyProspectEmails.mockImplementation(async (_ws: string, emails: string[]) => ({
      results: emails.map((email) => ({ email, status: email.startsWith('tom') ? 'invalid' : 'domain_ok', role: false, free: false })),
    }));
    await show();
    expect(within(screen.getByRole('region', { name: 'Lead source' })).getByText('Emails checked before adding')).toBeTruthy();
    await runSearch();
    tick('Priya Nair'); tick('Tom Nair');
    fireEvent.click(screen.getByRole('button', { name: /Add 2 to Email prospects/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('checked first by our own check');
    // Catch-all is something only MillionVerifier can tell.
    expect(within(dialog).queryByLabelText(/Also add catch-all emails/)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to prospects' }));
    await waitFor(() => expect(h.createContact).toHaveBeenCalledTimes(1));
    expect(h.createContact).toHaveBeenCalledWith(expect.objectContaining({ email: 'priya@harbour.example', isProspect: true, customFields: expect.objectContaining({ 'Email check': 'domain_ok' }) }), 'u1');
  });

  it('shows our own check as Domain OK', async () => {
    h.verifyProspectEmails.mockImplementation(async (_ws: string, emails: string[]) => ({ results: emails.map((email) => ({ email, status: 'domain_ok', role: false, free: false })) }));
    await show();
    await runSearch();
    tick('Priya Nair');
    fireEvent.click(screen.getByRole('button', { name: 'Check emails' }));
    expect(await within(row('Priya Nair')).findByText('Domain OK')).toBeTruthy();
  });
});

describe('the page around the search', () => {
  it('says what is missing while it is not set up, in plain words for a visitor', async () => {
    h.prospectSetup.mockResolvedValue({ configured: false, ready: false, problem: "Finding leads is not set up yet: PDL_API_KEY (People Data Labs) is missing in Vercel's environment variables." });
    await show();
    expect(screen.getByText(/Finding leads is not set up yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
  });

  it('searches from the quick search at the top, after saying what it costs', async () => {
    await show();
    type('Quick search: job title', 'Practice Manager');
    type('Quick search: place', 'Leeds');
    type('Quick search: company', 'Harbour Dental');
    expect((screen.getByLabelText('Job titles') as HTMLInputElement).value).toBe('Practice Manager');
    expect((screen.getByLabelText('Company names') as HTMLInputElement).value).toBe('Harbour Dental');
    fireEvent.click(screen.getByRole('button', { name: 'Find people' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Search' }));
    await screen.findByRole('table');
    expect(h.searchPdl).toHaveBeenCalledWith('ws-1', expect.objectContaining({ titles: ['Practice Manager'], locations: ['Leeds'], companyNames: ['Harbour Dental'] }), expect.anything());
  });

  it('starts from an example search, which fills the filters in and searches nothing', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Practice managers at dental clinics in the UK' }));
    expect((screen.getByLabelText('Job titles') as HTMLInputElement).value).toBe('Practice Manager');
    expect(h.searchPdl).not.toHaveBeenCalled();
  });

  it('keeps the chosen people in a bar at the bottom, with what to do', async () => {
    await show();
    await runSearch();
    const bar = screen.getByRole('region', { name: 'Chosen people' });
    expect(within(bar).getByText('Tick people to add them')).toBeTruthy();
    tick('Priya Nair');
    expect(within(bar).getByText('1 chosen')).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Clear' }));
    expect((screen.getByRole('checkbox', { name: 'Choose Priya Nair' }) as HTMLInputElement).checked).toBe(false);
  });
});

describe('checking phone numbers', () => {
  const TOM_PHONE = '+447700900999';
  const withPhones = (): ProspectSearch => ({ ...PAGE, found: [person('p1', 'Priya', 'priya@harbour.example'), person('p2', 'Tom', 'tom@harbour.example', { phone: TOM_PHONE }), PAGE.found![2]!] });
  const phonesOn = () => h.prospectSetup.mockResolvedValue({ configured: true, ready: true, problem: null, source: 'pdl', verify: true, deepVerify: true, phoneCheck: true, phoneProblem: null });
  beforeEach(() => {
    h.checkProspectPhones.mockImplementation(async (_ws: string, phones: string[]) => ({
      results: phones.map((number) => ({
        number, e164: number, status: number === TOM_PHONE ? 'invalid' : 'valid', lineType: number === TOM_PHONE ? 'unknown' : 'mobile',
        carrier: null, country: 'GB', checkedAt: '2026-12-07T09:00:00.000Z',
      })),
    }));
  });

  it('is a switch that says what it costs, off until switched on', async () => {
    phonesOn();
    h.searchPdl.mockResolvedValue(withPhones());
    await show();
    await runSearch();
    const box = screen.getByRole('checkbox', { name: /Check phone numbers \(1 credit each\)/ }) as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(h.checkProspectPhones).not.toHaveBeenCalled();
    fireEvent.click(box);
    await waitFor(() => expect(h.checkProspectPhones).toHaveBeenCalledWith('ws-1', ['+447700900123', TOM_PHONE]));
    expect(await within(row('Priya Nair')).findByText('Mobile ✓')).toBeTruthy();
    expect(within(row('Tom Nair')).getAllByText('Invalid').length).toBeGreaterThan(0);
  });

  it('is not shown, and nothing is said about set-up, to a customer while it is not switched on', async () => {
    h.prospectSetup.mockResolvedValue({ configured: true, ready: true, problem: null, source: 'pdl', verify: true, deepVerify: true, phoneCheck: false, phoneProblem: 'Checking phone numbers is not set up yet: TWILIO_ACCOUNT_SID is missing.' });
    await show();
    expect(screen.queryByRole('checkbox', { name: /Check phone numbers/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/TWILIO|not set up/);
  });

  it('puts the check in the spreadsheet', async () => {
    phonesOn();
    await show();
    await runSearch();
    fireEvent.click(screen.getByRole('checkbox', { name: /Check phone numbers/ }));
    await within(row('Priya Nair')).findByText('Mobile ✓');
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    const csv = String(h.downloadCSV.mock.calls[0]![1]);
    expect(csv.split(/\r?\n/)[0]).toContain('Phone check');
    expect(csv).toContain('Mobile ✓');
  });

  it('does not save a number that is not real; the person is still added, with their email', async () => {
    phonesOn();
    h.verifyProspectEmails.mockImplementation(async (_ws: string, emails: string[]) => ({ results: emails.map((email) => ({ email, status: 'valid', role: false, free: false })) }));
    h.searchPdl.mockResolvedValue(withPhones());
    await show();
    await runSearch();
    fireEvent.click(screen.getByRole('checkbox', { name: /Check phone numbers/ }));
    await waitFor(() => expect(h.checkProspectPhones).toHaveBeenCalled());
    tick('Priya Nair'); tick('Tom Nair');
    fireEvent.click(screen.getByRole('button', { name: /Add 2 to Email prospects/ }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Add to prospects' }));
    await waitFor(() => expect(h.createContact).toHaveBeenCalledTimes(2));
    expect(h.createContact).toHaveBeenCalledWith(expect.objectContaining({
      email: 'priya@harbour.example', phone: '+447700900123', phoneCheck: expect.objectContaining({ status: 'valid', lineType: 'mobile' }),
    }), 'u1');
    const tom = h.createContact.mock.calls.find(([input]) => input.email === 'tom@harbour.example')![0];
    expect(tom.phone).toBeNull();
    expect(tom.phoneCheck).toBeUndefined();
    expect(tom.customFields['Phone type']).toBeUndefined();
    expect(h.toast.success).toHaveBeenCalledWith(expect.stringContaining('1 phone number was not real and was not saved.'));
  });

  it('says when the team is out of credits, and switches itself off', async () => {
    phonesOn();
    h.checkProspectPhones.mockRejectedValue(new Error('Your team is out of credits. Top up to continue.'));
    await show();
    await runSearch();
    fireEvent.click(screen.getByRole('checkbox', { name: /Check phone numbers/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('Your team is out of credits. Top up to continue.');
    expect((screen.getByRole('checkbox', { name: /Check phone numbers/ }) as HTMLInputElement).checked).toBe(false);
  });
});
