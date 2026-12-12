// The Social agent on the AI page: it reads Social media of the workspace the
// person is in (accounts, posts, how the posts did, the autopilot and its
// trends), writes posts as drafts, and may put a draft on the calendar or post
// it. That last one is careful: it starts unticked, in red, and nothing goes
// out until the person ticks it and says "Yes, do it".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyItems, type AiServices } from '@/lib/aiChat/apply';
import { dataFor } from '@/lib/aiChat/data';
import { resolvePlan } from '@/lib/aiChat/plan';
import { readFor, type ReadEnv, type Readers } from '@/lib/aiChat/read';
import type { AiCtx, CtxSocial } from '@/lib/aiChat/types';
import type { PerfPost } from '@/lib/socialPerformance';
import { ORG, SAM, teamCtx, WS } from './fixtures';

const at = (iso: string) => new Date(iso);
const OTHER_WS = 'ws-harbour';
const ACTOR = { userId: SAM.userId, displayName: 'Sam', email: SAM.email, photoURL: '', organizationId: ORG, hr: true };
const RIGHTS = { viewer: false, canDelete: true, owner: true, admin: true, seesTeamTime: true, canPostSocial: true, canMakeMedia: true };
const PICTURE = { url: 'https://files.example/spin.jpg', kind: 'image' as const, mime: 'image/jpeg', bytes: 1000, name: 'spin.jpg' };

const perf = (over: Partial<PerfPost>): PerfPost => ({
  id: 'fp', accountId: 'acc-ig', platform: 'instagram', url: '', caption: '', postType: 'image', postedAt: at('2026-12-01T18:00:00Z'),
  views: 0, reach: 0, likes: 0, comments: 0, shares: 0, saves: 0, impressions: 0, watchSeconds: 0, avgWatchSeconds: 0, follows: 0,
  adViews: null, organicViews: null, measuredAt: at('2026-12-06T08:00:00Z'), ...over,
});

function readers(over: Partial<Readers> = {}): Readers & { asked: string[] } {
  const asked: string[] = [];
  const none = async () => [];
  const base: Readers = {
    workspaces: async () => [{ workspaceId: WS, name: 'Kestrel Gym' }, { workspaceId: OTHER_WS, name: 'Harbour Dental' }],
    projects: none, tasks: none, plan: async () => null, leads: none, companies: none, stages: none, deals: none, followUps: none,
    templates: none, campaigns: none, leave: none, hours: none, invoices: none,
    social: vi.fn(async (ws: string) => {
      asked.push(`social:${ws}`);
      return {
        accounts: [
          { id: 'acc-ig', workspaceId: WS, provider: 'instagram', displayName: 'Kestrel Gym', status: 'connected' },
          { id: 'acc-fb', workspaceId: WS, provider: 'facebook', displayName: 'Kestrel Gym', status: 'connected' },
          { id: 'acc-x', workspaceId: WS, provider: 'x', displayName: 'kestrelgym', status: 'disconnected' },
          // Not of this workspace: never shown.
          { id: 'acc-hd', workspaceId: OTHER_WS, provider: 'instagram', displayName: 'Harbour Dental', status: 'connected' },
        ],
        posts: [
          { id: 'sc-1', workspaceId: WS, accountId: null, title: 'Spin class', body: 'New spin class every Monday at 7am.', status: 'draft', scheduledAt: null, publishedAt: null, media: null, createdAt: at('2026-12-05T10:00:00Z') },
          { id: 'sc-2', workspaceId: WS, accountId: 'acc-ig', title: 'Open day', body: 'Open day on Saturday.', status: 'scheduled', scheduledAt: at('2026-12-12T09:00:00Z'), publishedAt: null, media: PICTURE, createdAt: at('2026-12-04T10:00:00Z') },
          { id: 'sc-9', workspaceId: OTHER_WS, accountId: null, title: 'Whitening offer', body: 'Harbour Dental whitening.', status: 'draft', scheduledAt: null, publishedAt: null, media: null, createdAt: at('2026-12-05T10:00:00Z') },
        ],
      };
    }),
    socialNumbers: vi.fn(async (ws: string) => {
      asked.push(`numbers:${ws}`);
      return {
        posts: [
          perf({ id: 'fp-1', caption: 'Spin class launch', postType: 'reel', postedAt: at('2026-12-01T18:00:00Z'), views: 900, reach: 700, likes: 40, adViews: 300, organicViews: 600 }),
          perf({ id: 'fp-2', accountId: 'acc-fb', platform: 'facebook', caption: 'Yoga mornings', postedAt: at('2026-12-02T07:00:00Z'), views: 200, reach: 150, likes: 5 }),
          // A post of another workspace's account: never counted.
          perf({ id: 'fp-9', accountId: 'acc-hd', caption: 'Whitening offer', views: 99999, reach: 50000 }),
        ],
        snapshots: [],
      };
    }),
    autopilot: vi.fn(async (ws: string) => {
      asked.push(`autopilot:${ws}`);
      return {
        saved: true, mode: 'ask', postsPerWeek: 3, jobs: { waiting: 1, running: 1, done: 4, failed: 0 },
        notes: [
          { kind: 'trends', title: 'Latest trends', body: 'What people watch now.', data: { items: [{ title: 'New Year goals', line: 'People plan to get fit in January.' }] }, createdAt: '2026-12-06T08:00:00Z' },
          { kind: 'plan', title: 'Plan for next week', body: 'Three posts.', data: {}, createdAt: '2026-12-05T08:00:00Z' },
        ],
      };
    }),
    ...over,
  };
  return Object.assign(base, { asked });
}

const ENV: ReadEnv = {
  organizationId: ORG, organizationName: 'Kestrel Gym', workspaceId: WS, me: SAM, timeZone: 'Europe/London', now: at('2026-12-07T10:00:00Z'),
  rights: RIGHTS, focusProjectId: null, open: { projects: true, crm: true, email: true, invoices: true }, people: [], currency: 'GBP',
};

const section = (data: ReturnType<typeof dataFor>, name: string) => data.find((s) => s.name === name)?.lines ?? [];

describe('what the Social agent reads', () => {
  it('reads Social media of the workspace the person is in only, and shows nothing of another workspace', async () => {
    const r = readers();
    const steps: string[] = [];
    const ctx = await readFor('social', ENV, (t) => steps.push(t), r);
    expect(r.asked).toEqual(expect.arrayContaining([`social:${WS}`, `numbers:${WS}`, `autopilot:${WS}`]));
    expect(r.asked.some((a) => a.endsWith(OTHER_WS))).toBe(false);
    expect(ctx.social?.workspaceId).toBe(WS);
    expect(ctx.social?.accounts.map((a) => a.id)).toEqual(['acc-ig', 'acc-fb', 'acc-x']);
    expect(ctx.social?.posts.map((p) => p.id)).toEqual(['sc-1', 'sc-2']);
    const text = JSON.stringify(dataFor('social', ctx));
    expect(text).not.toMatch(/Harbour Dental|Whitening|99999/);
    expect(steps.some((s) => /post/.test(s))).toBe(true);
  });

  it('reads nothing of Social media when the person may not use it', async () => {
    const r = readers();
    const ctx = await readFor('social', { ...ENV, rights: { ...RIGHTS, canPostSocial: false } }, () => undefined, r);
    expect(r.asked).toEqual([]);
    expect(ctx.social).toBeUndefined();
  });

  it('sends the accounts, the posts, the results (as Social → Analytics counts them), the autopilot and the trends', async () => {
    const ctx = await readFor('social', ENV, () => undefined, readers());
    const data = dataFor('social', ctx);
    expect(section(data, 'social_accounts')).toEqual(['SA1 Instagram | Kestrel Gym | connected', 'SA2 Facebook | Kestrel Gym | connected', 'SA3 X | kestrelgym | not connected']);
    const posts = section(data, 'social_posts');
    expect(posts[0]).toMatch(/^SP1 Spin class \| draft \| no picture or video \| "New spin class every Monday at 7am\."/);
    expect(posts[1]).toMatch(/^SP2 Open day \| scheduled .*2026-12-12.* \| picture \| on Instagram/);
    const results = section(data, 'social_results').join('\n');
    expect(results).toMatch(/2 posts/);
    expect(results).toMatch(/1,100 views/);
    expect(results).toMatch(/Spin class launch/);
    expect(results).toMatch(/Best days/);
    expect(results).toMatch(/Best hours/);
    expect(results).toMatch(/300 views from ads and 600 normal views/);
    expect(section(data, 'social_autopilot').join('\n')).toMatch(/Ask me first.*3 posts a week/);
    expect(section(data, 'social_trends')).toEqual(['New Year goals: People plan to get fit in January.']);
    expect(section(data, 'you_may').join(' ')).toMatch(/You may make posts/);
  });
});

const social = (over: Partial<CtxSocial> = {}): CtxSocial => ({
  workspaceId: WS, workspaceName: 'Kestrel Gym',
  accounts: [
    { ref: 'SA1', id: 'acc-ig', provider: 'instagram', name: 'Kestrel Gym', connected: true },
    { ref: 'SA2', id: 'acc-fb', provider: 'facebook', name: 'Kestrel Gym', connected: true },
  ],
  posts: [
    { ref: 'SP1', id: 'sc-1', title: 'Spin class', text: 'New spin class every Monday at 7am.', status: 'draft', when: null, accountId: null, media: null, draft: true },
    { ref: 'SP2', id: 'sc-2', title: 'Open day', text: 'Open day on Saturday.', status: 'scheduled', when: '2026-12-12 09:00', accountId: 'acc-ig', media: PICTURE, draft: false },
  ],
  results: null, autopilot: null, trends: null,
  ...over,
});
const ctx = (over: Partial<AiCtx> = {}): AiCtx => {
  const base = teamCtx({ social: social(), nowMs: at('2026-12-07T10:00:00Z').getTime(), ...over });
  return { ...base, rights: { ...RIGHTS, ...(over.rights ?? {}) } };
};

const draft = { type: 'draft_social_post' as const, title: 'Spin class', text: 'Spin with us every Monday at 7am. First class free!' };
const schedule = { type: 'schedule_social_post' as const, post: 'SP1', accounts: null as string | null, date: '2026-12-11' as string | null, time: '09:00' as string | null };

describe('the Social agent plans', () => {
  // "Today" is the test team's Monday 7 December, for the yes too.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at('2026-12-07T10:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a post written for the person is saved as a draft in Social → Posts; nothing is posted', async () => {
    const plan = resolvePlan('social', [draft], ctx());
    expect(plan.items[0]).toMatchObject({ kind: 'draft_social_post', workspaceId: WS, danger: false });
    const services = { draftSocialPost: vi.fn(async () => ({ id: 'sc-new' })), scheduleSocialPosts: vi.fn(), publishSocialNow: vi.fn(), removeSocialDrafts: vi.fn() };
    const [result] = await applyItems(plan.items, ACTOR, services as unknown as AiServices);
    expect(result).toMatchObject({ ok: true, message: 'Saved as a draft. It was not posted.', link: { to: '/social', label: 'Open Social media' } });
    expect(services.draftSocialPost).toHaveBeenCalledWith({ organizationId: ORG, workspaceId: WS, title: 'Spin class', body: draft.text, userId: SAM.userId });
    expect(services.scheduleSocialPosts).not.toHaveBeenCalled();
    expect(services.publishSocialNow).not.toHaveBeenCalled();
  });

  it('putting a draft on the calendar is careful: in red, unticked, and only accounts that can take it', () => {
    const plan = resolvePlan('social', [schedule], ctx());
    const item = plan.items[0];
    expect(item).toMatchObject({ kind: 'schedule_social_post', danger: true, postId: 'sc-1', day: '2026-12-11', time: '09:00', workspaceId: WS });
    // Instagram needs a picture or a video: a post of words goes to Facebook only, and the plan says why.
    expect(item.kind === 'schedule_social_post' && item.accounts.map((a) => a.accountId)).toEqual(['acc-fb']);
    expect(plan.notes).toEqual(['Instagram: Instagram needs a picture or a video. So it was left out.']);
    expect(item.head).toBe('Schedule “Spin class” for Fri 11 Dec at 09:00 on Facebook');
    expect(item.details.join(' ')).toMatch(/only if you tick it/);
  });

  it('a draft this plan writes can be put on the calendar; it waits for the draft', () => {
    const plan = resolvePlan('social', [draft, { ...schedule, post: 'A1', accounts: 'SA2' }], ctx());
    expect(plan.items.map((i) => i.kind)).toEqual(['draft_social_post', 'schedule_social_post']);
    expect(plan.items[1]).toMatchObject({ needs: plan.items[0].id, postId: null, postItem: plan.items[0].id, danger: true });
  });

  it('is left out for a post that is not a draft, a time that is past, no account that can take it, or no right to post', () => {
    expect(resolvePlan('social', [{ ...schedule, post: 'SP2' }], ctx()).notes).toEqual(['“Open day” is not a draft, so it was not put on the calendar again.']);
    expect(resolvePlan('social', [{ ...schedule, accounts: 'SA2', date: '2026-12-06', time: '08:00' }], ctx()).notes).toEqual(['That time has passed, so the post was not put on the calendar.']);
    expect(resolvePlan('social', [{ ...schedule, accounts: 'SA1' }], ctx()).items).toEqual([]);
    expect(resolvePlan('social', [schedule], ctx({ rights: { ...RIGHTS, canPostSocial: false } }))).toEqual({ items: [], notes: ['Social media is not open for you, so the post was left out.'] });
    expect(resolvePlan('social', [{ ...schedule, post: 'SP7' }], ctx()).notes).toEqual(['A post to put on the calendar was left out: it could not be found.']);
  });

  it('nothing goes out before "Yes, do it"; then the draft is scheduled for the chosen accounts and taken out of the drafts', async () => {
    const plan = resolvePlan('social', [schedule], ctx());
    const services = { scheduleSocialPosts: vi.fn(async () => 'group-1'), removeSocialDrafts: vi.fn(async () => undefined), publishSocialNow: vi.fn(async () => undefined) };
    expect(services.scheduleSocialPosts).not.toHaveBeenCalled();
    const [result] = await applyItems(plan.items, ACTOR, services as unknown as AiServices);
    expect(result).toMatchObject({ ok: true, link: { to: '/social', label: 'Open Social media' } });
    expect(result.message).toMatch(/^Scheduled for Fri 11 Dec at 09:00/);
    const sent = (services.scheduleSocialPosts.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(sent).toMatchObject({ organizationId: ORG, workspaceId: WS, userId: SAM.userId, title: 'Spin class', body: 'New spin class every Monday at 7am.', media: null });
    expect((sent.scheduledAt as Date).getTime()).toBe(new Date(2026, 11, 11, 9, 0).getTime());
    expect((sent.posts as Array<{ accountId: string }>).map((p) => p.accountId)).toEqual(['acc-fb']);
    expect(services.removeSocialDrafts).toHaveBeenCalledWith(['sc-1']);
    expect(services.publishSocialNow).not.toHaveBeenCalled();
  });

  it('"post it now" is posted straight away after the yes', async () => {
    const plan = resolvePlan('social', [{ ...schedule, date: null, time: null }], ctx());
    expect(plan.items[0].head).toBe('Post now on Facebook: “Spin class”');
    expect(plan.items[0].danger).toBe(true);
    const services = { scheduleSocialPosts: vi.fn(async () => 'group-1'), removeSocialDrafts: vi.fn(async () => undefined), publishSocialNow: vi.fn(async () => undefined) };
    const [result] = await applyItems(plan.items, ACTOR, services as unknown as AiServices);
    expect(result.message).toBe('Posting now. A video can take a few minutes.');
    expect(((services.scheduleSocialPosts.mock.calls[0] as unknown[])[0] as { scheduledAt?: Date }).scheduledAt).toBeUndefined();
    expect(services.publishSocialNow).toHaveBeenCalledTimes(1);
  });

  it('a reel is the Social agent’s: planned with its cost shown before the yes, never made by the list', async () => {
    const reel = { type: 'make_media' as const, media: 'video' as const, seconds: 8, speaks: false, about: 'Spin class at Kestrel Gym', caption: 'Spin with us.' };
    const plan = resolvePlan('social', [reel], ctx());
    expect(plan.items[0]).toMatchObject({ kind: 'make_media', workspaceId: WS, agent: 'social' });
    expect(resolvePlan('email', [reel], ctx()).items).toEqual([]);
    const [result] = await applyItems(plan.items, ACTOR, {} as AiServices);
    expect(result.ok).toBe(false);
  });
});
