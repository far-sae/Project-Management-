// What an event from the payment provider means.
//
// Pure: it reads the event and says what to do; the webhook carries it out.
// Everything is read from what our own server wrote on the payment when it
// opened the payment page (its metadata), and for credits from the price list
// itself. Nothing is taken to be "Basic" for want of knowing.
//
// Plain TypeScript, imports only the price list, so it runs in tests as it is.

import { SEATS_MAX, TOPUP_PACKS, creditsOf, creditsPrice, currencyOf, cycleOf, planOf, type Cycle, type PaidPlan } from "./plans.ts";

export type BillingAction =
  /** Bought credits, for the buyer's team. `ref` names the payment, so it counts once. */
  | { kind: "topup"; userId: string; credits: number; ref: string }
  | { kind: "seats_added"; userId: string; count: number; ref: string }
  | { kind: "seats_removed"; userId: string; count: number; ref: string }
  | {
      kind: "plan_started"; userId: string; plan: PaidPlan; cycle: Cycle; subscriptionId: string; customerId: string | null;
      periodStart: string | null; periodEnd: string | null; cancelAtPeriodEnd: boolean;
    }
  | {
      kind: "plan_updated"; subscriptionId: string; userId: string | null; plan: PaidPlan | null; cycle: Cycle | null;
      periodStart: string | null; periodEnd: string | null; cancelAtPeriodEnd: boolean; status: "active" | "cancelled" | "expired";
    }
  | { kind: "plan_ended"; subscriptionId: string; customerId: string | null }
  | { kind: "none" };

export type Meta = Record<string, string | undefined> | null | undefined;
/** The parts of a Checkout Session that are read. */
export type SessionLike = {
  id: string; mode?: string | null; payment_status?: string | null; client_reference_id?: string | null;
  customer?: unknown; subscription?: unknown; metadata?: Meta;
  /** What was paid, in the smallest unit of `currency`: read for credits in a chosen amount. */
  amount_total?: number | null; currency?: string | null;
};
/** The parts of a Subscription that are read. */
export type SubscriptionLike = {
  id: string; status?: string | null; cancel_at_period_end?: boolean | null; customer?: unknown;
  current_period_start?: number | null; current_period_end?: number | null; metadata?: Meta;
};

const NONE: BillingAction = { kind: "none" };
const idOf = (v: unknown): string | null => (typeof v === "string" && v ? v : v && typeof v === "object" && typeof (v as { id?: unknown }).id === "string" ? (v as { id: string }).id : null);
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** How many seats a payment or a subscription is for: what it says, at least one, at most what one purchase can add. */
function seatsOf(meta: Meta): number {
  const n = Number(text(meta?.seats));
  return Number.isInteger(n) && n >= 1 ? Math.min(n, SEATS_MAX) : 1;
}
/** A subscription for extra seats (of today's page, or of the one before it). */
export const isSeat = (meta: Meta): boolean => text(meta?.kind) === "seat" || text(meta?.extraSeat) === "true";
/** A subscription for a plan (of today's page, or of the one before it, which said only the plan's name). */
export const isPlan = (meta: Meta): boolean => {
  const kind = text(meta?.kind);
  return kind === "plan" || (!kind && !isSeat(meta) && planOf(meta?.plan ?? meta?.tier) !== null);
};
/** A date the payment provider gave, or null when it gave none: a date is never made up. */
const day = (seconds: number | null | undefined): string | null =>
  typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;

/**
 * A payment that was completed. `subscription` is the subscription it made,
 * when the webhook has fetched it: a payment opened by the old page says what
 * it is only there.
 */
export function checkoutAction(session: SessionLike, subscription?: SubscriptionLike | null): BillingAction {
  const meta = session.metadata ?? {};
  const subMeta = subscription?.metadata ?? {};
  const userId = text(session.client_reference_id) || text(meta.userId) || text(subMeta.userId);
  if (!userId) return NONE;
  const kind = text(meta.kind);

  if (kind === "topup") {
    if (session.payment_status !== "paid") return NONE;
    if (text(meta.pack) === "custom") {
      // An amount the buyer chose. It is believed only when it is an amount that is sold
      // and what was paid is the price of exactly that many credits, in that currency.
      const credits = /^\d{1,6}$/.test(text(meta.credits)) ? creditsOf(Number(text(meta.credits))) : null;
      const currency = currencyOf(session.currency);
      if (credits === null || !currency || session.amount_total !== creditsPrice(credits, currency)) return NONE;
      return { kind: "topup", userId, credits, ref: `topup:${session.id}` };
    }
    const pack = TOPUP_PACKS.find((p) => p.id === text(meta.pack));
    if (!pack) return NONE;
    return { kind: "topup", userId, credits: pack.credits, ref: `topup:${session.id}` };
  }

  if (kind === "seat" || (!kind && isSeat(subMeta))) {
    return { kind: "seats_added", userId, count: seatsOf(kind ? meta : subMeta), ref: `seat:${session.id}` };
  }

  // A plan: said on the payment (the page of today), or on its subscription (the page before it).
  const subscriptionId = idOf(session.subscription);
  const plan = planOf(kind === "plan" ? meta.plan : subMeta.plan ?? subMeta.tier);
  if (!subscriptionId || !plan || (kind && kind !== "plan")) return NONE;
  const cycle = cycleOf(kind === "plan" ? meta.cycle : subMeta.cycle ?? subMeta.billingCycle) ?? "monthly";
  return {
    kind: "plan_started", userId, plan, cycle, subscriptionId, customerId: idOf(session.customer),
    periodStart: subscription ? day(subscription.current_period_start) : null,
    periodEnd: subscription ? day(subscription.current_period_end) : null,
    cancelAtPeriodEnd: subscription?.cancel_at_period_end === true,
  };
}

/** A subscription that changed, or ended. */
export function subscriptionAction(type: "updated" | "deleted", subscription: SubscriptionLike): BillingAction {
  const meta = subscription.metadata ?? {};

  // Extra seats are a subscription of their own. Nothing of theirs is the plan's.
  if (isSeat(meta)) {
    const userId = text(meta.userId);
    if (type !== "deleted" || !userId) return NONE;
    return { kind: "seats_removed", userId, count: seatsOf(meta), ref: `seat-end:${subscription.id}` };
  }

  if (type === "deleted") return { kind: "plan_ended", subscriptionId: subscription.id, customerId: idOf(subscription.customer) };

  const status = subscription.status === "active" || subscription.status === "trialing" ? "active" : subscription.status === "canceled" ? "cancelled" : "expired";
  return {
    kind: "plan_updated",
    subscriptionId: subscription.id,
    userId: text(meta.userId) || null,
    // Only what today's server wrote is believed. A subscription of the page before this one carries
    // a plan's name that the browser chose: its row keeps the plan it has.
    plan: text(meta.kind) === "plan" ? planOf(meta.plan) : null,
    cycle: text(meta.kind) === "plan" ? cycleOf(meta.cycle) : null,
    periodStart: day(subscription.current_period_start),
    periodEnd: day(subscription.current_period_end),
    cancelAtPeriodEnd: subscription.cancel_at_period_end === true,
    status,
  };
}
