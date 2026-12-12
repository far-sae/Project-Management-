// The numbers of a workspace's own pages, for the Analytics tab: every post
// read from the pages (also the ones not made here) and its daily records.
// Before migration 238 the posts carry the six numbers only; before 207 there
// is nothing to read, and nothing is shown.
import { supabase } from './config';
import type { PerfPost, PerfSnapshot } from '@/lib/socialPerformance';
import { storedPostType } from '../../../api/_social/shared/performance';
import { adSplitOf } from '../../../api/_social/shared/adSplit';

type Row = Record<string, unknown>;

const PAGE = 1000;
/** At most this many rows of one table are read: 20 pages. */
const PAGES = 20;

const num = (value: unknown): number => { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : 0; };
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const dateOrNull = (value: unknown): Date | null => { const t = typeof value === 'string' ? Date.parse(value) : NaN; return Number.isFinite(t) ? new Date(t) : null; };

const isMissingTable = (error: { code?: string; message?: string }): boolean =>
  error.code === '42P01' || error.code === 'PGRST205' || /does not exist|could not find the table/i.test(error.message ?? '');

/** Every row a query gives, page after page. A table that is not there gives none. */
async function allRows(read: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { code?: string; message?: string } | null }>): Promise<Row[]> {
  const out: Row[] = [];
  for (let page = 0; page < PAGES; page += 1) {
    const { data, error } = await read(page * PAGE, page * PAGE + PAGE - 1);
    if (error) {
      if (isMissingTable(error)) return [];
      throw new Error('The numbers of your pages could not be loaded.');
    }
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/** A kept count, or null when nothing was kept. */
const keptOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Views from ads and normal views: as kept (migration 288), else from the raw numbers, else not known. */
function adViewsOf(r: Row): { adViews: number | null; organicViews: number | null } {
  const ad = keptOrNull(r.ad_views);
  const organic = keptOrNull(r.organic_views);
  if (ad !== null && organic !== null) return { adViews: ad, organicViews: organic };
  const split = adSplitOf(r.metrics);
  return split ? { adViews: split.paidViews, organicViews: split.organicViews } : { adViews: null, organicViews: null };
}

export const mapPerfPost = (r: Row): PerfPost => ({
  id: text(r.id), accountId: text(r.account_id), platform: text(r.platform), url: text(r.url), caption: text(r.caption),
  postType: storedPostType({ postType: text(r.post_type), kind: text(r.kind), platform: text(r.platform), url: text(r.url) }),
  postedAt: dateOrNull(r.posted_at),
  views: num(r.views), reach: num(r.reach), likes: num(r.likes), comments: num(r.comments), shares: num(r.shares), saves: num(r.saves),
  impressions: num(r.impressions), watchSeconds: num(r.watch_seconds), avgWatchSeconds: num(r.avg_watch_seconds), follows: num(r.follows),
  ...adViewsOf(r),
  measuredAt: dateOrNull(r.measured_at),
});

/** The posts of the pages, and their daily records since `since`. */
export async function listSocialPerformance(workspaceId: string, since: Date): Promise<{ posts: PerfPost[]; snapshots: PerfSnapshot[] }> {
  const day = since.toISOString().slice(0, 10);
  const [posts, snapshots] = await Promise.all([
    allRows((from, to) => supabase.from('social_feed_posts').select('*').eq('workspace_id', workspaceId).order('posted_at', { ascending: false }).range(from, to)),
    allRows((from, to) => supabase.from('social_feed_snapshots').select('feed_post_id, taken_on, views, reach').eq('workspace_id', workspaceId).gte('taken_on', day).order('taken_on').range(from, to)),
  ]);
  return {
    posts: posts.map(mapPerfPost),
    snapshots: snapshots.map((s): PerfSnapshot => ({ postId: text(s.feed_post_id), day: text(s.taken_on).slice(0, 10), views: num(s.views), reach: num(s.reach) })),
  };
}

export const REFRESH_FAILED_MESSAGE = 'The numbers cannot be brought up to date just now. Please try again later.';

export type NumbersRead = { accounts: number; read: number; reconnect: string[] };

/** "Refresh numbers": reads every connected page of the workspace now. The server allows it once every fifteen minutes. */
export async function refreshSocialNumbers(workspaceId: string): Promise<NumbersRead> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Please sign in again.');
  const response = await fetch('/api/social/autopilot/numbers', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspaceId }),
  });
  const answer = (await response.json().catch(() => ({}))) as Partial<NumbersRead> & { error?: unknown };
  if (!response.ok) throw new Error(typeof answer.error === 'string' && answer.error ? answer.error : REFRESH_FAILED_MESSAGE);
  return { accounts: num(answer.accounts), read: num(answer.read), reconnect: Array.isArray(answer.reconnect) ? answer.reconnect.filter((n): n is string => typeof n === 'string') : [] };
}
