// The sidebar: one "HR" item for everybody who works in the team (the owner,
// admins and members), also when a workspace chose its own menu. The owner
// and the people given HR see all of HR there; everybody else sees their own
// ("Me"). A viewer (a client looking at projects) has no HR of their own.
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

describe('sidebar: one HR item', () => {
  const hrLinks = () => labels().filter((l) => l.text === 'HR' || l.text === 'My HR');

  it('is one "HR" for the owner, an admin and a member, and goes to /hr', () => {
    expect(hrLinks()).toEqual([{ text: 'HR', href: '/hr' }]);
    cleanup();
    state.organization = { ...OWNER, isOwner: false };
    expect(hrLinks()).toEqual([{ text: 'HR', href: '/hr' }]);
    cleanup();
    state.organization = member();
    expect(hrLinks()).toEqual([{ text: 'HR', href: '/hr' }]);
    cleanup();
    state.organization = member({ hr: 'manage' });
    expect(hrLinks()).toEqual([{ text: 'HR', href: '/hr' }]);
  });

  it('stays when a workspace chose its own menu, also for the owner', () => {
    state.organization = member();
    state.scope = { ...state.scope, menuPages: ['my_tasks'] };
    expect(hrefOf('HR')).toBe('/hr');
    cleanup();
    state.organization = OWNER;
    expect(hrefOf('HR')).toBe('/hr');
  });

  it('stays when the owner closed HR for a member: their own part can never be closed', () => {
    state.organization = member({ hr: 'off' });
    expect(hrefOf('HR')).toBe('/hr');
  });

  it('is not there for a viewer', () => {
    state.organization = { isAdmin: false, isViewer: true, isOwner: false, areaLevel: () => 'none', canAccessPage: () => true };
    expect(hrLinks()).toEqual([]);
  });

  it('is the last item of the menu', () => {
    state.organization = member();
    expect(menu().at(-1)).toBe('HR');
  });
});
