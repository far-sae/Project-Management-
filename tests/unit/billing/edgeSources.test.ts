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

  it('the webhook acts on each event once, by what the shared rules say, and makes up no plan', () => {
    const src = code(read('stripe-webhook'));
    expect(src).toContain('from "../_shared/stripeEvents.ts"');
    expect(src).toContain('checkoutAction(');
    expect(src).toContain('subscriptionAction(');
    expect(src).toContain('"billing_event_once"');
    expect(src).toContain('"billing_event_forget"');
    expect(src).toContain('"credits_topup_for_user"');
    expect(src).toContain('"subscription_add_seats"');
    expect(src).toContain('"subscription_remove_seats"');
    expect(src).not.toMatch(/\|\|\s*"basic"/);
    // A plan's change is written to the row of that subscription, never to "the row of this user".
    const updated = src.slice(src.indexOf('case "plan_updated"'), src.indexOf('case "plan_ended"'));
    expect(updated).toContain('.eq("stripe_subscription_id"');
    expect(updated).not.toContain('.eq("user_id"');
  });

  it('ending a plan also ends its extra seats, and auto-renew is switched at the payment provider', () => {
    const src = code(read('cancel-subscription-now'));
    expect(src).toMatch(/"at_period_end"/);
    expect(src).toMatch(/"resume"/);
    expect(src).toContain('cancel_at_period_end');
    expect(src).toContain('subscriptions.update(');
    expect(src).toContain('extraSeat');
    expect(src).toContain('extra_seats: 0');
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
