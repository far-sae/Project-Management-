/**
 * Which views of one post came from ads, and which came the normal way.
 *
 * Only where the platform itself says so; nothing is worked out or guessed.
 * Used where a feed is read (the server keeps the split) and where the
 * numbers are shown (the Analytics tab reads it from the raw numbers of posts
 * kept before the split was kept).
 *
 *   Facebook   video_views_paid / video_views_organic (as the posting service
 *              gives them), or the Graph API's own names:
 *              post_video_views_paid / post_video_views_organic,
 *              post_impressions_paid / post_impressions_organic, with the
 *              reach in post_impressions_paid_unique / _organic_unique.
 *   X          promoted_metrics.impression_count with
 *              organic_metrics.impression_count, when both are there.
 *
 * Instagram, TikTok, YouTube, LinkedIn and the others give no split: null.
 */

export type AdSplit = { paidViews: number; organicViews: number; paidReach?: number; organicReach?: number };

const obj = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const squash = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");

/** A count as a platform gives it: a number, or a number written as text. Null when it is not one. */
function count(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && /^\s*\d+(\.\d+)?\s*$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

/** The counts of one group by squashed name, also from a list of named values ({ name, values: [{ value }] }). */
function countsOf(value: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const put = (name: string, v: unknown) => {
    const n = count(v);
    if (n !== null && !out.has(squash(name))) out.set(squash(name), n);
  };
  const g = obj(value);
  for (const [name, v] of Object.entries(g)) put(name, v);
  const listed = Array.isArray(value) ? value : Array.isArray(g.data) ? g.data : [];
  for (const item of listed.slice(0, 100)) {
    const named = obj(item);
    if (typeof named.name !== "string" || !named.name) continue;
    const values = Array.isArray(named.values) ? named.values : [];
    put(named.name, values.length ? obj(values[values.length - 1]).value : named.value ?? named.total_value);
  }
  return out;
}

/** Both sides of one pair, when both are given and they are not both 0. */
function pair(from: Map<string, number>, paid: string, organic: string): [number, number] | null {
  const p = from.get(squash(paid));
  const o = from.get(squash(organic));
  if (p === undefined || o === undefined || p + o <= 0) return null;
  return [p, o];
}

/** The pairs of views, the ones shown as the post's views first. */
const VIEW_PAIRS: Array<[string, string]> = [
  ["video_views_paid", "video_views_organic"],
  ["post_video_views_paid", "post_video_views_organic"],
  ["post_impressions_paid", "post_impressions_organic"],
];
const REACH_PAIR: [string, string] = ["post_impressions_paid_unique", "post_impressions_organic_unique"];

/** Views from ads and normal views of one post, or null when the platform did not say. */
export function adSplitOf(metrics: unknown): AdSplit | null {
  const m = obj(metrics);
  if (Object.keys(m).length === 0) return null;
  const top = countsOf(metrics);

  let views: [number, number] | null = null;
  for (const [paid, organic] of VIEW_PAIRS) {
    views = pair(top, paid, organic);
    if (views) break;
  }
  if (!views) {
    // X keeps them one level down, each in its own group.
    const promoted = count(obj(m.promoted_metrics).impression_count);
    const organic = count(obj(m.organic_metrics).impression_count);
    if (promoted !== null && organic !== null && promoted + organic > 0) views = [promoted, organic];
  }
  if (!views) return null;

  const out: AdSplit = { paidViews: views[0], organicViews: views[1] };
  const reach = pair(top, REACH_PAIR[0], REACH_PAIR[1]);
  if (reach) {
    out.paidReach = reach[0];
    out.organicReach = reach[1];
  }
  return out;
}
