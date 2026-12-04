// What the AI chat may be asked for.
//
// A call is charged as short AI writing, a price worked out for one small
// model and an answer of a few thousand tokens at most. The browser used to
// choose the model and ask for up to 16,384 tokens; a signed-in person could
// have had a dear model's long answers for that same small price. The server
// now decides both.

/** The models the chat answers with. The first is used when none, or another, is asked for. */
export const CHAT_MODELS = ["gpt-4o-mini"] as const;

/** The longest answer, in tokens. */
export const CHAT_MAX_TOKENS = 3000;

const DEFAULT_TOKENS = 500;
const DEFAULT_TEMPERATURE = 0.7;

export function chatLimits(body: { model?: unknown; temperature?: unknown; max_tokens?: unknown }): { model: string; temperature: number; max_tokens: number } {
  const asked = typeof body.model === "string" ? body.model.trim() : "";
  const model = (CHAT_MODELS as readonly string[]).includes(asked) ? asked : CHAT_MODELS[0];
  const temperature = typeof body.temperature === "number" && Number.isFinite(body.temperature)
    ? Math.min(2, Math.max(0, body.temperature))
    : DEFAULT_TEMPERATURE;
  const tokens = typeof body.max_tokens === "number" && Number.isFinite(body.max_tokens) ? Math.floor(body.max_tokens) : 0;
  return { model, temperature, max_tokens: tokens >= 1 ? Math.min(tokens, CHAT_MAX_TOKENS) : DEFAULT_TOKENS };
}
