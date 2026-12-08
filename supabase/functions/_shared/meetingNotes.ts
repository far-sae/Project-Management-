// Meeting notes: the transcript of a recorded call and the AI summary of it.
//
// Meetings never cost credits. Recording, the transcript, the summary and the
// action items are free for every team, also when the team has no credits
// left. To stop anybody using this free door for other work, two things hold:
//
//   - the server writes the AI's instructions itself. The browser sends only
//     the transcript, so the free path can only ever make meeting notes;
//   - each person has a number of summaries and transcript parts a day
//     (meeting_notes_take, migration 259).
//
// The limit never stands in the way when it cannot be read (the database does
// not have it yet, or cannot be reached): the notes go ahead and one line is
// logged, the same as credits.

type Rpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }> };

/** What the browser sends to ai-chat to ask for meeting notes (and nothing else). */
export const MEETING_NOTES_PURPOSE = "meeting_notes";

/** Summaries one person may ask for in a day. */
export const MEETING_SUMMARIES_PER_DAY = 30;

/** Transcript parts (about 10 minutes each) one person may send in a day: about 25 hours of meetings. */
export const MEETING_PARTS_PER_DAY = 150;

/** The longest transcript the summary reads: about three hours of talk. */
export const MEETING_TRANSCRIPT_MAX_CHARS = 300_000;

export const MEETING_NOTES_MODEL = "gpt-4o-mini";
export const MEETING_NOTES_MAX_TOKENS = 1800;

/** OpenAI's limit for one file. One part of a recording is far smaller. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

/** What a person reads when they made very many meeting notes today. */
export const MEETING_LIMIT_MESSAGE = "You have made a lot of meeting notes today. Please try again tomorrow.";

export type MeetingAllowance = "summary" | "transcribe";

/** True when this person may make one more summary (or send one more transcript part) today. */
export async function takeMeetingAllowance(db: Rpc | null, userId: string | null, kind: MeetingAllowance, limit: number): Promise<boolean> {
  if (!db || !userId) return true;
  try {
    const { data, error } = await db.rpc("meeting_notes_take", { p_user: userId, p_kind: kind, p_limit: limit });
    if (error) {
      console.error("[meeting notes] limit", error.code ?? "unreachable");
      return true;
    }
    return data !== false;
  } catch {
    console.error("[meeting notes] limit", "unreachable");
    return true;
  }
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The instructions for the AI. Written here, never by the browser. */
export function meetingNotesPrompt(transcript: string, meetingDay?: string | null): string {
  const day = typeof meetingDay === "string" && ISO_DAY.test(meetingDay) ? meetingDay : null;
  return `
You are turning a meeting transcript into clean, shareable notes.
Use ONLY the transcript. Do not invent people, tasks or dates.${day ? `\nThe meeting was held on ${day}. Use it to work out dates such as "Friday" or "next week".` : ""}

Return STRICT JSON with this exact shape:
{
  "summary": "<3-6 short sentences: what the meeting was about and what came out of it>",
  "decisions": ["<key point or decision>", "..."],
  "actionItems": [
    { "title": "<what to do, imperative, <=80 chars>", "owner": "<who, a name from the transcript, or omit>", "dueDate": "<YYYY-MM-DD when a date can be worked out, else the words used such as 'next week', else null>" }
  ],
  "openQuestions": ["<question or point not settled>", "..."]
}

Rules:
- Write in plain, short English.
- Skip filler ("um", "you know") and repeated phrases.
- Lines such as "[12:30]" are times in the recording. Lines such as "[part missing 20:00–30:00]" mean that part could not be heard: do not guess what was said there.
- Action items must be clearly actionable. Do not promote casual mentions.
- Owners only if a specific person was named.
- 0-15 action items, 0-10 key points or decisions, 0-8 open questions. Quality over quantity.

Transcript:
${transcript}
`.trim();
}

export type Answer = { status: number; body: Record<string, unknown> };

export type CompleteFn = (prompt: string, options: { model: string; temperature: number; max_tokens: number }) => Promise<string>;

/**
 * The meeting-notes path of ai-chat. It charges no credits and is never
 * refused for lack of credits; only the daily limit can say no.
 */
export async function answerMeetingNotes(
  body: { transcript?: unknown; meetingDay?: unknown },
  deps: { userId: string | null; db: Rpc | null; complete: CompleteFn },
): Promise<Answer> {
  const raw = typeof body.transcript === "string" ? body.transcript.replace(/\r\n/g, "\n").trim() : "";
  if (!raw) return { status: 400, body: { error: "There is no transcript to make notes from." } };
  if (!(await takeMeetingAllowance(deps.db, deps.userId, "summary", MEETING_SUMMARIES_PER_DAY))) {
    // In a 200: the Functions client hides the body of an answer that is not 2xx.
    return { status: 200, body: { error: MEETING_LIMIT_MESSAGE, code: "MEETING_LIMIT" } };
  }
  const transcript = raw.slice(0, MEETING_TRANSCRIPT_MAX_CHARS);
  const content = await deps.complete(
    meetingNotesPrompt(transcript, typeof body.meetingDay === "string" ? body.meetingDay : null),
    { model: MEETING_NOTES_MODEL, temperature: 0.3, max_tokens: MEETING_NOTES_MAX_TOKENS },
  );
  return { status: 200, body: { content } };
}

export type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: FormData }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

/**
 * transcribe-audio: one part of a recorded meeting to text. Free: it charges
 * no credits and is never refused for lack of credits.
 */
export async function answerTranscribe(
  form: FormData,
  deps: { userId: string | null; db: Rpc | null; apiKey: string; fetch: FetchFn },
): Promise<Answer> {
  const file = form.get("file");
  if (!(file instanceof Blob) || file.size === 0) {
    return { status: 400, body: { error: "There is no recording to write down." } };
  }
  if (file.size > MAX_AUDIO_BYTES) {
    return { status: 413, body: { error: "This part of the recording is too big to write down." } };
  }
  if (!(await takeMeetingAllowance(deps.db, deps.userId, "transcribe", MEETING_PARTS_PER_DAY))) {
    return { status: 200, body: { error: MEETING_LIMIT_MESSAGE, code: "MEETING_LIMIT" } };
  }

  const name = file instanceof File && file.name ? file.name : "call.webm";
  const upstream = new FormData();
  upstream.append("file", file, name);
  upstream.append("model", "whisper-1");
  upstream.append("response_format", "json");

  try {
    const res = await deps.fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${deps.apiKey}` },
      body: upstream,
    });
    const answer = (await res.json().catch(() => ({}))) as { text?: unknown; error?: { message?: unknown } };
    if (!res.ok) {
      console.error("transcribe-audio upstream error:", res.status, answer?.error?.message ?? "");
      return { status: 502, body: { error: "The transcript could not be written. Please try again." } };
    }
    return { status: 200, body: { text: typeof answer.text === "string" ? answer.text : "" } };
  } catch (err) {
    console.error("transcribe-audio error:", err);
    return { status: 502, body: { error: "The transcript could not be written. Please try again." } };
  }
}
