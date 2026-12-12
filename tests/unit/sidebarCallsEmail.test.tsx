// The sidebar: Calls and Email have their own entries beside the CRM, for the
// people who see the CRM there.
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
vi.mock('@/components/notifications/NotificationBell', () => ({ NotificationBell: () => null }));
vi.mock('@/components/brand/TaskCalendarLogo', () => ({ TaskCalendarLogo: () => null }));

import { Sidebar } from '@/components/sidebar/Sidebar';
import { partOpenFor, type MemberAccess } from '@/lib/memberAccess';

const labels = () => {
  render(<MemoryRouter initialEntries={['/tasks']}><Sidebar /></MemoryRouter>);
  return screen.getAllByRole('link').map((a) => ({ text: a.textContent?.trim() ?? '', href: a.getAttribute('href') }));
};
const hrefOf = (name: string) => labels().find((l) => l.text === name)?.href ?? null;
/** The pages of the quick menu, in the order they are shown (the logo and the footer links are left out). */
const MENU = ['Project Management', 'Projects analytics', 'My Tasks', 'Inbox', 'CRM', 'Booking', 'Calls', 'Email', 'Social', 'Calendar', 'Workload', 'Reports', 'Team', 'HR'];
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

describe('sidebar: Calls and Email', () => {
  it('shows Calls and Email after the CRM and Booking for an owner or admin', () => {
    const all = labels();
    const names = all.map((l) => l.text);
    expect(all.find((l) => l.text === 'Calls')?.href).toBe('/calls');
    expect(all.find((l) => l.text === 'Email')?.href).toBe('/email');
    expect(names.indexOf('Calls')).toBe(names.indexOf('Booking') + 1);
    expect(names.indexOf('Email')).toBe(names.indexOf('Calls') + 1);
  });

  it('keeps both away from a member', () => {
    state.organization = member();
    const names = labels().map((l) => l.text);
    expect(names).toContain('My Tasks');
    expect(names).not.toContain('Calls');
    expect(names).not.toContain('Email');
  });

  it('follows the plan: no Email without that feature, no Calls without the CRM', () => {
    state.features = new Set(['crm']);
    expect(hrefOf('Email')).toBeNull();
    cleanup();
    expect(hrefOf('Calls')).toBe('/calls');
    cleanup();
    state.features = new Set(['email_campaigns']);
    expect(hrefOf('Calls')).toBeNull();
  });

  // The Social page ("New post" to every platform) had no entry in the menu at
  // all: it could only be reached by typing its address.
  it('shows Social right after Email for an owner or admin', () => {
    const all = labels();
    const names = all.map((l) => l.text);
    expect(all.find((l) => l.text === 'Social')?.href).toBe('/social');
    expect(names.indexOf('Social')).toBe(names.indexOf('Email') + 1);
  });

  it('shows Social on a plan without bulk email, and in a workspace with no project yet', () => {
    state.features = new Set(['crm']);
    state.projects.projects = [];
    expect(hrefOf('Social')).toBe('/social');
  });

  it('keeps Social away from a member, and out of a workspace menu without the CRM', () => {
    state.organization = member();
    expect(hrefOf('Social')).toBeNull();
    cleanup();
    state.organization = OWNER;
    state.scope = { ...state.scope, menuPages: ['my_tasks', 'crm'] };
    expect(hrefOf('Social')).toBe('/social');
    cleanup();
    state.scope = { ...state.scope, menuPages: ['my_tasks', 'calendar'] };
    expect(hrefOf('Social')).toBeNull();
  });

  it('shows Social to a member who was given it, at either level, and nothing else of the admins', () => {
    for (const level of ['use', 'manage'] as const) {
      state.organization = member({ social: level });
      const all = labels();
      const names = all.map((l) => l.text);
      expect(all.find((l) => l.text === 'Social')?.href).toBe('/social');
      expect(names).toContain('My Tasks');
      for (const hidden of ['CRM', 'Calls', 'Email', 'Team', 'Reports', 'Inbox']) expect(names).not.toContain(hidden);
      cleanup();
    }
  });

  it('never shows Social to a viewer, whatever was given', () => {
    state.organization = { isAdmin: false, isViewer: true, isOwner: false, areaLevel: () => 'none', canAccessPage: () => true };
    expect(hrefOf('Social')).toBeNull();
  });

  it('gives a member every page the owner switched on, in the order of the full menu, and their own HR last', () => {
    state.organization = member({ dashboard: 'use', projects_analytics: 'use', inbox: 'use', crm: 'use', booking: 'use', calls: 'use', email: 'use', social: 'manage', reports: 'use' });
    expect(menu()).toEqual(['Project Management', 'Projects analytics', 'My Tasks', 'Inbox', 'CRM', 'Booking', 'Calls', 'Email', 'Social', 'Calendar', 'Workload', 'Reports', 'HR']);
  });

  it('shows HR to a member the owner gave it to, at either level', () => {
    for (const level of ['use', 'manage'] as const) {
      state.organization = member({ hr: level });
      const all = labels();
      expect(all.find((l) => l.text === 'HR')?.href).toBe('/hr');
      for (const hidden of ['CRM', 'Team', 'Reports', 'Inbox']) expect(all.map((l) => l.text)).not.toContain(hidden);
      cleanup();
    }
  });

  it('leaves a page out that the owner switched off, also a standard one, and keeps My Tasks and Calendar', () => {
    state.organization = member({ workload: 'off', crm: 'off', email: 'use' });
    expect(menu()).toEqual(['My Tasks', 'Email', 'Calendar', 'HR']);
  });

  it('gives a member nothing new while the owner chose nothing', () => {
    state.organization = member();
    expect(menu()).toEqual(['My Tasks', 'Calendar', 'Workload', 'HR']);
  });

  it('follows the plan for a member too: a page that was switched on needs its feature', () => {
    state.features = new Set(['team_collaboration']);
    state.organization = member({ crm: 'use', calls: 'use', email: 'use', social: 'use' });
    expect(menu()).toEqual(['My Tasks', 'Social', 'Calendar', 'Workload', 'HR']);
  });

  it('goes with the CRM in a workspace that chose its own menu', () => {
    state.scope = { ...state.scope, menuPages: ['my_tasks', 'crm'] };
    const names = labels().map((l) => l.text);
    expect(names).toContain('Calls');
    expect(names).toContain('Email');
    cleanup();
    state.scope = { ...state.scope, menuPages: ['my_tasks', 'calendar'] };
    const without = labels().map((l) => l.text);
    expect(without).not.toContain('CRM');
    expect(without).not.toContain('Calls');
    expect(without).not.toContain('Email');
  });
});

// Booking is a page of its own in the menu, right after the CRM (it was a tab inside the CRM).
describe('sidebar: Booking', () => {
  it('has its own entry for an owner or admin, right after the CRM', () => {
    const all = labels();
    const names = all.map((l) => l.text);
    expect(all.find((l) => l.text === 'Booking')?.href).toBe('/booking');
    expect(names.indexOf('Booking')).toBe(names.indexOf('CRM') + 1);
  });

  it('needs a plan with the CRM, like the CRM itself', () => {
    state.features = new Set(['email_campaigns', 'team_collaboration']);
    expect(hrefOf('Booking')).toBeNull();
    cleanup();
    state.organization = member({ booking: 'use' });
    expect(hrefOf('Booking')).toBeNull();
  });

  it('is shown to a member the owner gave it to, with or without the CRM', () => {
    state.organization = member({ booking: 'use' });
    expect(menu()).toEqual(['My Tasks', 'Booking', 'Calendar', 'Workload', 'HR']);
    cleanup();
    state.organization = member({ crm: 'use', booking: 'use' });
    expect(menu()).toEqual(['My Tasks', 'CRM', 'Booking', 'Calendar', 'Workload', 'HR']);
  });

  it('is not shown to a member who has the CRM but not Booking, or nothing at all', () => {
    state.organization = member({ crm: 'use', booking: 'off' });
    expect(menu()).toEqual(['My Tasks', 'CRM', 'Calendar', 'Workload', 'HR']);
    cleanup();
    state.organization = member();
    expect(hrefOf('Booking')).toBeNull();
  });

  it('leaves the menu of an admin the owner closed it for, and stays when only the CRM was closed', () => {
    state.organization = { isAdmin: true, isViewer: false, isOwner: false, areaLevel: () => 'manage', canAccessPage: (page: string) => page !== 'booking' };
    const closed = labels().map((l) => l.text);
    expect(closed).toContain('CRM');
    expect(closed).not.toContain('Booking');
    cleanup();
    state.organization = { isAdmin: true, isViewer: false, isOwner: false, areaLevel: () => 'manage', canAccessPage: (page: string) => page !== 'crm' };
    const kept = labels().map((l) => l.text);
    expect(kept).not.toContain('CRM');
    expect(kept).toContain('Booking');
  });

  it('is never shown to a viewer', () => {
    state.organization = { isAdmin: false, isViewer: true, isOwner: false, areaLevel: () => 'none', canAccessPage: () => true };
    expect(hrefOf('Booking')).toBeNull();
  });

  it('goes with the CRM in a workspace that chose its own menu', () => {
    state.scope = { ...state.scope, menuPages: ['my_tasks', 'crm'] };
    expect(hrefOf('Booking')).toBe('/booking');
    cleanup();
    state.scope = { ...state.scope, menuPages: ['my_tasks', 'calendar'] };
    expect(hrefOf('Booking')).toBeNull();
  });
});

// Finding new people (People Data Labs) is its own place in the menu, before the CRM:
// it is where leads come from, not a button inside the Leads page.
describe('sidebar: Find leads', () => {
  it('has its own entry for an owner or admin, right before the CRM', () => {
    const all = labels();
    const names = all.map((l) => l.text);
    expect(all.find((l) => l.text === 'Find leads')?.href).toBe('/find-leads');
    expect(names.indexOf('Find leads')).toBe(names.indexOf('CRM') - 1);
  });

  it('is never shown to a member, also one who was given the CRM: it spends credits', () => {
    state.organization = member({ crm: 'manage', calls: 'use', email: 'use' });
    expect(hrefOf('Find leads')).toBeNull();
    cleanup();
    expect(hrefOf('CRM')).toBe('/crm');
  });

  it('goes with the CRM: not on a plan without it, and not in a workspace menu without it', () => {
    state.features = new Set(['email_campaigns']);
    expect(hrefOf('Find leads')).toBeNull();
    cleanup();
    state.features = new Set(['crm']);
    state.scope = { ...state.scope, menuPages: ['my_tasks', 'calendar'] };
    expect(hrefOf('Find leads')).toBeNull();
    cleanup();
    state.scope = { ...state.scope, menuPages: ['my_tasks', 'crm'] };
    expect(hrefOf('Find leads')).toBe('/find-leads');
  });
});

describe('sidebar: AI', () => {
  it('the AI page comes first in the menu, with its own address', () => {
    const all = labels();
    const ai = all.find((l) => l.text === 'AI Assistant');
    expect(ai?.href).toBe('/ai');
    const names = all.map((l) => l.text);
    expect(names.indexOf('AI Assistant')).toBeLessThan(names.indexOf('Project Management'));
  });

  it('is not there for a member with no rows: the AI page is off until the owner gives it', () => {
    state.organization = { ...member(), partOpen: (key: string) => partOpenFor({}, key, 'member') } as typeof state.organization;
    expect(hrefOf('AI Assistant')).toBeNull();
  });

  it('is there for a member the owner gave the AI page and an agent; not with the AI page alone', () => {
    const given = (rows: MemberAccess) => ({ ...member(), partOpen: (key: string) => partOpenFor(rows, key, 'member') }) as typeof state.organization;
    state.organization = given({ action_ai: 'use', ai_email: 'use' });
    expect(hrefOf('AI Assistant')).toBe('/ai');
    cleanup();
    state.organization = given({ action_ai: 'use' });
    expect(hrefOf('AI Assistant')).toBeNull();
    cleanup();
    // An old "Ask AI inside projects" row gives nothing.
    state.organization = given({ project_ai: 'use' });
    expect(hrefOf('AI Assistant')).toBeNull();
  });

  it('is there for an admin until the owner closes the AI page, and for a viewer only when given', () => {
    const admin = (rows: MemberAccess) => ({ ...OWNER, isOwner: false, partOpen: (key: string) => partOpenFor(rows, key, 'admin') }) as typeof state.organization;
    state.organization = admin({});
    expect(hrefOf('AI Assistant')).toBe('/ai');
    cleanup();
    state.organization = admin({ action_ai: 'off' });
    expect(hrefOf('AI Assistant')).toBeNull();
    cleanup();
    const viewer = (rows: MemberAccess) => ({ ...member(), isViewer: true, partOpen: (key: string) => partOpenFor(rows, key, 'viewer') }) as typeof state.organization;
    state.organization = viewer({});
    expect(hrefOf('AI Assistant')).toBeNull();
    cleanup();
    state.organization = viewer({ action_ai: 'use', ai_reports: 'use' });
    expect(hrefOf('AI Assistant')).toBe('/ai');
  });
});
