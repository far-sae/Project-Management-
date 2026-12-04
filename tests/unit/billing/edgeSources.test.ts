// @vitest-environment node
// The four payment functions run only in Deno, so their logic lives in two
// shared files that are tested for real (plans.test.ts, stripeEvents.test.ts).
// Here: each function really uses those files, and carries no price, no price
// id and no made-up plan of its own.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (name: string): string => readFileSync(join(process.cwd(), 'supabase', 'functions', name, 'index.ts'), 'utf8');
const code = (src: string): string => src.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');

describe('the payment functions', () => {
  it('open the payment page from the price list, never from a price the browser sends', () => {
    const plan = code(read('create-checkout-session'));
    expect(plan).toContain('from "../_shared/plans.ts"');
    expect(plan).toContain('planCheckout(');
    expect(plan).toContain('topupCheckout(');
    const seat = code(read('create-checkout-extra-seat'));
    expect(seat).toContain('from "../_shared/plans.ts"');
    expect(seat).toContain('seatCheckout(');
    for (const src of [plan, seat]) {
      expect(src).not.toMatch(/priceId|extraUserPriceId|STRIPE_ALLOWED_PRICE_IDS/);
      expect(src).not.toMatch(/line_items:\s*\[\{\s*price:/);
      expect(src).not.toMatch(/unit_amount/);
    }
  });

  it('the webhook reads events by the shared rules and carries them out by the shared code (carryOut.test.ts), and makes up no plan', () => {
    const src = code(read('stripe-webhook'));
    expect(src).toContain('from "../_shared/stripeEvents.ts"');
    expect(src).toContain('from "../_shared/billingCarryOut.ts"');
    for (const used of ['checkoutAction(', 'subscriptionAction(', 'actOnce(', 'carryOut(', 'providerOf(']) expect(src, used).toContain(used);
    expect(src).not.toMatch(/\|\|\s*"basic"/);
    // Nothing is written to a plan here by hand: the shared code does it.
    expect(src).not.toMatch(/from\("subscriptions"\)\s*\.update\([^)]*\)\s*\.eq\("user_id"/);
    expect(src).not.toContain('billing_event_forget');
    // A change is read again from the payment provider, so the last word is the true one.
    const updated = src.slice(src.indexOf('case "customer.subscription.updated"'), src.indexOf('case "customer.subscription.deleted"'));
    expect(updated).toContain('subscriptions.retrieve(');
    // A payment that arrives days later is still a payment.
    expect(src).toContain('case "checkout.session.async_payment_succeeded"');
  });

  it('ending a plan also ends its extra seats, and auto-renew is switched at the payment provider', () => {
    const src = code(read('cancel-subscription-now'));
    expect(src).toMatch(/"at_period_end"/);
    expect(src).toMatch(/"resume"/);
    expect(src).toContain('cancel_at_period_end');
    expect(src).toContain('subscriptions.update(');
    expect(src).toContain('providerOf(');
    expect(src).toContain('isSeat(');
    expect(src).toContain('extra_seats: 0');
    // A seat that could not be ended is not passed over in silence.
    expect(src).not.toMatch(/\.catch\(\(\)\s*=>\s*undefined\)/);
  });

  it('a plan and its seats are the owner’s: nobody else of the team buys seats or ends the plan, on a row of their own', () => {
    for (const name of ['create-checkout-extra-seat', 'cancel-subscription-now']) {
      const src = code(read(name));
      const asked = src.indexOf('teamOwner(supabase, user.id)');
      const refused = src.indexOf('if (owner && owner !== user.id) return refuse(OWNER_ONLY)');
      const row = src.indexOf('.from("subscriptions")');
      expect(asked, name).toBeGreaterThan(-1);
      expect(refused, name).toBeGreaterThan(asked);
      // Before the caller's own row is read or anything is asked of the payment provider.
      expect(row, name).toBeGreaterThan(refused);
      expect(src.indexOf('new Stripe('), name).toBeGreaterThan(refused);
    }
  });

  it('say nothing of how they are set up to the person who is paying', () => {
    const shared = code(readFileSync(join(process.cwd(), 'supabase', 'functions', '_shared', 'payHttp.ts'), 'utf8'));
    const sources = [shared, ...['create-checkout-session', 'create-checkout-extra-seat', 'cancel-subscription-now'].map((name) => code(read(name)))];
    // Every sentence these functions can answer with: their named sentences, and any written in place.
    const said = sources.flatMap((src) => [
      ...[...src.matchAll(/const [A-Z_]+ = "([^"]+)";/g)].map((m) => m[1]),
      ...[...src.matchAll(/error:\s*"([^"]+)"/g)].map((m) => m[1]),
    ]);
    expect(said.length).toBeGreaterThan(6);
    for (const sentence of said) expect(sentence, sentence).not.toMatch(/stripe|supabase|secret|_KEY|configuration|\benv|deploy|priceId|webhook|sql|function/i);
    // And nothing of what the payment provider itself said is passed on.
    for (const src of sources) expect(src).not.toMatch(/error:\s*(err|e|error)\.message/);
  });
});
