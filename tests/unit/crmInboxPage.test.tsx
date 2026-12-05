// The CRM's Inbox: the answers to the emails written on a lead's page. The
// Email area keeps its own list (campaigns and sequences): the two never mix.
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  listReplies: vi.fn(),
  listLeadEmailReplies: vi.fn(),
  scope: { selected: { workspaceId: 'ws-1', name: 'Studio' } as { workspaceId: string; name: string } | null },
}));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: { organizationId: 'org-1' } }) }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => h.scope }));
vi.mock('@/services/supabase/emailReplies', () => ({ listReplies: h.listReplies, loadSentEmail: vi.fn(), loadReplyText: vi.fn() }));
vi.mock('@/services/supabase/crmHub/leadEmailReplies', () => ({ listLeadEmailReplies: h.listLeadEmailReplies, loadLeadEmailReply: vi.fn() }));

import { CrmInboxPage } from '@/pages/crmHub/Inbox';
import { CRM_TABS } from '@/pages/crmHub/CrmLayout';

const reply = {
  id: 'r-1', messageId: 'le-1', who: 'Elena Rossi', address: 'elena@northwind.example', at: new Date('2026-11-27T10:00:00Z'),
  answered: 'your email', subject: 'Your website', mailbox: 'Sales (sam@studio.example)', contactId: 'lead-1', automatic: false,
};

beforeEach(() => {
  h.listReplies.mockReset();
  h.listReplies.mockResolvedValue([]);
  h.listLeadEmailReplies.mockReset();
  h.listLeadEmailReplies.mockResolvedValue([reply]);
  h.scope.selected = { workspaceId: 'ws-1', name: 'Studio' };
});
afterEach(cleanup);

describe('the CRM inbox', () => {
  it('is in the CRM menu, right after Leads', () => {
    const labels = CRM_TABS.map((t) => t.label);
    expect(labels.indexOf('Inbox')).toBe(labels.indexOf('Leads') + 1);
    expect(CRM_TABS.find((t) => t.label === 'Inbox')?.to).toBe('/crm/inbox');
  });

  it("lists the answers to lead emails of the workspace, and none of the Email area's", async () => {
    render(<MemoryRouter><CrmInboxPage /></MemoryRouter>);
    await waitFor(() => expect(h.listLeadEmailReplies).toHaveBeenCalledWith('org-1', 'ws-1'));
    expect(h.listReplies).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeTruthy();
    expect(await screen.findByText('Elena Rossi')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Read the reply from Elena Rossi' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open lead' }).getAttribute('href')).toBe('/crm/contacts/lead-1');
  });

  it('says what the list holds, and where answers to campaigns are', async () => {
    render(<MemoryRouter><CrmInboxPage /></MemoryRouter>);
    expect(screen.getByText(/emails you write on a lead's page/)).toBeTruthy();
    expect(screen.getByText(/Answers to campaigns and sequences are in Email/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Email' }).getAttribute('href')).toBe('/email?tab=replies');
  });
});
