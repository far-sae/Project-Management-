// The page no longer writes the subscription row. The free plan for a new team,
// the end of a trial that still runs, Starter and the auto-renew switch are
// asked of the server; the page only reads. There is no free trial any more: a
// new team is on Starter; a team already in a trial sees it until it ends.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({
  user: { userId: 'u-owner' } as { userId: string } | null,
  organization: { ownerId: 'u-owner' } as { ownerId: string } | null,
  rpc: vi.fn(),
  selected: null as Record<string, unknown> | null,
  selectedFor: [] as string[],
  writes: [] as string[],
}));

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ organization: state.organization }) }));
vi.mock('@/services/geolocation', () => ({ detectUserCountry: async () => ({ countryCode: 'GB' }) }));
vi.mock('@/lib/app-owner', () => ({ isAppOwner: () => false }));
vi.mock('@/services/supabase/config', () => {
  const table = (name: string) => {
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (_col: string, value: string) => { state.selectedFor.push(value); return q; },
      maybeSingle: async () => ({ data: state.selected, error: null }),
      insert: (..._a: unknown[]) => { state.writes.push(`${name}.insert`); return Promise.resolve({ error: null }); },
      update: (..._a: unknown[]) => { state.writes.push(`${name}.update`); return q; },
      upsert: (..._a: unknown[]) => { state.writes.push(`${name}.upsert`); return Promise.resolve({ error: null }); },
      delete: (..._a: unknown[]) => { state.writes.push(`${name}.delete`); return q; },
    };
    return q;
  };
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: { from: table, rpc: (...a: unknown[]) => state.rpc(...a), channel: () => channel, removeChannel: () => undefined } };
});

import { SubscriptionProvider, useSubscription } from '@/context/SubscriptionContext';
import { setUserCancelAtPeriodEnd, chooseStarterPlan } from '@/services/supabase/auth';

const row = (over: Record<string, unknown> = {}) => ({
  user_id: 'u-owner', status: 'trial', plan: 'advanced', billing_cycle: null, stripe_customer_id: null, stripe_subscription_id: null,
  current_period_start: null, current_period_end: null, trial_starts_at: '2026-12-01T10:00:00Z', trial_ends_at: '2099-01-01T00:00:00Z', cancel_at_period_end: false, ...over,
});

const Show = () => {
  const { currentTier, subscription, loading, trialInfo } = useSubscription();
  return (
    <>
      <p data-testid="tier">{loading ? 'loading' : `${currentTier}|${subscription?.status ?? 'none'}|${subscription?.tier ?? 'none'}`}</p>
      <p data-testid="trial">{trialInfo ? `${trialInfo.isInTrial}|${trialInfo.daysRemaining}` : 'no trial'}</p>
    </>
  );
};
const show = () => render(<SubscriptionProvider><Show /></SubscriptionProvider>);
const tier = () => screen.getByTestId('tier').textContent;
const trial = () => screen.getByTestId('trial').textContent;

beforeEach(() => {
  state.user = { userId: 'u-owner' };
  state.organization = { ownerId: 'u-owner' };
  state.rpc.mockReset().mockResolvedValue({ data: row(), error: null });
  state.selected = null;
  state.selectedFor = [];
  state.writes = [];
});
afterEach(cleanup);

describe('the subscription, as the page gets it', () => {
  it('asks the server for the row (a new owner is on Starter) and writes nothing itself', async () => {
    state.rpc.mockResolvedValue({ data: row({ status: 'starter', plan: 'starter', trial_starts_at: null, trial_ends_at: null }), error: null });
    show();
    await waitFor(() => expect(tier()).toBe('starter|starter|starter'));
    expect(trial()).toBe('no trial');
    expect(state.rpc).toHaveBeenCalledWith('subscription_sync');
    expect(state.writes).toEqual([]);
  });

  it('still shows a team that is in a trial its days left, until it ends', async () => {
    const ends = new Date(Date.now() + 5 * 86_400_000 - 60_000).toISOString();
    state.rpc.mockResolvedValue({ data: row({ trial_ends_at: ends }), error: null });
    show();
    await waitFor(() => expect(tier()).toBe('trial|trial|advanced'));
    expect(trial()).toBe('true|5');
  });

  it('shows a paid plan from the row the server gives', async () => {
    state.rpc.mockResolvedValue({ data: row({ status: 'active', plan: 'basic', stripe_subscription_id: 'sub_1' }), error: null });
    show();
    await waitFor(() => expect(tier()).toBe('basic|active|basic'));
  });

  it('shows Starter when the server has ended the trial', async () => {
    state.rpc.mockResolvedValue({ data: row({ status: 'starter', plan: 'starter', trial_ends_at: '2026-01-01T00:00:00Z' }), error: null });
    show();
    await waitFor(() => expect(tier()).toBe('starter|starter|starter'));
  });

  it("reads the owner's row for a team member, without asking for a trial", async () => {
    state.user = { userId: 'u-member' };
    state.selected = row({ status: 'active', plan: 'advanced' });
    show();
    await waitFor(() => expect(tier()).toBe('advanced|active|advanced'));
    expect(state.selectedFor).toEqual(['u-owner']);
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.writes).toEqual([]);
  });

  it('still works, and still writes nothing, while the database does not have the function yet', async () => {
    state.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    state.selected = row({ trial_ends_at: '2026-01-01T00:00:00Z' }); // an old trial nobody has ended
    show();
    // Shown as Starter, as the server would have made it; not written.
    await waitFor(() => expect(tier()).toBe('starter|starter|starter'));
    expect(state.selectedFor).toEqual(['u-owner']);
    expect(state.writes).toEqual([]);
  });

  it('treats an owner with no row at all as on Starter, not a trial, and writes nothing', async () => {
    state.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    show();
    await waitFor(() => expect(tier()).toBe('starter|none|none'));
    expect(trial()).toBe('no trial');
    expect(state.writes).toEqual([]);
  });

  it('treats a member whose owner has no row yet as on Starter, not a trial', async () => {
    state.user = { userId: 'u-member' };
    state.selected = null;
    show();
    await waitFor(() => expect(tier()).toBe('starter|starter|starter'));
    expect(trial()).toBe('no trial');
    expect(state.rpc).not.toHaveBeenCalled();
    expect(state.writes).toEqual([]);
  });
});

describe('the free plan and the auto-renew switch', () => {
  it('asks the server to move to Starter, and passes a refusal on', async () => {
    state.rpc.mockResolvedValue({ data: row({ status: 'starter', plan: 'starter' }), error: null });
    await chooseStarterPlan();
    expect(state.rpc).toHaveBeenCalledWith('subscription_choose_starter');
    state.rpc.mockResolvedValue({ data: null, error: { message: 'active_subscription' } });
    await expect(chooseStarterPlan()).rejects.toThrow('active_subscription');
    expect(state.writes).toEqual([]);
  });

  it('asks the server to switch auto-renew', async () => {
    state.rpc.mockResolvedValue({ data: null, error: null });
    await setUserCancelAtPeriodEnd('u-owner', true);
    expect(state.rpc).toHaveBeenCalledWith('subscription_set_cancel', { p_cancel: true });
    expect(state.writes).toEqual([]);
  });
});
