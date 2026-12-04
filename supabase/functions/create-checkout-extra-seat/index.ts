// Supabase Edge Function: opens the payment page for extra seats.
// Deploy: supabase functions deploy create-checkout-extra-seat
//
// Extra seats are sold on the Advanced and Premium plans, by the month, at the
// price of the plan the team is on (_shared/plans.ts). The plan is read from
// the person's own subscription here; the page says only how many, and in
// which currency.
//
// Body: { count?, currency, successUrl, cancelUrl }
// Answer: { url } to go to, or { error } with a sentence for the person.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.10.0?target=deno";
import { seatCheckout } from "../_shared/plans.ts";
import { PAYMENT_FAILED, caller, safeRedirect, teamOwner } from "../_shared/payHttp.ts";

const WRONG_PLAN = "Extra seats can be bought on the Advanced and Premium plans.";
const OWNER_ONLY = "Only the owner of your team can buy seats.";

serve(async (req) => {
  const who = await caller(req);
  if (who instanceof Response) return who;
  const { user, supabase, json, refuse } = who;

  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const successUrl = safeRedirect(body.successUrl);
    const cancelUrl = safeRedirect(body.cancelUrl);
    if (!successUrl || !cancelUrl) return refuse(PAYMENT_FAILED);

    // Seats are the owner's to buy, as the plan is. Somebody else of the team would be buying them
    // for a plan of their own, if they have one, and this team would stay as full as it was.
    const owner = await teamOwner(supabase, user.id);
    if (owner && owner !== user.id) return refuse(OWNER_ONLY);

    // Seats are added to the buyer's own plan: only somebody with a running Advanced or Premium plan has one to add to.
    const { data: row } = await supabase.from("subscriptions").select("status, plan, stripe_customer_id").eq("user_id", user.id).maybeSingle();
    const plan = row?.status === "active" ? row.plan : null;
    const count = body.count === undefined ? 1 : body.count;
    const asked = seatCheckout(user.id, { plan, currency: body.currency ?? "gbp", count });
    if (!asked) return refuse(WRONG_PLAN);

    const customer = typeof row?.stripe_customer_id === "string" && row.stripe_customer_id ? row.stripe_customer_id : null;
    const stripe = new Stripe(who.stripeKey, { apiVersion: "2023-10-16" });
    const session = await stripe.checkout.sessions.create({
      ...asked,
      success_url: successUrl,
      cancel_url: cancelUrl,
      client_reference_id: user.id,
      ...(customer ? { customer } : { customer_email: user.email || undefined }),
    });
    return json({ url: session.url });
  } catch (err) {
    console.error("[billing] the seat payment page could not be opened", (err as { code?: string })?.code ?? (err instanceof Error ? err.name : "unknown"));
    return json({ error: PAYMENT_FAILED });
  }
});
