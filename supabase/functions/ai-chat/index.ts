// Supabase Edge Function: Proxy OpenAI chat requests (fixes CORS)
// Deploy: supabase functions deploy ai-chat
//
// Secrets (Dashboard → Edge Functions → Manage secrets):
//   OPENAI_API_KEY   — required (sk-… from OpenAI)
//
// Meeting notes are a separate, free path ({ purpose: "meeting_notes", transcript }):
// no credits, the server writes the instructions, a daily limit per person.
// Every other request ({ prompt }) is charged as short AI writing.
//
// Troubleshooting HTTP 502/503/500:
// • 503 MISSING_OPENAI_KEY — set OPENAI_API_KEY then redeploy
// • 401/403 from OpenAI — key revoked, typo, or org restrictions
// • 429 — rate/quota (check billing and usage limits at OpenAI)

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import OpenAI from "https://esm.sh/openai@4.104.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.0";
import { answerAiChat } from "../_shared/aiChatAnswer.ts";

const allowedOriginsRaw = Deno.env.get("ALLOWED_ORIGINS") ?? "";
const allowedOrigins = allowedOriginsRaw
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const allow =
    origin && (allowedOrigins.length === 0 || allowedOrigins.includes(origin))
      ? origin
      : (allowedOrigins[0] ?? "null");
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req.headers.get("Origin"));
  function json(body: Record<string, unknown>, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  // Require an authenticated user — prevents anonymous abuse of OPENAI_API_KEY billing.
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) {
    return json({ error: "Unauthorized" }, 401);
  }
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  let userId: string | null = null;
  if (supabaseUrl && supabaseAnonKey) {
    const authClient = createClient(supabaseUrl, supabaseAnonKey);
    const { data: { user }, error: authError } = await authClient.auth.getUser(
      authHeader.slice(7),
    );
    if (authError || !user) {
      return json({ error: "Unauthorized" }, 401);
    }
    userId = user.id;
  }
  // Credits are written with the service key: the browser's roles cannot reach the wallet.
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const wallet = supabaseUrl && serviceKey ? createClient(supabaseUrl, serviceKey) : null;

  const apiKeyRaw = Deno.env.get("OPENAI_API_KEY");
  const apiKey = typeof apiKeyRaw === "string" ? apiKeyRaw.trim() : "";
  if (!apiKey) {
    return json(
      {
        error:
          "OPENAI_API_KEY is not set on this Edge Function. In Supabase: Project Settings → Edge Functions → Secrets, add OPENAI_API_KEY with your OpenAI secret key (sk-…), then redeploy: supabase functions deploy ai-chat",
        code: "MISSING_OPENAI_KEY",
      },
      503,
    );
  }

  let payload: unknown;
  try {
    payload = await req.json();
  } catch (_) {
    return json({ error: "Invalid JSON body" }, 400);
  }

  // Meeting notes ({ purpose: "meeting_notes" }) are free and never charged;
  // everything else is short AI writing, charged to the team. See _shared/aiChatAnswer.ts.
  const client = new OpenAI({ apiKey });
  const answer = await answerAiChat(payload, {
    userId,
    wallet,
    complete: async (prompt, { model, temperature, max_tokens }) => {
      const response = await client.chat.completions.create({
        model,
        messages: [{ role: "user", content: prompt }],
        temperature,
        max_tokens,
      });
      return response.choices[0]?.message?.content ?? "";
    },
  });
  return json(answer.body, answer.status);
});
