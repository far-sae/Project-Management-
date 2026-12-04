// @vitest-environment node
// The two edge functions that spend money (the AI chat and the meeting notes)
// charge the signed-in person's team. Their shared helper is run for real; the
// functions themselves run only in Deno, so they are read.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OUT_OF_CREDITS_MESSAGE as SERVER_MESSAGE } from '../../../api/_credits/shared/actions';
import { OUT_OF_CREDITS_MESSAGE, refundCredits, spendCredits } from '../../../supabase/functions/_shared/credits';
import { CHAT_MAX_TOKENS, chatLimits } from '../../../supabase/functions/_shared/aiChatLimits';

const read = (name: string): string => readFileSync(join(process.cwd(), 'supabase', 'functions', name, 'index.ts'), 'utf8');
const USER = '0c000000-0000-4000-8000-000000000001';

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => logged.mockRestore());

describe('credits in the edge functions: the shared helper', () => {
  const sbSaying = (answer: unknown) => {
    const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => (typeof answer === 'function' ? (answer as () => unknown)() : answer));
    return { sb: { rpc } as never, rpc };
  };

  it("charges the signed-in person's team, found by the person", async () => {
    const { sb, rpc } = sbSaying({ data: { ok: true }, error: null });
    expect(await spendCredits(sb, { userId: USER, action: 'ai_short', mode: 'charge', ref: 'chat:1' })).toBe(true);
    expect(rpc).toHaveBeenCalledWith('credits_spend', {
      p_org: null, p_workspace: null, p_user: USER, p_action: 'ai_short', p_units: 1, p_ref: 'chat:1', p_note: null, p_mode: 'charge',
    });
    await spendCredits(sb, { userId: USER, action: 'meeting_minute', units: 7, mode: 'settle', ref: 'notes:1' });
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_units: 7, p_mode: 'settle' });
  });

  it('says no only when the database clearly says the team cannot pay', async () => {
    expect(await spendCredits(sbSaying({ data: { ok: false }, error: null }).sb, { userId: USER, action: 'ai_short', mode: 'charge', ref: 'x' })).toBe(false);
    for (const broken of [
      { data: null, error: { code: 'PGRST202' } },
      { data: null, error: null },
      () => { throw new Error('fetch failed'); },
    ]) {
      expect(await spendCredits(sbSaying(broken).sb, { userId: USER, action: 'ai_short', mode: 'charge', ref: 'x' })).toBe(true);
    }
    // No database client, nobody signed in, nothing to charge: the action goes ahead.
    expect(await spendCredits(null, { userId: USER, action: 'ai_short', mode: 'charge', ref: 'x' })).toBe(true);
    expect(await spendCredits(sbSaying({ data: { ok: false }, error: null }).sb, { userId: null, action: 'ai_short', mode: 'charge', ref: 'x' })).toBe(true);
    expect(await spendCredits(sbSaying({ data: { ok: false }, error: null }).sb, { userId: USER, action: 'meeting_minute', units: 0, mode: 'settle', ref: 'x' })).toBe(true);
  });

  it('gives back by the reference, and never throws', async () => {
    const { sb, rpc } = sbSaying({ data: { ok: true }, error: null });
    await refundCredits(sb, 'chat:1');
    expect(rpc).toHaveBeenCalledWith('credits_refund', { p_ref: 'chat:1' });
    await expect(refundCredits(sbSaying(() => { throw new Error('down'); }).sb, 'chat:1')).resolves.toBeUndefined();
    await expect(refundCredits(null, 'chat:1')).resolves.toBeUndefined();
  });

  it('uses the same sentence as the rest of the server', () => {
    expect(OUT_OF_CREDITS_MESSAGE).toBe(SERVER_MESSAGE);
  });
});

describe('credits in the edge functions: the AI chat', () => {
  const src = read('ai-chat');

  it('answers with the one model and the size the price was set for, whatever the browser asks', () => {
    // What the page sends today goes through as it is.
    expect(chatLimits({ model: 'gpt-4o-mini', temperature: 0.4, max_tokens: 1400 })).toEqual({ model: 'gpt-4o-mini', temperature: 0.4, max_tokens: 1400 });
    expect(chatLimits({})).toEqual({ model: 'gpt-4o-mini', temperature: 0.7, max_tokens: 500 });
    // A dearer model, or a very long answer, is not to be had for the price of short writing.
    expect(chatLimits({ model: 'gpt-5-pro', max_tokens: 16384 })).toEqual({ model: 'gpt-4o-mini', temperature: 0.7, max_tokens: CHAT_MAX_TOKENS });
    expect(CHAT_MAX_TOKENS).toBe(3000);
    expect(chatLimits({ model: 42, temperature: 'hot', max_tokens: -5 })).toEqual({ model: 'gpt-4o-mini', temperature: 0.7, max_tokens: 500 });
    expect(chatLimits({ temperature: 9, max_tokens: 2.9 })).toEqual({ model: 'gpt-4o-mini', temperature: 2, max_tokens: 2 });
    expect(src).toContain('chatLimits(');
    expect(src).not.toContain('16_384');
  });

  it('charges short AI writing before the model is asked, and gives it back when the model fails', () => {
    expect(src).toContain('from "../_shared/credits.ts"');
    const charge = src.indexOf('spendCredits(');
    const model = src.indexOf('client.chat.completions.create(');
    expect(charge).toBeGreaterThan(0);
    expect(charge).toBeLessThan(model);
    expect(src.slice(charge, charge + 200)).toMatch(/action: "ai_short"/);
    expect(src.slice(charge, charge + 200)).toMatch(/mode: "charge"/);
    expect(src.slice(model)).toContain('refundCredits(');
  });

  it('answers a team out of credits with the sentence, in a body the page reads', () => {
    // The Functions client hides the body of an answer that is not 2xx, so the sentence travels in a 200.
    expect(src).toMatch(/json\(\{ error: OUT_OF_CREDITS_MESSAGE, code: "OUT_OF_CREDITS" \}, 200\)/);
  });
});

describe('credits in the edge functions: the meeting notes', () => {
  const src = read('transcribe-audio');

  it('looks whether a minute can be paid before the recording is sent, and settles the started minutes afterwards', () => {
    expect(src).toContain('from "../_shared/credits.ts"');
    expect(src).toContain('"verbose_json"');
    const check = src.indexOf('mode: "check"');
    const upload = src.indexOf('https://api.openai.com/v1/audio/transcriptions');
    const settle = src.indexOf('mode: "settle"');
    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(upload);
    expect(settle).toBeGreaterThan(upload);
    expect(src).toMatch(/action: "meeting_minute"/);
    expect(src).toMatch(/Math\.ceil\(duration \/ 60\)/);
    expect(src).toMatch(/json\(\{ error: OUT_OF_CREDITS_MESSAGE, code: "OUT_OF_CREDITS" \}\)/);
  });

  it('still answers with the text alone', () => {
    expect(src).toMatch(/return json\(\{ text: /);
  });
});
