// The browser's calls for the AI Studio: what is sent, with the sign-in, and
// how an answer that is not a yes becomes one plain sentence.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ token: 'tok_123' as string | null, changed: 0 }));

vi.mock('@/services/supabase/config', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: h.token ? { access_token: h.token } : null } }) } },
}));
vi.mock('@/services/creditsSignal', () => ({ creditsChanged: () => { h.changed += 1; } }));

import { STUDIO_FAILED_MESSAGE, StudioError, studioJob, studioMedia, studioWrite } from '@/services/social/studio';

const WS = '11111111-1111-4111-8111-111111111111';
let calls: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
let reply: { status: number; json: unknown } = { status: 200, json: {} };

beforeEach(() => {
  h.token = 'tok_123';
  h.changed = 0;
  calls = [];
  reply = { status: 200, json: {} };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    return new Response(JSON.stringify(reply.json), { status: reply.status });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('the AI Studio from the browser', () => {
  it('writes a post with the sign-in, and says the credits changed', async () => {
    reply = { status: 200, json: { title: 'Whiter teeth for winter', text: 'Book now.', tags: [], hashtags: ['HarbourDental'], imagePrompt: 'A bright room', videoPrompt: 'Scene 1', trendsUsed: true, trendsAt: '2026-12-10T10:00:00.000Z' } };
    const written = await studioWrite({ workspaceId: WS, about: 'Whitening offer', platforms: ['instagram'], freshTrends: true, seconds: 15 });
    expect(written).toMatchObject({ title: 'Whiter teeth for winter', imagePrompt: 'A bright room', trendsUsed: true });
    expect(calls[0]).toMatchObject({ url: '/api/social/autopilot/studio-write', method: 'POST', body: { workspaceId: WS, about: 'Whitening offer', freshTrends: true, seconds: 15 } });
    expect(calls[0].headers.Authorization).toBe('Bearer tok_123');
    expect(h.changed).toBe(1);
  });

  it('asks for a video and gives back its job id', async () => {
    reply = { status: 200, json: { jobId: 'job-1' } };
    expect(await studioMedia({ workspaceId: WS, kind: 'video', prompt: 'A beach at dawn', seconds: 30 })).toEqual({ jobId: 'job-1' });
    expect(calls[0]).toMatchObject({ url: '/api/social/autopilot/studio-media', method: 'POST', body: { kind: 'video', seconds: 30 } });
  });

  it('follows a job with the ids in the address', async () => {
    reply = { status: 200, json: { jobId: 'job-1', status: 'done', kind: 'video', seconds: 30, url: 'https://files.example/v.mp4' } };
    expect(await studioJob(WS, 'job-1')).toEqual({ jobId: 'job-1', status: 'done', kind: 'video', seconds: 30, url: 'https://files.example/v.mp4' });
    expect(calls[0]).toMatchObject({ url: `/api/social/autopilot/studio-job?workspaceId=${WS}&jobId=job-1`, method: 'GET' });
    expect(h.changed).toBe(0);
  });

  it('turns a refusal into one plain sentence, and knows the paused maker and an empty wallet', async () => {
    reply = { status: 503, json: { error: 'Making pictures and videos is paused for now. You can still make a simple video from your own picture.', paused: true } };
    const paused = await studioMedia({ workspaceId: WS, kind: 'image', prompt: 'A cup' }).catch((e: unknown) => e);
    expect(paused).toBeInstanceOf(StudioError);
    expect(paused).toMatchObject({ status: 503, paused: true, message: 'Making pictures and videos is paused for now. You can still make a simple video from your own picture.' });
    reply = { status: 402, json: { error: 'Your team is out of credits.' } };
    expect(await studioWrite({ workspaceId: WS, about: 'x' }).catch((e: unknown) => e)).toMatchObject({ status: 402, paused: false });
    reply = { status: 500, json: 'not json at all' };
    expect(await studioJob(WS, 'job-1').catch((e: unknown) => e)).toMatchObject({ message: STUDIO_FAILED_MESSAGE, status: 500 });
  });

  it('asks nothing without a sign-in', async () => {
    h.token = null;
    expect(await studioJob(WS, 'job-1').catch((e: unknown) => e)).toMatchObject({ message: 'Please sign in again.', status: 401 });
    expect(calls).toEqual([]);
  });
});
