// @vitest-environment node
// Credits in an amount the buyer chooses. The price comes from the same price
// list as the packs (a pack costs exactly what it always did, and amounts in
// between are priced on the line between two packs), the payment is built by
// the server from the number of credits alone, and what is added after paying
// is what was paid for.
import { describe, expect, it } from 'vitest';
import {
  CREDIT_STOPS, CUSTOM_CREDITS, TOPUP_PACKS, creditsOf, creditsPrice, topupCheckout,
} from '../../../supabase/functions/_shared/plans';
import { checkoutAction } from '../../../supabase/functions/_shared/stripeEvents';

const USER = '0c000000-0000-4000-8000-000000000001';

describe('the price of any number of credits', () => {
  it('is the price of the pack for the amount of a pack, in every currency', () => {
    for (const pack of TOPUP_PACKS) {
      for (const currency of ['gbp', 'usd', 'eur', 'inr'] as const) {
        expect(creditsPrice(pack.credits, currency), `${pack.id} ${currency}`).toBe(pack.price[currency]);
      }
    }
  });

  it('lies on the line between two packs for an amount in between', () => {
    // Between 1,000 (£12) and 5,000 (£50): each extra credit is 0.95p.
    expect(creditsPrice(3000, 'gbp')).toBe(3100);
    expect(creditsPrice(2500, 'gbp')).toBe(2625);
    // Between 5,000 (£50) and 20,000 (£180).
    expect(creditsPrice(12500, 'gbp')).toBe(11500);
  });

  it('is at the rate of the smallest pack below it, and of the biggest pack above it', () => {
    expect(creditsPrice(500, 'gbp')).toBe(600);
    expect(creditsPrice(50000, 'gbp')).toBe(45000);
    expect(creditsPrice(100000, 'usd')).toBe(117500);
  });

  it('never costs less for more credits, and never more for each credit as the amount grows', () => {
    for (const currency of ['gbp', 'usd', 'eur', 'inr'] as const) {
      let before = 0;
      let rateBefore = Infinity;
      for (let credits = CUSTOM_CREDITS.min; credits <= CUSTOM_CREDITS.max; credits += CUSTOM_CREDITS.step) {
        const price = creditsPrice(credits, currency);
        expect(Number.isInteger(price)).toBe(true);
        expect(price, `${credits} ${currency}`).toBeGreaterThan(before);
        // Each price is rounded to the smallest unit of the currency, so the rate may wobble by that much.
        expect(price / credits, `${credits} ${currency}`).toBeLessThanOrEqual(rateBefore + 1 / credits);
        before = price;
        rateBefore = price / credits;
      }
    }
  });
});

describe('an amount that can be bought', () => {
  it('is a whole number of hundreds, from 500 to 100,000', () => {
    expect(CUSTOM_CREDITS).toEqual({ min: 500, max: 100000, step: 100 });
    expect(creditsOf(500)).toBe(500);
    expect(creditsOf(7300)).toBe(7300);
    expect(creditsOf(100000)).toBe(100000);
    for (const bad of [0, 400, 499, 550, 7350, 100100, -1000, 1000.5, Number.NaN, Infinity, '5000', null, undefined, {}]) {
      expect(creditsOf(bad), String(bad)).toBeNull();
    }
  });

  it('has many stops for the slider, in round numbers, with every pack among them', () => {
    expect(CREDIT_STOPS[0]).toBe(CUSTOM_CREDITS.min);
    expect(CREDIT_STOPS[CREDIT_STOPS.length - 1]).toBe(CUSTOM_CREDITS.max);
    // Enough stops that the handle follows the hand (no stop is more than 1% of the line),
    // and not so many that the number flickers.
    expect(CREDIT_STOPS.length).toBeGreaterThanOrEqual(101);
    expect(CREDIT_STOPS.length).toBeLessThanOrEqual(160);
    for (const pack of TOPUP_PACKS) expect(CREDIT_STOPS).toContain(pack.credits);
    for (const stop of CREDIT_STOPS) expect(creditsOf(stop)).toBe(stop);
    // Hundreds at first, then bigger round steps: a step is never smaller than the one before it.
    const steps = CREDIT_STOPS.slice(1).map((stop, i) => stop - CREDIT_STOPS[i]);
    expect(steps[0]).toBe(CUSTOM_CREDITS.step);
    for (let i = 0; i < steps.length; i += 1) {
      expect(steps[i]).toBeGreaterThan(0);
      if (i > 0) expect(steps[i]).toBeGreaterThanOrEqual(steps[i - 1]);
    }
    expect(new Set(steps).size).toBeLessThanOrEqual(4);
  });
});

describe('the payment for a chosen amount', () => {
  it('is built from the number of credits and the price list, paid once', () => {
    expect(topupCheckout(USER, { credits: 7500, currency: 'gbp' })).toEqual({
      mode: 'payment',
      line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: creditsPrice(7500, 'gbp'), product_data: { name: 'TaskCalendar 7,500 credits' } } }],
      metadata: { kind: 'topup', userId: USER, pack: 'custom', credits: '7500' },
    });
  });

  it('takes no price from the browser, and no amount that is not sold', () => {
    const asked = topupCheckout(USER, { credits: 7500, currency: 'gbp', amount: 1, price: 1, unit_amount: 1 } as never);
    expect(asked?.line_items[0].price_data.unit_amount).toBe(creditsPrice(7500, 'gbp'));
    expect(topupCheckout(USER, { credits: 250, currency: 'gbp' })).toBeNull();
    expect(topupCheckout(USER, { credits: 7550, currency: 'gbp' })).toBeNull();
    expect(topupCheckout(USER, { credits: 1e9, currency: 'gbp' })).toBeNull();
    expect(topupCheckout(USER, { credits: '7500', currency: 'gbp' })).toBeNull();
    expect(topupCheckout(USER, { credits: 7500, currency: 'btc' })).toBeNull();
    expect(topupCheckout('', { credits: 7500, currency: 'gbp' })).toBeNull();
  });

  it('is still the pack when a pack is named', () => {
    expect(topupCheckout(USER, { pack: 'pack_1000', credits: 99000, currency: 'gbp' })?.metadata).toEqual({ kind: 'topup', userId: USER, pack: 'pack_1000', credits: '1000' });
  });
});

describe('what is added when a chosen amount was paid', () => {
  const session = (over: Record<string, unknown> = {}) => ({
    id: 'cs_9', mode: 'payment', payment_status: 'paid', client_reference_id: USER, currency: 'gbp', amount_total: creditsPrice(7500, 'gbp'),
    metadata: { kind: 'topup', userId: USER, pack: 'custom', credits: '7500' }, ...over,
  });

  it('is the credits that were paid for, named by the payment so that it counts once', () => {
    expect(checkoutAction(session())).toEqual({ kind: 'topup', userId: USER, credits: 7500, ref: 'topup:cs_9' });
  });

  it('is nothing when it was not paid, or the amount is not one that is sold', () => {
    expect(checkoutAction(session({ payment_status: 'unpaid' }))).toEqual({ kind: 'none' });
    expect(checkoutAction(session({ metadata: { kind: 'topup', userId: USER, pack: 'custom', credits: '7550' } }))).toEqual({ kind: 'none' });
    expect(checkoutAction(session({ metadata: { kind: 'topup', userId: USER, pack: 'custom', credits: 'lots' } }))).toEqual({ kind: 'none' });
    expect(checkoutAction(session({ metadata: { kind: 'topup', userId: USER, pack: 'custom' } }))).toEqual({ kind: 'none' });
  });

  it('is nothing when what was paid is not the price of that many credits', () => {
    // More credits written on the payment than were paid for.
    expect(checkoutAction(session({ metadata: { kind: 'topup', userId: USER, pack: 'custom', credits: '100000' } }))).toEqual({ kind: 'none' });
    expect(checkoutAction(session({ amount_total: 1 }))).toEqual({ kind: 'none' });
    expect(checkoutAction(session({ currency: 'inr' }))).toEqual({ kind: 'none' });
    expect(checkoutAction(session({ amount_total: undefined }))).toEqual({ kind: 'none' });
  });
});
