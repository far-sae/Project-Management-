// What ai-chat answers, apart from signing in and the web plumbing.
//
// Two paths, kept clearly apart:
//
//   - meeting notes ({ purpose: "meeting_notes", transcript }): free. No
//     credits are charged and nobody is refused for lack of credits. The
//     server writes the instructions itself (meetingNotes.ts) and a daily
//     limit per person stops misuse.
//   - everything else ({ prompt }): short AI writing, charged to the person's
//     team before the model is asked and given back when the model fails.
import { OUT_OF_CREDITS_MESSAGE, refundCredits, spendCredits } from "./credits.ts";
import { chatLimits } from "./aiChatLimits.ts";
import { answerMeetingNotes, MEETING_NOTES_PURPOSE, type Answer, type CompleteFn } from "./meetingNotes.ts";

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }> };

export async function answerAiChat(
  payload: unknown,
  deps: { userId: string | null; wallet: Rpc | null; complete: CompleteFn },
): Promise<Answer> {
  const body = (payload && typeof payload === "object" ? payload : {}) as {
    prompt?: unknown;
    model?: unknown;
    temperature?: unknown;
    max_tokens?: unknown;
    purpose?: unknown;
    transcript?: unknown;
    meetingDay?: unknown;
  };

  let creditRef: string | null = null;
  try {
    // ── Meeting notes: free, never charged. ──
    if (body.purpose === MEETING_NOTES_PURPOSE) {
      return await answerMeetingNotes(body, { userId: deps.userId, db: deps.wallet, complete: deps.complete });
    }

    // ── Everything else: charged as short AI writing. ──
    const prompt = body.prompt;
    // The server decides the model and the longest answer: the price of a call is set for those.
    const { model, temperature, max_tokens } = chatLimits(body);

    if (typeof prompt !== "string" || !prompt.trim()) {
      return { status: 400, body: { error: "Missing or invalid prompt" } };
    }

    // The Functions client hides the body of an answer that is not 2xx, so "out
    // of credits" travels as a body the page already reads.
    creditRef = `chat:${crypto.randomUUID()}`;
    if (!(await spendCredits(deps.wallet, { userId: deps.userId, action: "ai_short", mode: "charge", ref: creditRef }))) {
      creditRef = null;
      return { status: 200, body: { error: OUT_OF_CREDITS_MESSAGE, code: "OUT_OF_CREDITS" } };
    }

    const content = await deps.complete(prompt, { model, temperature, max_tokens });
    return { status: 200, body: { content } };
  } catch (err: unknown) {
    console.error("ai-chat error:", err);
    // The model gave nothing: what was charged comes back.
    if (creditRef) await refundCredits(deps.wallet, creditRef);
    return failure(err);
  }
}

function failure(err: unknown): Answer {
  const any = err as { status?: number; code?: string; message?: string };
  const msgRaw =
    typeof any?.message === "string" && any.message.trim().length > 0
      ? any.message
      : err instanceof Error && err.message
        ? err.message
        : "AI request failed";

  let hint = msgRaw;
  const status = typeof any?.status === "number" ? any.status : undefined;

  if (/\binvalid\b.*\bapi\b.*\bkey\b/i.test(msgRaw) || msgRaw.toLowerCase().includes("incorrect api key") || status === 401) {
    hint = `${msgRaw}. Check OPENAI_API_KEY in Supabase Edge Function secrets (sk-… key must be active).`;
  } else if (status === 429 || /\bquota\b|\brate\b|\blimit\b/i.test(msgRaw)) {
    hint = `${msgRaw}. You may be rate-limited or out of quota—check usage and billing on platform.openai.com.`;
  } else if (status === 404) {
    hint = `${msgRaw}. The requested model may be unavailable or the name incorrect for your org.`;
  }

  const httpStatus = status === 429 ? 429 : typeof status === "number" && status >= 400 && status < 600 ? 502 : 500;
  return {
    status: httpStatus,
    body: { error: hint, code: typeof any?.code === "string" ? any.code : "OPENAI_REQUEST_FAILED" },
  };
}
