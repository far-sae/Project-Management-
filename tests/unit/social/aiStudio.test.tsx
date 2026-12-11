// The AI Studio tab of the Social page: write a post with the latest trends,
// make its picture or video, then open it in the New post window.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { CreditsOverview } from '@/services/credits';
import type { SocialAccount } from '@/types/social';
import type { StudioWritten } from '@/services/social/studio';
import { setCanTopUp } from '@/lib/outOfCredits';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { MEDIA_PAUSED_OWNER, MEDIA_PAUSED_SENTENCE } from '../../../api/_social/shared/autopilot';

const h = vi.hoisted(() => ({
  write: vi.fn(), media: vi.fn(), job: vi.fn(), ready: vi.fn(), upload: vi.fn(),
  internals: { visible: false },
  credits: null as CreditsOverview | null,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals.visible }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: h.credits, drop: null, refresh: () => undefined }) }));
vi.mock('@/services/social/studio', async (original) => ({
  ...(await original<typeof import('@/services/social/studio')>()),
  studioWrite: h.write, studioMedia: h.media, studioJob: h.job,
}));
vi.mock('@/services/social/autopilot', async (original) => ({
  ...(await original<typeof import('@/services/social/autopilot')>()),
  autopilotReady: h.ready,
}));
vi.mock('@/services/supabase/social', () => ({ uploadSocialMedia: h.upload }));
// The free video maker draws on a canvas: a stand-in shows what it was given and hands back a file.
vi.mock('@/components/social/SimpleVideoMaker', async () => {
  const { createElement: el } = await import('react');
  return {
    SimpleVideoMaker: (p: { hook?: string; caption?: string; defaultSeconds?: number; onDone: (v: { file: File; mime: string; seconds: number }) => void }) => el(
      'div', { 'data-testid': 'simple-video' },
      el('p', null, `hook: ${p.hook ?? ''}`),
      el('p', null, `caption: ${p.caption ?? ''}`),
      el('p', null, `length: ${p.defaultSeconds ?? ''}`),
      el('button', { type: 'button', onClick: () => p.onDone({ file: new File(['v'], 'smile.mp4', { type: 'video/mp4' }), mime: 'video/mp4', seconds: 15 }) }, 'Use this video'),
    ),
  };
});

import { AiStudio } from '@/components/social/AiStudio';
import { forgetStudioWork } from '@/lib/socialStudio';
import { StudioError } from '@/services/social/studio';

const WS = '11111111-1111-4111-8111-111111111111';
const ORG = '22222222-2222-4222-8222-222222222222';
const account = (id: string, provider: SocialAccount['provider'], displayName: string, status: SocialAccount['status'] = 'connected'): SocialAccount =>
  ({ id, organizationId: ORG, workspaceId: WS, provider, displayName, externalAccountId: null, status, lastError: null, createdAt: new Date('2026-11-01') });
const ACCOUNTS = [account('a1', 'instagram', 'Harbour Dental'), account('a2', 'tiktok', 'harbourdental'), account('a3', 'x', 'Kestrel Gym'), account('a4', 'facebook', 'Old page', 'error')];

const WRITTEN: StudioWritten = {
  title: 'Whiter teeth for December',
  text: 'Our whitening offer is back. Book before Christmas.',
  tags: ['teeth whitening', 'dentist'],
  hashtags: ['smile', 'whitening'],
  x: { text: 'Whitening is 20% off in December.' },
  imagePrompt: 'A bright smile in a clean dental room',
  videoPrompt: 'A slow push-in on a smiling patient, soft light',
  trendsUsed: true,
  trendsAt: '2026-12-09T08:00:00Z',
};
const COSTS = { social_ai: 1, social_research: 5, social_picture: 2, social_video_second: 3, social_post: 1 };
const wallet = (over: Partial<CreditsOverview> = {}): CreditsOverview => ({
  plan: 500, topup: 0, balance: 500, planGrant: 2000, periodEnd: null, tier: 'team', unlimited: false, enforced: true, costs: COSTS, ...over,
});

const onOpenComposer = vi.fn();
const show = () => render(<MemoryRouter><AiStudio workspaceId={WS} accounts={ACCOUNTS} onOpenComposer={onOpenComposer} /></MemoryRouter>);
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement | HTMLTextAreaElement;
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });

async function writeIt(about = 'Teeth whitening offer, 20% off in December') {
  type('What is the post about?', about);
  fireEvent.click(screen.getByRole('button', { name: 'Write it' }));
  await screen.findByDisplayValue(WRITTEN.title);
}

beforeEach(() => {
  forgetStudioWork();
  for (const f of [h.write, h.media, h.job, h.ready, h.upload, h.toast.success, h.toast.error, onOpenComposer]) f.mockReset();
  h.ready.mockResolvedValue({ writing: true, media: true, posting: true, mediaPaused: false });
  h.write.mockResolvedValue(WRITTEN);
  h.internals.visible = false;
  h.credits = wallet();
  setCanTopUp(false);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('1. Write', () => {
  it('writes the post from a few words, for the ticked accounts, with the latest trends', async () => {
    show();
    const ticks = screen.getByRole('group', { name: 'Where it goes' });
    // Every connected account is ticked; one that is not connected is not offered.
    expect((within(ticks).getByRole('checkbox', { name: /Instagram/ }) as HTMLInputElement).checked).toBe(true);
    expect((within(ticks).getByRole('checkbox', { name: /TikTok/ }) as HTMLInputElement).checked).toBe(true);
    expect(within(ticks).queryByRole('checkbox', { name: /Facebook/ })).toBeNull();
    fireEvent.click(within(ticks).getByRole('checkbox', { name: /X/ }));
    expect(screen.getByRole('switch', { name: 'Use the latest trends' }).getAttribute('aria-checked')).toBe('true');

    await writeIt();
    expect(h.write).toHaveBeenCalledWith({
      workspaceId: WS, about: 'Teeth whitening offer, 20% off in December', platforms: ['instagram', 'tiktok'], mediaKind: 'image', freshTrends: true,
    });
    expect(field('Title').value).toBe(WRITTEN.title);
    expect(field('Caption').value).toBe(WRITTEN.text);
    expect(field('Hashtags').value).toBe('#smile #whitening');
    expect(field('Tags').value).toBe('teeth whitening, dentist');
    const trends = screen.getByRole('list', { name: 'Trends used' });
    expect(trends.textContent).toMatch(/Latest trends/);
    expect(trends.textContent).toMatch(/9 Dec/);
  });

  it('writes without looking the trends up when the switch is off, and for a video of the chosen length', async () => {
    show();
    fireEvent.click(screen.getByRole('switch', { name: 'Use the latest trends' }));
    fireEvent.click(screen.getByRole('button', { name: 'Video' }));
    fireEvent.click(screen.getByRole('button', { name: '20 s' }));
    await writeIt('Kestrel Gym open day');
    expect(h.write).toHaveBeenCalledWith(expect.objectContaining({ mediaKind: 'video', seconds: 20, freshTrends: false }));
  });

  it('says what writing costs before it is pressed, and more when the trends may be looked up', () => {
    show();
    expect(screen.getByText(/Writing uses about 1 credit\./)).toBeTruthy();
    expect(screen.getByText(/up to 5 credits more/)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Use the latest trends' }));
    expect(screen.queryByText(/up to 5 credits more/)).toBeNull();
  });

  it('shows a plain sentence when writing fails, never the raw error', async () => {
    h.write.mockRejectedValue(new Error('relation "social_media_jobs" does not exist'));
    show();
    type('What is the post about?', 'Open day');
    fireEvent.click(screen.getByRole('button', { name: 'Write it' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/relation|social_media_jobs/);
  });

  it('out of credits: says so and offers a top-up to the owner', async () => {
    setCanTopUp(true);
    h.write.mockRejectedValue(new StudioError('Your team is out of credits.', 402));
    show();
    type('What is the post about?', 'Open day');
    fireEvent.click(screen.getByRole('button', { name: 'Write it' }));
    expect((await screen.findByRole('alert')).textContent).toContain(OUT_OF_CREDITS_MESSAGE);
    expect(screen.getByRole('link', { name: 'Top up' })).toBeTruthy();
  });

  it('when writing is not switched on, a customer reads a plain sentence and no set-up words', async () => {
    h.ready.mockResolvedValue({ writing: false, media: true, posting: true, mediaPaused: false });
    show();
    await waitFor(() => expect((screen.getByRole('button', { name: 'Write it' }) as HTMLButtonElement).disabled).toBe(true));
    expect(screen.queryByText(/ANTHROPIC_API_KEY/)).toBeNull();
    expect(screen.getByText('Writing with AI is not available just now.')).toBeTruthy();
  });

  it('offers "Speaks a line" only for a video of 8 seconds', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Video' }));
    fireEvent.click(screen.getByRole('button', { name: '8 s' }));
    expect(screen.getByRole('switch', { name: 'Speaks a line' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '30 s' }));
    expect(screen.queryByRole('switch', { name: 'Speaks a line' })).toBeNull();
  });
});

describe('2. Make the picture or video', () => {
  it('makes the video from the written prompt, says how it is going, and shows it when done', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Video' }));
    fireEvent.click(screen.getByRole('button', { name: '30 s' }));
    await writeIt();
    expect(field('What the video shows').value).toBe(WRITTEN.videoPrompt);
    // 30 seconds at 3 credits a second.
    expect(screen.getByText(/The video uses about 90 credits\./)).toBeTruthy();

    vi.useFakeTimers();
    h.media.mockResolvedValue({ jobId: 'job-1' });
    h.job.mockResolvedValueOnce({ jobId: 'job-1', status: 'waiting', kind: 'video', seconds: 30 })
      .mockResolvedValueOnce({ jobId: 'job-1', status: 'running', kind: 'video', seconds: 30 })
      .mockResolvedValueOnce({ jobId: 'job-1', status: 'done', kind: 'video', seconds: 30, url: 'https://files.example/social-media/ws/studio-job-1.mp4' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Make the video (30 s)' })); });
    expect(h.media).toHaveBeenCalledWith({ workspaceId: WS, kind: 'video', prompt: WRITTEN.videoPrompt, seconds: 30, withVoice: false });
    expect(screen.getByRole('status', { name: 'How it is going' }).textContent).toMatch(/In line/);

    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(h.job).toHaveBeenCalledWith(WS, 'job-1');
    expect(screen.getByRole('status', { name: 'How it is going' }).textContent).toMatch(/In line/);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByRole('status', { name: 'How it is going' }).textContent).toMatch(/Making the video… about 2–4 minutes/);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    const video = screen.getByLabelText('The video') as HTMLVideoElement;
    expect(video.getAttribute('src')).toBe('https://files.example/social-media/ws/studio-job-1.mp4');
    expect(screen.getByRole('button', { name: 'Make it again' })).toBeTruthy();
    // No more asking once it is done.
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(h.job).toHaveBeenCalledTimes(3);
  });

  it('makes a picture with a voice-free request and keeps the first while making it again', async () => {
    show();
    await writeIt();
    expect(screen.getByText(/The picture uses about 2 credits\./)).toBeTruthy();
    type('What the picture shows', 'A smiling patient, bright and clean');
    vi.useFakeTimers();
    h.media.mockResolvedValueOnce({ jobId: 'job-1' }).mockResolvedValueOnce({ jobId: 'job-2' });
    h.job.mockResolvedValueOnce({ jobId: 'job-1', status: 'done', kind: 'image', url: 'https://files.example/studio-job-1.jpg' })
      .mockResolvedValueOnce({ jobId: 'job-2', status: 'failed', kind: 'image', reason: 'The picture and video maker would not make this one. Change the words and try again.' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Make the picture' })); });
    expect(h.media).toHaveBeenCalledWith({ workspaceId: WS, kind: 'image', prompt: 'A smiling patient, bright and clean' });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect((screen.getByAltText('The picture') as HTMLImageElement).src).toBe('https://files.example/studio-job-1.jpg');

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Make it again' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByRole('alert').textContent).toMatch(/would not make this one/);
    // The first picture is still there.
    expect((screen.getByAltText('The picture') as HTMLImageElement).src).toBe('https://files.example/studio-job-1.jpg');
  });

  it('while the maker is paused: the plain sentence, no owner words for a customer, and the free simple video', async () => {
    h.ready.mockResolvedValue({ writing: true, media: true, posting: true, mediaPaused: true });
    h.upload.mockResolvedValue({ url: 'https://files.example/smile.mp4', kind: 'video', mime: 'video/mp4', bytes: 2_000_000, name: 'smile.mp4' });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Video' }));
    await writeIt();
    expect(await screen.findByText(MEDIA_PAUSED_SENTENCE)).toBeTruthy();
    expect(screen.queryByText(MEDIA_PAUSED_OWNER)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Make the video/ })).toBeNull();
    const simple = screen.getByTestId('simple-video');
    expect(simple.textContent).toContain(`hook: ${WRITTEN.title}`);
    expect(simple.textContent).toContain(`caption: ${WRITTEN.text}`);
    await act(async () => { fireEvent.click(within(simple).getByRole('button', { name: 'Use this video' })); });
    expect(h.upload).toHaveBeenCalledWith(WS, expect.any(File));
    expect((screen.getByLabelText('The video') as HTMLVideoElement).getAttribute('src')).toBe('https://files.example/smile.mp4');
  });

  it('the person who runs the site reads what to do about the pause', async () => {
    h.internals.visible = true;
    h.ready.mockResolvedValue({ writing: true, media: true, posting: true, mediaPaused: true });
    show();
    expect(await screen.findByText(MEDIA_PAUSED_OWNER)).toBeTruthy();
  });

  it('a refusal because the maker is paused also offers the simple video', async () => {
    h.media.mockRejectedValue(new StudioError(MEDIA_PAUSED_SENTENCE, 503, true));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Video' }));
    await writeIt();
    fireEvent.click(screen.getByRole('button', { name: 'Make the video (15 s)' }));
    expect(await screen.findByTestId('simple-video')).toBeTruthy();
    expect(screen.getAllByText(MEDIA_PAUSED_SENTENCE).length).toBeGreaterThan(0);
  });

  it('takes the person’s own picture or video', async () => {
    h.upload.mockResolvedValue({ url: 'https://files.example/own.jpg', kind: 'image', mime: 'image/jpeg', bytes: 40_000, name: 'own.jpg' });
    show();
    fireEvent.change(screen.getByLabelText('Use my own picture or video'), { target: { files: [new File(['x'], 'notes.pdf', { type: 'application/pdf' })] } });
    expect(h.toast.error).toHaveBeenCalledWith('Choose a picture or a video.');
    expect(h.upload).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Use my own picture or video'), { target: { files: [new File(['x'], 'own.jpg', { type: 'image/jpeg' })] } });
    });
    expect(h.upload).toHaveBeenCalledWith(WS, expect.any(File));
    expect((screen.getByAltText('The picture') as HTMLImageElement).src).toBe('https://files.example/own.jpg');
  });
});

describe('3. Post it', () => {
  it('opens New post filled with what was written, changed and made, for the ticked accounts', async () => {
    h.upload.mockResolvedValue({ url: 'https://files.example/own.jpg', kind: 'image', mime: 'image/jpeg', bytes: 40_000, name: 'own.jpg' });
    show();
    fireEvent.click(within(screen.getByRole('group', { name: 'Where it goes' })).getByRole('checkbox', { name: /TikTok/ }));
    await writeIt();
    type('Title', 'Brighter smiles at Harbour Dental');
    type('Hashtags', '#smile #harbourdental');
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Use my own picture or video'), { target: { files: [new File(['x'], 'own.jpg', { type: 'image/jpeg' })] } });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open in New post' }));
    expect(onOpenComposer).toHaveBeenCalledWith({
      written: {
        title: 'Brighter smiles at Harbour Dental', text: WRITTEN.text, tags: ['teeth whitening', 'dentist'], hashtags: ['smile', 'harbourdental'],
        x: { text: 'Whitening is 20% off in December.' },
      },
      media: { url: 'https://files.example/own.jpg', kind: 'image', mime: 'image/jpeg', bytes: 40_000, name: 'own.jpg' },
      accountIds: ['a1', 'a3'],
    });
  });

  it('a caption changed by hand is not overwritten for X by the first short version', async () => {
    show();
    await writeIt();
    type('Caption', 'Book your whitening with Sam before Christmas.');
    fireEvent.click(screen.getByRole('button', { name: 'Open in New post' }));
    const start = onOpenComposer.mock.calls[0][0];
    expect(start.written.text).toBe('Book your whitening with Sam before Christmas.');
    expect(start.written.x).toBeUndefined();
    expect(start.media).toBeNull();
  });

  it('cannot be opened before there is something written', () => {
    show();
    expect((screen.getByRole('button', { name: 'Open in New post' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the work is kept', () => {
  it('stays when the person goes to another tab and comes back, and goes with Start again', async () => {
    const first = show();
    await writeIt();
    type('Title', 'Kestrel Gym open day');
    first.unmount();
    show();
    expect(field('Title').value).toBe('Kestrel Gym open day');
    expect(field('What is the post about?').value).toBe('Teeth whitening offer, 20% off in December');
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(field('What is the post about?').value).toBe('');
    expect(screen.queryByLabelText('Title')).toBeNull();
  });

  it('carries on following a video that was being made', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    h.media.mockResolvedValue({ jobId: 'job-9' });
    h.job.mockResolvedValue({ jobId: 'job-9', status: 'running', kind: 'video', seconds: 15 });
    const first = show();
    fireEvent.click(screen.getByRole('button', { name: 'Video' }));
    await writeIt();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Make the video (15 s)' })); });
    first.unmount();
    h.job.mockResolvedValue({ jobId: 'job-9', status: 'done', kind: 'video', seconds: 15, url: 'https://files.example/studio-job-9.mp4' });
    show();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect((screen.getByLabelText('The video') as HTMLVideoElement).getAttribute('src')).toBe('https://files.example/studio-job-9.mp4');
  });

  it('each workspace keeps its own work', async () => {
    const first = show();
    await writeIt();
    first.unmount();
    render(<MemoryRouter><AiStudio workspaceId="33333333-3333-4333-8333-333333333333" accounts={[]} onOpenComposer={onOpenComposer} /></MemoryRouter>);
    expect(field('What is the post about?').value).toBe('');
  });
});
