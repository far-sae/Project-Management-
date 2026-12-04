// Supabase Edge Function: handle Stripe webhooks and update subscriptions table
// Deploy: supabase functions deploy stripe-webhook
// Set secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
// In Stripe Dashboard: Developers → Webhooks → Add endpoint → URL: https://<project-ref>.supabase.co/functions/v1/stripe-webhook
// Events: checkout.session.completed, checkout.session.async_payment_succeeded,
//         customer.subscription.updated, customer.subscription.deleted

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14.10.0?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { checkoutAction, subscriptionAction } from "../_shared/stripeEvents.ts";
import { actOnce, carryOut, providerOf, type BillingStore } from "../_shared/billingCarryOut.ts";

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
  const stripe = new Stripe(stripeSecret, { apiVersion: "2023-10-16" });
  const provider = providerOf(stripe);

  const PLAN_ROW = "user_id, stripe_subscription_id, stripe_customer_id";
  const store: BillingStore = {
    rpc: async (name, args) => await supabase.rpc(name, args),
    planOfUser: async (userId) => await supabase.from("subscriptions").select(PLAN_ROW).eq("user_id", userId).limit(1).maybeSingle(),
    planOfSubscription: async (id) => await supabase.from("subscriptions").select(PLAN_ROW).eq("stripe_subscription_id", id).limit(1).maybeSingle(),
    savePlan: async (row) => await supabase.from("subscriptions").upsert(row, { onConflict: "user_id" }),
    patchSubscription: async (id, patch) => await supabase.from("subscriptions").update(patch).eq("stripe_subscription_id", id),
    eventDone: async (id) => {
      const { data, error } = await supabase.from("billing_events").select("event_id").eq("event_id", id).limit(1).maybeSingle();
      if (error) throw new Error("the list of events could not be read");
      return !!data;
    },
    markEventDone: async (id, kind) => {
      const { error } = await supabase.rpc("billing_event_once", { p_id: id, p_kind: kind });
      if (error) throw new Error("the event could not be written down");
    },
  };

  /** A paid invoice (Billing Phase 3): a one-time payment carrying an invoice_id. True when this was one. */
  async function invoicePaid(session: Stripe.Checkout.Session): Promise<boolean> {
    const paidInvoiceId = session.metadata?.invoice_id as string | undefined;
    if (!paidInvoiceId || session.mode !== "payment") return false;
    // Trust the invoice's OWN organization_id from the DB (not the metadata) for scoping:
    // invoice_id is a unique uuid, so this is the authoritative row. Missing row => log and ack.
    const { data: invRow } = await supabase
      .from("invoices")
      .select("total, organization_id")
      .eq("invoice_id", paidInvoiceId)
      .maybeSingle();
    if (!invRow) {
      console.error("invoice payment: no invoice found for", paidInvoiceId);
      return true;
    }
    // We charged the full outstanding balance, so the invoice is now fully paid.
    // Idempotent: re-delivery just re-sets the same values.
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
    return true;
  }

  try {
    await actOnce(store, event.id, event.type, async () => {
      switch (event.type) {
        // The second: a payment that takes a few days to arrive (a bank payment) and has now arrived.
        case "checkout.session.completed":
        case "checkout.session.async_payment_succeeded": {
          const session = event.data.object as Stripe.Checkout.Session;
          if (await invoicePaid(session)) return;
          // A plan, extra seats or a pack of credits: what it is comes from the shared rules.
          const subscriptionId = typeof session.subscription === "string" ? session.subscription : session.subscription?.id ?? null;
          const made = subscriptionId ? await stripe.subscriptions.retrieve(subscriptionId) : null;
          await carryOut(checkoutAction(session as never, made as never), store, provider);
          return;
        }

        case "customer.subscription.updated": {
          // The subscription as it is now, not as it was when this was written: events can
          // arrive late and out of order, and the last word must be the true one.
          const sent = event.data.object as Stripe.Subscription;
          const current = await stripe.subscriptions.retrieve(sent.id);
          await carryOut(subscriptionAction("updated", current as never), store, provider);
          return;
        }

        case "customer.subscription.deleted": {
          await carryOut(subscriptionAction("deleted", event.data.object as never), store, provider);
          return;
        }

        default:
          return;
      }
    });
  } catch (err) {
    // Nothing was written down as done: the payment provider sends it again, and it is taken again.
    console.error("[billing] an event could not be acted on", event.type, err instanceof Error ? err.message : "unknown");
    return new Response("Handler error", { status: 500 });
  }

  return new Response("OK", { status: 200 });
});
