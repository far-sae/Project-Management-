// @vitest-environment node
// Carrying out what the payment provider told us: the part of the webhook that
// writes. Run here against a small world of our own (rows, events, the
// provider's subscriptions), so that what happens when something fails half
// way, or is told twice, or out of order, is seen and not hoped for.
import { describe, expect, it } from 'vitest';
import { actOnce, carryOut, providerOf, type BillingProvider, type BillingStore } from '../../../supabase/functions/_shared/billingCarryOut';
import { checkoutAction, subscriptionAction } from '../../../supabase/functions/_shared/stripeEvents';

const USER = '0c000000-0000-4000-8000-000000000001';
type Row = Record<string, unknown> & { user_id: string };
type Sub = { id: string; customer: string; metadata: Record<string, string> };

function world() {
  const rows = new Map<string, Row>();
  const events = new Set<string>();
  const calls: Array<[string, Record<string, unknown>]> = [];
  const ended: string[] = [];
  const subs: Sub[] = [];
  const fail = { end: '', rpc: false, read: false, save: false };
  const store: BillingStore = {
    rpc: async (name, args) => {
      calls.push([name, args]);
      return fail.rpc ? { data: null, error: { message: 'down' } } : { data: null, error: null };
    },
    planOfUser: async (userId) => (fail.read ? { data: null, error: { message: 'down' } } : { data: rows.get(userId) ?? null, error: null }),
    planOfSubscription: async (id) => ({ data: [...rows.values()].find((r) => r.stripe_subscription_id === id) ?? null, error: null }),
    savePlan: async (row) => {
      if (fail.save) return { error: { message: 'down' } };
      const id = String(row.user_id);
      rows.set(id, { ...(rows.get(id) ?? {}), ...row, user_id: id });
      return { error: null };
    },
    patchSubscription: async (id, patch) => {
      for (const row of rows.values()) if (row.stripe_subscription_id === id) Object.assign(row, patch);
      return { error: null };
    },
    eventDone: async (id) => events.has(id),
    markEventDone: async (id) => { events.add(id); },
  };
  const provider: BillingProvider = {
    end: async (id) => {
      if (fail.end === id) throw new Error('the provider is down');
      ended.push(id);
      const at = subs.findIndex((s) => s.id === id);
      if (at >= 0) subs.splice(at, 1);
    },
    running: async (customer) => subs.filter((s) => s.customer === customer).map((s) => ({ id: s.id, metadata: s.metadata })),
  };
  const plan = (over: Partial<Row> = {}): Row => {
    const row: Row = { user_id: USER, plan: 'advanced', status: 'active', stripe_subscription_id: 'sub_1', stripe_customer_id: 'cus_1', extra_seats: 0, ...over };
    rows.set(row.user_id, row);
    return row;
  };
  return { rows, events, calls, ended, subs, fail, store, provider, plan, row: () => rows.get(USER)! };
}

const sub = (over: Record<string, unknown> = {}) => ({
  id: 'sub_1', status: 'active', cancel_at_period_end: false, current_period_start: 1_796_000_000, current_period_end: 1_798_592_000,
  customer: 'cus_1', metadata: { kind: 'plan', userId: USER, plan: 'advanced', cycle: 'monthly' }, ...over,
});
const planBought = (id: string) => checkoutAction(
  { id: `cs_${id}`, mode: 'subscription', payment_status: 'paid', client_reference_id: USER, customer: 'cus_1', subscription: id, metadata: { kind: 'plan', userId: USER, plan: 'premium', cycle: 'monthly' } },
  sub({ id }),
);
const PLAN_META = { kind: 'plan', userId: USER, plan: 'advanced', cycle: 'monthly' };
const SEAT_META = { kind: 'seat', userId: USER, seats: '3', extraSeat: 'true' };

describe('a plan that changed', () => {
  it('is running again when it is paid for again after a payment that failed', async () => {
    const w = world();
    w.plan();
    await carryOut(subscriptionAction('updated', sub({ status: 'past_due' })), w.store, w.provider);
    expect(w.row().status).toBe('expired');
    await carryOut(subscriptionAction('updated', sub({ status: 'active' })), w.store, w.provider);
    expect(w.row()).toMatchObject({ status: 'active', plan: 'advanced' });
  });

  it('changes nothing of a row that is not its own: a former plan, somebody else’s', async () => {
    const w = world();
    w.plan({ stripe_subscription_id: 'sub_new' });
    await carryOut(subscriptionAction('updated', sub({ id: 'sub_old', status: 'past_due' })), w.store, w.provider);
    expect(w.row()).toMatchObject({ status: 'active', stripe_subscription_id: 'sub_new' });
  });

  it('writes no date it was not given', async () => {
    const w = world();
    w.plan({ current_period_end: '2027-01-01T00:00:00.000Z' });
    const action = subscriptionAction('updated', sub({ current_period_start: undefined, current_period_end: null }));
    expect(action).toMatchObject({ periodStart: null, periodEnd: null });
    await carryOut(action, w.store, w.provider);
    expect(w.row().current_period_end).toBe('2027-01-01T00:00:00.000Z');
    expect(w.row()).not.toHaveProperty('current_period_start');
  });
});

describe('a new plan', () => {
  it('takes the place of the one before it, which is ended: never two bills', async () => {
    const w = world();
    w.plan({ stripe_subscription_id: 'sub_old' });
    w.subs.push({ id: 'sub_old', customer: 'cus_1', metadata: PLAN_META }, { id: 'sub_seat', customer: 'cus_1', metadata: SEAT_META }, { id: 'sub_new', customer: 'cus_1', metadata: PLAN_META });
    await carryOut(planBought('sub_new'), w.store, w.provider);
    expect(w.row()).toMatchObject({ plan: 'premium', status: 'active', stripe_subscription_id: 'sub_new', current_period_end: new Date(1_798_592_000_000).toISOString() });
    // The plan before it, and only that: the seats stay, the new plan stays.
    expect(w.ended).toEqual(['sub_old']);
  });

  it('says so when the one before it could not be ended, and ends it when the event is sent again', async () => {
    const w = world();
    w.plan({ stripe_subscription_id: 'sub_old' });
    w.subs.push({ id: 'sub_old', customer: 'cus_1', metadata: PLAN_META }, { id: 'sub_new', customer: 'cus_1', metadata: PLAN_META });
    w.fail.end = 'sub_old';
    await expect(carryOut(planBought('sub_new'), w.store, w.provider)).rejects.toThrow();
    w.fail.end = '';
    await carryOut(planBought('sub_new'), w.store, w.provider);
    expect(w.ended).toEqual(['sub_old']);
    expect(w.row().stripe_subscription_id).toBe('sub_new');
  });

  it('ends nothing when it is the plan the person already has (told twice)', async () => {
    const w = world();
    w.plan({ stripe_subscription_id: 'sub_new' });
    w.subs.push({ id: 'sub_new', customer: 'cus_1', metadata: PLAN_META });
    await carryOut(planBought('sub_new'), w.store, w.provider);
    expect(w.ended).toEqual([]);
  });

  it('is not written when the row before it cannot be read', async () => {
    const w = world();
    w.plan({ stripe_subscription_id: 'sub_old' });
    w.fail.read = true;
    await expect(carryOut(planBought('sub_new'), w.store, w.provider)).rejects.toThrow();
    expect(w.row().stripe_subscription_id).toBe('sub_old');
  });
});

describe('a plan that ended', () => {
  it('takes its extra seats with it: they are ended too, and nobody goes on paying for them', async () => {
    const w = world();
    w.plan({ extra_seats: 3 });
    w.subs.push({ id: 'sub_seat', customer: 'cus_1', metadata: SEAT_META }, { id: 'sub_seat_old', customer: 'cus_1', metadata: { userId: USER, extraSeat: 'true' } }, { id: 'sub_other', customer: 'cus_2', metadata: SEAT_META });
    await carryOut(subscriptionAction('deleted', sub()), w.store, w.provider);
    expect(w.ended).toEqual(['sub_seat', 'sub_seat_old']);
    expect(w.row()).toMatchObject({ status: 'expired', plan: 'starter', stripe_subscription_id: null, extra_seats: 0 });
  });

  it('is not written as ended while its seats could not be ended, so that the event comes again', async () => {
    const w = world();
    w.plan({ extra_seats: 3 });
    w.subs.push({ id: 'sub_seat', customer: 'cus_1', metadata: SEAT_META });
    w.fail.end = 'sub_seat';
    await expect(carryOut(subscriptionAction('deleted', sub()), w.store, w.provider)).rejects.toThrow();
    expect(w.row()).toMatchObject({ status: 'active', stripe_subscription_id: 'sub_1' });
  });

  it('ends nothing when it is a former plan that a new one replaced: the seats are the new plan’s', async () => {
    const w = world();
    w.plan({ stripe_subscription_id: 'sub_new', extra_seats: 3 });
    w.subs.push({ id: 'sub_seat', customer: 'cus_1', metadata: SEAT_META });
    await carryOut(subscriptionAction('deleted', sub({ id: 'sub_old' })), w.store, w.provider);
    expect(w.ended).toEqual([]);
    expect(w.row()).toMatchObject({ status: 'active', stripe_subscription_id: 'sub_new', extra_seats: 3 });
  });
});

describe('seats and credits', () => {
  it('are named by their payment, so the database counts each once', async () => {
    const w = world();
    await carryOut({ kind: 'seats_added', userId: USER, count: 3, ref: 'seat:cs_9' }, w.store, w.provider);
    await carryOut({ kind: 'seats_removed', userId: USER, count: 3, ref: 'seat-end:sub_seat' }, w.store, w.provider);
    await carryOut({ kind: 'topup', userId: USER, credits: 5000, ref: 'topup:cs_1' }, w.store, w.provider);
    expect(w.calls).toEqual([
      ['subscription_add_seats', { p_user: USER, p_count: 3, p_ref: 'seat:cs_9' }],
      ['subscription_remove_seats', { p_user: USER, p_count: 3, p_ref: 'seat-end:sub_seat' }],
      ['credits_topup_for_user', { p_user: USER, p_credits: 5000, p_ref: 'topup:cs_1' }],
    ]);
  });

  it('say so when the database refuses, so that the event is sent again', async () => {
    const w = world();
    w.fail.rpc = true;
    await expect(carryOut({ kind: 'topup', userId: USER, credits: 5000, ref: 'topup:cs_1' }, w.store, w.provider)).rejects.toThrow();
  });
});

describe('an event', () => {
  it('that could not be acted on is acted on when it is sent again, and then never again', async () => {
    const w = world();
    let ran = 0;
    const act = (ok: boolean) => async () => {
      ran += 1;
      if (!ok) throw new Error('half way');
    };
    await expect(actOnce(w.store, 'evt_1', 'checkout.session.completed', act(false))).rejects.toThrow('half way');
    expect(await actOnce(w.store, 'evt_1', 'checkout.session.completed', act(true))).toBe('done');
    expect(await actOnce(w.store, 'evt_1', 'checkout.session.completed', act(true))).toBe('seen');
    expect(ran).toBe(2);
  });

  it('is acted on all the same when the list of events cannot be read or written', async () => {
    const w = world();
    let ran = 0;
    const broken: BillingStore = { ...w.store, eventDone: async () => { throw new Error('down'); }, markEventDone: async () => { throw new Error('down'); } };
    expect(await actOnce(broken, 'evt_2', 'x', async () => { ran += 1; })).toBe('done');
    expect(ran).toBe(1);
  });
});

describe('ending a subscription at the payment provider', () => {
  const listed: unknown[] = [];
  const stripe = (cancel: (id: string, params?: unknown) => Promise<unknown>) => ({
    subscriptions: {
      cancel,
      list: async (params: Record<string, unknown>) => {
        listed.push(params);
        return { data: [{ id: 'sub_a', metadata: { kind: 'seat' }, more: 1 }] };
      },
    },
  });

  it('is fine when it has ended already, and is said out loud when it failed for another reason', async () => {
    const asked: unknown[] = [];
    const gone = providerOf(stripe(async (id, params) => { asked.push([id, params]); throw Object.assign(new Error('No such subscription'), { code: 'resource_missing' }); }));
    await gone.end('sub_x', { prorate: true });
    expect(asked).toEqual([['sub_x', { prorate: true }]]);
    const down = providerOf(stripe(async () => { throw Object.assign(new Error('timeout'), { code: 'api_connection_error' }); }));
    await expect(down.end('sub_x')).rejects.toThrow();
  });

  it('lists what a customer has that has not ended', async () => {
    const p = providerOf(stripe(async () => ({})));
    expect(await p.running('cus_1')).toEqual([{ id: 'sub_a', metadata: { kind: 'seat' } }]);
    // Everything that has not ended, also one whose last payment failed: no filter on its state.
    expect(listed).toEqual([{ customer: 'cus_1', limit: 100 }]);
  });
});
