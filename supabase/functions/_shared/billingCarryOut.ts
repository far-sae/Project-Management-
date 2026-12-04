// Carrying out what an event from the payment provider means (stripeEvents.ts
// says what; this does it).
//
// Plain TypeScript: the database and the payment provider are handed in, so it
// runs in tests as it is.
//
// Everything here is safe to do twice: the payment provider sends an event
// again when we did not answer, and may send two at once. So nothing is
// "claimed" before it is done. An event is written down as done after it was
// carried out, and each thing that must count once (credits, seats) is named
// by its payment in the database itself.

import { isPlan, isSeat, type BillingAction } from "./stripeEvents.ts";

export type PlanRow = { user_id?: string; stripe_subscription_id?: string | null; stripe_customer_id?: string | null };
type Answer<T> = Promise<{ data?: T | null; error: unknown }>;

/** What is needed of the database. */
export type BillingStore = {
  rpc(name: string, args: Record<string, unknown>): Answer<unknown>;
  planOfUser(userId: string): Answer<PlanRow>;
  planOfSubscription(subscriptionId: string): Answer<PlanRow>;
  savePlan(row: Record<string, unknown>): Promise<{ error: unknown }>;
  patchSubscription(subscriptionId: string, patch: Record<string, unknown>): Promise<{ error: unknown }>;
  eventDone(eventId: string): Promise<boolean>;
  markEventDone(eventId: string, kind: string): Promise<void>;
};

/** What is needed of the payment provider. */
export type BillingProvider = {
  end(subscriptionId: string, opts?: { prorate?: boolean }): Promise<void>;
  running(customerId: string): Promise<Array<{ id: string; metadata?: Record<string, string | undefined> | null }>>;
};

type StripeLike = {
  subscriptions: {
    cancel(id: string, params?: Record<string, unknown>): Promise<unknown>;
    list(params: Record<string, unknown>): Promise<{ data: Array<{ id: string; metadata?: Record<string, string | undefined> | null }> }>;
  };
};

/** Already ended, or not there: nothing is left to end. */
const alreadyEnded = (err: unknown): boolean => {
  const e = (err ?? {}) as { code?: unknown; statusCode?: unknown };
  return e.code === "resource_missing" || e.statusCode === 404;
};

export function providerOf(stripe: StripeLike): BillingProvider {
  return {
    async end(id, opts) {
      try {
        await stripe.subscriptions.cancel(id, opts?.prorate ? { prorate: true } : undefined);
      } catch (err) {
        if (!alreadyEnded(err)) throw err;
      }
    },
    async running(customerId) {
      // No filter on the state: one whose last payment failed has not ended, and still bills.
      const list = await stripe.subscriptions.list({ customer: customerId, limit: 100 });
      return list.data.map((s) => ({ id: s.id, metadata: s.metadata }));
    },
  };
}

/**
 * Acts on an event unless it was carried out before. It is written down only
 * once it is done, so one that failed half way is taken again when it is sent
 * again. When the list of events cannot be read or written, the event is acted
 * on all the same.
 */
export async function actOnce(store: BillingStore, eventId: string, kind: string, act: () => Promise<void>): Promise<"seen" | "done"> {
  let seen = false;
  try {
    seen = await store.eventDone(eventId);
  } catch {
    seen = false;
  }
  if (seen) return "seen";
  await act();
  try {
    await store.markEventDone(eventId, kind);
  } catch {
    // Not written down: it may be carried out once more, which changes nothing.
  }
  return "done";
}

/** Does what an event means. Throws when the database or the payment provider refuses, so the event is sent again. */
export async function carryOut(action: BillingAction, store: BillingStore, provider: BillingProvider): Promise<void> {
  const must = <T extends { error: unknown }>(result: T): T => {
    if (result.error) throw new Error("the database refused");
    return result;
  };
  const now = new Date().toISOString();
  switch (action.kind) {
    case "none":
      return;

    case "topup":
      must(await store.rpc("credits_topup_for_user", { p_user: action.userId, p_credits: action.credits, p_ref: action.ref }));
      return;

    case "seats_added":
      must(await store.rpc("subscription_add_seats", { p_user: action.userId, p_count: action.count, p_ref: action.ref }));
      return;

    case "seats_removed":
      must(await store.rpc("subscription_remove_seats", { p_user: action.userId, p_count: action.count, p_ref: action.ref }));
      return;

    case "plan_started": {
      // A plan bought while another is running takes its place: the old one is ended, never two bills.
      const before = must(await store.planOfUser(action.userId)).data;
      must(await store.savePlan({
        user_id: action.userId,
        plan: action.plan,
        status: "active",
        billing_cycle: action.cycle,
        stripe_customer_id: action.customerId,
        stripe_subscription_id: action.subscriptionId,
        current_period_start: action.periodStart ?? now,
        current_period_end: action.periodEnd,
        cancel_at_period_end: action.cancelAtPeriodEnd,
        updated_at: now,
      }));
      // The plans to end: the one the row held, and any other plan the customer still has at the
      // payment provider (so a second try finds it too, when the row already holds the new one).
      const former = new Set<string>();
      if (typeof before?.stripe_subscription_id === "string" && before.stripe_subscription_id) former.add(before.stripe_subscription_id);
      if (action.customerId) {
        for (const sub of await provider.running(action.customerId)) if (isPlan(sub.metadata)) former.add(sub.id);
      }
      former.delete(action.subscriptionId);
      for (const id of former) await provider.end(id, { prorate: true });
      return;
    }

    case "plan_updated": {
      // Written to the row of this very subscription. A subscription that is not the row's own
      // (a former plan, extra seats) changes nothing.
      const patch: Record<string, unknown> = {
        status: action.status,
        cancel_at_period_end: action.cancelAtPeriodEnd,
        updated_at: now,
      };
      if (action.periodStart) patch.current_period_start = action.periodStart;
      if (action.periodEnd) patch.current_period_end = action.periodEnd;
      if (action.plan) patch.plan = action.plan;
      if (action.cycle) patch.billing_cycle = action.cycle;
      must(await store.patchSubscription(action.subscriptionId, patch));
      return;
    }

    case "plan_ended": {
      // Only the plan a row holds now. A former plan that a new one replaced ends nothing.
      const own = must(await store.planOfSubscription(action.subscriptionId)).data;
      if (!own) return;
      // Its extra seats end with it, or they would go on being paid for. First, so that a failure
      // here leaves the row as it is and the event is taken again.
      const customer = (typeof own.stripe_customer_id === "string" && own.stripe_customer_id) || action.customerId;
      if (customer) {
        for (const sub of await provider.running(customer)) if (isSeat(sub.metadata)) await provider.end(sub.id);
      }
      must(await store.patchSubscription(action.subscriptionId, {
        status: "expired", plan: "starter", stripe_subscription_id: null, cancel_at_period_end: false, extra_seats: 0, updated_at: now,
      }));
      return;
    }
  }
}
