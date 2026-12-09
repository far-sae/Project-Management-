// The tabs of Settings the owner can switch off for one person (Team page,
// "Pages" → Settings and team): a tab that is off is not in the list, and its
// address opens the first tab that is still open.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ closed: new Set<string>(), owner: true }));

vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'u-dana', displayName: 'Dana', email: 'dana@example.com', timezone: 'UTC' }, refreshUser: vi.fn() }),
}));
vi.mock('@/context/SubscriptionContext', () => ({
  useSubscription: () => ({
    subscription: null, trialInfo: null, refreshSubscription: vi.fn(), loading: false,
    pricing: { currency: 'gbp', currencySymbol: '£', tiers: {} },
  }),
}));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    canManageSettings: true,
    isOwner: h.owner,
    organization: { organizationId: 'org-1', members: [] },
    partOpen: (key: string) => !h.closed.has(key),
  }),
}));
vi.mock('@/services/supabase/config', () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: null }), upsert: async () => ({ error: null }) };
  return { supabase: { from: () => query, auth: { updateUser: vi.fn(), getUser: async () => ({ data: { user: null } }) } } };
});
vi.mock('@/services/billing', () => ({ PLAN_CHANGE_FAILED: 'x', endPlanNow: vi.fn(), setAutoRenew: vi.fn() }));
vi.mock('@/components/credits/CreditsCard', () => ({ CreditsCard: () => <div>credits card</div> }));
vi.mock('@/components/credits/CreditsUsage', () => ({ CreditsUsage: () => null }));
vi.mock('@/components/layout/AppHeader', () => ({ AppHeader: () => null }));
vi.mock('@/components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));
vi.mock('@/components/settings/CapacitySettings', () => ({ CapacitySettings: () => null }));
vi.mock('@/components/settings/AuditLogSettingsTab', () => ({ AuditLogSettingsTab: () => null }));
vi.mock('@/components/settings/MfaSettingsTab', () => ({ MfaSettingsTab: () => null }));
vi.mock('@/components/organization/OrganizationSettings', () => ({ OrganizationSettings: () => null }));
vi.mock('@/components/settings/connectors/ConnectorsTab', () => ({ ConnectorsTab: () => <div>connectors tab</div> }));
vi.mock('@/components/settings/SupportTab', () => ({ SupportTab: () => <div>contact us tab</div> }));

import { Settings } from '@/pages/Settings';

const show = (path = '/settings') => render(<MemoryRouter initialEntries={[path]}><Settings /></MemoryRouter>);

beforeEach(() => { h.closed = new Set(); h.owner = true; });
afterEach(cleanup);

describe('Settings tabs the owner switched off', () => {
  it('are not in the list, and the others stay', () => {
    h.closed = new Set(['settings_subscription', 'settings_organization', 'settings_audit_log']);
    show();
    for (const name of ['Subscription', 'Organization', 'Audit log']) expect(screen.queryByRole('tab', { name })).toBeNull();
    for (const name of ['Profile', 'Appearance', 'Notifications', 'Security', 'Capacity', 'Two-factor']) expect(screen.getByRole('tab', { name })).toBeTruthy();
  });

  it('do not open from their address: the first open tab is shown instead', () => {
    h.closed = new Set(['settings_subscription', 'settings_profile']);
    show('/settings?tab=subscription');
    expect(screen.queryByText('credits card')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Appearance' }).getAttribute('aria-selected')).toBe('true');
  });

  it('are all there for somebody nothing was closed for, as for the owner', () => {
    show('/settings?tab=subscription');
    for (const name of ['Profile', 'Subscription', 'Organization', 'Audit log', 'Two-factor', 'Connectors', 'Contact us']) expect(screen.getByRole('tab', { name })).toBeTruthy();
    expect(screen.getByText('credits card')).toBeTruthy();
  });

  it('keep Subscription for the owner alone: an Org admin has "Credits used" in its place, with nothing to buy', () => {
    h.owner = false;
    show('/settings?tab=subscription');
    expect(screen.queryByRole('tab', { name: 'Subscription' })).toBeNull();
    expect(screen.queryByText('credits card')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Credits used' })).toBeTruthy();
    for (const name of ['Profile', 'Organization', 'Audit log', 'Two-factor']) expect(screen.getByRole('tab', { name })).toBeTruthy();
    cleanup();
    h.owner = true;
    show();
    expect(screen.queryByRole('tab', { name: 'Credits used' })).toBeNull();
  });

  it('say so when every tab is closed', () => {
    h.closed = new Set(['profile', 'appearance', 'notifications', 'security', 'subscription', 'capacity', 'organization', 'audit_log', 'mfa', 'connectors', 'support'].map((t) => `settings_${t}`));
    show();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByRole('status').textContent).toContain('Settings are not open for you.');
  });

  it('have Connectors and Contact us, each with its own switch for the owner', () => {
    show('/settings?tab=connectors');
    expect(screen.getByText('connectors tab')).toBeTruthy();
    cleanup();
    show('/settings?tab=support');
    expect(screen.getByText('contact us tab')).toBeTruthy();
    cleanup();
    h.closed = new Set(['settings_connectors', 'settings_support']);
    show('/settings?tab=connectors');
    expect(screen.queryByRole('tab', { name: 'Connectors' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Contact us' })).toBeNull();
    expect(screen.queryByText('connectors tab')).toBeNull();
  });
});
