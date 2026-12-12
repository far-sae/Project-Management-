// A reel or a picture asked for on the AI page: the plan the person sees, what
// happens after "Yes, do it" (the AI Studio writes the post, then makes the
// video), how its progress is kept with the chat message, and what is handed
// to the New post window. The AI, the maker and the credits are stand-ins.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyItems, type AiServices } from '@/lib/aiChat/apply';
import {
  againWork, composerStartOf, lookedAt, lookLost, liveMedia, mediaCostWords, mediaInterrupted, mediaRunning, mediaSteps, mediaWorkOf, mediaWorksOf, startMedia,
  type MediaDeps, type MediaWork,
} from '@/lib/aiChat/media';
import { resolvePlan } from '@/lib/aiChat/plan';
import type { PlanItem } from '@/lib/aiChat/types';
import { handComposerStart, takeComposerStart } from '@/lib/socialStudio';
import type { CreditsOverview } from '@/services/credits';
import { MEDIA_CLOSED_MESSAGE, type RawAction } from '../../../api/_automation/shared/aiChat';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { MEDIA_PAUSED_SENTENCE } from '../../../api/_social/shared/autopilot';
import { STUDIO_PROMPT_MAX } from '../../../api/_social/shared/studio';
import { SAM, teamCtx, WS } from './fixtures';

const RIGHTS = { viewer: false, canDelete: true, owner: true, seesTeamTime: true, canPostSocial: true, canMakeMedia: true };
const ctx = (over: Parameters<typeof teamCtx>[0] = {}) => teamCtx({ rights: RIGHTS, ...over });
const reel: RawAction = { type: 'make_media', media: 'video', seconds: 8, speaks: false, about: 'December whitening offer at Harbour Dental', caption: 'A brighter smile for Christmas.' };
const WRITTEN = {
  title: 'Whiter teeth for December', text: 'Our whitening offer is back. Book before Christmas.', tags: ['teeth whitening'], hashtags: ['smile', 'whitening'],
  x: { text: 'Whitening is 20% off in December.' }, imagePrompt: 'A bright smile in a clean dental room', videoPrompt: 'A slow push-in on a smiling patient, soft light',
  trendsUsed: true, trendsAt: '2026-12-09T08:00:00Z',
};
const COSTS = { social_ai: 2, social_picture: 15, social_video_second: 25 };
const wallet = (over: Partial<CreditsOverview> = {}): CreditsOverview => ({
  plan: 500, topup: 0, balance: 500, planGrant: 2000, periodEnd: null, tier: 'team', unlimited: false, enforced: true, costs: COSTS, ...over,
});
const planned = (raw: RawAction = reel, c = ctx()): Extract<PlanItem, { kind: 'make_media' }> => resolvePlan('social', [raw], c).items[0] as Extract<PlanItem, { kind: 'make_media' }>;
const refused = (status: number, message: string, paused = false) => Object.assign(new Error(message), { status, paused });

describe('the plan for a reel', () => {
  it('says what will be made, for which workspace, and that nothing is posted', () => {
    const plan = resolvePlan('social', [reel], ctx());
    expect(plan.notes).toEqual([]);
    expect(plan.items[0]).toMatchObject({ kind: 'make_media', agent: 'social', danger: false, workspaceId: WS, media: 'video', seconds: 8, voice: false, about: 'December whitening offer at Harbour Dental', caption: 'A brighter smile for Christmas.' });
    expect(plan.items[0].head).toBe('Make a reel: 8 seconds, made with AI');
    expect(plan.items[0].details).toEqual([
      'About: “December whitening offer at Harbour Dental”',
      'Caption idea: “A brighter smile for Christmas.”',
      'For the workspace “Studio”. It takes about 2–4 minutes.',
      'Nothing is posted. When it is ready you open it in New post and post it yourself.',
    ]);
  });

  it('a longer reel, a voice, and a picture', () => {
    expect(planned({ ...reel, seconds: 30 } as RawAction).head).toBe('Make a reel: 30 seconds, made with AI');
    expect(planned({ ...reel, speaks: true } as RawAction)).toMatchObject({ voice: true, head: 'Make a reel: 8 seconds, a voice speaks a line, made with AI' });
    // A voice only up to eight seconds, and only a length from the list, whatever was written.
    expect(planned({ ...reel, seconds: 17, speaks: true } as RawAction)).toMatchObject({ seconds: 15, voice: false });
    const picture = planned({ ...reel, media: 'image', seconds: 0 } as RawAction);
    expect(picture).toMatchObject({ media: 'image', seconds: 0, head: 'Make a picture, made with AI' });
    expect(picture.details[2]).toBe('For the workspace “Studio”. It takes about a minute.');
  });

  it('is left out, with the one sentence, for somebody without the Social agent and Social media', () => {
    const plan = resolvePlan('social', [reel], ctx({ rights: { ...RIGHTS, canMakeMedia: false } }));
    expect(plan.items).toEqual([]);
    expect(plan.notes).toEqual([MEDIA_CLOSED_MESSAGE]);
  });

  it('is left out without a workspace, without words, and beyond three in one plan', () => {
    expect(resolvePlan('social', [reel], ctx({ workspaceId: null, workspaces: [] })).notes).toEqual(['The reel was left out: it is made for a workspace, and there is none yet.']);
    expect(resolvePlan('social', [{ ...reel, about: ' ', caption: '' } as RawAction], ctx()).notes).toEqual(['A reel or picture was left out: it did not say what it is about.']);
    const many = resolvePlan('social', [reel, reel, reel, reel], ctx());
    expect(many.items).toHaveLength(3);
    expect(many.notes).toEqual(['At most 3 reels or pictures in one plan. The rest was left out.']);
  });

  it('is made by the AI page itself, never by the list of changes', async () => {
    const [result] = await applyItems([planned()], { userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', organizationId: 'org-north', hr: true }, {} as AiServices);
    expect(result.ok).toBe(false);
  });
});

describe('what it costs, from the team\'s own prices', () => {
  it('a video: the price of a second times its seconds, and the writing', () => {
    expect(mediaCostWords(wallet(), 'video', 8)).toBe('Uses about 202 credits: 200 for the video (8 seconds × 25 a second) and 2 for the writing.');
    expect(mediaCostWords(wallet(), 'video', 30)).toBe('Uses about 752 credits: 750 for the video (30 seconds × 25 a second) and 2 for the writing.');
    expect(mediaCostWords(wallet({ costs: { ...COSTS, social_video_second: 3 } }), 'video', 15)).toBe('Uses about 47 credits: 45 for the video (15 seconds × 3 a second) and 2 for the writing.');
  });

  it('a picture, and "Make it again" (no writing)', () => {
    expect(mediaCostWords(wallet(), 'image', 0)).toBe('Uses about 17 credits: 15 for the picture and 2 for the writing.');
    expect(mediaCostWords(wallet(), 'video', 8, false)).toBe('Uses about 200 credits (8 seconds × 25 a second).');
    expect(mediaCostWords(wallet(), 'image', 0, false)).toBe('Uses about 15 credits.');
  });

  it('says nothing while the prices are not known, or when the team has no limit', () => {
    expect(mediaCostWords(null, 'video', 8)).toBeNull();
    expect(mediaCostWords(wallet({ unlimited: true }), 'video', 8)).toBeNull();
    expect(mediaCostWords(wallet({ costs: {} }), 'video', 8)).toBeNull();
  });
});

describe('after "Yes, do it"', () => {
  let deps: { write: ReturnType<typeof vi.fn>; media: ReturnType<typeof vi.fn> };
  let told: MediaWork[];
  const tell = (w: MediaWork) => { told.push(w); };
  beforeEach(() => {
    deps = { write: vi.fn(async () => WRITTEN), media: vi.fn(async () => ({ jobId: 'job-1' })) };
    told = [];
  });

  it('writes the post, then starts the video, and tells each step', async () => {
    const first = mediaWorkOf(planned());
    expect(first).toMatchObject({ stage: 'writing', workspaceId: WS, kind: 'video', seconds: 8, voice: false, jobId: null, url: null, written: null });
    const done = await startMedia(first, deps as unknown as MediaDeps, tell);
    expect(deps.write).toHaveBeenCalledWith({ workspaceId: WS, about: 'December whitening offer at Harbour Dental', mediaKind: 'video', freshTrends: false, seconds: 8 });
    expect(deps.media).toHaveBeenCalledWith({ workspaceId: WS, kind: 'video', prompt: WRITTEN.videoPrompt, seconds: 8, withVoice: false });
    expect(told.map((w) => w.stage)).toEqual(['starting', 'making']);
    expect(done).toMatchObject({ stage: 'making', jobId: 'job-1', status: 'waiting', prompt: WRITTEN.videoPrompt });
    // Only the post is kept, not the prompts or the trends.
    expect(done.written).toEqual({ title: WRITTEN.title, text: WRITTEN.text, tags: WRITTEN.tags, hashtags: WRITTEN.hashtags, x: WRITTEN.x });
    expect(done.rev).toBeGreaterThan(first.rev);
    // The newest state is there for a page that was opened again meanwhile.
    expect(liveMedia(first.runId)).toEqual(done);
    expect(mediaRunning(first.runId)).toBe(false);
  });

  it('a picture is asked for with the picture prompt, and a voice only when planned', async () => {
    await startMedia(mediaWorkOf(planned({ ...reel, media: 'image', seconds: 0 } as RawAction)), deps as unknown as MediaDeps, tell);
    expect(deps.write).toHaveBeenCalledWith({ workspaceId: WS, about: reel.about, mediaKind: 'image', freshTrends: false });
    expect(deps.media).toHaveBeenCalledWith({ workspaceId: WS, kind: 'image', prompt: WRITTEN.imagePrompt });
    await startMedia(mediaWorkOf(planned({ ...reel, speaks: true } as RawAction)), deps as unknown as MediaDeps, tell);
    expect(deps.media).toHaveBeenLastCalledWith(expect.objectContaining({ withVoice: true }));
  });

  it('a prompt longer than the Studio takes is cut, never refused', async () => {
    deps.write.mockResolvedValueOnce({ ...WRITTEN, videoPrompt: 'v'.repeat(1400) });
    await startMedia(mediaWorkOf(planned()), deps as unknown as MediaDeps, tell);
    expect((deps.media.mock.calls[0][0] as { prompt: string }).prompt.length).toBe(STUDIO_PROMPT_MAX.shortVideo);
    deps.write.mockResolvedValueOnce({ ...WRITTEN, videoPrompt: 'v'.repeat(4000) });
    await startMedia(mediaWorkOf(planned({ ...reel, seconds: 30 } as RawAction)), deps as unknown as MediaDeps, tell);
    expect((deps.media.mock.calls[1][0] as { prompt: string }).prompt.length).toBe(STUDIO_PROMPT_MAX.longVideo);
  });

  it('out of credits, not allowed, the maker paused, anything else: one plain sentence each', async () => {
    deps.write.mockRejectedValueOnce(refused(402, 'Your team is out of credits.'));
    expect(await startMedia(mediaWorkOf(planned()), deps as unknown as MediaDeps, tell)).toMatchObject({ stage: 'failed', problem: OUT_OF_CREDITS_MESSAGE, paused: false, jobId: null });
    expect(deps.media).not.toHaveBeenCalled();

    deps.media.mockRejectedValueOnce(refused(403, 'You cannot make posts for this workspace.'));
    expect(await startMedia(mediaWorkOf(planned()), deps as unknown as MediaDeps, tell)).toMatchObject({ stage: 'failed', problem: MEDIA_CLOSED_MESSAGE });

    deps.media.mockRejectedValueOnce(refused(503, MEDIA_PAUSED_SENTENCE, true));
    const paused = await startMedia(mediaWorkOf(planned()), deps as unknown as MediaDeps, tell);
    expect(paused).toMatchObject({ stage: 'failed', paused: true, problem: MEDIA_PAUSED_SENTENCE });
    // The post was written: it is kept, so the person can still use it.
    expect(paused.written?.title).toBe(WRITTEN.title);

    deps.media.mockRejectedValueOnce(new Error('TypeError: fetch failed at node:internal/deps/undici'));
    const broke = await startMedia(mediaWorkOf(planned()), deps as unknown as MediaDeps, tell);
    expect(broke.stage).toBe('failed');
    expect(broke.problem).not.toMatch(/undici|TypeError/);
  });

  it('"Make it again" keeps the post and asks only for the video again', async () => {
    const made = lookedAt(await startMedia(mediaWorkOf(planned()), deps as unknown as MediaDeps, tell), { jobId: 'job-1', status: 'done', kind: 'video', seconds: 8, url: 'https://files.example/reel.mp4' });
    const next = againWork(made);
    expect(next).toMatchObject({ stage: 'starting', jobId: null, url: null, status: null, problem: null, paused: false, written: made.written, prompt: made.prompt });
    expect(next.runId).not.toBe(made.runId);
    deps.media.mockResolvedValueOnce({ jobId: 'job-2' });
    const again = await startMedia(next, deps as unknown as MediaDeps, tell);
    expect(deps.write).toHaveBeenCalledTimes(1);
    expect(again).toMatchObject({ stage: 'making', jobId: 'job-2' });
    // When the writing never worked, it is written again.
    expect(againWork({ ...made, written: null, prompt: '' }).stage).toBe('writing');
  });
});

describe('how it is going', () => {
  const making: MediaWork = { ...mediaWorkOf(planned()), stage: 'making', jobId: 'job-1', status: 'waiting', prompt: 'p', written: { title: 'T', text: 'Caption.', tags: ['t'], hashtags: ['smile'] } };

  it('the steps, as the maker moves on', () => {
    const steps = ['Writing the caption', 'In line', 'Making the video… about 2–4 minutes'];
    expect(mediaSteps(mediaWorkOf(planned()))).toEqual({ label: 'Making your reel', steps, at: 0 });
    expect(mediaSteps({ ...making, stage: 'starting', jobId: null, status: null })).toMatchObject({ at: 1 });
    expect(mediaSteps(making)).toMatchObject({ at: 1 });
    expect(mediaSteps({ ...making, status: 'running' })).toMatchObject({ at: 2 });
    expect(mediaSteps({ ...making, status: 'paused' })).toMatchObject({ at: 1, label: 'Waiting for the maker. It carries on by itself.' });
    expect(mediaSteps({ ...making, kind: 'image' })).toMatchObject({ label: 'Making your picture', steps: ['Writing the caption', 'In line', 'Making the picture… about a minute'] });
  });

  it('a look at the job: running, paused, done with its file, failed with its reason', () => {
    expect(lookedAt(making, { jobId: 'job-1', status: 'waiting', kind: 'video' })).toBe(making);
    const running = lookedAt(making, { jobId: 'job-1', status: 'running', kind: 'video' });
    expect(running).toMatchObject({ stage: 'making', status: 'running', rev: making.rev + 1 });
    expect(lookedAt(running, { jobId: 'job-1', status: 'paused', kind: 'video', reason: MEDIA_PAUSED_SENTENCE })).toMatchObject({ stage: 'making', status: 'paused', paused: true });
    const done = lookedAt(running, { jobId: 'job-1', status: 'done', kind: 'video', url: 'https://files.example/reel.mp4' });
    expect(done).toMatchObject({ stage: 'done', status: 'done', url: 'https://files.example/reel.mp4', problem: null, paused: false });
    expect(lookedAt(running, { jobId: 'job-1', status: 'done', kind: 'video' })).toMatchObject({ stage: 'failed', url: null });
    expect(lookedAt(running, { jobId: 'job-1', status: 'failed', kind: 'video', reason: 'The picture and video maker would not make this one. Change the words and try again.' }))
      .toMatchObject({ stage: 'failed', problem: 'The picture and video maker would not make this one. Change the words and try again.' });
    // A look for another job changes nothing.
    expect(lookedAt(making, { jobId: 'job-9', status: 'done', kind: 'video', url: 'https://files.example/x.mp4' })).toBe(making);
    expect(lookLost(making)).toMatchObject({ stage: 'failed' });
  });

  it('a start that was cut off (the page was reloaded before the maker answered) is known', () => {
    const fresh = mediaWorkOf(planned());
    // Nobody is working on it in this visit.
    expect(mediaInterrupted(fresh)).toBe(true);
    expect(mediaInterrupted(making)).toBe(false);
    expect(mediaInterrupted({ ...making, stage: 'done', url: 'https://files.example/reel.mp4' })).toBe(false);
  });

  it('while the start is running it is not "cut off"', async () => {
    let release: (v: typeof WRITTEN) => void = () => undefined;
    const write = vi.fn(() => new Promise<typeof WRITTEN>((r) => { release = r; }));
    const first = mediaWorkOf(planned());
    const going = startMedia(first, { write, media: vi.fn(async () => ({ jobId: 'job-1' })) } as unknown as MediaDeps, () => undefined);
    expect(mediaRunning(first.runId)).toBe(true);
    expect(mediaInterrupted(first)).toBe(false);
    release(WRITTEN);
    await going;
    expect(mediaRunning(first.runId)).toBe(false);
  });
});

describe('kept with the chat message', () => {
  const done: MediaWork = {
    ...mediaWorkOf(planned()), stage: 'done', jobId: 'job-1', status: 'done', url: 'https://files.example/media/reel-1.mp4', prompt: 'p',
    written: { title: 'Whiter teeth for December', text: 'Our whitening offer is back.', tags: ['teeth whitening'], hashtags: ['smile'], x: { text: 'Short.' } },
  };

  it('comes back from the saved message as it was, and anything else is dropped', () => {
    const saved = JSON.parse(JSON.stringify({ a1: done, a2: { stage: 'done', url: 42 }, a3: 'nonsense', a4: { ...done, url: 'javascript:alert(1)' } }));
    const back = mediaWorksOf(saved);
    expect(Object.keys(back)).toEqual(['a1']);
    expect(back.a1).toEqual(done);
    expect(mediaWorksOf(undefined)).toEqual({});
    expect(mediaWorksOf('x')).toEqual({});
  });

  it('opens in New post with the caption, the hashtags and the file', () => {
    expect(composerStartOf(done)).toEqual({
      written: { title: 'Whiter teeth for December', text: 'Our whitening offer is back.', tags: ['teeth whitening'], hashtags: ['smile'], x: { text: 'Short.' } },
      media: { url: 'https://files.example/media/reel-1.mp4', kind: 'video', mime: 'video/mp4', bytes: 0, name: 'reel-1.mp4' },
    });
    // Without the file (the maker is paused) the written post still opens.
    expect(composerStartOf({ ...done, stage: 'failed', url: null })).toMatchObject({ media: null });
    expect(composerStartOf({ ...done, written: null })).toBeNull();
  });

  it('is handed to the Social media page once, for its own workspace only', () => {
    const start = composerStartOf(done)!;
    handComposerStart(WS, start);
    expect(takeComposerStart('ws-other')).toBeNull();
    expect(takeComposerStart(WS)).toEqual(start);
    expect(takeComposerStart(WS)).toBeNull();
  });
});
