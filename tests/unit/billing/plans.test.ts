// @vitest-environment node
// The one price list, and what the payment page is asked for. The amount always
// comes from this list: the browser names a plan, a pack and a currency, never a price.
import { describe, expect, it } from 'vitest';
import {
  CURRENCIES, PAID_PLANS, PLAN_CREDITS, PLAN_NAME, PLAN_PRICES, PLAN_SEATS, SEAT_PRICES, TOPUP_PACKS,
  currencyOf, cycleOf, planCheckout, planOf, seatCheckout, topupCheckout,
} from '../../../supabase/functions/_shared/plans';

const USER = '0c000000-0000-4000-8000-000000000001';

describe('the price list', () => {
  it('is the prices the owner agreed, in the smallest unit of each currency', () => {
    expect(PLAN_PRICES).toEqual({
      basic: { gbp: { monthly: 900, yearly: 9000 }, usd: { monthly: 1200, yearly: 12000 }, eur: { monthly: 1100, yearly: 11000 }, inr: { monthly: 99900, yearly: 999000 } },
      advanced: { gbp: { monthly: 4900, yearly: 49000 }, usd: { monthly: 6500, yearly: 65000 }, eur: { monthly: 5900, yearly: 59000 }, inr: { monthly: 549900, yearly: 5499000 } },
      premium: { gbp: { monthly: 12900, yearly: 129000 }, usd: { monthly: 16900, yearly: 169000 }, eur: { monthly: 15500, yearly: 155000 }, inr: { monthly: 1449900, yearly: 14499000 } },
    });
    expect(SEAT_PRICES).toEqual({
      advanced: { gbp: 499, usd: 649, eur: 599, inr: 54900 },
      premium: { gbp: 399, usd: 499, eur: 499, inr: 44900 },
    });
    expect(TOPUP_PACKS).toEqual([
      { id: 'pack_1000', credits: 1000, price: { gbp: 1200, usd: 1600, eur: 1400, inr: 129900 } },
      { id: 'pack_5000', credits: 5000, price: { gbp: 5000, usd: 6500, eur: 5900, inr: 549900 } },
      { id: 'pack_20000', credits: 20000, price: { gbp: 18000, usd: 23500, eur: 21500, inr: 1999900 } },
    ]);
  });

  it('charges ten months for a year, in every currency', () => {
    for (const plan of PAID_PLANS) for (const c of CURRENCIES) expect(PLAN_PRICES[plan][c].yearly, `${plan} ${c}`).toBe(PLAN_PRICES[plan][c].monthly * 10);
  });

  it('knows the seats, the credits and the name of each plan', () => {
    // The free plan is for one person (the owner's decision of 2026-12-12; it was two).
    expect(PLAN_SEATS).toEqual({ starter: 1, basic: 3, advanced: 10, premium: 25 });
    expect(PLAN_CREDITS).toEqual({ starter: 50, basic: 1000, advanced: 5000, premium: 15000 });
    expect(PLAN_NAME).toEqual({ starter: 'Starter', basic: 'Basic', advanced: 'Advanced', premium: 'Premium' });
  });

  it('reads a plan, a cycle and a currency however they are written, and nothing else', () => {
    expect([planOf(' Advanced '), planOf('starter'), planOf('enterprise'), planOf(7)]).toEqual(['advanced', null, null, null]);
    expect([cycleOf('YEARLY'), cycleOf('monthly'), cycleOf('weekly'), cycleOf(undefined)]).toEqual(['yearly', 'monthly', null, null]);
    expect([currencyOf('GBP'), currencyOf(' inr '), currencyOf('jpy'), currencyOf(null)]).toEqual(['gbp', 'inr', null, null]);
  });
});

describe('what the payment page is asked for', () => {
  it('a plan: one line a month or a year, with who and what on the payment and on the subscription', () => {
    const meta = { kind: 'plan', userId: USER, plan: 'advanced', cycle: 'yearly', tier: 'advanced', billingCycle: 'yearly' };
    expect(planCheckout(USER, { plan: 'advanced', cycle: 'yearly', currency: 'usd' })).toEqual({
      mode: 'subscription',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: 65000, product_data: { name: 'TaskCalendar Advanced' }, recurring: { interval: 'year' } } }],
      metadata: meta,
      subscription_data: { metadata: meta },
    });
    expect(planCheckout(USER, { plan: 'basic', cycle: 'monthly', currency: 'gbp' })?.line_items[0].price_data).toMatchObject({ unit_amount: 900, recurring: { interval: 'month' } });
  });

  it('extra seats: as many as asked for, at the price of the plan the team is on, every month', () => {
    const meta = { kind: 'seat', userId: USER, seats: '3', extraSeat: 'true' };
    expect(seatCheckout(USER, { plan: 'premium', currency: 'eur', count: 3 })).toEqual({
      mode: 'subscription',
      line_items: [{ quantity: 3, price_data: { currency: 'eur', unit_amount: 499, product_data: { name: 'TaskCalendar extra seat' }, recurring: { interval: 'month' } } }],
      metadata: meta,
      subscription_data: { metadata: meta },
    });
  });

  it('a top-up: paid once, with the pack it is', () => {
    expect(topupCheckout(USER, { pack: 'pack_5000', currency: 'inr' })).toEqual({
      mode: 'payment',
      line_items: [{ quantity: 1, price_data: { currency: 'inr', unit_amount: 549900, product_data: { name: 'TaskCalendar 5,000 credits' } } }],
      metadata: { kind: 'topup', userId: USER, pack: 'pack_5000', credits: '5000' },
    });
  });

  it('is nothing for what the list does not have', () => {
    expect(planCheckout(USER, { plan: 'starter', cycle: 'monthly', currency: 'gbp' })).toBeNull();
    expect(planCheckout(USER, { plan: 'enterprise', cycle: 'monthly', currency: 'gbp' })).toBeNull();
    expect(planCheckout(USER, { plan: 'basic', cycle: 'weekly', currency: 'gbp' })).toBeNull();
    expect(planCheckout(USER, { plan: 'basic', cycle: 'monthly', currency: 'jpy' })).toBeNull();
    expect(planCheckout('', { plan: 'basic', cycle: 'monthly', currency: 'gbp' })).toBeNull();
    expect(topupCheckout(USER, { pack: 'pack_999999', currency: 'gbp' })).toBeNull();
    expect(topupCheckout(USER, { pack: 'pack_1000', currency: 'btc' })).toBeNull();
    for (const count of [0, -1, 1.5, 51, Number.NaN, '3']) expect(seatCheckout(USER, { plan: 'advanced', currency: 'gbp', count }), String(count)).toBeNull();
    expect(seatCheckout(USER, { plan: 'basic', currency: 'gbp', count: 1 })).toBeNull();
    expect(seatCheckout(USER, { plan: 'starter', currency: 'gbp', count: 1 })).toBeNull();
  });

  it('takes no amount, and no number of credits, from whoever asks', () => {
    const cheap = planCheckout(USER, { plan: 'premium', cycle: 'monthly', currency: 'gbp', price: 1, amount: 1, unit_amount: 1 } as never);
    expect(cheap?.line_items[0].price_data.unit_amount).toBe(12900);
    const rich = topupCheckout(USER, { pack: 'pack_1000', currency: 'gbp', credits: 999999, amount: 1 } as never);
    expect(rich?.metadata.credits).toBe('1000');
    expect(rich?.line_items[0].price_data.unit_amount).toBe(1200);
  });
});
