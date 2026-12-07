// The plans as a visitor sees them: the price in their own currency, the people
// and the credits each plan gives, and a payment page that is asked for a plan,
// a period and a currency, never for a price.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({
  country: 'GB',
  subscription: null as Record<string, unknown> | null,
  invoke: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => state.toastError(...a), success: vi.fn(), loading: vi.fn(() => 't1'), dismiss: vi.fn() } }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u-owner', email: 'sam@northwind.example' } }) }));
vi.mock('@/services/supabase/config', () => ({
  supabase: {
    auth: { refreshSession: async () => ({}), getSession: async () => ({ data: { session: { access_token: 'token' } } }) },
    functions: { invoke: (...a: unknown[]) => state.invoke(...a) },
    rpc: vi.fn(async () => ({ data: null, error: null })),
  },
}));
vi.mock('@/context/SubscriptionContext', async () => {
  const { getPricingForCountry } = await import('@/services/geolocation/pricing-data');
  return {
    useSubscription: () => ({ pricing: getPricingForCountry(state.country), subscription: state.subscription, refreshSubscription: vi.fn() }),
  };
});

import { PricingTiers } from '@/components/subscription/PricingTiers';
import { CheckoutForm } from '@/components/subscription/CheckoutForm';
import { getPricingForCountry } from '@/services/geolocation/pricing-data';
import { hasPlanFeature } from '@/lib/planFeatures';

const card = (name: string) => screen.getByRole('heading', { name }).closest('[data-plan]') as HTMLElement;
const tiers = (onSelectPlan = vi.fn()) => { render(<MemoryRouter><PricingTiers onSelectPlan={onSelectPlan} /></MemoryRouter>); return onSelectPlan; };

beforeEach(() => {
  state.country = 'GB';
  state.subscription = null;
  state.invoke.mockReset();
  state.toastError.mockReset();
});
afterEach(cleanup);

describe('the plans', () => {
  it('show each plan’s price, people and monthly credits', () => {
    tiers();
    const starter = card('Starter');
    expect(starter.textContent).toContain('Free');
    expect(within(starter).getByText('2 people')).toBeTruthy();
    expect(within(starter).getByText('50 credits every month')).toBeTruthy();
    expect(within(starter).getByText('3 projects')).toBeTruthy();

    expect(card('Basic').textContent).toContain('£9');
    expect(within(card('Basic')).getByText('3 people')).toBeTruthy();
    expect(within(card('Basic')).getByText('1,000 credits every month')).toBeTruthy();

    const advanced = card('Advanced');
    expect(advanced.textContent).toContain('£49');
    expect(within(advanced).getByText('10 people')).toBeTruthy();
    expect(within(advanced).getByText('5,000 credits every month')).toBeTruthy();
    expect(advanced.textContent).toContain('£4.99 for each extra person a month');

    const premium = card('Premium');
    expect(premium.textContent).toContain('£129');
    expect(within(premium).getByText('25 people')).toBeTruthy();
    expect(within(premium).getByText('15,000 credits every month')).toBeTruthy();
    expect(premium.textContent).toContain('£3.99 for each extra person a month');
  });

  it('charge ten months for a year', () => {
    tiers();
    fireEvent.click(screen.getByRole('switch', { name: 'Toggle between monthly and yearly billing' }));
    expect(card('Basic').textContent).toContain('£90');
    expect(card('Advanced').textContent).toContain('£490');
    expect(card('Premium').textContent).toContain('£1,290');
    expect(screen.getByText('2 months free')).toBeTruthy();
  });

  it('are in the visitor’s own currency', () => {
    for (const [country, basic, premium] of [['US', '$12', '$169'], ['DE', '€11', '€155'], ['IN', '₹999', '₹14,499']] as const) {
      state.country = country;
      tiers();
      expect(card('Basic').textContent, country).toContain(basic);
      expect(card('Premium').textContent, country).toContain(premium);
      cleanup();
    }
  });

  it('can all be bought: Premium is a plan like the others, not a letter to write', () => {
    const onSelectPlan = tiers();
    fireEvent.click(within(card('Premium')).getByRole('button', { name: 'Get Started' }));
    expect(onSelectPlan).toHaveBeenCalledWith('premium', 'monthly');
    expect(screen.queryByText(/contact us|Talk to Us/i)).toBeNull();
  });

  it('say nothing of how payment is set up', () => {
    tiers();
    expect(document.body.textContent).not.toMatch(/price_|priceId|webhook/i);
  });
});

describe('paying for a plan', () => {
  const pay = async (tier: 'basic' | 'advanced' | 'premium' = 'advanced', cycle: 'monthly' | 'yearly' = 'yearly') => {
    render(<MemoryRouter><CheckoutForm tier={tier} billingCycle={cycle} onCancel={vi.fn()} /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Start Subscription' }));
  };

  it('asks the payment page for the plan, the period and the currency, and names no price', async () => {
    state.country = 'IN';
    state.invoke.mockResolvedValue({ data: { url: 'https://pay.example/session' }, error: null });
    await pay('advanced', 'yearly');
    await waitFor(() => expect(state.invoke).toHaveBeenCalled());
    const [fn, options] = state.invoke.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(fn).toBe('create-checkout-session');
    expect(options.body).toMatchObject({ kind: 'plan', plan: 'advanced', billingCycle: 'yearly', currency: 'inr' });
    expect(JSON.stringify(options.body)).not.toMatch(/price|amount|userId|userEmail/i);
    expect(String(options.body.successUrl)).toContain('/pricing?subscription=success');
  });

  it('says so plainly when the payment page could not be opened, whatever the reason', async () => {
    state.invoke.mockResolvedValue({ data: null, error: { message: 'Edge Function returned a non-2xx status code' } });
    await pay();
    expect(await screen.findByText('The payment page could not be opened. Please try again.')).toBeTruthy();
    cleanup();
    state.invoke.mockRejectedValue(new TypeError('Failed to fetch'));
    await pay();
    expect(await screen.findByText('The payment page could not be opened. Please try again.')).toBeTruthy();
  });

  it('passes on the server’s own sentence for a person', async () => {
    state.invoke.mockResolvedValue({ data: { error: 'Only the owner of your team can change the plan.' }, error: null });
    await pay();
    expect(await screen.findByText('Only the owner of your team can change the plan.')).toBeTruthy();
  });
});

describe('what each plan opens', () => {
  it('opens every feature on every plan: plans differ only in people and projects', async () => {
    const { ALL_FEATURES } = await import('@/lib/planFeatures');
    expect(ALL_FEATURES.length).toBeGreaterThan(10);
    for (const tier of ['starter', 'trial', 'basic', 'advanced', 'premium'] as const) {
      for (const feature of ALL_FEATURES) expect(hasPlanFeature(feature, tier), `${feature} on ${tier}`).toBe(true);
    }
    // Nobody's plan still opens nothing.
    expect(hasPlanFeature('crm', null)).toBe(false);
  });

  it('never tells a visitor that a plan lacks a feature', () => {
    const gbp = getPricingForCountry('GB');
    for (const tier of ['starter', 'basic', 'advanced', 'premium'] as const) {
      const words = gbp.tiers[tier].features.join(' ');
      expect(gbp.tiers[tier].features, tier).toContain(
        'Every feature: Project management, CRM and sales, Calls, Email marketing, Social media, HR and payroll, AI assistant',
      );
      expect(words, tier).toMatch(/HR and payroll/);
      expect(words, tier).not.toMatch(/\d+ mailbox/);
    }
  });

  it('counts people the same way the server does', () => {
    const gbp = getPricingForCountry('GB');
    expect([gbp.tiers.starter.maxUsers, gbp.tiers.basic.maxUsers, gbp.tiers.advanced.maxUsers, gbp.tiers.premium.maxUsers]).toEqual([2, 3, 10, 25]);
    expect(gbp.tiers.starter.limits.projects).toBe(3);
    expect(gbp.tiers.basic.limits.projects).toBe(10);
    expect(gbp.tiers.advanced.limits.projects).toBeNull();
    expect(gbp.tiers.premium.limits.projects).toBeNull();
  });

  it('tells each plan its projects: 3, 10, then unlimited', () => {
    const gbp = getPricingForCountry('GB');
    expect(gbp.tiers.starter.features).toContain('3 projects');
    expect(gbp.tiers.basic.features).toContain('10 projects');
    expect(gbp.tiers.advanced.features).toContain('Unlimited projects');
    expect(gbp.tiers.premium.features).toContain('Unlimited projects');
  });

  it('promises the phone numbers each plan includes, and none on the plans that have none', () => {
    const gbp = getPricingForCountry('GB');
    expect(gbp.tiers.advanced.features).toContain('1 phone number included');
    expect(gbp.tiers.premium.features).toContain('3 phone numbers included');
    for (const tier of ['starter', 'basic'] as const) expect(gbp.tiers[tier].features.join(' ')).not.toMatch(/phone numbers? included/);
  });
});
