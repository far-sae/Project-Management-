// "Make a reel for me" on the AI page, from the message to the finished
// preview: the Social agent's plan with what it costs, nothing made before
// "Yes, do it", then the steps as the AI Studio writes and makes it, the video
// in the chat, and "Open in New post". The AI, the maker and the credits are
// stand-ins; nothing is called for real.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { AiTurnReply, AiTurnRequest } from '../../../api/_automation/shared/aiChat';
import { MEDIA_CLOSED_MESSAGE } from '../../../api/_automation/shared/aiChat';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import type { MediaWork } from '@/lib/aiChat/media';
import type { CreditsOverview } from '@/services/credits';

const WS = 'ws-studio';
const h = vi.hoisted(() => ({
  agents: ['projects', 'sales', 'email', 'social', 'hr', 'money', 'reports'] as string[],
  canMakeMedia: true,
  only: 'ws-studio' as string | null,
  ask: vi.fn(), apply: vi.fn(),
  write: vi.fn(), media: vi.fn(), job: vi.fn(),
  keepMedia: vi.fn(), select: vi.fn(),
  credits: null as CreditsOverview | null,
}));

vi.mock('@/components/aiChat/useAiSetup', () => ({
  useAiSetup: () => ({
    ready: true, closed: false, agents: h.agents, canMakeMedia: h.canMakeMedia, selectWorkspace: h.select,
    organizationId: 'org-north', workspaceId: h.only ?? 'ws-studio', onlyWorkspaceId: h.only,
    env: (focusProjectId: string | null) => ({
      organizationId: 'org-north', organizationName: 'Harbour Dental', workspaceId: 'ws-studio',
      me: { userId: 'u-sam', name: 'Sam', email: 'sam@harbour.example', photoURL: '' }, timeZone: 'Europe/London', now: new Date('2026-12-07T10:00:00Z'),
      rights: { viewer: false, canDelete: true, owner: true, seesTeamTime: true, canPostSocial: h.canMakeMedia, canMakeMedia: h.canMakeMedia }, admin: true, focusProjectId,
      open: { projects: true, crm: true, email: true, invoices: true }, people: [], currency: 'GBP',
    }),
    actor: { userId: 'u-sam', displayName: 'Sam', email: 'sam@harbour.example', photoURL: '', organizationId: 'org-north', hr: true },
  }),
}));
vi.mock('@/components/layout/AppHeader', () => ({ AppHeader: ({ left, right }: { left: React.ReactNode; right?: React.ReactNode }) => <header>{left}{right}</header> }));
vi.mock('@/components/credits/PageCredits', () => ({ PageCredits: () => <span>Credits: 480 left</span> }));
vi.mock('@/services/creditsSignal', () => ({ creditsChanged: () => undefined, onCreditsChanged: () => () => {} }));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: [] }) }));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => false }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: h.credits, drop: null, refresh: () => undefined }) }));
vi.mock('@/services/social/studio', async (original) => ({
  ...(await original<typeof import('@/services/social/studio')>()),
  studioWrite: h.write, studioMedia: h.media, studioJob: h.job,
}));
vi.mock('@/services/aiChat', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/services/aiChat')>();
  let n = 0;
  return {
    ...real,
    listChats: vi.fn(async () => [{ id: 'chat-old', title: 'Reel for December', updatedAt: new Date('2026-12-01') }]),
    createChat: vi.fn(async (_org: string, title: string) => ({ id: 'chat-new', title, updatedAt: new Date() })),
    listMessages: vi.fn(async () => []),
    addMessage: vi.fn(async (_chat: string, role: string, content: string) => ({ id: `m-${++n}`, role, content, payload: {}, createdAt: new Date() })),
    updateMessage: vi.fn(async () => undefined),
    keepMessageMedia: (...args: unknown[]) => h.keepMedia(...args),
    askAgent: (req: AiTurnRequest) => h.ask(req),
  };
});
vi.mock('@/lib/aiChat/read', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/aiChat/read')>();
  const none = async () => [];
  return {
    ...real,
    realReaders: async () => ({
      workspaces: async () => [{ workspaceId: 'ws-studio', name: 'Studio' }],
      projects: none, tasks: none, plan: async () => null, leads: none, companies: none, stages: none, deals: none, followUps: none, templates: none, campaigns: none, leave: none, hours: none, invoices: none,
    }),
  };
});
vi.mock('@/lib/aiChat/apply', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/aiChat/apply')>();
  return { ...real, applyItems: (...args: unknown[]) => h.apply(...args) };
});

import { AiPage } from '@/pages/AiPage';
import { takeComposerStart } from '@/lib/socialStudio';

const REEL = { type: 'make_media' as const, media: 'video' as const, seconds: 8, speaks: false, about: 'December whitening offer at Harbour Dental', caption: 'A brighter smile for Christmas.' };
const PLAN: AiTurnReply = { reply: 'I will make an 8 second reel about your December whitening offer. The plan shows what it costs.', question: null, actions: [REEL], dropped: 0 };
const WRITTEN = {
  title: 'Whiter teeth for December', text: 'Our whitening offer is back. Book before Christmas.', tags: ['teeth whitening'], hashtags: ['smile', 'whitening'],
  imagePrompt: 'A bright smile in a clean dental room', videoPrompt: 'A slow push-in on a smiling patient, soft light', trendsUsed: true, trendsAt: '2026-12-09T08:00:00Z',
};
const FILE = 'https://files.example/social-media/ws-studio/studio-job-1.mp4';
const wallet = (): CreditsOverview => ({
  plan: 500, topup: 0, balance: 500, planGrant: 2000, periodEnd: null, tier: 'team', unlimited: false, enforced: true,
  costs: { social_ai: 2, social_picture: 15, social_video_second: 25 },
});

const open = () => render(
  <MemoryRouter initialEntries={['/ai']}>
    <Routes>
      <Route path="/ai" element={<AiPage />} />
      <Route path="/social" element={<p>The Social media page</p>} />
    </Routes>
  </MemoryRouter>,
);
const say = (text: string) => {
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};
const step = (name: string) => screen.getByText(name).closest('li');
const tick = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  for (const spy of [h.ask, h.apply, h.write, h.media, h.job, h.keepMedia, h.select]) spy.mockReset();
  h.ask.mockResolvedValue(PLAN);
  h.write.mockResolvedValue(WRITTEN);
  h.media.mockResolvedValue({ jobId: 'job-1' });
  h.keepMedia.mockResolvedValue(undefined);
  h.credits = wallet();
  h.canMakeMedia = true;
  h.agents = ['projects', 'sales', 'email', 'social', 'hr', 'money', 'reports'];
  h.only = 'ws-studio';
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  takeComposerStart(WS);
});

describe('"Make a reel" on the AI page', () => {
  it('the Social agent plans it with what it costs; nothing is made or charged before the yes', async () => {
    open();
    expect(screen.getByRole('button', { name: 'Make a reel about our December offer' })).toBeTruthy();
    say('Make a reel about our December whitening offer');
    expect(await screen.findByText(PLAN.reply)).toBeTruthy();
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect((h.ask.mock.calls[0] as [AiTurnRequest])[0]).toMatchObject({ agent: 'social', workspaceId: WS });
    const changes = screen.getByRole('list', { name: 'The changes' });
    expect(within(changes).getByText('Make a reel: 8 seconds, made with AI')).toBeTruthy();
    expect(within(changes).getByText(/Caption idea: “A brighter smile for Christmas.”/)).toBeTruthy();
    expect(within(changes).getByText(/For the workspace “Studio”/)).toBeTruthy();
    // The cost comes from the team's own prices: 8 seconds × 25, and the writing.
    expect(within(changes).getByText('Uses about 202 credits: 200 for the video (8 seconds × 25 a second) and 2 for the writing.')).toBeTruthy();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.media).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(await screen.findByText('Not done. Nothing was changed.')).toBeTruthy();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.media).not.toHaveBeenCalled();
  });

  it('after the yes: the caption is written, the video is made, the steps move, and the finished reel shows with its buttons', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let written!: (w: typeof WRITTEN) => void;
    h.write.mockImplementation(() => new Promise((res) => { written = res; }));
    h.job
      .mockResolvedValueOnce({ jobId: 'job-1', status: 'waiting', kind: 'video', seconds: 8 })
      .mockResolvedValueOnce({ jobId: 'job-1', status: 'running', kind: 'video', seconds: 8 })
      .mockResolvedValueOnce({ jobId: 'job-1', status: 'done', kind: 'video', seconds: 8, url: FILE });
    open();
    say('Make a reel about our December whitening offer');
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, do it' }));

    // 1. Writing the caption.
    await waitFor(() => expect(h.write).toHaveBeenCalledWith({ workspaceId: WS, about: REEL.about, mediaKind: 'video', freshTrends: false, seconds: 8 }));
    expect((await screen.findByRole('status')).textContent).toContain('Making your reel');
    expect(step('Writing the caption')?.getAttribute('data-state')).toBe('now');
    expect(h.media).not.toHaveBeenCalled();
    // The plan is no longer a question, and the list of changes was not asked to make anything.
    expect(screen.queryByRole('button', { name: 'Yes, do it' })).toBeNull();
    expect(h.apply).not.toHaveBeenCalled();

    // 2. In line.
    await act(async () => { written(WRITTEN); });
    await waitFor(() => expect(h.media).toHaveBeenCalledWith({ workspaceId: WS, kind: 'video', prompt: WRITTEN.videoPrompt, seconds: 8, withVoice: false }));
    await waitFor(() => expect(step('In line')?.getAttribute('data-state')).toBe('now'));
    // The job id is kept with the chat message, so the progress is still there after the page was left.
    await waitFor(() => expect(h.keepMedia).toHaveBeenCalledWith(expect.stringMatching(/^m-/), 'a1', expect.objectContaining({ stage: 'making', jobId: 'job-1', workspaceId: WS })));

    // 3. Making the video, then the preview.
    await tick(0);
    await tick(5000);
    expect(step('Making the video… about 2–4 minutes')?.getAttribute('data-state')).toBe('now');
    await tick(5000);
    const video = screen.getByLabelText('The reel');
    expect(video.getAttribute('src')).toBe(FILE);
    expect(video.closest('figure')?.className).toContain('ai-rise');
    expect(screen.getByText('Our whitening offer is back. Book before Christmas.')).toBeTruthy();
    expect(screen.getByText('#smile #whitening')).toBeTruthy();
    expect(h.keepMedia).toHaveBeenLastCalledWith(expect.stringMatching(/^m-/), 'a1', expect.objectContaining({ stage: 'done', url: FILE }));
    expect(screen.getByRole('button', { name: 'Make it again' })).toBeTruthy();

    // Open in New post: handed to the Social media page of that workspace. Nothing was posted.
    fireEvent.click(screen.getByRole('button', { name: 'Open in New post' }));
    expect(await screen.findByText('The Social media page')).toBeTruthy();
    expect(takeComposerStart(WS)).toEqual({
      written: { title: WRITTEN.title, text: WRITTEN.text, tags: WRITTEN.tags, hashtags: WRITTEN.hashtags },
      media: { url: FILE, kind: 'video', mime: 'video/mp4', bytes: 0, name: 'studio-job-1.mp4' },
    });
  });

  it('Make it again asks only for a new video, with the same caption', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    h.job.mockResolvedValue({ jobId: 'job-1', status: 'done', kind: 'video', seconds: 8, url: FILE });
    open();
    say('Make a reel about our December whitening offer');
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, do it' }));
    await waitFor(() => expect(h.media).toHaveBeenCalledTimes(1));
    await tick(0);
    expect(await screen.findByLabelText('The reel')).toBeTruthy();

    h.media.mockResolvedValue({ jobId: 'job-2' });
    h.job.mockResolvedValue({ jobId: 'job-2', status: 'running', kind: 'video', seconds: 8 });
    fireEvent.click(screen.getByRole('button', { name: 'Make it again' }));
    await waitFor(() => expect(h.media).toHaveBeenCalledTimes(2));
    expect(h.write).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Making your reel'));
    expect(screen.queryByLabelText('The reel')).toBeNull();
  });

  it('out of credits: the plain sentence in the chat, and nothing is made', async () => {
    h.write.mockRejectedValue(Object.assign(new Error('Your team is out of credits.'), { status: 402 }));
    open();
    say('Make a reel about our December whitening offer');
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, do it' }));
    expect((await screen.findByRole('alert')).textContent).toContain(OUT_OF_CREDITS_MESSAGE);
    expect(h.media).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('a chat opened again carries on: a reel still being made is asked about, a finished one shows at once', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const item = { id: 'a1', agent: 'social', kind: 'make_media', danger: false, head: 'Make a reel: 8 seconds, made with AI', details: [], needs: null, workspaceId: WS, workspaceName: 'Studio', media: 'video', seconds: 8, voice: false, about: REEL.about, caption: REEL.caption };
    const making: MediaWork = {
      runId: 'run-before', rev: 2, workspaceId: WS, kind: 'video', seconds: 8, voice: false, about: REEL.about, stage: 'making', jobId: 'job-1', status: 'running',
      written: { title: WRITTEN.title, text: WRITTEN.text, tags: WRITTEN.tags, hashtags: WRITTEN.hashtags }, prompt: WRITTEN.videoPrompt, url: null, problem: null, paused: false,
    };
    const chats = await import('@/services/aiChat');
    vi.mocked(chats.listMessages).mockResolvedValueOnce([
      { id: 'm-1', role: 'user', content: 'Make a reel', payload: {}, createdAt: new Date() },
      {
        id: 'm-2', role: 'assistant', content: PLAN.reply, createdAt: new Date(),
        payload: {
          picked: 'auto',
          runs: [{ agent: 'social', status: 'done', steps: [], reply: PLAN.reply, question: null, notes: [], error: null, items: [item] }],
          results: [],
          media: { a1: making, a9: { stage: 'done', url: 'javascript:alert(1)' } },
        },
      },
    ]);
    h.job.mockResolvedValue({ jobId: 'job-1', status: 'done', kind: 'video', seconds: 8, url: FILE });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Reel for December' }));
    expect((await screen.findByRole('status')).textContent).toContain('Making your reel');
    await tick(0);
    expect(h.job).toHaveBeenCalledWith(WS, 'job-1');
    expect((await screen.findByLabelText('The reel')).getAttribute('src')).toBe(FILE);
    expect(h.keepMedia).toHaveBeenCalledWith('m-2', 'a1', expect.objectContaining({ stage: 'done', url: FILE }));
    // The plan is not asked again, and nothing was written or started again.
    expect(screen.queryByRole('button', { name: 'Yes, do it' })).toBeNull();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.media).not.toHaveBeenCalled();
  });

  it('leaving the page while the caption is being written loses nothing: the job is kept, and the page shows it when it is opened again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let written!: (w: typeof WRITTEN) => void;
    h.write.mockImplementation(() => new Promise((res) => { written = res; }));
    h.job.mockResolvedValue({ jobId: 'job-1', status: 'running', kind: 'video', seconds: 8 });
    const first = open();
    say('Make a reel about our December whitening offer');
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, do it' }));
    await waitFor(() => expect(h.write).toHaveBeenCalled());
    // The message was saved with the reel "being written".
    const chats = await import('@/services/aiChat');
    const saved = vi.mocked(chats.updateMessage).mock.calls.at(-1)?.[2] as { media: Record<string, MediaWork> };
    expect(saved.media.a1).toMatchObject({ stage: 'writing', jobId: null });

    // The person goes to another page. The caption arrives, the video is started, and its job is kept all the same.
    first.unmount();
    await act(async () => { written(WRITTEN); });
    await waitFor(() => expect(h.keepMedia).toHaveBeenCalledWith(expect.stringMatching(/^m-/), 'a1', expect.objectContaining({ stage: 'making', jobId: 'job-1' })));

    // Back on the AI page, the chat as it was saved when they left: it is not "cut off", it is in line, and it is asked about.
    vi.mocked(chats.listMessages).mockResolvedValueOnce([
      { id: 'm-2', role: 'assistant', content: PLAN.reply, createdAt: new Date(), payload: saved as unknown as Record<string, unknown> },
    ]);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Reel for December' }));
    expect((await screen.findByRole('status')).textContent).toContain('Making your reel');
    expect(screen.queryByText('This did not start. Nothing was made.')).toBeNull();
    await tick(0);
    expect(h.job).toHaveBeenCalledWith(WS, 'job-1');
    await waitFor(() => expect(step('Making the video… about 2–4 minutes')?.getAttribute('data-state')).toBe('now'));
  });

  it('a reel made in another workspace opens New post in that workspace', async () => {
    h.only = null;
    const done: MediaWork = {
      runId: 'run-before', rev: 5, workspaceId: 'ws-gym', kind: 'video', seconds: 8, voice: false, about: 'Kestrel Gym opening', stage: 'done', jobId: 'job-7', status: 'done',
      written: { title: 'Kestrel Gym is open', text: 'Come and see.', tags: [], hashtags: ['gym'] }, prompt: 'p', url: FILE, problem: null, paused: false,
    };
    const chats = await import('@/services/aiChat');
    vi.mocked(chats.listMessages).mockResolvedValueOnce([
      { id: 'm-2', role: 'assistant', content: 'A reel.', createdAt: new Date(), payload: { runs: [{ agent: 'social', status: 'done', steps: [], reply: 'A reel.', question: null, notes: [], error: null, items: [] }], results: [], media: { a1: done } } },
    ]);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Reel for December' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open in New post' }));
    expect(h.select).toHaveBeenCalledWith('ws-gym');
    expect(takeComposerStart(WS)).toBeNull();
    expect(takeComposerStart('ws-gym')).toMatchObject({ written: { title: 'Kestrel Gym is open' } });
    expect(h.job).not.toHaveBeenCalled();
  });
});

describe('somebody without the Social agent and Social media', () => {
  it('is told so at once, in the one sentence, and no agent is asked or paid for', async () => {
    h.canMakeMedia = false;
    open();
    expect(screen.queryByRole('button', { name: 'Make a reel about our December offer' })).toBeNull();
    say('make a reel for me');
    expect(await screen.findByText(MEDIA_CLOSED_MESSAGE)).toBeTruthy();
    expect(h.ask).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
    expect(h.media).not.toHaveBeenCalled();
    // The box is free again for the next message.
    await waitFor(() => expect((screen.getByLabelText('Message') as HTMLTextAreaElement).disabled).toBe(false));
  });

  it('other work in the same message still goes to its agent, with the sentence under it', async () => {
    h.canMakeMedia = false;
    h.agents = ['projects', 'reports'];
    h.ask.mockResolvedValue({ reply: 'I will make the project Shoot.', question: null, actions: [], dropped: 0 });
    open();
    say('make a reel about the offer and create a project for the shoot');
    expect(await screen.findByText('I will make the project Shoot.')).toBeTruthy();
    expect((h.ask.mock.calls[0] as [AiTurnRequest])[0].agent).toBe('projects');
    expect(screen.getByText(MEDIA_CLOSED_MESSAGE)).toBeTruthy();
  });

  it('a plan the page is handed anyway leaves the reel out', async () => {
    h.canMakeMedia = false;
    open();
    // "Draft …" is the Social agent's own work; the reel in its answer is not for this person.
    say('draft a post for Instagram');
    expect(await screen.findByText(PLAN.reply)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'The changes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Yes, do it' })).toBeNull();
  });
});
