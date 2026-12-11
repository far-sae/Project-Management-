// @vitest-environment node
import { describe, expect, it } from "vitest";
import { nudgePostsToApprove, tellAutopilotPaused, tellFailedPosts } from "../../../api/_reminders/social";
import { NO_CREDITS_TITLE } from "../../../api/_social/shared/autopilot";
import { ADA, DANA, ORG, SAM, SHOP, STUDIO, team } from "./helpers";

/**
 * Social media problems: a post that was not posted, an account that needs
 * connecting again, a post that waits for a yes close to its time, and an
 * autopilot that stopped for lack of credits.
 */

// Friday 11 December 2026, 09:00 in London.
const NOW = "2026-12-11T09:00:00.000Z";

describe("a post that was not posted", () => {
  it("is told at once to the person who made it, with the sentence the page shows, and once", async () => {
    const t = team(NOW);
    t.store.setAccess(ORG, DANA, "social", "use");
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "failed", title: "Winter offer", createdBy: DANA, updatedAt: "2026-12-11T08:57:00.000Z", lastError: "The post could not be sent. Try again." });
    expect(await tellFailedPosts(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([
      { userId: DANA, type: "social_alert", title: "A post was not posted: Winter offer", message: "The post could not be sent. Try again.", link: "/social?tab=library", workspaceId: STUDIO, details: null },
    ]);
    t.store.deleteNotices();
    t.setNow("2026-12-11T09:05:00.000Z");
    expect(await tellFailedPosts(t.ctx())).toBe(0);
  });

  it("goes to the organisation's owner when nobody made it (the autopilot), or its maker no longer has Social media", async () => {
    const t = team(NOW);
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "failed", title: "Monday tip", createdBy: null, fromAutopilot: true, updatedAt: "2026-12-11T08:57:00.000Z", lastError: "Your team is out of credits. Top up to continue." });
    // Dana made this one, but Social media was never opened for her.
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "failed", title: "Winter offer", createdBy: DANA, updatedAt: "2026-12-11T08:58:00.000Z" });
    expect(await tellFailedPosts(t.ctx())).toBe(2);
    expect(t.noticesOf(DANA)).toEqual([]);
    expect(t.noticesOf(SAM).map((n) => [n.title, n.message, n.link])).toEqual([
      ["A post was not posted: Monday tip", "Your team is out of credits. Top up to continue.", "/social?tab=autopilot"],
      ["A post was not posted: Winter offer", "It could not be posted. Open it to try again.", "/social?tab=library"],
    ]);
  });

  it("a post that is tried again and fails again is told again; an old failure is not dug up", async () => {
    const t = team(NOW);
    const post = t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "failed", title: "Winter offer", createdBy: SAM, updatedAt: "2026-12-11T08:57:00.000Z" });
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "failed", title: "Last month", createdBy: SAM, updatedAt: "2026-11-11T08:57:00.000Z" });
    expect(await tellFailedPosts(t.ctx())).toBe(1);
    post.updatedAt = "2026-12-11T10:01:00.000Z";
    t.setNow("2026-12-11T10:05:00.000Z");
    expect(await tellFailedPosts(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)).toHaveLength(2);
  });

  it("obeys the switch Social media alerts", async () => {
    const t = team(NOW);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { socialAlerts: false } });
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "failed", createdBy: SAM, updatedAt: "2026-12-11T08:57:00.000Z" });
    expect(await tellFailedPosts(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });
});

describe("an account that needs connecting again", () => {
  it("is what the notice says when a post fails for it: once a day for the account, with the Accounts tab", async () => {
    const t = team(NOW);
    const account = t.store.seedSocialAccount({ name: "Harbour Dental on Instagram", status: "error", lastError: "Instagram asks you to connect this account again." });
    for (const title of ["Winter offer", "Monday tip", "Opening hours"]) {
      t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "failed", title, createdBy: SAM, accountId: account.id, updatedAt: "2026-12-11T08:57:00.000Z", lastError: "Instagram asks you to connect this account again." });
    }
    expect(await tellFailedPosts(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([{
      userId: SAM, type: "social_alert", title: "Connect Harbour Dental on Instagram again",
      message: "“Winter offer” was not posted. Instagram asks you to connect this account again.", link: "/social?tab=accounts", workspaceId: STUDIO, details: null,
    }]);
    // The next day, another post fails for the same account: one more notice.
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "failed", title: "Friday", createdBy: SAM, accountId: account.id, updatedAt: "2026-12-12T08:57:00.000Z" });
    t.setNow("2026-12-12T09:00:00.000Z");
    expect(await tellFailedPosts(t.ctx())).toBe(1);
  });

  it("a post that failed on an account that is fine is told as a post", async () => {
    const t = team(NOW);
    const account = t.store.seedSocialAccount({ name: "Northwind on X" });
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "failed", title: "Winter offer", createdBy: SAM, accountId: account.id, updatedAt: "2026-12-11T08:57:00.000Z", lastError: "The picture is too large for X." });
    await tellFailedPosts(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({ title: "A post was not posted: Winter offer", message: "The picture is too large for X.", link: "/social?tab=library" });
  });
});

describe("a post in review whose time is near", () => {
  it("nudges each person who can say yes, once, with its time on their own clock; never the person who made it", async () => {
    const t = team(NOW);
    t.store.setAccess(ORG, DANA, "social", "manage");
    // Planned for Saturday 12 December 08:00 UTC: within 24 hours. Dana made it.
    const post = t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "in_review", title: "Winter offer", createdBy: DANA, scheduledAt: "2026-12-12T08:00:00.000Z", updatedAt: "2026-12-11T08:00:00.000Z" });
    expect(await nudgePostsToApprove(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([{
      userId: SAM, type: "social_alert", title: "A post is waiting for your yes: Winter offer",
      message: "It is planned for 12 Dec at 08:00 and is still waiting for approval. It is not posted until somebody says yes.", link: "/social?tab=library", workspaceId: STUDIO, details: null,
    }]);
    t.setNow("2026-12-11T09:05:00.000Z");
    expect(await nudgePostsToApprove(t.ctx())).toBe(0);
    // It is still in review: a nudge never approves, and its time coming changes nothing.
    t.setNow("2026-12-12T08:05:00.000Z");
    await nudgePostsToApprove(t.ctx());
    expect(post.status).toBe("in_review");
  });

  it("goes to the admins who run that workspace and to members given all of Social media; not to 'posts only', not for a time further away", async () => {
    const t = team(NOW);
    t.store.setAccess(ORG, DANA, "social", "use");
    t.store.seedPost({ organizationId: ORG, workspaceId: SHOP, status: "in_review", title: "Shop news", createdBy: null, fromAutopilot: true, scheduledAt: "2026-12-11T15:00:00.000Z" });
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "in_review", title: "Studio news", createdBy: SAM, scheduledAt: "2026-12-11T15:00:00.000Z" });
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "in_review", title: "Next week", createdBy: null, scheduledAt: "2026-12-18T15:00:00.000Z" });
    await nudgePostsToApprove(t.ctx());
    // Ada runs the Shop; Sam owns everything but made the Studio post himself; Dana has "posts only".
    expect(t.noticesOf(ADA).map((n) => [n.title, n.message, n.link])).toEqual([["A post is waiting for your yes: Shop news", "It is planned for today at 15:00 and is still waiting for approval. It is not posted until somebody says yes.", "/social?tab=autopilot"]]);
    expect(t.noticesOf(SAM).map((n) => n.title)).toEqual(["A post is waiting for your yes: Shop news"]);
    expect(t.noticesOf(DANA)).toEqual([]);
  });

  it("is nudged again when the post is planned for another time", async () => {
    const t = team(NOW);
    const post = t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "in_review", title: "Winter offer", createdBy: null, scheduledAt: "2026-12-11T15:00:00.000Z" });
    expect(await nudgePostsToApprove(t.ctx())).toBe(1);
    post.scheduledAt = "2026-12-14T15:00:00.000Z";
    t.setNow("2026-12-14T09:00:00.000Z");
    expect(await nudgePostsToApprove(t.ctx())).toBe(1);
  });
});

describe("an autopilot that stopped because the team has no credits", () => {
  it("is told to the owner once a day, with the workspace named", async () => {
    const t = team(NOW);
    t.store.seedAutopilotProblem({ organizationId: ORG, workspaceId: SHOP, title: NO_CREDITS_TITLE, at: "2026-12-11T08:50:00.000Z" });
    t.store.seedAutopilotProblem({ organizationId: ORG, workspaceId: SHOP, title: "Making pictures and videos is paused for now", at: "2026-12-11T08:50:00.000Z" });
    expect(await tellAutopilotPaused(t.ctx())).toBe(1);
    expect(t.store.notices()).toEqual([{
      userId: SAM, type: "social_alert", title: "The social autopilot is paused", message: "The autopilot of Shop is paused: your team is out of credits. It carries on after a top-up.",
      link: "/social?tab=autopilot", workspaceId: SHOP, details: null,
    }]);
    t.setNow("2026-12-11T15:00:00.000Z");
    expect(await tellAutopilotPaused(t.ctx())).toBe(0);
    // The next day the autopilot writes its note again: one more notice.
    t.store.seedAutopilotProblem({ organizationId: ORG, workspaceId: SHOP, title: NO_CREDITS_TITLE, at: "2026-12-12T08:50:00.000Z" });
    t.setNow("2026-12-12T09:00:00.000Z");
    expect(await tellAutopilotPaused(t.ctx())).toBe(1);
  });

  it("says nothing about a note from days ago", async () => {
    const t = team(NOW);
    t.store.seedAutopilotProblem({ organizationId: ORG, workspaceId: SHOP, title: NO_CREDITS_TITLE, at: "2026-12-08T08:50:00.000Z" });
    expect(await tellAutopilotPaused(t.ctx())).toBe(0);
  });
});
