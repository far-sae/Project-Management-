// Supabase Edge Function: handle Stripe webhooks and update subscriptions table
// Deploy: supabase functions deploy stripe-webhook
// Set secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
// In Stripe Dashboard: Developers → Webhooks → Add endpoint → URL: https://<project-ref>.supabase.co/functions/v1/stripe-webhook
// Events: checkout.session.completed, customer.subscription.updated, customer.subscription.deleted

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.10.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { checkoutAction, subscriptionAction, type BillingAction } from "../_shared/stripeEvents.ts";

const stripeSecret = Deno.env.get("STRIPE_SECRET_KEY");
const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  if (!stripeSecret || !webhookSecret) {
    console.error("Missing STRIPE_SECRET_KEY or STRIPE_WEBHOOK_SECRET");
    return new Response("Server configuration error", { status: 500 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return new Response("Missing stripe-signature", { status: 400 });
  }

  let body: string;
  try {
    body = await req.text();
  } catch {
    return new Response("Invalid body", { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = await new Stripe(stripeSecret, { apiVersion: "2023-10-16" }).webhooks.constructEventAsync(
      body,
      signature,
      webhookSecret
    );
  } catch (err) {
    console.error("Webhook signature verification failed:", err);
    return new Response("Invalid signature", { status: 400 });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  // Each event is acted on once, however often it is sent. (When the database does not have
  // the list of events yet, it is acted on: what is done below is safe to do again.)
  const seen = await supabase.rpc("billing_event_once", { p_id: event.id, p_kind: event.type });
  if (!seen.error && seen.data === false) return new Response("OK", { status: 200 });

  /** Does what an event means. Throws when the database refuses, so the event is sent again. */
  async function carryOut(action: BillingAction, stripe: Stripe | null, subscription: Stripe.Subscription | null): Promise<void> {
    const must = <T extends { error: unknown }>(result: T): T => {
      if (result.error) throw new Error("the database refused");
      return result;
    };
    switch (action.kind) {
      case "none":
        return;

      case "topup":
        // Named by the payment: the same payment is never added twice.
        must(await supabase.rpc("credits_topup_for_user", { p_user: action.userId, p_credits: action.credits, p_ref: action.ref }));
        return;

      case "seats_added":
        must(await supabase.rpc("subscription_add_seats", { p_user: action.userId, p_count: action.count }));
        return;

      case "seats_removed":
        must(await supabase.rpc("subscription_remove_seats", { p_user: action.userId, p_count: action.count }));
        return;

      case "plan_started": {
        // A plan bought while another is running takes its place: the old one is ended, never two bills.
        const { data: before } = await supabase.from("subscriptions").select("stripe_subscription_id").eq("user_id", action.userId).maybeSingle();
        const former = typeof before?.stripe_subscription_id === "string" ? before.stripe_subscription_id : null;
        must(await supabase.from("subscriptions").upsert(
          {
            user_id: action.userId,
            plan: action.plan,
            status: "active",
            billing_cycle: action.cycle,
            stripe_customer_id: action.customerId,
            stripe_subscription_id: action.subscriptionId,
            current_period_start: subscription ? new Date(subscription.current_period_start * 1000).toISOString() : new Date().toISOString(),
            current_period_end: subscription ? new Date(subscription.current_period_end * 1000).toISOString() : null,
            cancel_at_period_end: subscription?.cancel_at_period_end ?? false,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" },
        ));
        if (former && former !== action.subscriptionId && stripe) {
          try {
            await stripe.subscriptions.cancel(former, { prorate: true });
          } catch (err) {
            // Ended already, or not there: the new plan stands either way.
            console.error("[billing] the former plan could not be ended", (err as { code?: string })?.code ?? "unknown");
          }
        }
        return;
      }

      case "plan_updated": {
        // Written to the row of this very subscription. A subscription that is not the row's own
        // (a former plan, extra seats) changes nothing.
        const patch: Record<string, unknown> = {
          current_period_start: action.periodStart,
          current_period_end: action.periodEnd,
          cancel_at_period_end: action.cancelAtPeriodEnd,
          updated_at: new Date().toISOString(),
        };
        if (action.plan) patch.plan = action.plan;
        if (action.cycle) patch.billing_cycle = action.cycle;
        if (action.status !== "active") patch.status = action.status;
        must(await supabase.from("subscriptions").update(patch).eq("stripe_subscription_id", action.subscriptionId));
        return;
      }

      case "plan_ended":
        must(await supabase.from("subscriptions")
          .update({ status: "expired", plan: "starter", stripe_subscription_id: null, updated_at: new Date().toISOString() })
          .eq("stripe_subscription_id", action.subscriptionId));
        return;
    }
  }

  try {
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;

        // Invoice payment (Billing Phase 3) — a one-time payment carrying an
        // invoice_id in metadata. Mark that invoice paid and stop; this is not
        // a subscription checkout.
        const paidInvoiceId = session.metadata?.invoice_id as string | undefined;
        if (paidInvoiceId && session.mode === "payment") {
          // Trust the invoice's OWN organization_id from the DB (not the
          // metadata) for scoping — invoice_id is a unique uuid, so this is the
          // authoritative row. Missing row => log and ack.
          const { data: invRow } = await supabase
            .from("invoices")
            .select("total, organization_id")
            .eq("invoice_id", paidInvoiceId)
            .maybeSingle();
          if (!invRow) {
            console.error("invoice payment: no invoice found for", paidInvoiceId);
            return new Response("OK", { status: 200 });
          }
          // We charged the full outstanding balance, so the invoice is now
          // fully paid. Idempotent: re-delivery just re-sets the same values.
          const upd = await supabase
            .from("invoices")
            .update({
              status: "paid",
              amount_paid: Number(invRow.total ?? 0),
              paid_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            })
            .eq("invoice_id", paidInvoiceId)
            .eq("organization_id", invRow.organization_id)
            .select("invoice_id");
          if (upd.error) console.error("invoice payment update error:", upd.error);
          else if (!upd.data || upd.data.length === 0) console.error("invoice payment update matched 0 rows for", paidInvoiceId);
          return new Response("OK", { status: 200 });
        }

        // A plan, extra seats or a pack of credits: what it is comes from the shared rules.
        const stripe = new Stripe(stripeSecret, { apiVersion: "2023-10-16" });
        const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id ?? null;
        const made = subscriptionId ? await stripe.subscriptions.retrieve(subscriptionId) : null;
        await carryOut(checkoutAction(session as never, made as never), stripe, made);
        break;
      }

      case "customer.subscription.updated": {
        await carryOut(subscriptionAction("updated", event.data.object as never), null, event.data.object as Stripe.Subscription);
        break;
      }

      case "customer.subscription.deleted": {
        await carryOut(subscriptionAction("deleted", event.data.object as never), null, null);
        break;
      }

      default:
        break;
    }
  } catch (err) {
    console.error("[billing] an event could not be acted on", event.type, err instanceof Error ? err.message : "unknown");
    // Forgotten again, so that it is acted on when the payment provider sends it again.
    await supabase.rpc("billing_event_forget", { p_id: event.id });
    return new Response("Handler error", { status: 500 });
  }

  return new Response("OK", { status: 200 });
});
