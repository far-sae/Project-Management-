// Buying from the page: what is asked of the payment functions, and what a
// person reads when it does not work. Also the auto-renew switch, which is now
// switched at the payment provider and not only written down.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ invoke: vi.fn(), session: { access_token: 'token' } as { access_token: string } | null }));
vi.mock('@/services/supabase/config', () => ({
  supabase: {
    auth: { refreshSession: async () => ({}), getSession: async () => ({ data: { session: state.session } }) },
    functions: { invoke: (...a: unknown[]) => state.invoke(...a) },
  },
}));

import { CHECKOUT_FAILED, PLAN_CHANGE_FAILED, endPlanNow, setAutoRenew, startSeatCheckout, startTopupCheckout } from '@/services/billing';
import { setInternalsVisible } from '@/lib/publicError';

const body = (n = 0) => (state.invoke.mock.calls[n] as [string, { body: Record<string, unknown>; headers: Record<string, string> }]);

beforeEach(() => {
  state.invoke.mockReset().mockResolvedValue({ data: { url: 'https://pay.example/s' }, error: null });
  state.session = { access_token: 'token' };
  // As a customer sees it: not one of the people who run the site.
  setInternalsVisible(false);
});

describe('buying credits and seats', () => {
  it('asks for a pack and a currency, and comes back to the plan in Settings', async () => {
    expect(await startTopupCheckout('pack_5000', 'eur')).toBe('https://pay.example/s');
    const [fn, options] = body();
    expect(fn).toBe('create-checkout-session');
    expect(options.body).toMatchObject({ kind: 'topup', pack: 'pack_5000', currency: 'eur' });
    expect(String(options.body.successUrl)).toMatch(/\/settings\?tab=subscription&topup=done$/);
    expect(JSON.stringify(options.body)).not.toMatch(/price|amount|credits/i);
    expect(options.headers.Authorization).toBe('Bearer token');
  });

  it('asks for a number of seats and a currency; the plan and the price are the server’s to know', async () => {
    await startSeatCheckout(2, 'gbp');
    const [fn, options] = body();
    expect(fn).toBe('create-checkout-extra-seat');
    expect(options.body).toMatchObject({ count: 2, currency: 'gbp' });
    expect(JSON.stringify(options.body)).not.toMatch(/price|plan|userId/i);
  });

  it('says one plain sentence when the payment page cannot be opened, and the server’s own when it gave one', async () => {
    state.invoke.mockResolvedValue({ data: null, error: { message: 'Edge Function returned a non-2xx status code' } });
    await expect(startTopupCheckout('pack_1000', 'gbp')).rejects.toThrow(CHECKOUT_FAILED);
    state.invoke.mockResolvedValue({ data: {}, error: null });
    await expect(startTopupCheckout('pack_1000', 'gbp')).rejects.toThrow(CHECKOUT_FAILED);
    state.invoke.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(startTopupCheckout('pack_1000', 'gbp')).rejects.toThrow(CHECKOUT_FAILED);
    state.invoke.mockResolvedValue({ data: { error: 'Only the owner or an admin can buy credits.' }, error: null });
    await expect(startTopupCheckout('pack_1000', 'gbp')).rejects.toThrow('Only the owner or an admin can buy credits.');
    // A sentence about how payments are set up is not passed on.
    state.invoke.mockResolvedValue({ data: { error: 'STRIPE_SECRET_KEY is missing in Supabase.' }, error: null });
    await expect(startTopupCheckout('pack_1000', 'gbp')).rejects.toThrow('This is not switched on yet. Please contact support.');
    state.session = null;
    await expect(startTopupCheckout('pack_1000', 'gbp')).rejects.toThrow('Please sign in again.');
  });
});

describe('the plan’s own switches', () => {
  it('auto-renew is switched at the payment provider: off means "to the end of what was paid", on means "renew again"', async () => {
    state.invoke.mockResolvedValue({ data: { ok: true }, error: null });
    await setAutoRenew(false);
    expect(body(0)[0]).toBe('cancel-subscription-now');
    expect(body(0)[1].body).toEqual({ mode: 'at_period_end' });
    await setAutoRenew(true);
    expect(body(1)[1].body).toEqual({ mode: 'resume' });
    await endPlanNow();
    expect(body(2)[1].body).toEqual({ mode: 'now' });
  });

  it('says so when the plan could not be changed', async () => {
    state.invoke.mockResolvedValue({ data: null, error: { message: 'Edge Function returned a non-2xx status code' } });
    await expect(setAutoRenew(false)).rejects.toThrow(PLAN_CHANGE_FAILED);
    state.invoke.mockResolvedValue({ data: { error: 'There is no paid plan to change.' }, error: null });
    await expect(endPlanNow()).rejects.toThrow('There is no paid plan to change.');
  });

  it('Settings uses them: auto-renew is no longer only written down in the database', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'pages', 'Settings.tsx'), 'utf8');
    expect(src).toContain('setAutoRenew(');
    expect(src).toContain('endPlanNow(');
    expect(src).not.toContain('setUserCancelAtPeriodEnd');
    expect(src).not.toMatch(/functions\.invoke\(\s*"cancel-subscription-now"/);
  });
});
