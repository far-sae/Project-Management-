// There is no free trial any more. Every new team starts on the free Starter
// plan, which opens every feature; plans differ only in people and projects.
// The pages say so, with the plan's real numbers, and never promise a trial.
// A team that is in a trial today still sees its days left until it ends.
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({
  subscription: null as Record<string, unknown> | null,
  trialInfo: null as { isInTrial: boolean; daysRemaining: number; trialEndDate: Date } | null,
  rpc: vi.fn(async () => ({ data: null, error: null })),
  profile: null as Record<string, unknown> | null,
}));

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), loading: vi.fn(() => 't1'), dismiss: vi.fn() } }));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({
    user: { userId: 'u-owner', email: 'sam@northwind.example' },
    signUp: vi.fn(), signInGoogle: vi.fn(), loading: false, error: null, clearError: vi.fn(),
  }),
}));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ isAdmin: true }) }));
vi.mock('@/lib/app-owner', () => ({ isAppOwner: () => false }));
vi.mock('@/services/supabase/config', () => {
  const table = () => {
    const q: Record<string, unknown> = {
      select: () => q,
      eq: () => q,
      update: () => q,
      maybeSingle: async () => ({ data: state.profile, error: null }),
      then: (resolveFn: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolveFn),
    };
    return q;
  };
  return {
    supabase: {
      from: table,
      rpc: (...a: unknown[]) => state.rpc(...(a as [])),
      auth: {
        getSession: async () => ({ data: { session: null } }),
        getUser: async () => ({ data: { user: null } }),
        refreshSession: async () => ({}),
      },
      functions: { invoke: vi.fn() },
    },
  };
});
vi.mock('@/context/SubscriptionContext', async () => {
  const { getPricingForCountry } = await import('@/services/geolocation/pricing-data');
  return {
    useSubscription: () => ({
      pricing: getPricingForCountry('GB'),
      subscription: state.subscription,
      trialInfo: state.trialInfo,
      isSubscribed: false,
      loading: false,
      refreshSubscription: vi.fn(),
    }),
  };
});

import { FREE_PLAN_SUMMARY } from '@/types/subscription';
import { PLAN_CREDITS, PLAN_SEATS } from '../../supabase/functions/_shared/plans';
import { getPricingForCountry } from '@/services/geolocation/pricing-data';
import { PricingTiers } from '@/components/subscription/PricingTiers';
import { Pricing } from '@/pages/subscription/Pricing';
import { SignupForm } from '@/components/auth/SignupForm';
import { TrialBanner } from '@/components/subscription/TrialBanner';
import { createUserProfile } from '@/services/supabase/auth';

const TRIAL_PROMISE = /free trial|\d+[- ]days? (free )?trial|start (your )?free trial|feature trial|trial has started/i;
const page = () => document.body.textContent ?? '';

beforeEach(() => {
  state.subscription = null;
  state.trialInfo = null;
  state.profile = null;
  state.rpc.mockClear();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the free plan, as the pages tell it', () => {
  it('is told with the plan’s real numbers', () => {
    const starter = getPricingForCountry('GB').tiers.starter;
    // The free plan is for one person (the owner's decision of 2026-12-12; it was two).
    expect(PLAN_SEATS.starter).toBe(1);
    expect(FREE_PLAN_SUMMARY).toBe(
      `Free plan: 1 person, ${starter.limits.projects} projects, every feature, ${PLAN_CREDITS.starter} AI credits a month`,
    );
    expect(FREE_PLAN_SUMMARY).toBe('Free plan: 1 person, 3 projects, every feature, 50 AI credits a month');
  });

  it('the plans promise no trial, and say what the free plan is', () => {
    render(<MemoryRouter><PricingTiers onSelectPlan={vi.fn()} /></MemoryRouter>);
    expect(page()).not.toMatch(TRIAL_PROMISE);
    expect(page()).toContain(FREE_PLAN_SUMMARY);
    // Every plan opens every feature: no plan card says otherwise.
    expect(page()).not.toMatch(/limited features|with email campaigns|teams that sell/i);
  });

  it('the pricing page promises no trial', () => {
    render(<MemoryRouter><Pricing /></MemoryRouter>);
    expect(page()).not.toMatch(TRIAL_PROMISE);
    expect(page()).not.toMatch(/trial/i);
    expect(page()).toContain(FREE_PLAN_SUMMARY);
  });

  it('the sign-up page promises no trial, and its button says "Start free"', () => {
    render(<MemoryRouter><SignupForm /></MemoryRouter>);
    expect(page()).not.toMatch(/trial/i);
    expect(page()).toContain(FREE_PLAN_SUMMARY);
    expect(screen.getByRole('button', { name: 'Start free' })).toBeTruthy();
  });

  it('no page a visitor or customer reads promises a trial', () => {
    for (const file of [
      'src/components/auth/SignupForm.tsx',
      'src/components/landing/HeroSection.tsx',
      'src/components/landing/PricingSection.tsx',
      'src/components/landing/FaqSection.tsx',
      'src/components/landing/CTASection.tsx',
      'src/components/subscription/PricingTiers.tsx',
      'src/pages/subscription/Pricing.tsx',
      'src/pages/Settings.tsx',
      'src/pages/legal/TermsPage.tsx',
      'src/components/organization/OrganizationDashboard.tsx',
    ]) {
      expect(readFileSync(resolve(process.cwd(), file), 'utf8'), file).not.toMatch(TRIAL_PROMISE);
    }
  });
});

describe('a team that is in a trial today', () => {
  it('still sees its days left on the pricing page', () => {
    state.subscription = { status: 'trial', tier: 'advanced' };
    state.trialInfo = { isInTrial: true, daysRemaining: 6, trialEndDate: new Date(Date.now() + 6 * 86_400_000) };
    render(<MemoryRouter><Pricing /></MemoryRouter>);
    expect(page()).toContain('6 days left in trial');
  });

  it('still sees its days left in the banner', async () => {
    vi.useFakeTimers();
    try {
      state.subscription = { status: 'trial', tier: 'advanced' };
      state.trialInfo = { isInTrial: true, daysRemaining: 9, trialEndDate: new Date(Date.now() + 9 * 86_400_000) };
      render(<MemoryRouter><TrialBanner variant="full" /></MemoryRouter>);
      await vi.advanceTimersByTimeAsync(600);
      expect(page()).toContain('9 days');
      expect(page()).toContain('Advanced trial');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a brand-new owner, in the app', () => {
  it('is on Starter from the start, and the server is asked for the row', async () => {
    const user = await createUserProfile('u-new', 'new@northwind.example', 'Sam');
    expect(user.subscription).toMatchObject({ status: 'starter', tier: 'starter', trialStartDate: null, trialEndDate: null });
    expect(state.rpc).toHaveBeenCalledWith('subscription_sync');
  });
});
