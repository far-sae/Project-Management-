// Which views of a post came from ads, and which came the normal way: only
// where the platform itself says so. Nothing is guessed.
import { describe, expect, it } from "vitest";
import { adSplitOf } from "../../../api/_social/shared/adSplit";
import { feedItemOf } from "../../../api/_social/autopilot/feed";

describe("views from ads and normal views of one post", () => {
  it("reads Facebook's paid and organic video views, as the posting service gives them", () => {
    expect(adSplitOf({ video_views: 1000, video_views_paid: 300, video_views_organic: 700, reach: 900 })).toEqual({ paidViews: 300, organicViews: 700 });
  });

  it("says 0 from ads when Facebook says so", () => {
    expect(adSplitOf({ video_views: 500, video_views_paid: 0, video_views_organic: 500 })).toEqual({ paidViews: 0, organicViews: 500 });
  });

  it("reads the Graph API's own names, also as a list of named values, with the reach split", () => {
    const listed = { data: [
      { name: "post_impressions_paid", values: [{ value: 40 }] },
      { name: "post_impressions_organic", values: [{ value: 60 }] },
      { name: "post_impressions_paid_unique", values: [{ value: 30 }] },
      { name: "post_impressions_organic_unique", values: [{ value: 50 }] },
    ] };
    expect(adSplitOf(listed)).toEqual({ paidViews: 40, organicViews: 60, paidReach: 30, organicReach: 50 });
    expect(adSplitOf({ post_video_views_paid: "12", post_video_views_organic: "88" })).toEqual({ paidViews: 12, organicViews: 88 });
  });

  it("prefers the video views, which are the views shown for the post", () => {
    expect(adSplitOf({ video_views_paid: 3, video_views_organic: 7, post_impressions_paid: 40, post_impressions_organic: 60 })).toEqual({ paidViews: 3, organicViews: 7 });
  });

  it("reads X's promoted and organic views when both are there", () => {
    expect(adSplitOf({ public_metrics: { impression_count: 1500 }, organic_metrics: { impression_count: 1000 }, promoted_metrics: { impression_count: 500 } }))
      .toEqual({ paidViews: 500, organicViews: 1000 });
  });

  it("guesses nothing for X without promoted numbers (what the posting service sends today)", () => {
    expect(adSplitOf({ public_metrics: { impression_count: 1500 }, organic_metrics: { impression_count: 1000 }, non_public_metrics: { impression_count: 1500 } })).toBeNull();
  });

  it("is null for platforms that do not say it", () => {
    expect(adSplitOf({ views: 900, reach: 700, likes: 40 })).toBeNull(); // Instagram
    expect(adSplitOf({ view_count: 1200, like_count: 80 })).toBeNull(); // TikTok
    expect(adSplitOf({ views: 50, estimatedMinutesWatched: 3 })).toBeNull(); // YouTube
    expect(adSplitOf({ impressionCount: 300, clickCount: 4 })).toBeNull(); // LinkedIn
    expect(adSplitOf(null)).toBeNull();
    expect(adSplitOf("many")).toBeNull();
  });

  it("is null when only one side is given, both are 0, or the numbers are not real", () => {
    expect(adSplitOf({ video_views_paid: 30 })).toBeNull();
    expect(adSplitOf({ video_views_organic: 30 })).toBeNull();
    expect(adSplitOf({ video_views_paid: 0, video_views_organic: 0 })).toBeNull();
    expect(adSplitOf({ video_views_paid: -3, video_views_organic: 30 })).toBeNull();
    expect(adSplitOf({ video_views_paid: "lots", video_views_organic: 30 })).toBeNull();
  });

  it("is carried on each post read from a feed", () => {
    const fb = feedItemOf({ platform_post_id: "fb1", metrics: { video_views: 1000, video_views_paid: 300, video_views_organic: 700 } }, "facebook");
    expect(fb).toMatchObject({ adViews: 300, organicViews: 700 });
    const ig = feedItemOf({ platform_post_id: "ig1", metrics: { views: 900 } }, "instagram");
    expect(ig).toMatchObject({ adViews: null, organicViews: null });
  });
});
