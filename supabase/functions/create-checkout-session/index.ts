// Supabase Edge Function: opens the payment page for a plan, or for a pack of credits.
// Deploy: supabase functions deploy create-checkout-session
//
// What is paid is decided here, from the price list (_shared/plans.ts). The
// page says which plan (or pack), by the month or the year, and in which of
// the four currencies; it never says an amount, and a price it sends is not read.
//
// Body: { kind?: "plan" | "topup", plan (or tier), billingCycle, currency, pack, successUrl, cancelUrl }
// Answer: { url } to go to, or { error } with a sentence for the person.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.10.0?target=deno";
import { planCheckout, topupCheckout, type CheckoutParams } from "../_shared/plans.ts";
import { PAYMENT_FAILED, caller, mayManagePlan, safeRedirect, teamOwner } from "../_shared/payHttp.ts";

const NOT_SOLD = "That plan is not available.";
const OWNER_ONLY_PLAN = "Only the owner of your team can change the plan.";
const OWNER_ONLY_CREDITS = "Only the owner or an admin can buy credits.";

serve(async (req) => {
  const who = await caller(req);
  if (who instanceof Response) return who;
  const { user, supabase, json, refuse } = who;

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const successUrl = safeRedirect(body.successUrl);
    const cancelUrl = safeRedirect(body.cancelUrl);
    if (!successUrl || !cancelUrl) return refuse(PAYMENT_FAILED);

    const topup = body.kind === "topup";
    // A page that does not say the currency (the page before this one) pays in pounds.
    const currency = body.currency ?? "gbp";
    const asked: CheckoutParams | null = topup
      ? topupCheckout(user.id, { pack: body.pack, credits: body.credits, currency })
      : planCheckout(user.id, { plan: body.plan ?? body.tier, cycle: body.billingCycle ?? body.cycle ?? "monthly", currency });
    if (!asked) return refuse(NOT_SOLD);

    // Whose plan this person is on. A plan is the owner's to buy; credits can be bought by an admin too
    // (they go to the team's wallet). When it cannot be told, the person pays for themselves, as before.
    const owner = await teamOwner(supabase, user.id);
    if (owner && owner !== user.id) {
      if (!topup) return refuse(OWNER_ONLY_PLAN);
      if (!(await mayManagePlan(supabase, user.id, owner))) return refuse(OWNER_ONLY_CREDITS);
    }

    // The same customer as before when there is one, so one person is one customer.
    const { data: row } = await supabase.from("subscriptions").select("stripe_customer_id").eq("user_id", user.id).maybeSingle();
    const customer = typeof row?.stripe_customer_id === "string" && row.stripe_customer_id ? row.stripe_customer_id : null;

    const stripe = new Stripe(who.stripeKey, { apiVersion: "2023-10-16" });
    const session = await stripe.checkout.sessions.create({
      ...asked,
      success_url: successUrl,
      cancel_url: cancelUrl,
      // Bound to the signed-in person: never a user id from the request.
      client_reference_id: user.id,
      ...(customer ? { customer } : { customer_email: user.email || undefined }),
    });
    return json({ url: session.url });
  } catch (err) {
    // The provider's own words stay in the log.
    console.error("[billing] the payment page could not be opened", (err as { code?: string })?.code ?? (err instanceof Error ? err.name : "unknown"));
    return json({ error: PAYMENT_FAILED });
  }
});
