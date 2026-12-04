// Supabase Edge Function: ends a plan, or switches its auto-renew.
// Deploy: supabase functions deploy cancel-subscription-now
//
// Body: { mode?: "now" | "at_period_end" | "resume" }  ("now" when left out)
//   now            the plan ends at once, and so do the extra seats bought for it
//   at_period_end  the plan runs to the end of what was paid for and is not renewed
//   resume         it is renewed again
// The switch is made at the payment provider first, then written down: before,
// auto-renew was only written down here and the plan was renewed all the same.
//
// Answer: { ok: true }, or { error } with a sentence for the person.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.10.0?target=deno";
import { caller, teamOwner } from "../_shared/payHttp.ts";
import { providerOf } from "../_shared/billingCarryOut.ts";
import { isSeat } from "../_shared/stripeEvents.ts";

const NO_PLAN = "There is no paid plan to change.";
const FAILED = "The plan could not be changed. Please try again.";
const OWNER_ONLY = "Only the owner of your team can change the plan.";

serve(async (req) => {
  const who = await caller(req);
  if (who instanceof Response) return who;
  const { user, supabase, json, refuse } = who;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const mode = body.mode === "at_period_end" || body.mode === "resume" ? body.mode : "now";

  // The plan is the owner's. Somebody of the team who has a plan row of their own (an admin who
  // also runs another team) must not end that one by pressing the button on this team's page.
  const owner = await teamOwner(supabase, user.id);
  if (owner && owner !== user.id) return refuse(OWNER_ONLY);

  const { data: row, error } = await supabase
    .from("subscriptions")
    .select("stripe_subscription_id, stripe_customer_id")
    .eq("user_id", user.id)
    .maybeSingle();
  if (error || !row?.stripe_subscription_id) return refuse(NO_PLAN);

  const stripe = new Stripe(who.stripeKey, { apiVersion: "2023-10-16" });
  try {
    if (mode !== "now") {
      const cancel = mode === "at_period_end";
      await stripe.subscriptions.update(row.stripe_subscription_id, { cancel_at_period_end: cancel });
      await supabase.from("subscriptions").update({ cancel_at_period_end: cancel, updated_at: new Date().toISOString() }).eq("user_id", user.id);
      return json({ ok: true });
    }

    // Ended already at the payment provider is fine: what is left is to write it down here.
    const provider = providerOf(stripe);
    await provider.end(row.stripe_subscription_id);
    // The extra seats were bought for this plan: they end with it, or they would go on being paid for.
    if (row.stripe_customer_id) {
      for (const sub of await provider.running(row.stripe_customer_id)) {
        if (isSeat(sub.metadata)) await provider.end(sub.id);
      }
    }
  } catch (err) {
    console.error("[billing] the plan could not be changed", (err as { code?: string })?.code ?? (err instanceof Error ? err.name : "unknown"));
    return json({ error: FAILED });
  }

  await supabase
    .from("subscriptions")
    .update({ status: "expired", plan: "starter", stripe_subscription_id: null, cancel_at_period_end: false, extra_seats: 0, updated_at: new Date().toISOString() })
    .eq("user_id", user.id);
  return json({ ok: true });
});
