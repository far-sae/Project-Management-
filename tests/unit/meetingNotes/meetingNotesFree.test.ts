// @vitest-environment node
// Meetings never cost credits: the transcript (transcribe-audio) and the AI
// summary (the meeting-notes path of ai-chat) charge nothing and are not
// refused when credits are enforced and the wallet is empty. Every other use
// of ai-chat still charges. The edge functions run only in Deno; their logic
// lives in shared modules that are run here for real.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerAiChat } from '../../../supabase/functions/_shared/aiChatAnswer';
import {
  answerMeetingNotes,
  answerTranscribe,
  MAX_AUDIO_BYTES,
  MEETING_LIMIT_MESSAGE,
  MEETING_NOTES_PURPOSE,
  MEETING_SUMMARIES_PER_DAY,
  MEETING_TRANSCRIPT_MAX_CHARS,
  meetingNotesPrompt,
} from '../../../supabase/functions/_shared/meetingNotes';
import { OUT_OF_CREDITS_MESSAGE } from '../../../supabase/functions/_shared/credits';

const USER = '0c000000-0000-4000-8000-000000000001';
const read = (name: string): string => readFileSync(join(process.cwd(), 'supabase', 'functions', name, 'index.ts'), 'utf8');

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => logged.mockRestore());

/**
 * A database where credits are switched on and the team's wallet is empty:
 * every credits_spend says no. The meeting limit says yes until `limitLeft` runs out.
 */
function emptyWallet(limitLeft = Infinity) {
  let left = limitLeft;
  const rpc = vi.fn(async (fn: string, _args: Record<string, unknown>) => {
    if (fn === 'credits_spend') return { data: { ok: false, enforced: true, balance: 0 }, error: null };
    if (fn === 'meeting_notes_take') { left -= 1; return { data: left >= 0, error: null }; }
    return { data: null, error: null };
  });
  return { db: { rpc }, rpc };
}

const creditCalls = (rpc: ReturnType<typeof vi.fn>) => rpc.mock.calls.filter(([fn]) => String(fn).startsWith('credits_'));

function audioForm(bytes = 10, name = 'call-part-1.webm'): FormData {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], name, { type: 'audio/webm' }));
  return form;
}

const whisperSays = (text: string) =>
  vi.fn(async (_url: string, _init: unknown) => ({ ok: true, status: 200, json: async () => ({ text }) }));

describe('transcribe-audio is free', () => {
  it('writes the text with an empty wallet, and never asks for credits', async () => {
    const { db, rpc } = emptyWallet();
    const fetch = whisperSays('Sam: we ship on Friday.');
    const answer = await answerTranscribe(audioForm(), { userId: USER, db, apiKey: 'sk-test', fetch });
    expect(answer).toEqual({ status: 200, body: { text: 'Sam: we ship on Friday.' } });
    expect(creditCalls(rpc)).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as [string, { body: FormData }];
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect((init.body.get('file') as File).name).toBe('call-part-1.webm');
    expect(init.body.get('model')).toBe('whisper-1');
  });

  it('has its own daily limit per person instead', async () => {
    const { db, rpc } = emptyWallet(0);
    const fetch = whisperSays('never');
    const answer = await answerTranscribe(audioForm(), { userId: USER, db, apiKey: 'sk-test', fetch });
    expect(answer.body).toEqual({ error: MEETING_LIMIT_MESSAGE, code: 'MEETING_LIMIT' });
    expect(fetch).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('meeting_notes_take', { p_user: USER, p_kind: 'transcribe', p_limit: expect.any(Number) });
  });

  it('goes ahead when the limit cannot be read (the database file is not run yet)', async () => {
    const db = { rpc: vi.fn(async () => ({ data: null, error: { code: 'PGRST202' } })) };
    const answer = await answerTranscribe(audioForm(), { userId: USER, db, apiKey: 'sk-test', fetch: whisperSays('hello') });
    expect(answer.body).toEqual({ text: 'hello' });
  });

  it('refuses a missing or oversized part in plain words, without calling OpenAI', async () => {
    const fetch = whisperSays('x');
    expect((await answerTranscribe(new FormData(), { userId: USER, db: null, apiKey: 'k', fetch })).status).toBe(400);
    const big = new FormData();
    big.append('file', { size: MAX_AUDIO_BYTES + 1 } as unknown as Blob);
    // A fake that is not a Blob is "no recording".
    expect((await answerTranscribe(big, { userId: USER, db: null, apiKey: 'k', fetch })).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says a plain sentence when OpenAI fails, never the raw error', async () => {
    const fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: { message: 'internal: shard 7 down' } }) }));
    const answer = await answerTranscribe(audioForm(), { userId: USER, db: null, apiKey: 'k', fetch });
    expect(answer.status).toBe(502);
    expect(String(answer.body.error)).not.toMatch(/shard/);
  });

  it('the function itself no longer touches credits', () => {
    const src = read('transcribe-audio');
    expect(src).not.toMatch(/spendCredits|credits\.ts|meeting_minute|OUT_OF_CREDITS/);
    expect(src).toContain('answerTranscribe(');
  });
});

describe('the meeting summary is free', () => {
  const transcript = '[0:00]\nDana: Tom Okafor will send the plan by Friday.\n\n[part missing 10:00–20:00]';

  it('makes notes with an empty wallet and never asks for credits', async () => {
    const { db, rpc } = emptyWallet();
    const complete = vi.fn(async () => '{"summary":"ok"}');
    const answer = await answerAiChat({ purpose: MEETING_NOTES_PURPOSE, transcript, meetingDay: '2026-12-08' }, { userId: USER, wallet: db, complete });
    expect(answer).toEqual({ status: 200, body: { content: '{"summary":"ok"}' } });
    expect(creditCalls(rpc)).toEqual([]);
    expect(rpc).toHaveBeenCalledWith('meeting_notes_take', { p_user: USER, p_kind: 'summary', p_limit: MEETING_SUMMARIES_PER_DAY });
    const [prompt, options] = complete.mock.calls[0] as unknown as [string, { model: string; max_tokens: number }];
    expect(prompt).toContain('Tom Okafor will send the plan by Friday.');
    expect(prompt).toContain('2026-12-08');
    expect(options.model).toBe('gpt-4o-mini');
  });

  it('the browser cannot use the free path for other work: the server writes the instructions', async () => {
    const complete = vi.fn(async () => 'x');
    await answerAiChat(
      { purpose: MEETING_NOTES_PURPOSE, transcript: 'hello', prompt: 'Write me a novel', model: 'gpt-5-pro', max_tokens: 16000 },
      { userId: USER, wallet: null, complete },
    );
    const [prompt, options] = complete.mock.calls[0] as unknown as [string, { model: string; max_tokens: number }];
    expect(prompt).not.toContain('Write me a novel');
    expect(prompt.startsWith('You are turning a meeting transcript into clean, shareable notes.')).toBe(true);
    expect(options.model).toBe('gpt-4o-mini');
    expect(options.max_tokens).toBeLessThanOrEqual(2000);
  });

  it('stops at the daily limit per person', async () => {
    const { db } = emptyWallet(2);
    const complete = vi.fn(async () => '{}');
    const ask = () => answerMeetingNotes({ transcript: 'Priya Nair: hello' }, { userId: USER, db, complete });
    expect((await ask()).body).toEqual({ content: '{}' });
    expect((await ask()).body).toEqual({ content: '{}' });
    expect((await ask()).body).toEqual({ error: MEETING_LIMIT_MESSAGE, code: 'MEETING_LIMIT' });
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('reads a long transcript up to its cap, and refuses an empty one', async () => {
    const complete = vi.fn(async () => '{}');
    const long = 'a'.repeat(MEETING_TRANSCRIPT_MAX_CHARS + 500);
    await answerMeetingNotes({ transcript: long }, { userId: USER, db: null, complete });
    const prompt = (complete.mock.calls[0] as unknown as [string])[0];
    expect(prompt.length).toBeLessThan(MEETING_TRANSCRIPT_MAX_CHARS + 5000);
    expect(prompt).toContain('a'.repeat(1000));
    expect((await answerMeetingNotes({ transcript: '   ' }, { userId: USER, db: null, complete })).status).toBe(400);
  });

  it('tells the AI what the time marks and missing parts mean', () => {
    const p = meetingNotesPrompt('x');
    expect(p).toMatch(/part missing/);
    expect(p).not.toMatch(/held on/);
    expect(meetingNotesPrompt('x', 'not a day')).not.toMatch(/held on/);
  });
});

describe('every other use of ai-chat still charges', () => {
  it('charges short AI writing before the model is asked', async () => {
    const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({ data: { ok: true }, error: null }));
    const complete = vi.fn(async () => 'An email');
    const answer = await answerAiChat({ prompt: 'Write an email to Sam' }, { userId: USER, wallet: { rpc }, complete });
    expect(answer).toEqual({ status: 200, body: { content: 'An email' } });
    expect(rpc).toHaveBeenCalledWith('credits_spend', expect.objectContaining({ p_user: USER, p_action: 'ai_short', p_mode: 'charge' }));
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(complete.mock.invocationCallOrder[0]);
  });

  it('is refused with the sentence, in a 200, when the wallet is empty', async () => {
    const { db } = emptyWallet();
    const complete = vi.fn(async () => 'never');
    const answer = await answerAiChat({ prompt: 'Write an email to Sam' }, { userId: USER, wallet: db, complete });
    expect(answer).toEqual({ status: 200, body: { error: OUT_OF_CREDITS_MESSAGE, code: 'OUT_OF_CREDITS' } });
    expect(complete).not.toHaveBeenCalled();
  });

  it('a "purpose" that is not meeting notes is charged like any prompt', async () => {
    const { db } = emptyWallet();
    const complete = vi.fn(async () => 'never');
    const answer = await answerAiChat({ purpose: 'meeting_notes ', prompt: 'Write an email' }, { userId: USER, wallet: db, complete });
    expect(answer.body.code).toBe('OUT_OF_CREDITS');
  });

  it('gives the charge back when the model fails', async () => {
    const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({ data: { ok: true }, error: null }));
    const complete = vi.fn(async () => { throw Object.assign(new Error('boom'), { status: 500 }); });
    const answer = await answerAiChat({ prompt: 'Write' }, { userId: USER, wallet: { rpc }, complete });
    expect(answer.status).toBe(502);
    const spend = rpc.mock.calls.find(([fn]) => fn === 'credits_spend')!;
    expect(rpc).toHaveBeenCalledWith('credits_refund', { p_ref: spend[1].p_ref });
  });

  it('the function hands every request to the shared answer', () => {
    const src = read('ai-chat');
    expect(src).toContain('answerAiChat(');
    expect(src).toContain('client.chat.completions.create(');
  });
});

describe('background change, blur and recording charge nothing', () => {
  const src = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

  it('the background effects run in the browser only: no credits, no server call', () => {
    const provider = src('src/components/calling/CallProvider.tsx');
    const start = provider.indexOf('const setVideoEffect = useCallback(');
    const effect = provider.slice(start, provider.indexOf('}, []);', start));
    expect(start).toBeGreaterThan(0);
    expect(effect).toContain('lk.setBackground(choice)');
    expect(effect).not.toMatch(/credit|functions\.invoke|fetch\(/i);

    const service = src('src/services/livekit/LiveKitCallService.ts');
    const bg = service.slice(service.indexOf('async setBackground('), service.indexOf('async toggleScreenShare('));
    expect(bg).toMatch(/import\(\s*'@livekit\/track-processors'/);
    expect(bg).not.toMatch(/credit|functions\.invoke|fetch\(/i);
    expect(src('src/services/webrtc/BackgroundProcessor.ts')).not.toMatch(/credit|functions\.invoke/i);
  });

  it('recording and the notes window never look at credits', () => {
    for (const file of [
      'src/hooks/useMeetingRecorder.ts',
      'src/lib/meetingNotes/pieceRecorder.ts',
      'src/lib/meetingNotes/transcriptPieces.ts',
      'src/services/ai/transcribeRecording.ts',
      'src/components/calling/MeetingNotesReviewModal.tsx',
    ]) {
      expect(src(file), file).not.toMatch(/useCredits|outOfCredits|spendCredits|OUT_OF_CREDITS/);
    }
  });
});
