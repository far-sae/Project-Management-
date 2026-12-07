// The sidebar: My HR is in the menu of everybody who works in the team (the
// owner, admins and members), also when a workspace chose its own menu. A
// viewer (a client looking at projects) has no HR of their own.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => {
  const noop = () => undefined;
  const auth = { user: { userId: 'u1', displayName: 'Sam', email: 'sam@example.com' }, signOut: noop };
  const chrome = { project: null };
  const projects = { projects: [] as unknown[] };
  const pinned = { pinnedIds: [] as string[], isPinned: () => false, toggle: noop };
  return {
    auth, chrome, projects, pinned,
    features: new Set<string>(['crm', 'email_campaigns', 'team_collaboration']),
    organization: { isAdmin: true, isViewer: false, isOwner: true, areaLevel: (() => 'manage') as (area: string) => string, canAccessPage: (() => true) as (page: string) => boolean },
    scope: { selectedId: 'ws-1', isAll: false, isUnassigned: false, menuPages: null as string[] | null },
  };
});

vi.mock('@/context/AuthContext', () => ({ useAuth: () => state.auth }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => state.organization }));
vi.mock('@/context/SubscriptionContext', () => ({
  useSubscription: () => ({ trialInfo: null, hasFeature: (f: string) => state.features.has(f) }),
}));
vi.mock('@/context/ProjectChromeContext', () => ({ useProjectChrome: () => state.chrome }));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => state.projects }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => state.scope, ALL_WORKSPACES_ID: 'all' }));
vi.mock('@/hooks/usePinnedProjects', () => ({ usePinnedProjects: () => state.pinned }));
vi.mock('@/components/sidebar/WorkspaceSwitcher', () => ({ WorkspaceSwitcher: () => null }));
vi.mock('@/components/sidebar/ThemeQuickToggle', () => ({ ThemeQuickToggle: () => null }));
vi.mock('@/components/time/ClockButton', () => ({ ClockButton: () => null }));
vi.mock('@/components/notifications/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('@/components/brand/TaskCalendarLogo', () => ({ TaskCalendarLogo: () => null }));

import { Sidebar } from '@/components/sidebar/Sidebar';

const labels = () => {
  render(<MemoryRouter initialEntries={['/tasks']}><Sidebar /></MemoryRouter>);
  return screen.getAllByRole('link').map((a) => ({ text: a.textContent?.trim() ?? '', href: a.getAttribute('href') }));
};
const hrefOf = (name: string) => labels().find((l) => l.text === name)?.href ?? null;
/** The pages of the quick menu, in the order they are shown (the logo and the footer links are left out). */
const MENU = ['Project Management', 'Projects analytics', 'My Tasks', 'Inbox', 'CRM', 'Calls', 'Email', 'Social', 'Calendar', 'Workload', 'Reports', 'Team', 'HR'];
const menu = () => labels().map((l) => l.text).filter((text) => MENU.includes(text));

const OWNER = { isAdmin: true, isViewer: false, isOwner: true, areaLevel: () => 'manage', canAccessPage: () => true };
/** A plain member, with the pages the owner chose for them on the Team page (nothing unless said). */
const member = (pages: Record<string, 'off' | 'use' | 'manage'> = {}) => ({
  isAdmin: false, isViewer: false, isOwner: false,
  areaLevel: (area: string) => (pages[area] === 'use' || pages[area] === 'manage' ? pages[area] : 'none'),
  canAccessPage: (page: string) => pages[page] !== 'off',
});

beforeEach(() => {
  state.features = new Set(['crm', 'email_campaigns', 'team_collaboration']);
  state.organization = OWNER;
  state.scope = { selectedId: 'ws-1', isAll: false, isUnassigned: false, menuPages: null };
});
afterEach(cleanup);

describe('sidebar: My HR', () => {
  it('is there for the owner, an admin and a member, and goes to /my-hr', () => {
    expect(hrefOf('My HR')).toBe('/my-hr');
    cleanup();
    state.organization = { ...OWNER, isOwner: false };
    expect(hrefOf('My HR')).toBe('/my-hr');
    cleanup();
    state.organization = member();
    expect(hrefOf('My HR')).toBe('/my-hr');
  });

  it('stays when a workspace chose its own menu', () => {
    state.organization = member();
    state.scope = { ...state.scope, menuPages: ['my_tasks'] };
    expect(hrefOf('My HR')).toBe('/my-hr');
  });

  it('is not there for a viewer', () => {
    state.organization = { isAdmin: false, isViewer: true, isOwner: false, areaLevel: () => 'none', canAccessPage: () => true };
    expect(hrefOf('My HR')).toBeNull();
  });
});
