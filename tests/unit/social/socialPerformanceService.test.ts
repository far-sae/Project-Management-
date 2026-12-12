// Loading the numbers of the pages for the Analytics tab, and the "Refresh
// numbers" button's call: also before migration 238, and never with the
// database's own words on screen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  tables: {} as Record<string, { data: unknown[] | null; error: { code?: string; message: string } | null }>,
  ranges: [] as Array<[string, number, number]>,
}));

vi.mock('@/services/supabase/config', () => {
  const from = (table: string) => {
    let range: [number, number] = [0, 999];
    const builder: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'gte', 'order']) builder[name] = () => builder;
    builder.range = (a: number, b: number) => { range = [a, b]; h.ranges.push([table, a, b]); return builder; };
    builder.then = (ok: (v: unknown) => unknown) => {
      const t = h.tables[table] ?? { data: [], error: null };
      return Promise.resolve(t.error ? { data: null, error: t.error } : { data: (t.data ?? []).slice(range[0], range[1] + 1), error: null }).then(ok);
    };
    return builder;
  };
  return { supabase: { from, auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } } };
});

import { listSocialPerformance, refreshSocialNumbers } from '@/services/supabase/socialPerformance';

beforeEach(() => { h.tables = {}; h.ranges = []; });
afterEach(() => vi.unstubAllGlobals());

describe('loading the numbers of the pages', () => {
  it('reads the posts with their kind and watch time, and the daily records', async () => {
    h.tables.social_feed_posts = { data: [
      { id: 'fp1', account_id: 'ig', platform: 'instagram', url: 'https://www.instagram.com/reel/abc', caption: 'Three brushing mistakes', kind: 'video', post_type: 'reel', posted_at: '2026-11-20T18:00:00Z',
        views: '900', reach: 700, likes: 40, comments: 3, shares: 2, saves: 5, impressions: 0, watch_seconds: '4500', avg_watch_seconds: 5, follows: 2, measured_at: '2026-11-23T12:00:00Z' },
    ], error: null };
    h.tables.social_feed_snapshots = { data: [{ feed_post_id: 'fp1', taken_on: '2026-11-21', views: 600, reach: 500 }], error: null };
    const out = await listSocialPerformance('ws-1', new Date('2026-08-01'));
    expect(out.posts[0]).toMatchObject({ id: 'fp1', postType: 'reel', views: 900, watchSeconds: 4500, avgWatchSeconds: 5, follows: 2 });
    expect(out.posts[0].postedAt?.toISOString()).toBe('2026-11-20T18:00:00.000Z');
    expect(out.snapshots).toEqual([{ postId: 'fp1', day: '2026-11-21', views: 600, reach: 500 }]);
  });

  it('tells the kind from what was kept before 238', async () => {
    h.tables.social_feed_posts = { data: [
      { id: 'fp2', account_id: 'tt', platform: 'tiktok', url: '', caption: '', kind: 'video', posted_at: null, views: 10, reach: 0, likes: 0, comments: 0, shares: 0, saves: 0, measured_at: null },
    ], error: null };
    const out = await listSocialPerformance('ws-1', new Date('2026-08-01'));
    expect(out.posts[0]).toMatchObject({ postType: 'short', watchSeconds: 0, follows: 0, impressions: 0, postedAt: null });
  });

  it('reads the views from ads and the normal views: kept ones first, else from the raw numbers, else not known', async () => {
    h.tables.social_feed_posts = { data: [
      { id: 'kept', platform: 'facebook', views: 1000, ad_views: '300', organic_views: 700, metrics: {} },
      { id: 'raw', platform: 'facebook', views: 100, ad_views: null, organic_views: null, metrics: { video_views_paid: 20, video_views_organic: 80 } },
      { id: 'old', platform: 'facebook', views: 100, metrics: { video_views_paid: 5, video_views_organic: 95 } },
      { id: 'none', platform: 'instagram', views: 900, ad_views: null, organic_views: null, metrics: { views: 900 } },
    ], error: null };
    const out = await listSocialPerformance('ws-1', new Date('2026-08-01'));
    expect(out.posts.map((p) => [p.id, p.adViews, p.organicViews])).toEqual([
      ['kept', 300, 700], ['raw', 20, 80], ['old', 5, 95], ['none', null, null],
    ]);
  });

  it('reads page after page', async () => {
    h.tables.social_feed_snapshots = { data: Array.from({ length: 1500 }, (_, i) => ({ feed_post_id: `p${i}`, taken_on: '2026-11-21', views: i, reach: 0 })), error: null };
    const out = await listSocialPerformance('ws-1', new Date('2026-08-01'));
    expect(out.snapshots).toHaveLength(1500);
    expect(h.ranges.filter(([t]) => t === 'social_feed_snapshots').map(([, a]) => a)).toEqual([0, 1000]);
  });

  it('has nothing to show, and no error, when the tables are not there', async () => {
    h.tables.social_feed_posts = { data: null, error: { code: '42P01', message: 'relation "public.social_feed_posts" does not exist' } };
    h.tables.social_feed_snapshots = { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.social_feed_snapshots' in the schema cache" } };
    expect(await listSocialPerformance('ws-1', new Date('2026-08-01'))).toEqual({ posts: [], snapshots: [] });
  });
});

describe('the Refresh numbers call', () => {
  it('asks the server for this workspace, with the person signed in', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ accounts: 2, read: 2, reconnect: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    expect(await refreshSocialNumbers('ws-1')).toEqual({ accounts: 2, read: 2, reconnect: [] });
    expect(fetch).toHaveBeenCalledWith('/api/social/autopilot/numbers', expect.objectContaining({ method: 'POST', body: JSON.stringify({ workspaceId: 'ws-1' }) }));
  });

  it("passes the server's own sentence on, and a plain one when there is none", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'The numbers were brought up to date a few minutes ago. You can refresh them again in 10 minutes.' }), { status: 429 })));
    await expect(refreshSocialNumbers('ws-1')).rejects.toThrow('You can refresh them again in 10 minutes.');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>oops</html>', { status: 500 })));
    await expect(refreshSocialNumbers('ws-1')).rejects.toThrow('The numbers cannot be brought up to date just now. Please try again later.');
  });
});
