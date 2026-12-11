// Find leads: people found with a saved search say which search found them, so
// the Results view can show what became of them and what the search cost. A
// search made from filters of no saved search names none.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFilters } from '../../api/_prospect/filters';
import type { ProspectFilters, ProspectSearch, RevealedPerson } from '../../api/_prospect/shared/types';

const h = vi.hoisted(() => ({
  searchPdl: vi.fn(),
  verifyProspectEmails: vi.fn(),
  listLeadEmails: vi.fn(),
  createContact: vi.fn(),
  ensureCompaniesByName: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => false }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ isAdmin: true, isOwner: true, organization: { organizationId: 'org-1' } }) }));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmContacts: () => ({ items: [], loading: false, error: null, refresh: vi.fn() }), useWorkspaceForCreate: () => 'ws-1' }));
vi.mock('@/services/prospects/client', () => ({
  searchPdl: h.searchPdl, verifyProspectEmails: h.verifyProspectEmails, checkProspectPhones: vi.fn(),
  errorSentence: (e: unknown) => (e instanceof Error && e.message ? e.message : 'The request could not be completed. Please try again.'),
}));
vi.mock('@/services/supabase/crmHub/contacts', () => ({ listLeadEmails: h.listLeadEmails, createContact: h.createContact, updateContact: vi.fn() }));
vi.mock('@/services/supabase/crmHub/companies', () => ({ ensureCompaniesByName: h.ensureCompaniesByName }));
vi.mock('@/components/crmHub/findLeads/AiAssist', () => ({ AiAssist: () => null }));
// The saved searches as one button: it opens the search "s-1" and puts its filters in the form.
vi.mock('@/components/crmHub/findLeads/SavedSearches', () => ({
  SavedSearches: (p: { onLoad: (f: ProspectFilters) => void; onOpen?: (id: string | null) => void; refreshKey?: number }) => (
    <button type="button" data-refresh={p.refreshKey ?? 0} onClick={() => { p.onOpen?.('s-1'); p.onLoad(readFilters({ titles: ['Practice Manager'] })); }}>Open the saved search</button>
  ),
}));

import { PdlLeads } from '@/components/crmHub/findLeads/PdlLeads';

const person: RevealedPerson = {
  id: 'p1', firstName: 'Priya', lastName: 'Nair', title: 'Practice Manager', email: 'priya@harbour.example', emailStatus: '', linkedinUrl: '',
  city: 'Leeds', state: 'England', country: 'United Kingdom', phone: '',
  company: { name: 'Harbour Dental', website: 'harbour.example', industry: 'Hospital & Health Care', size: null, sizeRange: '11-50', city: 'Leeds', state: 'England', country: 'United Kingdom', phone: '' },
};
const PAGE: ProspectSearch = { source: 'pdl', total: 1, page: 1, perPage: 25, people: [], credits: 1, nextToken: null, found: [person] };

const searchAndAdd = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Search' }));
  await screen.findByRole('table');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Choose Priya Nair' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add 1 to Email prospects' }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Add to prospects' }));
  await waitFor(() => expect(h.createContact).toHaveBeenCalledTimes(1));
};

beforeEach(() => {
  for (const fn of [h.searchPdl, h.verifyProspectEmails, h.listLeadEmails, h.createContact, h.ensureCompaniesByName]) fn.mockReset();
  h.searchPdl.mockResolvedValue(PAGE);
  h.listLeadEmails.mockResolvedValue([]);
  h.ensureCompaniesByName.mockResolvedValue(new Map([['harbour dental', 'co-1']]));
  h.createContact.mockResolvedValue({ id: 'lead-1' });
  h.verifyProspectEmails.mockImplementation(async (_ws: string, emails: string[]) => ({ results: emails.map((email) => ({ email, status: 'valid', role: false, free: false })) }));
});
afterEach(cleanup);

describe('people found with a saved search', () => {
  it('name the search when they are searched for and when they are added', async () => {
    render(<PdlLeads workspaceId="ws-1" organizationId="org-1" deepVerify={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the saved search' }));
    await searchAndAdd();
    expect(h.searchPdl.mock.calls[0][2]).toMatchObject({ searchId: 's-1' });
    expect(h.createContact.mock.calls[0][0]).toMatchObject({ firstName: 'Priya', isProspect: true, leadSearchId: 's-1' });
  });

  it('name no search when the filters were typed, or came from a buyer group that is not saved', async () => {
    const group = { filters: readFilters({ titles: ['Gym Manager'] }), at: 1 };
    const { rerender } = render(<PdlLeads workspaceId="ws-1" organizationId="org-1" deepVerify={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open the saved search' }));
    // A buyer group is opened in the search: its filters replace the saved search's.
    rerender(<PdlLeads workspaceId="ws-1" organizationId="org-1" deepVerify={false} incoming={group} savedKey={2} />);
    await waitFor(() => expect((screen.getByLabelText('Job titles') as HTMLInputElement).value).toBe('Gym Manager'));
    expect(screen.getByRole('button', { name: 'Open the saved search' }).getAttribute('data-refresh')).toBe('2');
    await searchAndAdd();
    expect(h.searchPdl.mock.calls[0][1]).toMatchObject({ titles: ['Gym Manager'] });
    expect(h.searchPdl.mock.calls[0][2]).not.toHaveProperty('searchId');
    expect(h.createContact.mock.calls[0][0]).not.toHaveProperty('leadSearchId');
  });
});
