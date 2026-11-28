// The CRM's Inbox: the answers from the people who were emailed, from every
// mailbox connected to the workspace, in one list. The same list as Email's.
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({
  listReplies: vi.fn(),
  scope: { selected: { workspaceId: 'ws-1', name: 'Studio' } as { workspaceId: string; name: string } | null },
}));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: { organizationId: 'org-1' } }) }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => h.scope }));
vi.mock('@/services/supabase/emailReplies', () => ({ listReplies: h.listReplies, loadSentEmail: vi.fn(), loadReplyText: vi.fn() }));

import { CrmInboxPage } from '@/pages/crmHub/Inbox';
import { CRM_TABS } from '@/pages/crmHub/CrmLayout';

const reply = {
  id: 'ev-1', messageId: 'm1', who: 'Elena Rossi', address: 'elena@northwind.example', at: new Date('2026-11-27T10:00:00Z'),
  answered: 'Winter offer', subject: 'A quick question', mailbox: 'sam@studio.example', contactId: 'lead-1', automatic: false,
};

beforeEach(() => {
  h.listReplies.mockReset();
  h.listReplies.mockResolvedValue([reply]);
  h.scope.selected = { workspaceId: 'ws-1', name: 'Studio' };
});
afterEach(cleanup);

describe('the CRM inbox', () => {
  it('is in the CRM menu, right after Leads', () => {
    const labels = CRM_TABS.map((t) => t.label);
    expect(labels.indexOf('Inbox')).toBe(labels.indexOf('Leads') + 1);
    expect(CRM_TABS.find((t) => t.label === 'Inbox')?.to).toBe('/crm/inbox');
  });

  it('lists the answers of the workspace, from every mailbox', async () => {
    render(<MemoryRouter><CrmInboxPage /></MemoryRouter>);
    await waitFor(() => expect(h.listReplies).toHaveBeenCalledWith('org-1', 'ws-1'));
    expect(screen.getByRole('heading', { level: 1, name: 'Inbox' })).toBeTruthy();
    expect(await screen.findByText('Elena Rossi')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Read the reply from Elena Rossi' })).toBeTruthy();
  });

  it('says what the list holds, so nobody expects their whole mailbox here', async () => {
    render(<MemoryRouter><CrmInboxPage /></MemoryRouter>);
    expect(screen.getByText(/Other mail in those mailboxes is not read/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Email' }).getAttribute('href')).toBe('/email?tab=replies');
  });
});
