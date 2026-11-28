// The Email page's menu: laid out the way outreach tools lay theirs out, in
// "Prospect" (who to write to) and "Engage" (writing to them), with the
// set-up last. A part of the page can be opened by its address.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const h = vi.hoisted(() => ({ isAdmin: true }));

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1', organizationId: '11111111-1111-4111-8111-111111111111' } }) }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({ organization: { organizationId: '11111111-1111-4111-8111-111111111111' }, isAdmin: h.isAdmin, loading: false }),
}));
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const selected = { workspaceId: 'w', name: 'Studio' };
  return { useSelectedWorkspace: () => ({ selected, isAll: false, isUnassigned: false, select: () => undefined, workspaces: [selected], loading: false }) };
});
vi.mock('@/services/supabase/email', () => ({ listAccounts: async () => [], listMailboxStatus: async () => [] }));
vi.mock('@/components/email/SetupChecklist', () => ({ SetupChecklist: () => null }));
vi.mock('@/components/email/WarmupServiceCard', () => ({ WarmupServiceCard: () => null }));
vi.mock('@/components/email/ClaudeCard', () => ({ ClaudeCard: () => null }));
vi.mock('@/components/email', () => {
  const tab = (name: string) => () => <div>{name} tab</div>;
  return {
    ProspectsTab: tab('Prospects'), GroupsTab: tab('Groups'), TemplatesTab: tab('Templates'), AccountsTab: tab('Accounts'),
    ComposeTab: tab('Compose'), CampaignsTab: tab('Campaigns'), SequencesTab: tab('Sequences'), RepliesTab: tab('Replies'), SuppressionTab: tab('Suppression'),
    SettingsTab: tab('Settings'),
  };
});

import { Email } from '@/pages/Email';

const Where: React.FC = () => { const at = useLocation(); return <div data-testid="where">{at.pathname}{at.search}</div>; };
const show = (path = '/email') => render(<MemoryRouter initialEntries={[path]}><Email /><Where /></MemoryRouter>);
const menu = () => screen.getByRole('navigation', { name: 'Email' });
const group = (name: string) => within(menu()).getByRole('group', { name });
const labels = (name: string) => Array.from(group(name).querySelectorAll('button, a')).map((el) => el.textContent);

afterEach(() => { cleanup(); h.isAdmin = true; });

describe('the Email page’s menu', () => {
  it('has who to write to first, then writing to them, then the set-up', () => {
    show();
    expect(within(menu()).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Prospect', 'Engage', 'Set-up']);
    expect(labels('Prospect')).toEqual(['Prospects', 'Groups', 'Companies', 'Find leads']);
    expect(labels('Engage')).toEqual(['Sequences', 'Campaigns', 'Templates', 'Inbox', 'Calls', 'Tasks']);
    expect(labels('Set-up')).toEqual(['Mailboxes', 'Suppression', 'Settings']);
  });

  it('opens on the campaigns, and marks where you are', async () => {
    show();
    expect(await screen.findByText('Campaigns tab')).toBeTruthy();
    expect(within(menu()).getByRole('button', { name: 'Campaigns' }).getAttribute('aria-current')).toBe('page');
    expect(within(menu()).getByRole('button', { name: 'Sequences' }).getAttribute('aria-current')).toBeNull();
  });

  it('opens a part of the page when it is picked, and puts it in the address', () => {
    show();
    fireEvent.click(within(menu()).getByRole('button', { name: 'Sequences' }));
    expect(screen.getByText('Sequences tab')).toBeTruthy();
    expect(screen.queryByText('Campaigns tab')).toBeNull();
    expect(within(menu()).getByRole('button', { name: 'Sequences' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByTestId('where').textContent).toBe('/email?tab=sequences');
    fireEvent.click(within(menu()).getByRole('button', { name: 'Mailboxes' }));
    expect(screen.getByText('Accounts tab')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe('/email?tab=accounts');
  });

  it('opens the part its address names', () => {
    show('/email?tab=groups');
    expect(screen.getByText('Groups tab')).toBeTruthy();
    expect(within(menu()).getByRole('button', { name: 'Groups' }).getAttribute('aria-current')).toBe('page');
  });

  it('opens the inbox by its address', () => {
    show('/email?tab=replies');
    expect(screen.getByText('Replies tab')).toBeTruthy();
  });

  it('opens the campaigns for an address that names no part of the page', () => {
    show('/email?tab=nothing');
    expect(screen.getByText('Campaigns tab')).toBeTruthy();
  });

  it('leads to the pages outreach also needs: companies, finding leads, calls and follow-ups', () => {
    show();
    const href = (name: string) => within(menu()).getByRole('link', { name }).getAttribute('href');
    expect(href('Companies')).toBe('/crm/companies');
    expect(href('Find leads')).toBe('/find-leads');
    expect(href('Calls')).toBe('/calls');
    expect(href('Tasks')).toBe('/crm/tasks');
  });

  it('does not lead a member to pages that are the owner’s and admins’ to give', () => {
    h.isAdmin = false;
    show();
    expect(within(menu()).queryAllByRole('link')).toHaveLength(0);
    expect(labels('Prospect')).toEqual(['Prospects', 'Groups']);
    expect(labels('Engage')).toEqual(['Sequences', 'Campaigns', 'Templates', 'Inbox']);
  });
});
