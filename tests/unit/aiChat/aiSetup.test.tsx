// Which agents a person has on the AI page: the AI page must be on, the
// agent's own switch on (Team page, "Pages": "AI · Email & marketing"…), and
// the person must be able to use that part of the app anyway. For a member and
// a viewer all of it is off until the owner gives it; an admin has it until
// the owner closes it; the owner always.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { partOpenFor, type AccessRole, type MemberAccess } from '@/lib/memberAccess';

const h = vi.hoisted(() => ({ org: {} as Record<string, unknown> }));

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u-mia', displayName: 'Mia Torres', email: 'mia@northwind.example' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ hasFeature: () => true }) }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspaceScope: () => ({ selected: null, preferredWorkspaceId: 'ws-studio' }) }));
vi.mock('@/hooks/useOrgCurrency', () => ({ useOrgCurrency: () => 'GBP' }));

import { useAiSetup } from '@/components/aiChat/useAiSetup';

const as = (role: AccessRole | 'owner', rows: MemberAccess = {}, pages: string[] = ['dashboard', 'crm', 'email']) => {
  h.org = {
    organization: { organizationId: 'org-north', name: 'Northwind Studio', members: [] },
    loading: false, permissionsLoading: false,
    isOwner: role === 'owner', isAdmin: role === 'owner' || role === 'admin', isViewer: role === 'viewer', hrAccess: 'none',
    canAccessPage: (page: string) => role === 'owner' || pages.includes(page),
    partOpen: (key: string) => role === 'owner' || partOpenFor(rows, key, role),
  };
  return renderHook(() => useAiSetup()).result.current;
};

afterEach(() => { h.org = {}; });

describe('the agents a person has', () => {
  it('a member with no rows: the AI page is closed', () => {
    const setup = as('member');
    expect(setup.closed).toBe(true);
    expect(setup.agents).toEqual([]);
  });

  it('a member given the AI page and Email & marketing: only the Email agent', () => {
    const setup = as('member', { action_ai: 'use', ai_email: 'use' });
    expect(setup.closed).toBe(false);
    expect(setup.agents).toEqual(['email']);
  });

  it('a member given the AI page and no agent: open, but no agent', () => {
    const setup = as('member', { action_ai: 'use' });
    expect(setup.closed).toBe(false);
    expect(setup.agents).toEqual([]);
  });

  it('an agent switched on is still not there without its page (Sales without the CRM)', () => {
    expect(as('member', { action_ai: 'use', ai_sales: 'use' }, ['dashboard']).agents).toEqual([]);
  });

  it('an admin has every agent until one is closed; the owner always', () => {
    expect(as('admin').agents).toEqual(['projects', 'sales', 'email', 'hr', 'money', 'reports']);
    expect(as('admin', { ai_money: 'off' }).agents).toEqual(['projects', 'sales', 'email', 'hr', 'reports']);
    expect(as('admin', { action_ai: 'off' }).closed).toBe(true);
    expect(as('owner').agents).toEqual(['projects', 'sales', 'email', 'hr', 'money', 'reports']);
  });

  it('a viewer: nothing until given, then only Projects and Reports', () => {
    expect(as('viewer').closed).toBe(true);
    const all = { action_ai: 'use', ai_projects: 'use', ai_sales: 'use', ai_reports: 'use' } as MemberAccess;
    expect(as('viewer', all).agents).toEqual(['projects', 'reports']);
  });
});

describe('what the agents are told the person may do', () => {
  const rightsOf = (role: AccessRole | 'owner', social: 'none' | 'use' | 'manage', extra: Record<string, unknown> = {}) => {
    as(role, { action_ai: 'use' });
    h.org = { ...h.org, areaLevel: (area: string) => (area === 'social' ? social : 'none'), ...extra };
    return renderHook(() => useAiSetup()).result.current;
  };

  it('the owner: roles and settings, invitations, payments, social posts, the documents in HR', () => {
    const setup = rightsOf('owner', 'manage');
    expect(setup.env(null)?.rights).toMatchObject({ owner: true, admin: true, canInvite: true, canRecordPayment: true, canPostSocial: true, seesHrPeople: true });
  });

  it('a viewer: none of it, whatever is switched on', () => {
    const setup = rightsOf('viewer', 'use');
    expect(setup.env(null)?.rights).toMatchObject({ admin: false, canInvite: false, canRecordPayment: false, canPostSocial: false, seesHrPeople: false });
  });

  it('a member without the Social media page cannot draft posts, and does not run the team', () => {
    const setup = rightsOf('member', 'none');
    expect(setup.env(null)?.rights).toMatchObject({ owner: false, admin: false, canPostSocial: false, seesHrPeople: false });
    expect(rightsOf('member', 'use').env(null)?.rights).toMatchObject({ canPostSocial: true });
  });

  it('a reel can be asked for by the owner, an Org admin, and a member with the marketing agent and Social media', () => {
    const media = (role: AccessRole | 'owner', rows: MemberAccess, social: 'none' | 'use' | 'manage') => {
      as(role, rows);
      h.org = { ...h.org, areaLevel: (area: string) => (area === 'social' ? social : 'none') };
      const setup = renderHook(() => useAiSetup()).result.current;
      return [setup.canMakeMedia, setup.env(null)?.rights.canMakeMedia];
    };
    const marketing = { action_ai: 'use', ai_email: 'use' } as MemberAccess;
    expect(media('owner', {}, 'manage')).toEqual([true, true]);
    expect(media('admin', {}, 'manage')).toEqual([true, true]);
    expect(media('member', marketing, 'use')).toEqual([true, true]);
    // An admin the owner closed Social media, the marketing agent, or the AI Studio tab for.
    expect(media('admin', {}, 'none')).toEqual([false, false]);
    expect(media('admin', { ai_email: 'off' }, 'manage')[0]).toBe(false);
    expect(media('admin', { social_studio: 'off' }, 'manage')).toEqual([false, false]);
    // A member without Social media, or without the marketing agent; a viewer never.
    expect(media('member', marketing, 'none')).toEqual([false, false]);
    expect(media('member', { action_ai: 'use', ai_projects: 'use' }, 'use')[0]).toBe(false);
    expect(media('viewer', { action_ai: 'use', ai_projects: 'use' }, 'use')).toEqual([false, false]);
  });

  it('hands over each person’s role in the team, who owns it and the company’s time zone', () => {
    const organization = {
      organizationId: 'org-north', name: 'Northwind Studio', ownerId: 'u-mia', settings: { companyTimeZone: 'Europe/London' },
      members: [{ userId: 'u-mia', displayName: 'Mia Torres', email: 'mia@northwind.example', role: 'owner' }, { userId: 'u-dana', displayName: 'Dana', email: 'dana@northwind.example', role: 'member' }],
    };
    const env = rightsOf('owner', 'manage', { organization }).env(null);
    expect(env?.people).toEqual([
      { userId: 'u-mia', name: 'Mia Torres', email: 'mia@northwind.example', photoURL: '', role: 'owner' },
      { userId: 'u-dana', name: 'Dana', email: 'dana@northwind.example', photoURL: '', role: 'member' },
    ]);
    expect(env).toMatchObject({ teamOwnerId: 'u-mia', companyTimeZone: 'Europe/London' });
    // A zone the app does not know is not handed over: the company then follows each person's own.
    const odd = rightsOf('owner', 'manage', { organization: { ...organization, settings: { companyTimeZone: 'Mars/Olympus' } } }).env(null);
    expect(odd?.companyTimeZone).toBeNull();
  });

  it('reads the team again when asked, after a role or the company settings changed', async () => {
    const refreshOrganization = vi.fn(async () => undefined);
    await rightsOf('owner', 'manage', { refreshOrganization }).refresh();
    expect(refreshOrganization).toHaveBeenCalledWith({ silent: true });
  });
});
