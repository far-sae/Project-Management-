import { supabase } from '@/services/supabase/config';
import { publicText } from '@/lib/publicError';
import type { Currency, PackId } from '../../supabase/functions/_shared/plans';

/**
 * Buying: a plan, extra seats, a pack of credits; and switching auto-renew.
 *
 * The page says what is wanted (which plan, how many seats, which pack, in
 * which currency) and is given the address of the payment page. It never says
 * a price: that is decided on the server, from its own price list.
 */

export const CHECKOUT_FAILED = 'The payment page could not be opened. Please try again.';
export const PLAN_CHANGE_FAILED = 'The plan could not be changed. Please try again.';

type Answer = { url?: unknown; ok?: unknown; error?: unknown } | null;

/** Calls a payment function as the signed-in person. Throws an Error whose message a person may read. */
async function ask(name: string, body: Record<string, unknown>, failed: string): Promise<Answer> {
  let data: Answer;
  try {
    // A fresh sign-in token, so the function is not refused for an old one.
    await supabase.auth.refreshSession();
    const { data: { session } } = await supabase.auth.getSession();
    const token = session?.access_token;
    if (!token) throw new Error('Please sign in again.');
    const out = await supabase.functions.invoke(name, { body, headers: { Authorization: `Bearer ${token}` } });
    // What the client says of a failed call is about the inside of the product: our own sentence instead.
    if (out.error) throw new Error(failed);
    data = (out.data ?? null) as Answer;
  } catch (e) {
    throw new Error(e instanceof Error && (e.message === failed || e.message === 'Please sign in again.') ? e.message : failed);
  }
  // A refusal the server wrote for the person ("Only the owner of your team can change the plan.").
  if (data && typeof data.error === 'string' && data.error) throw new Error(publicText(data.error, failed));
  return data;
}

async function paymentPage(name: string, body: Record<string, unknown>): Promise<string> {
  const data = await ask(name, body, CHECKOUT_FAILED);
  if (!data || typeof data.url !== 'string' || !data.url) throw new Error(CHECKOUT_FAILED);
  return data.url;
}

const here = (): string => window.location.origin;

/** The address of the payment page for a plan. */
export const startPlanCheckout = (plan: 'basic' | 'advanced' | 'premium', billingCycle: 'monthly' | 'yearly', currency: Currency): Promise<string> =>
  paymentPage('create-checkout-session', {
    kind: 'plan', plan, billingCycle, currency,
    successUrl: `${here()}/pricing?subscription=success&session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${here()}/pricing`,
  });

/** The address of the payment page for a pack of credits. The person comes back to the plan in Settings. */
export const startTopupCheckout = (pack: PackId, currency: Currency): Promise<string> =>
  paymentPage('create-checkout-session', {
    kind: 'topup', pack, currency,
    successUrl: `${here()}/settings?tab=subscription&topup=done`,
    cancelUrl: `${here()}/settings?tab=subscription`,
  });

/**
 * The address of the payment page for credits in an amount the buyer chose.
 * Only the number of credits is sent: the price is the server's to work out.
 */
export const startCreditsCheckout = (credits: number, currency: Currency): Promise<string> =>
  paymentPage('create-checkout-session', {
    kind: 'topup', credits, currency,
    successUrl: `${here()}/settings?tab=subscription&topup=done`,
    cancelUrl: `${here()}/settings?tab=subscription`,
  });

/** The address of the payment page for extra seats. The person comes back to the Team page. */
export const startSeatCheckout = (count: number, currency: Currency): Promise<string> =>
  paymentPage('create-checkout-extra-seat', {
    count, currency,
    successUrl: `${here()}/team?seats=done`,
    cancelUrl: `${here()}/team`,
  });

/** Switches auto-renew at the payment provider: off means the plan runs to the end of what was paid and stops. */
export async function setAutoRenew(on: boolean): Promise<void> {
  await ask('cancel-subscription-now', { mode: on ? 'resume' : 'at_period_end' }, PLAN_CHANGE_FAILED);
}

/** Ends the plan now, with the extra seats bought for it. */
export async function endPlanNow(): Promise<void> {
  await ask('cancel-subscription-now', { mode: 'now' }, PLAN_CHANGE_FAILED);
}
