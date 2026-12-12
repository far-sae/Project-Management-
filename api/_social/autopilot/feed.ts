/**
 * Reading a page's own posts and their numbers from the posting service.
 *
 * The feed of an account is every post on it, also the ones that were not made
 * here. Each platform names its numbers in its own way (TikTok says
 * "view_count", Instagram "views", Facebook "video_views", YouTube
 * "viewCount" as text). `numbersOf` brings them down to the same six, so posts
 * can be compared and kept in one table; `moreNumbersOf` adds impressions,
 * watch time and new followers where a platform gives them. Every name is
 * matched without case or separators.
 */
import { NO_NUMBERS, type PostNumbers } from "../shared/autopilot.js";
import { serviceCall, type ServiceDeps } from "../service.js";
import { postTypeOf, type PostType } from "../shared/performance.js";
import { adSplitOf } from "../shared/adSplit.js";

export { adSplitOf, type AdSplit } from "../shared/adSplit.js";

const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** A number as a platform may give it: a number, or a number written as text ("1234", as YouTube does). */
function real(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\s*\d+(\.\d+)?\s*$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** A name without case or separators: "viewCount", "view_count" and "View Count" are one name. */
const squash = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * One group of numbers by squashed name. A platform that gives a list of
 * named values ({ name: "reach", values: [{ value: 70 }] }, as the Graph API
 * does) has them taken out of the list.
 */
function groupOf(value: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const put = (name: string, v: unknown) => {
    const n = real(v);
    if (n !== null && !out.has(squash(name))) out.set(squash(name), n);
  };
  const g = obj(value);
  for (const [name, v] of Object.entries(g)) put(name, v);
  const listed = Array.isArray(value) ? value : Array.isArray(g.data) ? g.data : [];
  for (const item of listed.slice(0, 100)) {
    const named = obj(item);
    const name = text(named.name);
    if (!name) continue;
    const values = Array.isArray(named.values) ? named.values : [];
    put(name, values.length ? obj(values[values.length - 1]).value : named.value ?? named.total_value);
  }
  return out;
}

/** The groups a post's numbers may sit in: X keeps them one level down, in up to three groups. */
const groupsOf = (metrics: unknown): Array<Map<string, number>> => {
  const m = obj(metrics);
  return [metrics, m.organic_metrics, m.public_metrics, m.non_public_metrics, m.lifetime_metrics].map(groupOf);
};

/** The first of these names that holds a real number above 0, in one group. */
function pick(from: Map<string, number>, names: string[]): number {
  for (const name of names) {
    const value = from.get(squash(name));
    if (value !== undefined && value > 0) return value;
  }
  return 0;
}

/** The fullest group's value: the most any group holds. */
const most = (groups: Array<Map<string, number>>, names: string[]): number => Math.max(0, ...groups.map((g) => pick(g, names)));

const NAMES: Record<keyof PostNumbers, string[]> = {
  views: ["views", "plays", "video_views", "view_count", "media_views", "ig_reels_aggregated_all_plays_count", "post_video_views", "total_video_views", "play_count", "impression_count", "impressions", "impression"],
  likes: ["likes", "like_count", "reactions_total", "post_reactions_by_type_total", "reactions", "reaction", "favorite_count"],
  comments: ["comments", "comment_count", "comment", "reply_count", "replies"],
  shares: ["shares", "share_count", "retweet_count", "reposts", "repost_count"],
  saves: ["saved", "saves", "save_count", "favorites", "save", "bookmark_count", "bookmarks"],
  reach: ["reach", "unique_impressions", "post_impressions_unique", "unique_impressions_count", "unique_views"],
};

/** A platform's own figures for one post, as our six numbers. Anything missing is 0. */
export function numbersOf(metrics: unknown): PostNumbers {
  const groups = groupsOf(metrics);
  const out: PostNumbers = { ...NO_NUMBERS };
  for (const key of Object.keys(NAMES) as Array<keyof PostNumbers>) out[key] = Math.floor(most(groups, NAMES[key]));
  return out;
}

/** The numbers beyond the six: impressions, watch time (in seconds) and new followers. */
export type MoreNumbers = { impressions: number; watchSeconds: number; avgWatchSeconds: number; follows: number };
export const NO_MORE: MoreNumbers = { impressions: 0, watchSeconds: 0, avgWatchSeconds: 0, follows: 0 };

/**
 * Watch time, under each name the unit it is given in. Instagram and Facebook
 * give milliseconds, TikTok seconds, YouTube Analytics seconds and minutes.
 * A name of no known platform is taken as seconds.
 */
const TOTAL_WATCH: Array<[string, number]> = [
  ["ig_reels_video_view_total_time", 0.001], ["post_video_view_time", 0.001], ["total_video_view_time", 0.001], ["video_view_time", 0.001],
  ["total_time_watched", 1], ["total_watch_time", 1], ["watch_time", 1], ["total_watch_time_seconds", 1],
  ["estimated_minutes_watched", 60], ["watch_time_minutes", 60],
];
const AVG_WATCH: Array<[string, number]> = [
  ["ig_reels_avg_watch_time", 0.001], ["post_video_avg_time_watched", 0.001], ["video_avg_time_watched", 0.001],
  ["average_time_watched", 1], ["avg_time_watched", 1], ["avg_watch_time", 1], ["average_watch_time", 1], ["average_view_duration", 1], ["avg_view_duration", 1],
];
const IMPRESSIONS = ["impressions", "impression_count", "impression", "post_impressions"];
const FOLLOWS = ["follows", "followers_gained", "new_followers", "follower_gain", "subscribers_gained", "follows_count"];

const inSeconds = (groups: Array<Map<string, number>>, names: Array<[string, number]>): number => {
  for (const [name, unit] of names) {
    const value = most(groups, [name]);
    if (value > 0) return value * unit;
  }
  return 0;
};

const round = (n: number, places: number): number => Math.round(n * 10 ** places) / 10 ** places;

/** Impressions, watch time and follows of one post. Anything missing is 0. */
export function moreNumbersOf(metrics: unknown): MoreNumbers {
  const groups = groupsOf(metrics);
  const views = most(groups, NAMES.views.filter((n) => !IMPRESSIONS.includes(n)));
  let watch = inSeconds(groups, TOTAL_WATCH);
  let avg = inSeconds(groups, AVG_WATCH);
  // One from the other, where a platform gives only one of them.
  if (!watch && avg && views) watch = avg * views;
  if (!avg && watch && views) avg = watch / views;
  return {
    impressions: Math.floor(most(groups, IMPRESSIONS)),
    watchSeconds: round(watch, 1),
    avgWatchSeconds: round(avg, 2),
    follows: Math.floor(most(groups, FOLLOWS)),
  };
}

/** The raw numbers, kept as they came, when they are small enough to keep. */
function rawOf(metrics: unknown): Record<string, unknown> {
  const m = obj(metrics);
  try { return JSON.stringify(m).length <= 20_000 ? m : {}; } catch { return {}; }
}

/** Whether the post carries a video, a picture, or it is not known (""). */
export function kindOf(raw: Record<string, unknown>): "video" | "image" | "" {
  const metrics = obj(raw.metrics);
  if (Object.keys(metrics).some((name) => /video|watch/i.test(name))) return "video";
  let media = "";
  try { media = JSON.stringify(raw.media ?? "").toLowerCase(); } catch { media = ""; }
  if (/video|\.mp4|\.mov|reel/.test(media) || /\/(reel|reels|shorts|video|watch)\b/.test(text(raw.platform_url).toLowerCase())) return "video";
  if (/image|photo|\.jpe?g|\.png|\.webp/.test(media)) return "image";
  return "";
}

export type FeedItem = PostNumbers & MoreNumbers & {
  platformPostId: string;
  url: string;
  caption: string;
  kind: "video" | "image" | "";
  /** Reel, short video, story, video, carousel or picture ("" when not known). */
  postType: PostType;
  postedAt: string | null;
  /** The service's id of our own post, when this one was sent through it. */
  servicePostId: string | null;
  /** The platform's own numbers, as they came. */
  metrics: Record<string, unknown>;
  /** Views from ads and normal views, where the platform says which is which (null: it did not say). */
  adViews: number | null;
  organicViews: number | null;
};

const isoOrNull = (value: unknown): string | null => {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};

/** One post of a feed, or null when it has no id to know it by. */
export function feedItemOf(raw: unknown, platform = ""): FeedItem | null {
  const post = obj(raw);
  const platformPostId = text(post.platform_post_id).trim();
  if (!platformPostId) return null;
  const url = text(post.platform_url);
  const split = adSplitOf(post.metrics);
  return {
    platformPostId: platformPostId.slice(0, 200),
    url: /^https:\/\/[^\s]+$/.test(url) ? url.slice(0, 1000) : "",
    caption: text(post.caption).slice(0, 5000),
    kind: kindOf(post),
    postType: postTypeOf(post, platform),
    postedAt: isoOrNull(post.posted_at),
    servicePostId: text(post.social_post_id) || null,
    ...numbersOf(post.metrics),
    ...moreNumbersOf(post.metrics),
    metrics: rawOf(post.metrics),
    adViews: split ? split.paidViews : null,
    organicViews: split ? split.organicViews : null,
  };
}

/** How many posts of one account are read in a run. */
export const FEED_LIMIT = 50;
/** How long one account's feed may take before it is given up. */
export const FEED_TIMEOUT_MS = 20_000;

/** Why a feed could not be read. `permission`: the account was connected before reading was asked for. */
export class FeedError extends Error {
  constructor(public kind: "permission" | "failed") {
    super(kind);
    this.name = "FeedError";
  }
}

/** The latest posts of one account connected through the service, with their numbers. */
export async function readFeed(d: ServiceDeps, serviceAccountId: string, platform = "", timeoutMs = FEED_TIMEOUT_MS): Promise<FeedItem[]> {
  let answer: { status: number; json: Record<string, unknown> };
  try {
    const path = `/v1/social-account-feeds/${encodeURIComponent(serviceAccountId)}?expand=metrics&limit=${FEED_LIMIT}`;
    answer = await serviceCall(d, "GET", path, undefined, AbortSignal.timeout(Math.max(1, timeoutMs)));
  } catch {
    throw new FeedError("failed");
  }
  // The service refuses the feed of an account that was connected for posting alone.
  if (answer.status === 400 || answer.status === 403) throw new FeedError("permission");
  if (answer.status < 200 || answer.status >= 300) throw new FeedError("failed");
  const data = Array.isArray(answer.json.data) ? answer.json.data : [];
  return data.map((item) => feedItemOf(item, platform)).filter((item): item is FeedItem => item !== null);
}
