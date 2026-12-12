/**
 * The browser's side of the social media autopilot.
 *
 * What the autopilot found and made is read straight from the database (the
 * people of a workspace may read it). The switch and the brief are saved the
 * same way: the database lets only the owner and admins do that. Two things go
 * through the server: asking which parts are switched on, and "Run now".
 */
import { supabase } from '@/services/supabase/config';
import { creditsChanged } from '@/services/creditsSignal';
import {
  DEFAULT_SETTINGS, SETTING_LIMITS, STUDIO_JOB_LIKE, cleanCustom, cleanDays, cleanTimes, linkOf,
  type AutopilotCustom, type AutopilotMode, type AutopilotNote, type AutopilotReady, type AutopilotSettings, type FeedPost, type JobStatus,
  type MediaFormat, type NoteKind, type RunReport, type SiteReading, type VoiceChoice,
} from '../../../api/_social/shared/autopilot';
import { isPlatform, type PostMedia, type TikTokPrivacy } from '../../../api/_social/shared/platforms';
import { retextOptions } from '@/lib/socialCompose';
import type { SocialAccount, SocialContent } from '@/types/social';

type Row = Record<string, unknown>;

export const AUTOPILOT_FAILED_MESSAGE = 'The autopilot could not do that just now. Please try again.';
export const AUTOPILOT_NOT_SET_UP_MESSAGE = 'The autopilot is not set up yet. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';
const SIGNED_OUT_MESSAGE = 'Please sign in again.';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown): number => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : 0);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

const PRIVACY: TikTokPrivacy[] = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];

/** A row of the settings table as the screen works with it. */
export function settingsOfRow(r: Row | null): AutopilotSettings {
  if (!r) return { ...DEFAULT_SETTINGS, timezone: browserZone() };
  return {
    mode: (['off', 'ask', 'auto'] as AutopilotMode[]).includes(r.mode as AutopilotMode) ? (r.mode as AutopilotMode) : 'off',
    brief: text(r.brief), audience: text(r.audience), tone: text(r.tone), language: text(r.language) || DEFAULT_SETTINGS.language,
    postsPerWeek: Math.min(SETTING_LIMITS.postsMax, Math.max(SETTING_LIMITS.postsMin, Math.round(num(r.posts_per_week)) || DEFAULT_SETTINGS.postsPerWeek)),
    formats: strings(r.formats).filter((f): f is MediaFormat => f === 'image' || f === 'video'),
    voice: (['with', 'without', 'mixed'] as VoiceChoice[]).includes(r.voice as VoiceChoice) ? (r.voice as VoiceChoice) : 'mixed',
    accountIds: strings(r.account_ids),
    tiktokPrivacy: PRIVACY.includes(r.tiktok_privacy as TikTokPrivacy) ? (r.tiktok_privacy as TikTokPrivacy) : '',
    timezone: text(r.timezone) || browserZone(),
    retryWeak: r.retry_weak !== false,
    website: text(r.website),
    postDays: cleanDays(r.post_days),
    postTimes: cleanTimes(r.post_times),
    custom: cleanCustom(r.custom),
  };
}

/** The time zone of the person's own computer, for a workspace that has not chosen one. */
export function browserZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_SETTINGS.timezone; } catch { return DEFAULT_SETTINGS.timezone; }
}

export type AutopilotJobs = Record<JobStatus, number>;

/** One picture or video the maker was asked for: the posts of one idea share it. */
export type MediaJob = {
  id: string;
  groupId: string;
  kind: MediaFormat;
  status: JobStatus;
  /** How often it was sent to the maker. */
  attempts: number;
  error: string;
  /** When it was asked for, and when it last changed (a running job: when the maker started on it). */
  createdAt: string;
  updatedAt: string;
};

const JOB_STATUSES: JobStatus[] = ['waiting', 'running', 'done', 'failed'];

/** The rows of social_media_jobs as the screen reads them. A row without its idea is left out. */
export function mediaJobsOf(rows: Row[]): MediaJob[] {
  return rows.filter((r) => text(r.post_group_id) !== '').map((r) => ({
    id: text(r.id), groupId: text(r.post_group_id), kind: r.kind === 'video' ? 'video' : 'image',
    status: JOB_STATUSES.includes(r.status as JobStatus) ? (r.status as JobStatus) : 'waiting',
    attempts: Math.round(num(r.attempts)), error: text(r.error), createdAt: text(r.created_at), updatedAt: text(r.updated_at),
  }));
}

export type AutopilotData = {
  /** False until the owner has saved the settings once. */
  saved: boolean;
  settings: AutopilotSettings;
  playbook: string;
  /** What the autopilot read on the business's website. */
  siteNotes: string;
  notes: AutopilotNote[];
  feed: FeedPost[];
  jobs: AutopilotJobs;
  /** The latest pictures and videos asked for, newest first: what each post's file is doing. */
  media: MediaJob[];
  /** False when the saved row shows that the database cannot keep the newer options yet. */
  customReady: boolean;
};

/** The table is not there: the SQL has not been run yet. */
const missing = (error: { code?: string; message?: string } | null): boolean =>
  Boolean(error && (error.code === '42P01' || error.code === 'PGRST205' || /does not exist|schema cache/i.test(error.message ?? '')));

export async function loadAutopilot(workspaceId: string): Promise<AutopilotData> {
  const [settings, notes, feed, jobs] = await Promise.all([
    supabase.from('social_autopilot').select('*').eq('workspace_id', workspaceId).maybeSingle(),
    supabase.from('social_autopilot_notes').select('id, kind, title, body, data, created_at').eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(40),
    supabase.from('social_feed_posts').select('*').eq('workspace_id', workspaceId).order('posted_at', { ascending: false, nullsFirst: false }).limit(200),
    // The AI Studio's pictures and videos are no post's: they are left out (see packJobPrompt).
    supabase.from('social_media_jobs').select('id, post_group_id, kind, status, attempts, error, created_at, updated_at').eq('workspace_id', workspaceId).not('prompt', 'like', STUDIO_JOB_LIKE)
      .order('updated_at', { ascending: false }).limit(500),
  ]);
  const error = settings.error ?? notes.error ?? feed.error ?? jobs.error;
  if (error) throw new Error(missing(error) ? AUTOPILOT_NOT_SET_UP_MESSAGE : AUTOPILOT_FAILED_MESSAGE);

  const count: AutopilotJobs = { waiting: 0, running: 0, done: 0, failed: 0 };
  for (const j of (jobs.data ?? []) as Row[]) {
    const status = text(j.status) as JobStatus;
    if (status in count) count[status] += 1;
  }
  const row = (settings.data as Row | null) ?? null;
  return {
    saved: row !== null,
    settings: settingsOfRow(row),
    playbook: text(row?.playbook),
    siteNotes: text(row?.site_notes),
    notes: ((notes.data ?? []) as Row[]).map((n): AutopilotNote => ({
      id: text(n.id), kind: text(n.kind) as NoteKind, title: text(n.title), body: text(n.body),
      data: n.data && typeof n.data === 'object' && !Array.isArray(n.data) ? (n.data as Record<string, unknown>) : {}, createdAt: text(n.created_at),
    })),
    feed: ((feed.data ?? []) as Row[]).map((p): FeedPost => ({
      id: text(p.id), accountId: text(p.account_id), platform: text(p.platform), url: text(p.url), caption: text(p.caption), kind: text(p.kind),
      postedAt: text(p.posted_at) || null, contentId: text(p.content_id) || null,
      views: num(p.views), likes: num(p.likes), comments: num(p.comments), shares: num(p.shares), saves: num(p.saves), reach: num(p.reach),
    })),
    jobs: count,
    media: mediaJobsOf((jobs.data ?? []) as Row[]),
    // A row read with every column shows whether the newer column is there. Nothing saved yet: nothing to tell from.
    customReady: row === null || 'custom' in row,
  };
}

/** The database has no place for the newer options yet: the latest SQL has not been run. */
const noCustomColumn = (error: { code?: string; message?: string } | null): boolean =>
  Boolean(error && /\bcustom\b/i.test(error.message ?? '') && (error.code === 'PGRST204' || error.code === '42703' || /schema cache|does not exist/i.test(error.message ?? '')));

/**
 * Saves the switch, the brief and the owner's wishes. Only the owner and
 * admins are let through by the database. `customKept` is false when the
 * database could not keep the newer options yet: everything else was saved.
 */
export async function saveAutopilot(organizationId: string, workspaceId: string, s: AutopilotSettings, userId?: string, read?: { siteNotes: string }): Promise<{ customKept: boolean }> {
  const custom = cleanCustom(s.custom);
  const values = {
    retry_weak: s.retryWeak, website: s.website.trim().slice(0, SETTING_LIMITS.website), post_days: cleanDays(s.postDays), post_times: cleanTimes(s.postTimes),
    // The website was just read for the form: what it said is kept, so the autopilot does not read it a second time.
    ...(read ? { site_notes: read.siteNotes.slice(0, SETTING_LIMITS.siteNotes), site_at: new Date().toISOString() } : {}),
    workspace_id: workspaceId, organization_id: organizationId, mode: s.mode,
    brief: s.brief.trim().slice(0, SETTING_LIMITS.brief), audience: s.audience.trim().slice(0, SETTING_LIMITS.audience),
    tone: s.tone.trim().slice(0, SETTING_LIMITS.tone), language: s.language.trim().slice(0, SETTING_LIMITS.language) || DEFAULT_SETTINGS.language,
    posts_per_week: Math.min(SETTING_LIMITS.postsMax, Math.max(SETTING_LIMITS.postsMin, Math.round(s.postsPerWeek) || DEFAULT_SETTINGS.postsPerWeek)),
    formats: s.formats, voice: s.voice, account_ids: s.accountIds, tiktok_privacy: s.tiktokPrivacy,
    // No dollar budget: the team's credits are the only limit. The old budget column is left as it is.
    timezone: s.timezone || browserZone(),
    updated_by: userId ?? null, updated_at: new Date().toISOString(),
  };
  // A link is kept the way it will be written into a post.
  const withCustom = { ...values, custom: { ...custom, link: linkOf(custom.link) || custom.link } };
  let customKept = true;
  let { error } = await supabase.from('social_autopilot').upsert(withCustom, { onConflict: 'workspace_id' });
  if (noCustomColumn(error)) {
    // Everything the database knows is still saved; the screen says what is missing.
    customKept = false;
    ({ error } = await supabase.from('social_autopilot').upsert(values, { onConflict: 'workspace_id' }));
  }
  if (error) {
    if (missing(error)) throw new Error(AUTOPILOT_NOT_SET_UP_MESSAGE);
    throw new Error(error.code === '42501' ? 'Only the owner or an admin can change the autopilot.' : 'The settings could not be saved. Please try again.');
  }
  return { customKept };
}

export const PICK_FAILED_MESSAGE = 'Your pick could not be saved. Please try again.';

/**
 * Saves the trends picked to follow, and the owner's own. Only the wishes are
 * written (`custom`: pass the saved ones with the new picks), so settings
 * still being typed in the form are not saved with them. Only the owner and
 * admins are let through by the database, as for the settings.
 */
export async function saveTrendPicks(workspaceId: string, custom: AutopilotCustom, userId?: string): Promise<void> {
  const { data, error } = await supabase.from('social_autopilot')
    .update({ custom: cleanCustom(custom), updated_by: userId ?? null, updated_at: new Date().toISOString() })
    .eq('workspace_id', workspaceId).select('workspace_id');
  // No row changed: the database let nobody through (or nothing is saved yet).
  if (error?.code === '42501' || (!error && Array.isArray(data) && data.length === 0)) throw new Error('Only the owner or an admin can change the autopilot.');
  if (error) throw new Error(PICK_FAILED_MESSAGE);
}

async function call<T>(route: 'ready' | 'run' | 'remake' | 'improve' | 'learn' | 'trends', body?: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error(SIGNED_OUT_MESSAGE);
  const response = await fetch(`/api/social/autopilot/${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const answer = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(typeof answer.error === 'string' && answer.error ? answer.error : AUTOPILOT_FAILED_MESSAGE);
  if (body !== undefined) creditsChanged();
  return answer;
}

/**
 * Which parts the site has switched on: writing, pictures and videos, posting;
 * and `mediaPaused`: pictures and videos are switched on but paused for now
 * (the maker has no credit), so offer the simple video instead.
 */
export const autopilotReady = (): Promise<AutopilotReady> => call<AutopilotReady>('ready');

/** One run for this workspace, now. It can take a few minutes when it plans a week. */
export const runAutopilot = (workspaceId: string): Promise<RunReport> => call<RunReport>('run', { workspaceId });

/**
 * Says yes to posts the autopilot made. Each goes out at its planned time, or
 * now when that time has passed.
 */
export async function approveAutopilotPosts(posts: Array<{ id: string; scheduledAt: Date | null }>, userId?: string, now: Date = new Date()): Promise<void> {
  for (const post of posts) {
    const when = post.scheduledAt && post.scheduledAt.getTime() > now.getTime() ? post.scheduledAt : now;
    const { error } = await supabase.from('social_content')
      .update({ status: 'scheduled', scheduled_at: when.toISOString(), approved_by: userId ?? null, approved_at: now.toISOString(), last_error: null })
      .eq('id', post.id).eq('status', 'in_review');
    if (error) throw new Error('The post could not be approved. Please try again.');
  }
}

/**
 * "Post now": a post that waits for a yes is approved and set for now; a planned
 * post is moved to now (who approved it stays). Posts that are out already or
 * still being made are left alone. The caller then asks the server to send the
 * due posts (runSocialPublish), so it does not wait for the five-minute run.
 */
export async function postAutopilotNow(posts: Array<{ id: string; status: string }>, userId?: string, now: Date = new Date()): Promise<void> {
  const at = now.toISOString();
  for (const post of posts) {
    let result: { error: unknown } | null = null;
    if (post.status === 'in_review') {
      result = await supabase.from('social_content')
        .update({ status: 'scheduled', scheduled_at: at, approved_by: userId ?? null, approved_at: at, last_error: null })
        .eq('id', post.id).eq('status', 'in_review');
    } else if (post.status === 'scheduled') {
      result = await supabase.from('social_content').update({ scheduled_at: at }).eq('id', post.id).eq('status', 'scheduled');
    }
    if (result?.error) throw new Error('The post could not be sent just now. Please try again.');
  }
}

/** Looks the latest trends up now, whatever their turn is. It takes a minute or two. */
export const refreshAutopilotTrends = async (workspaceId: string): Promise<void> => {
  await call<{ ok: boolean }>('trends', { workspaceId });
};

/** Reads the business's website and proposes what to fill in. It takes up to two minutes. */
export const learnFromWebsite = (workspaceId: string, website: string): Promise<SiteReading> => call<SiteReading>('learn', { workspaceId, website });

/** Has the picture or video of one idea made again. `spoken` (videos): the voice's words, "" for no voice. */
export const remakeAutopilotMedia = async (workspaceId: string, groupId: string, change: string, spoken?: string): Promise<void> => {
  await call<{ ok: boolean }>('remake', { workspaceId, groupId, change, ...(spoken === undefined ? {} : { spoken }) });
};

/** A second try for a post that is out: a better version, posted as a new post. */
export const improveAutopilotPost = async (workspaceId: string, contentId: string): Promise<void> => {
  await call<{ ok: boolean }>('improve', { workspaceId, contentId });
};

const STILL_OPEN = ['draft', 'in_review', 'scheduled'];

export type PostEdit = { title: string; caption: string; tags: string[]; scheduledAt: Date | null };

/**
 * Changes the words and the time of the posts of one idea that are not out
 * yet. Each account's own part (a YouTube title, a caption with hashtags) is
 * written again from the new words.
 */
export async function saveAutopilotText(posts: SocialContent[], accounts: SocialAccount[], edit: PostEdit): Promise<void> {
  const shared = { title: edit.title.trim(), text: edit.caption.trim(), tags: edit.tags };
  for (const post of posts) {
    const account = accounts.find((a) => a.id === post.accountId);
    const options = account && isPlatform(account.provider) ? retextOptions(account.provider, post.options, shared) : post.options;
    const { error } = await supabase.from('social_content').update({
      title: shared.title.slice(0, 200) || post.title, body: shared.text, options,
      ...(edit.scheduledAt ? { scheduled_at: edit.scheduledAt.toISOString() } : {}),
      ...(post.idea ? { idea: { ...post.idea, tags: edit.tags } } : {}),
    }).eq('id', post.id).in('status', STILL_OPEN);
    if (error) throw new Error('The changes could not be saved. Please try again.');
  }
}

/**
 * Puts the person's own picture or video on the posts of one idea. A post
 * that was still waiting for the autopilot's file now waits for a yes instead.
 */
export async function setAutopilotMedia(posts: SocialContent[], media: PostMedia): Promise<void> {
  for (const post of posts) {
    const { error } = await supabase.from('social_content').update({
      media: [media], media_urls: [media.url], last_error: null, ...(post.status === 'draft' ? { status: 'in_review' } : {}),
    }).eq('id', post.id).in('status', STILL_OPEN);
    if (error) throw new Error('The file could not be put on the post. Please try again.');
  }
}
