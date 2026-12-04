// What the payment functions that the page calls have in common: who may call
// (our own pages), who is calling (the signed-in person), and how they answer.
//
// A refusal a person should read ("only the owner can…") is answered as a
// normal answer with `error` in it: the browser's client hides the words of an
// answer that is not 2xx. Only "not signed in" and "wrong method" keep their
// own status, and nobody is shown those.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";

const allowedOrigins = (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map((o) => o.trim()).filter(Boolean);

export function corsHeaders(origin: string | null): Record<string, string> {
  const allow = origin && (allowedOrigins.length === 0 || allowedOrigins.includes(origin)) ? origin : (allowedOrigins[0] ?? "null");
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export const NOT_AVAILABLE = "The payment page is not available just now. Please try again later.";
export const PAYMENT_FAILED = "The payment page could not be opened. Please try again.";

export type Caller = {
  user: { id: string; email?: string | null };
  /** A client with the service key: the browser's roles cannot read what is needed here. */
  supabase: SupabaseClient;
  stripeKey: string;
  /** Answers with JSON. */
  json: (body: Record<string, unknown>, status?: number) => Response;
  /** A sentence for the person, in an answer their page can read. */
  refuse: (sentence: string) => Response;
};

/**
 * The signed-in person behind a POST from our own pages, or the answer to give
 * instead (the preflight, a wrong method, not signed in, payments not set up).
 */
export async function caller(req: Request): Promise<Caller | Response> {
  const headers = { ...corsHeaders(req.headers.get("Origin")), "Content-Type": "application/json" };
  const json = (body: Record<string, unknown>, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req.headers.get("Origin")) });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const auth = req.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!stripeKey || !url || !serviceKey) {
    console.error("[billing] a setting is missing");
    return json({ error: NOT_AVAILABLE });
  }
  const supabase = createClient(url, serviceKey);
  const { data: { user }, error } = await supabase.auth.getUser(auth.slice(7));
  if (error || !user) return json({ error: "Unauthorized" }, 401);
  return { user: { id: user.id, email: user.email }, supabase, stripeKey, json, refuse: (sentence) => json({ error: sentence }) };
}

/** An address the payment page may send the person back to. */
export function safeRedirect(url: unknown): string | null {
  if (typeof url !== "string" || url.length === 0 || url.length > 2048) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** Whose plan a person is on: themselves, or the owner of their team. Null when it cannot be told. */
export async function teamOwner(supabase: SupabaseClient, userId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("credit_owner", { p_org: null, p_workspace: null, p_user: userId });
  if (error || typeof data !== "string" || !data) return null;
  return data;
}

/** True for the owner, and for an admin of one of the owner's organisations. */
export async function mayManagePlan(supabase: SupabaseClient, userId: string, ownerId: string): Promise<boolean> {
  if (userId === ownerId) return true;
  const { data } = await supabase.from("organizations").select("members").eq("owner_id", ownerId);
  for (const row of (data ?? []) as Array<{ members?: unknown }>) {
    const members = Array.isArray(row.members) ? (row.members as Array<Record<string, unknown>>) : [];
    if (members.some((m) => m?.userId === userId && m?.role === "admin" && m?.status !== "removed" && m?.status !== "invited")) return true;
  }
  return false;
}
