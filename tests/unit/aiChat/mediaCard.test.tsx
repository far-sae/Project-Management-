// One reel or picture in the chat: the steps while it is made, then the
// finished preview with its caption and two buttons. It asks the AI Studio how
// the job is doing every few seconds, also after the page was left and opened
// again. The maker and the credits are stand-ins.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { MediaWork } from '@/lib/aiChat/media';
import { setCanTopUp } from '@/lib/outOfCredits';
import type { CreditsOverview } from '@/services/credits';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { MEDIA_PAUSED_OWNER, MEDIA_PAUSED_SENTENCE } from '../../../api/_social/shared/autopilot';

const h = vi.hoisted(() => ({
  job: vi.fn(),
  internals: { visible: false },
  credits: null as CreditsOverview | null,
}));

vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: h.credits, drop: null, refresh: () => undefined }) }));
vi.mock('@/services/social/studio', async (original) => ({
  ...(await original<typeof import('@/services/social/studio')>()),
  studioJob: h.job,
}));

import { MediaCard, MediaCost } from '@/components/aiChat/MediaCard';
import { MEDIA_INTERRUPTED, MEDIA_LOOK_MS } from '@/lib/aiChat/media';

const WS = '11111111-1111-4111-8111-111111111111';
const WRITTEN = { title: 'Whiter teeth for December', text: 'Our whitening offer is back. Book before Christmas.', tags: ['teeth whitening'], hashtags: ['smile', 'whitening'] };
const work = (over: Partial<MediaWork> = {}): MediaWork => ({
  runId: 'run-1', rev: 2, workspaceId: WS, kind: 'video', seconds: 8, voice: false, about: 'December whitening offer', stage: 'making',
  written: WRITTEN, prompt: 'A slow push-in on a smiling patient', jobId: 'job-1', status: 'waiting', url: null, problem: null, paused: false, ...over,
});
const wallet = (over: Partial<CreditsOverview> = {}): CreditsOverview => ({
  plan: 500, topup: 0, balance: 500, planGrant: 2000, periodEnd: null, tier: 'team', unlimited: false, enforced: true,
  costs: { social_ai: 2, social_picture: 15, social_video_second: 25 }, ...over,
});

/** The card as the page holds it: what it is told becomes what it shows. */
const calls = { change: vi.fn(), again: vi.fn(), open: vi.fn() };
const Held: React.FC<{ first: MediaWork; canMake?: boolean }> = ({ first, canMake = true }) => {
  const [now, setNow] = React.useState(first);
  return (
    <MediaCard
      work={now} canMake={canMake}
      onChange={(next) => { calls.change(next); setNow(next); }}
      onAgain={calls.again} onOpenPost={calls.open}
    />
  );
};
const show = (first: MediaWork, canMake = true) => render(<MemoryRouter><Held first={first} canMake={canMake} /></MemoryRouter>);
const step = (name: string) => screen.getByText(name).closest('li');
const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  h.job.mockReset();
  h.credits = wallet();
  h.internals.visible = false;
  setCanTopUp(false);
  for (const spy of Object.values(calls)) spy.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a reel in the chat', () => {
  it('shows the real steps while it is made, then the finished video with its caption and hashtags', async () => {
    vi.useFakeTimers();
    h.job
      .mockResolvedValueOnce({ jobId: 'job-1', status: 'waiting', kind: 'video' })
      .mockResolvedValueOnce({ jobId: 'job-1', status: 'running', kind: 'video' })
      .mockResolvedValueOnce({ jobId: 'job-1', status: 'done', kind: 'video', url: 'https://files.example/media/reel-1.mp4' });
    show(work());
    expect(screen.getByRole('status').textContent).toContain('Making your reel');
    expect(step('Writing the caption')?.getAttribute('data-state')).toBe('done');
    expect(step('In line')?.getAttribute('data-state')).toBe('now');
    expect(step('Making the video… about 2–4 minutes')?.getAttribute('data-state')).toBe('next');
    expect(screen.queryByLabelText('The reel')).toBeNull();

    // The first look is at once (the page may have been away for minutes), then every few seconds.
    await tick(0);
    expect(h.job).toHaveBeenCalledWith(WS, 'job-1');
    await tick(MEDIA_LOOK_MS);
    expect(step('Making the video… about 2–4 minutes')?.getAttribute('data-state')).toBe('now');
    await tick(MEDIA_LOOK_MS);
    const video = screen.getByLabelText('The reel') as HTMLVideoElement;
    expect(video.tagName).toBe('VIDEO');
    expect(video?.getAttribute('src')).toBe('https://files.example/media/reel-1.mp4');
    expect(video.closest('figure')?.className).toContain('ai-rise');
    expect(screen.getByText('Whiter teeth for December')).toBeTruthy();
    expect(screen.getByText('Our whitening offer is back. Book before Christmas.')).toBeTruthy();
    expect(screen.getByText('#smile #whitening')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(calls.change).toHaveBeenLastCalledWith(expect.objectContaining({ stage: 'done', url: 'https://files.example/media/reel-1.mp4' }));
    // Finished: nobody asks any more.
    await tick(MEDIA_LOOK_MS * 4);
    expect(h.job).toHaveBeenCalledTimes(3);
  });

  it('a finished reel of an old chat shows at once from its own address, and asks nobody', async () => {
    vi.useFakeTimers();
    show(work({ stage: 'done', status: 'done', url: 'https://files.example/media/reel-1.mp4' }));
    expect(screen.getByLabelText('The reel')?.getAttribute('src')).toBe('https://files.example/media/reel-1.mp4');
    await tick(MEDIA_LOOK_MS * 3);
    expect(h.job).not.toHaveBeenCalled();
  });

  it('a picture is an image, and its steps say so', async () => {
    vi.useFakeTimers();
    h.job.mockResolvedValue({ jobId: 'job-1', status: 'done', kind: 'image', url: 'https://files.example/media/smile.jpg' });
    show(work({ kind: 'image', seconds: 0 }));
    expect(screen.getByRole('status').textContent).toContain('Making your picture');
    expect(screen.getByText('Making the picture… about a minute')).toBeTruthy();
    await tick(0);
    expect(screen.getByAltText('The picture')?.getAttribute('src')).toBe('https://files.example/media/smile.jpg');
  });

  it('Open in New post hands the reel over; Make it again asks, with what it costs', () => {
    const done = work({ stage: 'done', status: 'done', url: 'https://files.example/media/reel-1.mp4' });
    show(done);
    fireEvent.click(screen.getByRole('button', { name: 'Open in New post' }));
    expect(calls.open).toHaveBeenCalledWith(done);
    expect(screen.getByText('Making it again uses about 200 credits (8 seconds × 25 a second).')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Make it again' }));
    expect(calls.again).toHaveBeenCalledTimes(1);
    // The buttons answer the press.
    expect(screen.getByRole('button', { name: 'Open in New post' }).className).toContain('active:scale-[0.97]');
    expect(screen.getByRole('button', { name: 'Make it again' }).className).toContain('active:scale-[0.97]');
  });

  it('somebody who may no longer make reels still sees the reel, without Make it again', () => {
    show(work({ stage: 'done', status: 'done', url: 'https://files.example/media/reel-1.mp4' }), false);
    expect(screen.getByRole('button', { name: 'Open in New post' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make it again' })).toBeNull();
  });

  it('the maker is paused: the plain sentence, and a way to the free simple video in the AI Studio', () => {
    show(work({ stage: 'failed', jobId: null, status: null, paused: true, problem: MEDIA_PAUSED_SENTENCE }));
    expect(screen.getByText(MEDIA_PAUSED_SENTENCE)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open the AI Studio' })?.getAttribute('href')).toBe('/social?tab=studio');
    // The caption was written: it can still be used.
    expect(screen.getByRole('button', { name: 'Open in New post' })).toBeTruthy();
    // Nothing about the maker's own account, for a customer.
    expect(screen.queryByText(MEDIA_PAUSED_OWNER)).toBeNull();
    expect(document.body.textContent).not.toMatch(/runway/i);
  });

  it('a job that waits for the paused maker says so and is asked about less often', async () => {
    vi.useFakeTimers();
    h.job.mockResolvedValue({ jobId: 'job-1', status: 'paused', kind: 'video', reason: MEDIA_PAUSED_SENTENCE });
    show(work());
    await tick(0);
    expect(screen.getByRole('status').textContent).toContain('Waiting for the maker. It carries on by itself.');
    expect(screen.getByText(MEDIA_PAUSED_SENTENCE)).toBeTruthy();
    await tick(MEDIA_LOOK_MS * 2);
    expect(h.job).toHaveBeenCalledTimes(1);
    await tick(30_000);
    expect(h.job).toHaveBeenCalledTimes(2);
  });

  it('out of credits: the sentence with the way to top up, and Try again', () => {
    setCanTopUp(true);
    show(work({ stage: 'failed', jobId: null, status: null, written: null, prompt: '', problem: OUT_OF_CREDITS_MESSAGE }));
    expect(screen.getByRole('alert').textContent).toContain(OUT_OF_CREDITS_MESSAGE);
    expect(screen.getByRole('link', { name: 'Top up' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open in New post' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(calls.again).toHaveBeenCalledTimes(1);
  });

  it('a start that was cut off by a reload says so, and can be started again', () => {
    show(work({ runId: 'run-gone', stage: 'writing', jobId: null, status: null, written: null, prompt: '' }));
    expect(screen.getByText(MEDIA_INTERRUPTED)).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('when it cannot ask how it is going three times in a row, it stops and offers to look again', async () => {
    vi.useFakeTimers();
    h.job.mockRejectedValue(Object.assign(new Error('The AI Studio could not do that just now. Please try again.'), { status: 0 }));
    show(work());
    await tick(0);
    await tick(MEDIA_LOOK_MS);
    await tick(MEDIA_LOOK_MS);
    expect(screen.getByText('We could not check how it is going just now.')).toBeTruthy();
    await tick(MEDIA_LOOK_MS * 3);
    expect(h.job).toHaveBeenCalledTimes(3);
    h.job.mockResolvedValue({ jobId: 'job-1', status: 'done', kind: 'video', url: 'https://files.example/media/reel-1.mp4' });
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }));
    await tick(0);
    expect(screen.getByLabelText('The reel')).toBeTruthy();
  });

  it('a job that is gone is said plainly', async () => {
    vi.useFakeTimers();
    h.job.mockRejectedValue(Object.assign(new Error('This picture or video was not found.'), { status: 404 }));
    show(work());
    await tick(0);
    expect(screen.getByRole('alert').textContent).toContain('It could not be made this time. Please try again.');
  });
});

describe('what a reel costs, in the plan', () => {
  it('from the team\'s own prices, and nothing while they are not known', () => {
    const { rerender } = render(<MediaCost kind="video" seconds={15} />);
    expect(screen.getByText('Uses about 377 credits: 375 for the video (15 seconds × 25 a second) and 2 for the writing.')).toBeTruthy();
    h.credits = wallet({ costs: { social_ai: 1, social_picture: 15, social_video_second: 4 } });
    rerender(<MediaCost kind="video" seconds={8} />);
    expect(screen.getByText('Uses about 33 credits: 32 for the video (8 seconds × 4 a second) and 1 for the writing.')).toBeTruthy();
    h.credits = null;
    rerender(<MediaCost kind="video" seconds={8} />);
    expect(document.body.textContent).not.toMatch(/credits/);
  });
});
