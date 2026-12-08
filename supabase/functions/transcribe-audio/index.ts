// Supabase Edge Function: write down one part of a recorded meeting with
// OpenAI Whisper.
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
// A meeting is recorded in parts of about ten minutes (each a complete file,
// far under OpenAI's 25 MB limit). The page sends the parts one by one and
// joins the texts, so a meeting of any length gets its whole transcript.
//
// Meetings are free: this charges no credits and is never refused for lack of
// credits. A daily limit per person stops misuse (see _shared/meetingNotes.ts).
//
// Request: multipart/form-data with a `file` field. Response: { text } or { error }.

import { json, preflight } from "../_shared/cors.ts";
import { verifyUser, type AuthContext } from "../_shared/auth.ts";
import { answerTranscribe } from "../_shared/meetingNotes.ts";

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

  const answer = await answerTranscribe(form, {
    userId: who.userId,
    db: who.supabase,
    apiKey,
    fetch: (url, init) => fetch(url, init),
  });
  return json(answer.body, answer.status);
});
