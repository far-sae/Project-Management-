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
