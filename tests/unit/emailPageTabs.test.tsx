// The Email page's tabs: one row along the top, in the order people work, and
// a tab can be opened by its address.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1', organizationId: '11111111-1111-4111-8111-111111111111' } }) }));
vi.mock('@/context/OrganizationContext', () => {
  const value = { organization: { organizationId: '11111111-1111-4111-8111-111111111111' }, isAdmin: true, loading: false };
  return { useOrganization: () => value };
});
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const selected = { workspaceId: 'w', name: 'Studio' };
  return { useSelectedWorkspace: () => ({ selected, isAll: false, isUnassigned: false, select: () => undefined, workspaces: [selected], loading: false }) };
});
vi.mock('@/services/supabase/email', () => ({ listAccounts: async () => [], listMailboxStatus: async () => [] }));
vi.mock('@/components/email/SetupChecklist', () => ({ SetupChecklist: () => null }));
vi.mock('@/components/email/WarmupServiceCard', () => ({ WarmupServiceCard: () => null }));
vi.mock('@/components/email', () => {
  const tab = (name: string) => () => <div>{name} tab</div>;
  return {
    ProspectsTab: tab('Prospects'), GroupsTab: tab('Groups'), TemplatesTab: tab('Templates'), AccountsTab: tab('Accounts'),
    ComposeTab: tab('Compose'), CampaignsTab: tab('Campaigns'), SequencesTab: tab('Sequences'), TasksTab: tab('Tasks'), RepliesTab: tab('Replies'), SuppressionTab: tab('Suppression'),
    SettingsTab: tab('Settings'),
  };
});

import { Email } from '@/pages/Email';

const show = (path = '/email') => render(<MemoryRouter initialEntries={[path]}><Email /></MemoryRouter>);

afterEach(cleanup);

describe('the Email page’s tabs', () => {
  it('are one row along the top, the audience first and the set-up last', () => {
    show();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Prospects', 'Groups', 'Templates', 'Campaigns', 'Sequences', 'Tasks', 'Inbox', 'Accounts', 'Suppression', 'Settings',
    ]);
    // No menu at the side of the page.
    expect(screen.queryByRole('navigation', { name: 'Email' })).toBeNull();
  });

  it('open on the campaigns', async () => {
    show();
    expect(await screen.findByText('Campaigns tab')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Campaigns' }).getAttribute('aria-selected')).toBe('true');
  });

  it('open the tab their address names, and the campaigns for a name that is no tab', () => {
    show('/email?tab=replies');
    expect(screen.getByText('Replies tab')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Inbox' }).getAttribute('aria-selected')).toBe('true');
    cleanup();
    show('/email?tab=nothing');
    expect(screen.getByText('Campaigns tab')).toBeTruthy();
  });

  it('open the composer when the Booking page hands a campaign over ("Send as a campaign")', async () => {
    const state = { campaignHandOver: { name: 'Book a time', subject: 'Book a time', bodyHtml: '<p>{{booking_link}}</p>', recipients: [{ email: 'kim@studio.example', mergeData: {} }] } };
    render(<MemoryRouter initialEntries={[{ pathname: '/email', search: '?tab=campaigns', state }]}><Email /></MemoryRouter>);
    expect(await screen.findByText('Compose tab')).toBeTruthy();
    expect(screen.queryByText('Campaigns tab')).toBeNull();
    cleanup();
    // Something else in the router's memory opens nothing.
    render(<MemoryRouter initialEntries={[{ pathname: '/email', state: { campaignHandOver: { subject: 'x' } } }]}><Email /></MemoryRouter>);
    expect(await screen.findByText('Campaigns tab')).toBeTruthy();
  });

  it('open another tab when it is picked', () => {
    show();
    const sequences = screen.getByRole('tab', { name: 'Sequences' });
    // The tabs of this kit open on the press of the mouse button.
    fireEvent.mouseDown(sequences, { button: 0, ctrlKey: false });
    fireEvent.click(sequences);
    expect(screen.getByText('Sequences tab')).toBeTruthy();
    expect(screen.queryByText('Campaigns tab')).toBeNull();
  });

  it('no longer hold the Claude card: Settings has the link to Connectors instead', () => {
    show('/email?tab=settings');
    expect(screen.getByText('Settings tab')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Claude' })).toBeNull();
    expect(screen.queryByText(/Copy this address/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Settings, Connectors' }).getAttribute('href')).toBe('/settings?tab=connectors');
  });
});
