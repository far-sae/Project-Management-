// @vitest-environment node
// How the posts of a workspace's own pages performed: the numbers each
// platform gives (in its own words) brought down to one set, the kind of post
// told apart (reel, short, story, video, carousel, picture), and the summary
// the Analytics tab shows.
import { describe, expect, it } from "vitest";
import { feedItemOf, moreNumbersOf, numbersOf } from "../../../api/_social/autopilot/feed";
import { postTypeOf, storedPostType } from "../../../api/_social/shared/performance";
import { performance, type PerfPost, type PerfSnapshot } from "@/lib/socialPerformance";

describe("more of a platform's numbers", () => {
  it("reads Instagram reels: plays, watch time in milliseconds, follows", () => {
    const more = moreNumbersOf({ views: 2000, reach: 1500, ig_reels_avg_watch_time: 6500, ig_reels_video_view_total_time: 13_000_000, follows: 4, total_interactions: 120 });
    expect(more).toEqual({ impressions: 0, watchSeconds: 13_000, avgWatchSeconds: 6.5, follows: 4 });
  });

  it("reads TikTok and YouTube watch time in seconds and minutes, and camel-case names", () => {
    expect(moreNumbersOf({ view_count: 100, average_time_watched: 4.2, total_time_watched: 420 })).toMatchObject({ watchSeconds: 420, avgWatchSeconds: 4.2 });
    expect(moreNumbersOf({ viewCount: "300", averageViewDuration: 12, estimatedMinutesWatched: 60 })).toMatchObject({ watchSeconds: 3600, avgWatchSeconds: 12 });
    expect(numbersOf({ viewCount: "300", likeCount: "12", commentCount: "3" })).toMatchObject({ views: 300, likes: 12, comments: 3 });
  });

  it("works out the average from the total, or the total from the average", () => {
    expect(moreNumbersOf({ views: 200, total_watch_time: 1000 })).toMatchObject({ watchSeconds: 1000, avgWatchSeconds: 5 });
    expect(moreNumbersOf({ views: 200, avg_watch_time: 3 })).toMatchObject({ watchSeconds: 600, avgWatchSeconds: 3 });
  });

  it("keeps impressions apart, and reads Facebook's video time in milliseconds", () => {
    expect(moreNumbersOf({ impressions: 900, post_video_avg_time_watched: 2500, video_views: 10 })).toMatchObject({ impressions: 900, avgWatchSeconds: 2.5, watchSeconds: 25 });
    expect(moreNumbersOf({ organic_metrics: { impression_count: 410 } })).toMatchObject({ impressions: 410 });
  });

  it("reads numbers given as a list of named values", () => {
    const listed = { data: [{ name: "reach", values: [{ value: 70 }] }, { name: "saved", value: 6 }, { name: "follows", values: [{ value: 2 }] }] };
    expect(numbersOf(listed)).toMatchObject({ reach: 70, saves: 6 });
    expect(moreNumbersOf(listed)).toMatchObject({ follows: 2 });
  });

  it("gives zeros for what is not a real number", () => {
    expect(moreNumbersOf({ follows: -1, avg_watch_time: "soon", impressions: NaN })).toEqual({ impressions: 0, watchSeconds: 0, avgWatchSeconds: 0, follows: 0 });
    expect(moreNumbersOf(null)).toEqual({ impressions: 0, watchSeconds: 0, avgWatchSeconds: 0, follows: 0 });
  });
});

describe("the kind of post", () => {
  it("knows reels, stories and carousels by what the platform says", () => {
    expect(postTypeOf({ media_product_type: "REELS", media_type: "VIDEO" }, "instagram")).toBe("reel");
    expect(postTypeOf({ media: [{ media_product_type: "STORY", media_type: "IMAGE" }] }, "instagram")).toBe("story");
    expect(postTypeOf({ media_type: "CAROUSEL_ALBUM" }, "instagram")).toBe("carousel");
    expect(postTypeOf({ media_type: "IMAGE" }, "instagram")).toBe("image");
  });

  it("knows them by the address", () => {
    expect(postTypeOf({ platform_url: "https://www.instagram.com/reel/abc/" }, "instagram")).toBe("reel");
    expect(postTypeOf({ platform_url: "https://www.facebook.com/reel/123" }, "facebook")).toBe("reel");
    expect(postTypeOf({ platform_url: "https://www.youtube.com/shorts/xyz" }, "youtube")).toBe("short");
    expect(postTypeOf({ platform_url: "https://www.youtube.com/watch?v=xyz", media: [{ type: "video" }] }, "youtube")).toBe("video");
  });

  it("takes a TikTok video as a short video, and an Instagram video as a reel", () => {
    expect(postTypeOf({ platform_url: "https://www.tiktok.com/@northwind/video/1" }, "tiktok")).toBe("short");
    expect(postTypeOf({ media: [{ url: "https://cdn.example/a.mp4" }] }, "instagram")).toBe("reel");
    expect(postTypeOf({ metrics: { ig_reels_avg_watch_time: 3 } }, "")).toBe("reel");
  });

  it("takes several pictures as a carousel, and says nothing when it cannot tell", () => {
    expect(postTypeOf({ media: [{ url: "https://cdn.example/a.jpg" }, { url: "https://cdn.example/b.jpg" }] }, "facebook")).toBe("carousel");
    expect(postTypeOf({ caption: "Just words" }, "x")).toBe("");
  });

  it("falls back on what was kept before the kind was known", () => {
    expect(storedPostType({ postType: "story", kind: "image", platform: "instagram", url: "" })).toBe("story");
    expect(storedPostType({ postType: "", kind: "video", platform: "tiktok", url: "" })).toBe("short");
    expect(storedPostType({ postType: undefined, kind: "video", platform: "instagram", url: "" })).toBe("reel");
    expect(storedPostType({ postType: null, kind: "video", platform: "youtube", url: "https://www.youtube.com/shorts/a" })).toBe("short");
    expect(storedPostType({ postType: "nonsense", kind: "image", platform: "facebook", url: "" })).toBe("image");
  });

  it("is kept on each post read from a feed, with the raw numbers", () => {
    const item = feedItemOf({ platform_post_id: "p1", platform_url: "https://www.instagram.com/reel/abc", metrics: { views: 50, ig_reels_avg_watch_time: 4000, follows: 1 } }, "instagram");
    expect(item).toMatchObject({ postType: "reel", kind: "video", views: 50, avgWatchSeconds: 4, watchSeconds: 200, follows: 1, metrics: { views: 50, ig_reels_avg_watch_time: 4000, follows: 1 } });
  });
});

// ── The summary on the Analytics tab ──────────────────────────────────────

const NOW = new Date("2026-11-23T15:30:00");
const SPAN = { from: new Date("2026-10-25T00:00:00"), to: new Date("2026-11-23T23:59:00") };

const perf = (id: string, over: Partial<PerfPost> = {}): PerfPost => ({
  id, accountId: "ig", platform: "instagram", url: `https://www.instagram.com/p/${id}`, caption: `Post ${id}`, postType: "image",
  postedAt: new Date("2026-11-10T18:00:00"), views: 0, reach: 0, likes: 0, comments: 0, shares: 0, saves: 0, impressions: 0, watchSeconds: 0, avgWatchSeconds: 0, follows: 0,
  adViews: null, organicViews: null, measuredAt: new Date("2026-11-23T12:00:00"), ...over,
});

const POSTS: PerfPost[] = [
  perf("r1", { postType: "reel", caption: "Three brushing mistakes", views: 4000, reach: 3000, likes: 200, comments: 20, shares: 30, saves: 50, watchSeconds: 24_000, avgWatchSeconds: 6, follows: 5, postedAt: new Date("2026-11-17T18:00:00") }),
  perf("r2", { postType: "reel", caption: "Meet Sam", views: 1000, reach: 800, likes: 40, comments: 4, shares: 2, saves: 4, watchSeconds: 4000, avgWatchSeconds: 4, postedAt: new Date("2026-11-12T09:00:00") }),
  perf("t1", { platform: "tiktok", accountId: "tt", postType: "short", caption: "Before and after", views: 600, likes: 30, comments: 3, shares: 6, saves: 1, postedAt: new Date("2026-11-03T18:00:00") }),
  perf("i1", { postType: "image", views: 0, reach: 500, likes: 25, comments: 5, postedAt: new Date("2026-11-10T12:00:00") }),
  perf("c1", { postType: "carousel", views: 0, reach: 700, likes: 60, comments: 10, saves: 30, postedAt: new Date("2026-11-11T12:00:00") }),
  perf("old", { postType: "reel", views: 99_999, postedAt: new Date("2026-09-01T12:00:00") }),
  perf("new", { postType: "reel", caption: "Just out", views: 50, reach: 40, postedAt: new Date("2026-11-23T09:00:00") }),
];

describe("the performance summary", () => {
  it("adds the posts that went out in the chosen days", () => {
    const p = performance(POSTS, [], SPAN, "", NOW);
    expect(p.totals.posts).toBe(6);
    expect(p.totals.views).toBe(5650);
    expect(p.totals.reach).toBe(5040);
    // likes + comments + shares + saves
    expect(p.totals.engagement).toBe(300 + 50 + 40 + 30 + 100);
    expect(p.totals.saves).toBe(85);
    expect(p.totals.shares).toBe(38);
    expect(p.totals.follows).toBe(5);
    // Engagement against reach, or views where a platform gives no reach.
    expect(p.totals.rate).toBeCloseTo((520 / (3000 + 800 + 600 + 500 + 700 + 40)) * 100, 5);
  });

  it("follows the platform that is chosen", () => {
    const p = performance(POSTS, [], SPAN, "tiktok", NOW);
    expect(p.totals.posts).toBe(1);
    expect(p.totals.views).toBe(600);
  });

  it("sums up the reels and short videos, best and weakest", () => {
    const { reels } = performance(POSTS, [], SPAN, "", NOW);
    expect(reels.count).toBe(4);
    expect(reels.views).toBe(5650);
    expect(reels.avgViews).toBeCloseTo(5650 / 4, 5);
    // Watch time over the views of the reels that report it.
    expect(reels.avgWatchSeconds).toBeCloseTo(28_000 / 5000, 5);
    expect(reels.best.map((r) => r.id)).toEqual(["r1", "r2", "t1"]);
    // Not one just out: it has not had the time.
    expect(reels.weakest.map((r) => r.id)).toEqual([]);
    const more = performance([...POSTS, perf("r3", { postType: "reel", views: 10, postedAt: new Date("2026-11-05T10:00:00") }), perf("r4", { postType: "short", platform: "youtube", views: 300, postedAt: new Date("2026-11-06T10:00:00") })], [], SPAN, "", NOW);
    expect(more.reels.best.map((r) => r.id)).toEqual(["r1", "r2", "t1"]);
    expect(more.reels.weakest.map((r) => r.id)).toEqual(["r3", "r4"]);
  });

  it("has no watch time when no reel reports it", () => {
    const { reels } = performance([perf("t", { postType: "short", views: 10 })], [], SPAN, "", NOW);
    expect(reels.avgWatchSeconds).toBeNull();
    expect(performance([], [], SPAN, "", NOW).reels.count).toBe(0);
  });

  it("compares the kinds of post", () => {
    const { types } = performance(POSTS, [], SPAN, "", NOW);
    expect(types.map((t) => t.type)).toEqual(["reel", "carousel", "image"]);
    const reel = types[0];
    expect(reel.name).toBe("Reels and short videos");
    expect(reel.posts).toBe(4);
    expect(reel.avgViews).toBeCloseTo(5650 / 4, 5);
    const carousel = types[1];
    // A carousel has no views: the people reached count instead.
    expect(carousel.avgViews).toBe(700);
    expect(carousel.avgEngagement).toBe(100);
  });

  it("finds the best days and hours by the average views", () => {
    const { byWeekday, byHour } = performance(POSTS, [], SPAN, "", NOW);
    expect(byWeekday).toHaveLength(7);
    expect(byHour).toHaveLength(24);
    // Two posts at 18:00 (r1 4000, t1 600), two at 9:00 (r2 1000, new 50).
    expect(byHour[18]).toEqual({ hour: 18, posts: 2, avgViews: 2300 });
    expect(byHour[9]).toEqual({ hour: 9, posts: 2, avgViews: 525 });
    // Tuesdays: r1, t1 and i1.
    expect(byWeekday[1]).toEqual({ label: "Tue", posts: 3, avgViews: (4000 + 600 + 500) / 3 });
  });

  it("works out views gained each day from the daily records", () => {
    const snaps: PerfSnapshot[] = [
      { postId: "r1", day: "2026-11-17", views: 1000, reach: 800 },
      { postId: "r1", day: "2026-11-18", views: 3000, reach: 2400 },
      { postId: "r1", day: "2026-11-20", views: 4000, reach: 3000 },
      // Read for the first time long after it went out: where it started from, not a day's gain.
      { postId: "c1", day: "2026-11-18", views: 0, reach: 600 },
      { postId: "c1", day: "2026-11-19", views: 0, reach: 700 },
      // Another platform.
      { postId: "t1", day: "2026-11-19", views: 500, reach: 0 },
    ];
    const p = performance(POSTS, snaps, { from: new Date("2026-11-16T00:00:00"), to: new Date("2026-11-22T23:59:00") }, "instagram", NOW);
    expect(p.overTime.grouped).toBe("day");
    expect(p.overTime.days.map((d) => d.views)).toEqual([0, 1000, 2000, 0, 1000, 0, 0]);
    expect(p.overTime.any).toBe(true);
    expect(p.overTime.days[1]).toMatchObject({ key: "2026-11-17", label: "17 Nov" });
  });

  it("says when the numbers were last read, and that there are none", () => {
    expect(performance(POSTS, [], SPAN, "", NOW).readAt?.toISOString()).toBe(new Date("2026-11-23T12:00:00").toISOString());
    const none = performance([], [], SPAN, "", NOW);
    expect(none.any).toBe(false);
    expect(none.readAt).toBeNull();
    expect(none.totals.rate).toBeNull();
    expect(none.overTime.any).toBe(false);
  });
});

describe("views from ads against normal views", () => {
  const FB = [
    perf("f1", { platform: "facebook", accountId: "fb", postType: "video", views: 1000, adViews: 300, organicViews: 700, postedAt: new Date("2026-11-14T10:00:00") }),
    perf("f2", { platform: "facebook", accountId: "fb", postType: "video", views: 200, adViews: 0, organicViews: 200, postedAt: new Date("2026-11-15T10:00:00") }),
    // A Facebook picture: Facebook gives no split for it.
    perf("f3", { platform: "facebook", accountId: "fb", postType: "image", reach: 90, postedAt: new Date("2026-11-16T10:00:00") }),
    // Out of the chosen days.
    perf("f4", { platform: "facebook", accountId: "fb", postType: "video", views: 9000, adViews: 9000, organicViews: 0, postedAt: new Date("2026-09-01T10:00:00") }),
  ];

  it("adds up only the posts whose platform said it, per platform too", () => {
    const { ads } = performance([...POSTS, ...FB], [], SPAN, "", NOW);
    expect(ads).toMatchObject({ any: true, posts: 2, adViews: 300, organicViews: 900 });
    expect(ads.share).toBeCloseTo(25, 5);
    const fb = ads.byPlatform.find((p) => p.platform === "facebook");
    expect(fb).toMatchObject({ reported: true, posts: 2, of: 3, adViews: 300, organicViews: 900 });
    const ig = ads.byPlatform.find((p) => p.platform === "instagram");
    expect(ig).toMatchObject({ reported: false, posts: 0, adViews: 0, organicViews: 0, share: null });
    expect(ads.byPlatform.map((p) => p.platform).sort()).toEqual(["facebook", "instagram", "tiktok"]);
  });

  it("follows the chosen platform", () => {
    const { ads } = performance([...POSTS, ...FB], [], SPAN, "instagram", NOW);
    expect(ads).toMatchObject({ any: false, posts: 0, adViews: 0, organicViews: 0, share: null });
    expect(ads.byPlatform.map((p) => p.platform)).toEqual(["instagram"]);
  });
});
