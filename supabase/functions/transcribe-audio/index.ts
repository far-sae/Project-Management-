// Supabase Edge Function: transcribe a recorded call with OpenAI Whisper.
// Deploy: supabase functions deploy transcribe-audio
//
// Secrets: OPENAI_API_KEY (already used by ai-chat).
//
// Why server-side: the browser's live SpeechRecognition only hears the local
// microphone, only exists in Chrome/Edge/Safari, and silently stops on
// errors — so calls often ended with audio but no transcript. The recorded
// file already contains every participant's voice, so transcribing it gives
// a complete transcript in any browser.
//
// Request: multipart/form-data with a `file` field (audio/webm, ≤ 25 MB —
// OpenAI's limit). Response: { text } or { error }.

import { json, preflight } from "../_shared/cors.ts";
import { verifyUser, type AuthContext } from "../_shared/auth.ts";
import { OUT_OF_CREDITS_MESSAGE, spendCredits } from "../_shared/credits.ts";

const MAX_BYTES = 25 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return preflight();
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // Signed-in users only — protects the OpenAI bill.
  let who: AuthContext;
  try {
    who = await verifyUser(req);
  } catch (r) {
    if (r instanceof Response) return json({ error: "Unauthorized" }, r.status);
    return json({ error: "Unauthorized" }, 401);
  }

  const apiKey = (Deno.env.get("OPENAI_API_KEY") ?? "").trim();
  if (!apiKey) {
    return json(
      { error: "OPENAI_API_KEY is not set on this Edge Function.", code: "MISSING_OPENAI_KEY" },
      503,
    );
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return json({ error: "Expected multipart/form-data with a 'file' field" }, 400);
  }
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return json({ error: "Missing audio file" }, 400);
  }
  if (file.size > MAX_BYTES) {
    return json({ error: "Recording is too long to transcribe (max 25 MB)." }, 413);
  }

  // Meeting notes cost the team one credit for each started minute. A team that
  // could not pay for one minute is told so before the recording is sent anywhere.
  // (In a 200: the Functions client hides the body of an answer that is not 2xx.)
  if (!(await spendCredits(who.supabase, { userId: who.userId, action: "meeting_minute", units: 1, mode: "check" }))) {
    return json({ error: OUT_OF_CREDITS_MESSAGE, code: "OUT_OF_CREDITS" });
  }

  const upstream = new FormData();
  upstream.append("file", file, file.name || "call.webm");
  upstream.append("model", "whisper-1");
  // "verbose_json" also says how long the recording is, which is what is charged.
  upstream.append("response_format", "verbose_json");

  try {
    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: upstream,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = body?.error?.message || `Transcription failed (${res.status})`;
      console.error("transcribe-audio upstream error:", res.status, msg);
      return json({ error: msg }, 502);
    }
    // The work is done: the started minutes are settled (never refused at this point).
    const duration = typeof body.duration === "number" && Number.isFinite(body.duration) ? body.duration : 0;
    if (duration > 0) {
      await spendCredits(who.supabase, {
        userId: who.userId, action: "meeting_minute", units: Math.ceil(duration / 60), mode: "settle", ref: `notes:${crypto.randomUUID()}`,
      });
    }
    return json({ text: typeof body.text === "string" ? body.text : "" });
  } catch (err) {
    console.error("transcribe-audio error:", err);
    return json({ error: "Could not reach the transcription service" }, 502);
  }
});
