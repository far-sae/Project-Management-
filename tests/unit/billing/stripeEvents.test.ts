// @vitest-environment node
// What an event from the payment provider means: a plan started, changed or
// ended; seats bought or given up; credits bought. Worked out from what the
// server itself wrote on the payment, never from what a browser could change.
import { describe, expect, it } from 'vitest';
import { checkoutAction, subscriptionAction } from '../../../supabase/functions/_shared/stripeEvents';

const USER = '0c000000-0000-4000-8000-000000000001';
const session = (over: Record<string, unknown> = {}) => ({
  id: 'cs_1', mode: 'subscription', payment_status: 'paid', client_reference_id: USER, customer: 'cus_1', subscription: 'sub_new', metadata: {}, ...over,
});
const sub = (over: Record<string, unknown> = {}) => ({
  id: 'sub_new', status: 'active', cancel_at_period_end: false, current_period_start: 1_796_000_000, current_period_end: 1_798_592_000, metadata: {}, ...over,
});

describe('a payment that was completed', () => {
  it('a plan: who, which plan, by the month or the year', () => {
    const meta = { kind: 'plan', userId: USER, plan: 'advanced', cycle: 'yearly' };
    expect(checkoutAction(session({ metadata: meta }))).toEqual({
      kind: 'plan_started', userId: USER, plan: 'advanced', cycle: 'yearly', subscriptionId: 'sub_new', customerId: 'cus_1',
      periodStart: null, periodEnd: null, cancelAtPeriodEnd: false,
    });
    // With the subscription it made: the dates it is paid for.
    expect(checkoutAction(session({ metadata: meta }), sub({ cancel_at_period_end: true }))).toMatchObject({
      periodStart: new Date(1_796_000_000_000).toISOString(), periodEnd: new Date(1_798_592_000_000).toISOString(), cancelAtPeriodEnd: true,
    });
  });

  it('a top-up: the credits of the pack itself, once it is paid, named by the payment', () => {
    const meta = { kind: 'topup', userId: USER, pack: 'pack_5000', credits: '5000' };
    expect(checkoutAction(session({ mode: 'payment', subscription: null, metadata: meta }))).toEqual({ kind: 'topup', userId: USER, credits: 5000, ref: 'topup:cs_1' });
    // The number of credits written on the payment is not what is believed: the pack is.
    expect(checkoutAction(session({ mode: 'payment', metadata: { ...meta, credits: '999999' } }))).toMatchObject({ credits: 5000 });
    expect(checkoutAction(session({ mode: 'payment', metadata: { ...meta, pack: 'pack_0' } }))).toEqual({ kind: 'none' });
    expect(checkoutAction(session({ mode: 'payment', payment_status: 'unpaid', metadata: meta }))).toEqual({ kind: 'none' });
  });

  it('extra seats: as many as were bought, named by the payment so that it counts once', () => {
    const meta = { kind: 'seat', userId: USER, seats: '3', extraSeat: 'true' };
    const first = checkoutAction(session({ id: 'cs_seat', metadata: meta }));
    expect(first).toEqual({ kind: 'seats_added', userId: USER, count: 3, ref: 'seat:cs_seat' });
    expect(checkoutAction(session({ id: 'cs_seat', metadata: meta }))).toEqual(first);
    expect(checkoutAction(session({ metadata: { ...meta, seats: 'lots' } }))).toMatchObject({ count: 1 });
    expect(checkoutAction(session({ metadata: { ...meta, seats: '9999' } }))).toMatchObject({ count: 50 });
  });

  it('a payment opened by the old page: the plan is read from its subscription, never taken to be Basic', () => {
    expect(checkoutAction(session(), sub({ metadata: { userId: USER, tier: 'advanced', billingCycle: 'yearly' } })))
      .toMatchObject({ kind: 'plan_started', userId: USER, plan: 'advanced', cycle: 'yearly', subscriptionId: 'sub_new', customerId: 'cus_1' });
    expect(checkoutAction(session(), sub({ metadata: { userId: USER, tier: 'premium' } }))).toMatchObject({ plan: 'premium', cycle: 'monthly' });
    // Nothing that says which plan: nothing is done, rather than a plan being made up.
    expect(checkoutAction(session(), sub())).toEqual({ kind: 'none' });
    expect(checkoutAction(session())).toEqual({ kind: 'none' });
  });

  it('an extra seat bought on the old page is a seat, not a plan', () => {
    expect(checkoutAction(session({ id: 'cs_old' }), sub({ metadata: { userId: USER, extraSeat: 'true' } }))).toEqual({ kind: 'seats_added', userId: USER, count: 1, ref: 'seat:cs_old' });
  });

  it('is nothing without knowing who paid, or for a plan with no subscription', () => {
    expect(checkoutAction(session({ client_reference_id: null, metadata: { kind: 'plan', plan: 'basic', cycle: 'monthly' } }))).toEqual({ kind: 'none' });
    expect(checkoutAction(session({ client_reference_id: null, metadata: { kind: 'plan', userId: USER, plan: 'basic', cycle: 'monthly' } }))).toMatchObject({ kind: 'plan_started', userId: USER });
    expect(checkoutAction(session({ subscription: null, metadata: { kind: 'plan', userId: USER, plan: 'basic', cycle: 'monthly' } }))).toEqual({ kind: 'none' });
    expect(checkoutAction(session({ metadata: { kind: 'plan', userId: USER, plan: 'enterprise', cycle: 'monthly' } }))).toEqual({ kind: 'none' });
  });
});

describe('a subscription that changed or ended', () => {
  it('a plan that changed: its dates, whether it ends, and its plan when it says one', () => {
    expect(subscriptionAction('updated', sub({ cancel_at_period_end: true, metadata: { kind: 'plan', userId: USER, plan: 'premium', cycle: 'monthly' } }))).toEqual({
      kind: 'plan_updated', subscriptionId: 'sub_new', userId: USER, plan: 'premium', cycle: 'monthly',
      periodStart: new Date(1_796_000_000_000).toISOString(), periodEnd: new Date(1_798_592_000_000).toISOString(), cancelAtPeriodEnd: true, status: 'active',
    });
    expect(subscriptionAction('updated', sub())).toMatchObject({ kind: 'plan_updated', userId: null, plan: null, cycle: null, status: 'active' });
    expect(subscriptionAction('updated', sub({ status: 'trialing' }))).toMatchObject({ status: 'active' });
  });

  it('a plan bought on the old page keeps the plan its row has: the name written on it was the browser’s to choose', () => {
    expect(subscriptionAction('updated', sub({ metadata: { userId: USER, tier: 'premium', billingCycle: 'yearly' } }))).toMatchObject({ kind: 'plan_updated', plan: null, cycle: null });
    expect(subscriptionAction('updated', sub({ metadata: { kind: 'plan', userId: USER, tier: 'premium', plan: 'basic' } }))).toMatchObject({ plan: 'basic' });
  });

  it('a plan that is not being paid for is over: cancelled, or expired', () => {
    expect(subscriptionAction('updated', sub({ status: 'canceled' }))).toMatchObject({ status: 'cancelled' });
    for (const status of ['past_due', 'unpaid', 'incomplete_expired', 'paused']) expect(subscriptionAction('updated', sub({ status })), status).toMatchObject({ status: 'expired' });
  });

  it('a plan that ended', () => {
    expect(subscriptionAction('deleted', sub({ id: 'sub_old', customer: 'cus_1' }))).toEqual({ kind: 'plan_ended', subscriptionId: 'sub_old', customerId: 'cus_1' });
    expect(subscriptionAction('deleted', sub({ id: 'sub_old' }))).toMatchObject({ customerId: null });
  });

  it("a seat subscription's own changes never reach the plan; when it ends, its seats go", () => {
    const seat = sub({ id: 'sub_seat', metadata: { kind: 'seat', userId: USER, seats: '3', extraSeat: 'true' } });
    expect(subscriptionAction('updated', seat)).toEqual({ kind: 'none' });
    expect(subscriptionAction('deleted', seat)).toEqual({ kind: 'seats_removed', userId: USER, count: 3, ref: 'seat-end:sub_seat' });
    // One bought on the old page: a single seat.
    expect(subscriptionAction('deleted', sub({ id: 'sub_s2', metadata: { userId: USER, extraSeat: 'true' } }))).toEqual({ kind: 'seats_removed', userId: USER, count: 1, ref: 'seat-end:sub_s2' });
    expect(subscriptionAction('updated', sub({ metadata: { userId: USER, extraSeat: 'true' } }))).toEqual({ kind: 'none' });
    // A seat subscription that does not say whose it is cannot take seats from anybody.
    expect(subscriptionAction('deleted', sub({ metadata: { kind: 'seat', seats: '3' } }))).toEqual({ kind: 'none' });
  });
});
