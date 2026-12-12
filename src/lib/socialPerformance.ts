// How the posts on a workspace's own pages did: the figures the top of the
// Analytics tab shows. Plain logic over the posts read from the pages (also
// the ones not made here) and their daily records.
import { dayKey, WEEKDAYS, DAYS_MAX, weekDays, type Span } from '@/lib/socialInsights';
import { isShortVideo, type PostType } from '../../api/_social/shared/performance';

export type PerfPost = {
  id: string;
  accountId: string;
  platform: string;
  url: string;
  caption: string;
  postType: PostType;
  postedAt: Date | null;
  views: number;
  reach: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
  impressions: number;
  /** Watch time of all its views together, and of one view on average, in seconds. 0: not given. */
  watchSeconds: number;
  avgWatchSeconds: number;
  follows: number;
  /** Views from ads and normal views, where the platform said which is which. Null: it did not say. */
  adViews: number | null;
  organicViews: number | null;
  /** When its numbers were read last. */
  measuredAt: Date | null;
};

/** A post's numbers as they stood on one day ("2026-11-20"). They only grow. */
export type PerfSnapshot = { postId: string; day: string; views: number; reach: number };

export type TypeRow = { type: PostType | 'reel'; name: string; posts: number; avgViews: number; avgEngagement: number; rate: number | null };

/** One platform's posts of the chosen days, added up. */
export type PlatformRow = { platform: string; posts: number; views: number; reach: number; engagement: number; rate: number | null };

/** One platform's views from ads against its normal views. `reported`: at least one of its posts said which is which. */
export type AdPlatformRow = { platform: string; reported: boolean; posts: number; of: number; adViews: number; organicViews: number; share: number | null };

/** Views from ads against normal views, over the posts whose platform said which is which. */
export type AdViews = { any: boolean; posts: number; adViews: number; organicViews: number; share: number | null; byPlatform: AdPlatformRow[] };

/** The same figures for the same number of days just before the chosen ones. */
export type Before = { days: number; posts: number; views: number; reach: number; engagement: number };

export type Performance = {
  /** Posts went out in the chosen days (on the chosen platform). */
  any: boolean;
  /** Any post was ever read from the pages. */
  known: boolean;
  /** When the numbers were read last. */
  readAt: Date | null;
  totals: { posts: number; views: number; reach: number; engagement: number; rate: number | null; saves: number; shares: number; follows: number; impressions: number };
  reels: { count: number; views: number; avgViews: number; avgWatchSeconds: number | null; rate: number | null; best: PerfPost[]; weakest: PerfPost[] };
  types: TypeRow[];
  /** The best posts of the chosen days, the most views first (the people reached where a platform gives no views). */
  top: PerfPost[];
  /** The platforms side by side, the most views first. */
  byPlatform: PlatformRow[];
  /** Views from ads against normal views. */
  ads: AdViews;
  /** The same number of days just before, to compare the totals with. */
  before: Before;
  overTime: { grouped: 'day' | 'week'; days: Array<{ key: string; label: string; views: number }>; any: boolean };
  byWeekday: Array<{ label: string; posts: number; avgViews: number }>;
  byHour: Array<{ hour: number; posts: number; avgViews: number }>;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;
/** A reel younger than this has not had the time to be called weak. */
export const WEAK_AFTER_MS = 2 * DAY_MS;
/** How many reels the best and the weakest lists hold. */
export const REELS_LISTED = 3;
/** How many posts the top posts list holds. */
export const TOP_LISTED = 10;

/** Likes, comments, shares and saves: the people who did something. */
export const engagementOf = (p: PerfPost): number => p.likes + p.comments + p.shares + p.saves;
/** What a post is measured against: the people reached, or its views where a platform gives no reach. */
const baseOf = (p: PerfPost): number => (p.reach > 0 ? p.reach : p.views);
/** Views where a platform gives them, else the people reached. */
const scoreOf = (p: PerfPost): number => (p.views > 0 ? p.views : p.reach);

/** Engagement against the people reached, in percent. Null when nothing was reached. */
function rateOf(posts: PerfPost[]): number | null {
  const counted = posts.filter((p) => baseOf(p) > 0);
  const base = counted.reduce((s, p) => s + baseOf(p), 0);
  return base > 0 ? (counted.reduce((s, p) => s + engagementOf(p), 0) / base) * 100 : null;
}

const sum = (posts: PerfPost[], pick: (p: PerfPost) => number): number => posts.reduce((s, p) => s + pick(p), 0);
const avg = (posts: PerfPost[], pick: (p: PerfPost) => number): number => (posts.length ? sum(posts, pick) / posts.length : 0);

const TYPE_ORDER: Array<{ type: TypeRow['type']; name: string; has: (t: PostType) => boolean }> = [
  { type: 'reel', name: 'Reels and short videos', has: isShortVideo },
  { type: 'video', name: 'Other videos', has: (t) => t === 'video' },
  { type: 'carousel', name: 'Carousels', has: (t) => t === 'carousel' },
  { type: 'image', name: 'Pictures', has: (t) => t === 'image' },
  { type: 'story', name: 'Stories', has: (t) => t === 'story' },
  { type: '', name: 'Other posts', has: (t) => t === '' },
];

const atNoon = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);
const fromKey = (key: string): Date => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12); };

/** Views gained on each day: one day's record less the one before. A post's first record counts only when it was read soon after it went out. */
function gains(posts: Map<string, PerfPost>, snapshots: PerfSnapshot[]): Map<string, number> {
  const byPost = new Map<string, PerfSnapshot[]>();
  for (const s of snapshots) {
    if (!posts.has(s.postId)) continue;
    const list = byPost.get(s.postId);
    if (list) list.push(s); else byPost.set(s.postId, [s]);
  }
  const out = new Map<string, number>();
  const add = (day: string, n: number) => { if (n > 0) out.set(day, (out.get(day) ?? 0) + n); };
  for (const [id, list] of byPost) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    const post = posts.get(id) as PerfPost;
    const first = list[0];
    const fresh = post.postedAt !== null && fromKey(first.day).getTime() - atNoon(post.postedAt).getTime() <= DAY_MS;
    if (fresh) add(first.day, first.views);
    for (let i = 1; i < list.length; i += 1) add(list[i].day, list[i].views - list[i - 1].views);
  }
  return out;
}

/** Whether a post says which of its views came from ads. */
export const hasAdSplit = (p: PerfPost): boolean => p.adViews != null && p.organicViews != null;

/** The share from ads, in percent. Null when there are no views to share. */
const shareOf = (ad: number, organic: number): number | null => (ad + organic > 0 ? (ad / (ad + organic)) * 100 : null);

/** Views from ads against normal views of these posts, also for each platform (in the order given). */
function adViewsIn(posts: PerfPost[], platforms: string[]): AdViews {
  const split = posts.filter(hasAdSplit);
  const adViews = sum(split, (p) => p.adViews ?? 0);
  const organicViews = sum(split, (p) => p.organicViews ?? 0);
  const byPlatform = platforms.map((platform): AdPlatformRow => {
    const of = posts.filter((p) => p.platform === platform);
    const told = of.filter(hasAdSplit);
    const ad = sum(told, (p) => p.adViews ?? 0);
    const organic = sum(told, (p) => p.organicViews ?? 0);
    return { platform, reported: told.length > 0, posts: told.length, of: of.length, adViews: ad, organicViews: organic, share: shareOf(ad, organic) };
  });
  return { any: split.length > 0, posts: split.length, adViews, organicViews, share: shareOf(adViews, organicViews), byPlatform };
}

export function performance(all: PerfPost[], snapshots: PerfSnapshot[], span: Span, platform: string, now: Date = new Date()): Performance {
  const onPlatform = platform ? all.filter((p) => p.platform === platform) : all;
  const from = span.from.getTime();
  const to = span.to.getTime() + 60_000;
  const posts = onPlatform.filter((p) => p.postedAt !== null && p.postedAt.getTime() >= from && p.postedAt.getTime() < to);

  const read = all.reduce<number>((latest, p) => Math.max(latest, p.measuredAt?.getTime() ?? 0), 0);

  // The reels and short videos.
  const reels = posts.filter((p) => isShortVideo(p.postType));
  const timed = reels.filter((p) => p.watchSeconds > 0 && p.views > 0);
  const best = [...reels].sort((a, b) => b.views - a.views).slice(0, REELS_LISTED);
  const weakest = reels
    .filter((p) => !best.includes(p) && p.postedAt !== null && now.getTime() - p.postedAt.getTime() >= WEAK_AFTER_MS)
    .sort((a, b) => a.views - b.views)
    .slice(0, REELS_LISTED);

  // The best posts of these days, of every kind.
  const top = [...posts].sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, TOP_LISTED);

  // The platforms side by side.
  const platforms = new Map<string, PerfPost[]>();
  for (const post of posts) {
    const list = platforms.get(post.platform);
    if (list) list.push(post); else platforms.set(post.platform, [post]);
  }
  const byPlatform: PlatformRow[] = [...platforms].map(([name, of]) => ({
    platform: name, posts: of.length, views: sum(of, (x) => x.views), reach: sum(of, (x) => x.reach), engagement: sum(of, engagementOf), rate: rateOf(of),
  })).sort((a, b) => b.views - a.views || b.reach - a.reach);

  // Views from ads against normal views: only the posts that say which is which.
  const ads = adViewsIn(posts, byPlatform.map((row) => row.platform));

  // The same length of time just before, to compare with.
  const length = to - from;
  const earlier = onPlatform.filter((x) => x.postedAt !== null && x.postedAt.getTime() >= from - length && x.postedAt.getTime() < from);
  const before: Before = {
    days: Math.max(1, Math.round(length / DAY_MS)),
    posts: earlier.length, views: sum(earlier, (x) => x.views), reach: sum(earlier, (x) => x.reach), engagement: sum(earlier, engagementOf),
  };

  // The kinds of post side by side, the one with the most views first.
  const types: TypeRow[] = TYPE_ORDER.map(({ type, name, has }) => {
    const of = posts.filter((p) => has(p.postType));
    return { type, name, posts: of.length, avgViews: avg(of, scoreOf), avgEngagement: avg(of, engagementOf), rate: rateOf(of) };
  }).filter((t) => t.posts > 0).sort((a, b) => b.avgViews - a.avgViews);

  // Views gained each day of the span (or each week of a long one).
  const firstDay = atNoon(span.from);
  const days = Math.round((atNoon(span.to).getTime() - firstDay.getTime()) / DAY_MS) + 1;
  const grouped: 'day' | 'week' = days > DAYS_MAX ? 'week' : 'day';
  const bucketOf = (d: Date): string => (grouped === 'day' ? dayKey(d) : dayKey(weekDays(d)[0]));
  const buckets = new Map<string, { key: string; label: string; views: number }>();
  for (let i = 0; i < Math.min(days, 800); i += 1) {
    const day = new Date(firstDay.getFullYear(), firstDay.getMonth(), firstDay.getDate() + i, 12);
    const key = bucketOf(day);
    if (!buckets.has(key)) {
      const start = grouped === 'day' ? day : weekDays(day)[0];
      buckets.set(key, { key, label: `${start.getDate()} ${MONTHS[start.getMonth()]}`, views: 0 });
    }
  }
  for (const [day, n] of gains(new Map(onPlatform.map((p) => [p.id, p])), snapshots)) {
    const bucket = buckets.get(bucketOf(fromKey(day)));
    if (bucket) bucket.views += n;
  }
  const overDays = [...buckets.values()];

  // On which days and at which hours a post does best, on average.
  const byWeekday = WEEKDAYS.map((label, i) => {
    const of = posts.filter((p) => ((p.postedAt as Date).getDay() + 6) % 7 === i);
    return { label, posts: of.length, avgViews: avg(of, scoreOf) };
  });
  const byHour = Array.from({ length: 24 }, (_, hour) => {
    const of = posts.filter((p) => (p.postedAt as Date).getHours() === hour);
    return { hour, posts: of.length, avgViews: avg(of, scoreOf) };
  });

  return {
    any: posts.length > 0,
    known: all.length > 0,
    readAt: read > 0 ? new Date(read) : null,
    totals: {
      posts: posts.length,
      views: sum(posts, (p) => p.views),
      reach: sum(posts, (p) => p.reach),
      engagement: sum(posts, engagementOf),
      rate: rateOf(posts),
      saves: sum(posts, (p) => p.saves),
      shares: sum(posts, (p) => p.shares),
      follows: sum(posts, (p) => p.follows),
      impressions: sum(posts, (p) => p.impressions),
    },
    reels: {
      count: reels.length,
      views: sum(reels, (p) => p.views),
      avgViews: avg(reels, (p) => p.views),
      avgWatchSeconds: timed.length ? sum(timed, (p) => p.watchSeconds) / sum(timed, (p) => p.views) : null,
      rate: rateOf(reels),
      best,
      weakest,
    },
    types,
    top,
    byPlatform,
    ads,
    before,
    overTime: { grouped, days: overDays, any: overDays.some((d) => d.views > 0) },
    byWeekday,
    byHour,
  };
}

/**
 * A total against the same number of days just before: "Up 12% on the 30
 * days before", "Down 5% ...", "Same as ...", or "Nothing in ..." when there
 * was nothing then to compare with.
 */
export function changeText(now: number, before: number, days: number): { text: string; tone: 'up' | 'down' | 'same' } {
  const span = days === 1 ? 'the day before' : `the ${days} days before`;
  if (before <= 0) return { text: `Nothing in ${span}`, tone: 'same' };
  const change = Math.round(((now - before) / before) * 100);
  if (change > 0) return { text: `Up ${change.toLocaleString()}% on ${span}`, tone: 'up' };
  if (change < 0) return { text: `Down ${Math.abs(change).toLocaleString()}% on ${span}`, tone: 'down' };
  return { text: `Same as ${span}`, tone: 'same' };
}

/** Seconds as people say them: "6.5 s", "2 min 5 s", "3 h 20 min". */
export function watchTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `${seconds < 10 ? Math.round(seconds * 10) / 10 : Math.round(seconds)} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) { const s = Math.round(seconds - minutes * 60); return s ? `${minutes} min ${s} s` : `${minutes} min`; }
  const hours = Math.floor(minutes / 60);
  const rest = minutes - hours * 60;
  return rest ? `${hours.toLocaleString()} h ${rest} min` : `${hours.toLocaleString()} h`;
}

/** A share in percent with one decimal: "4.2%". */
export const percent = (value: number | null): string => (value === null ? '—' : `${(Math.round(value * 10) / 10).toLocaleString()}%`);
