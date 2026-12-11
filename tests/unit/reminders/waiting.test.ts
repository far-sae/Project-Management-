// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runMorning } from "../../../api/_reminders/morning";
import { ADA, DANA, ORG, ORG_OTHER, OLGA, SAM, SHOP, STUDIO, team, VIC } from "./helpers";

/**
 * "Waiting for your yes": once a day, what has waited more than a day for
 * this person to decide. Part of the morning summary; on its own, under its
 * own switch, for somebody who switched the summary off. Never a decision.
 */

// Friday 11 December 2026, 09:00 in London.
const NOW = "2026-12-11T09:00:00.000Z";
const TWO_DAYS_AGO = "2026-12-09T09:00:00.000Z";
const AN_HOUR_AGO = "2026-12-11T08:00:00.000Z";

describe("HR requests that wait", () => {
  it("are counted by kind for the owner, each with its page, in the morning summary", async () => {
    const t = team(NOW);
    t.store.seedHrRequest({ kind: "leave", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    t.store.seedHrRequest({ kind: "leave", userId: ADA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    t.store.seedHrRequest({ kind: "clock_out", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    t.store.seedHrRequest({ kind: "time_fix", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    t.store.seedHrRequest({ kind: "expense", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)).toHaveLength(1);
    expect(t.noticesOf(SAM)[0]).toMatchObject({
      type: "daily_summary", title: "Your day: 5 HR requests waiting", message: "5 HR requests waiting for your yes.", link: "/hr", workspaceId: null,
      details: { groups: [{ title: "HR requests waiting for your yes", items: [
        { text: "2 leave requests", link: "/hr?tab=leave" },
        { text: "1 clock-out request", link: "/hr?tab=attendance" },
        { text: "1 time to fix", link: "/hr?tab=attendance" },
        { text: "1 expense", link: "/hr?tab=expenses" },
      ] }] },
    });
    // Nobody else decides in HR here: not the admin, not the member, not the client.
    expect(t.store.notices()).toHaveLength(1);
  });

  it("only count what has waited more than 24 hours, and never what was decided", async () => {
    const t = team(NOW);
    t.store.seedHrRequest({ kind: "leave", userId: DANA, organizationId: ORG, createdAt: AN_HOUR_AGO });
    t.store.seedHrRequest({ kind: "expense", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO, open: false });
    await runMorning(t.ctx());
    expect(t.store.notices()).toEqual([]);
  });

  it("go to somebody the owner gave HR to: the requests at 'use', expenses only at 'manage', never their own", async () => {
    const t = team(NOW);
    t.store.setAccess(ORG, ADA, "hr", "use");
    t.store.seedHrRequest({ kind: "leave", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    t.store.seedHrRequest({ kind: "leave", userId: ADA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    t.store.seedHrRequest({ kind: "expense", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    await runMorning(t.ctx());
    // Ada: Dana's leave. Not her own leave, and not the expense (that needs all of HR).
    expect(t.noticesOf(ADA)[0]).toMatchObject({ title: "Your day: 1 HR request waiting", link: "/hr?tab=leave" });
    expect(t.noticesOf(ADA)[0].details?.groups?.[0].items).toEqual([{ text: "1 leave request", link: "/hr?tab=leave" }]);
    // Sam, the owner: both leave requests and the expense.
    expect(t.noticesOf(SAM)[0].title).toBe("Your day: 3 HR requests waiting");

    const all = team(NOW);
    all.store.setAccess(ORG, DANA, "hr", "manage");
    all.store.seedHrRequest({ kind: "expense", userId: ADA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    await runMorning(all.ctx());
    // 04:00 in New York: Dana's morning has not come yet.
    expect(all.noticesOf(DANA)).toEqual([]);
    all.setNow("2026-12-11T13:30:00.000Z");
    await runMorning(all.ctx());
    expect(all.noticesOf(DANA)[0].title).toBe("Your day: 1 HR request waiting");
  });

  it("never reach another team", async () => {
    const t = team("2026-12-11T03:00:00.000Z"); // 08:30 in Kolkata
    t.store.seedHrRequest({ kind: "leave", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    await runMorning(t.ctx());
    expect(t.noticesOf(OLGA)).toEqual([]);
    t.store.seedHrRequest({ kind: "leave", userId: SAM, organizationId: ORG_OTHER, createdAt: TWO_DAYS_AGO });
    t.setNow("2026-12-12T03:00:00.000Z");
    await runMorning(t.ctx());
    expect(t.noticesOf(OLGA)[0].title).toBe("Your day: 1 HR request waiting");
  });

  it("are one line of their own, under HR reminders, for somebody who switched the summary off; once a day", async () => {
    const t = team(NOW);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false } });
    t.store.seedHrRequest({ kind: "leave", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    t.store.seedHrRequest({ kind: "expense", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)).toEqual([{
      userId: SAM, type: "hr_reminder", title: "HR requests waiting for your yes", message: "1 leave request, 1 expense have waited more than a day.", link: "/hr", workspaceId: null,
      details: { groups: [{ title: "HR requests waiting for your yes", items: [{ text: "1 leave request", link: "/hr?tab=leave" }, { text: "1 expense", link: "/hr?tab=expenses" }] }] },
    }]);
    t.setNow("2026-12-11T10:00:00.000Z");
    expect(await runMorning(t.ctx())).toBe(0);
    // The next morning it still waits: one more line.
    t.setNow("2026-12-12T09:00:00.000Z");
    expect(await runMorning(t.ctx())).toBe(1);
    expect(t.noticesOf(SAM)[1].message).toBe("1 leave request, 1 expense have waited more than a day.");
  });

  it("say nothing to somebody who switched both the summary and HR reminders off", async () => {
    const t = team(NOW);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false, hrReminders: false } });
    t.store.seedHrRequest({ kind: "leave", userId: DANA, organizationId: ORG, createdAt: TWO_DAYS_AGO });
    expect(await runMorning(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });
});

describe("approvals of the CRM agents that wait", () => {
  it("are counted once they have waited a day, for the owner and admins who use that workspace's CRM", async () => {
    const t = team(NOW);
    t.store.setApprovals(SHOP, 2, TWO_DAYS_AGO);
    t.store.setApprovals(STUDIO, 4, AN_HOUR_AGO);
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({ title: "Your day: 2 approvals waiting", link: "/crm/automation" });
    expect(t.noticesOf(ADA)[0].title).toBe("Your day: 2 approvals waiting");
    expect(t.noticesOf(DANA)).toEqual([]);

    // An admin whose CRM page is switched off is not asked.
    const off = team(NOW);
    off.store.setAccess(ORG, ADA, "crm", "off");
    off.store.setApprovals(SHOP, 2, TWO_DAYS_AGO);
    await runMorning(off.ctx());
    expect(off.noticesOf(ADA)).toEqual([]);
  });

  it("are a line of their own under CRM reminders when the summary is off", async () => {
    const t = team(NOW);
    t.store.seedPerson({ userId: ADA, timeZone: "Europe/London", prefs: { dailySummary: false } });
    t.store.setApprovals(SHOP, 1, TWO_DAYS_AGO);
    await runMorning(t.ctx());
    expect(t.noticesOf(ADA)).toEqual([{
      userId: ADA, type: "crm_reminder", title: "Approvals are waiting for you", message: "1 approval has waited more than a day for your yes.", link: "/crm/automation", workspaceId: SHOP,
      details: { groups: [{ title: "Waiting for your yes", items: [{ text: "1 approval", link: "/crm/automation", note: "Shop" }] }] },
    }]);
  });
});

describe("social posts that wait for a yes", () => {
  it("are counted for the people who manage Social media in that workspace, with the workspace named", async () => {
    const t = team(NOW);
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "in_review", updatedAt: TWO_DAYS_AGO });
    t.store.seedPost({ organizationId: ORG, workspaceId: SHOP, status: "in_review", updatedAt: TWO_DAYS_AGO });
    t.store.seedPost({ organizationId: ORG, workspaceId: SHOP, status: "in_review", updatedAt: AN_HOUR_AGO });
    t.store.seedPost({ organizationId: ORG, workspaceId: SHOP, status: "scheduled", updatedAt: TWO_DAYS_AGO });
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({
      title: "Your day: 2 posts to approve", message: "2 posts waiting for your yes.", link: "/social?tab=library",
      details: { groups: [{ title: "Posts waiting for your yes", items: [{ text: "1 post", link: "/social?tab=library", note: "Studio" }, { text: "1 post", link: "/social?tab=library", note: "Shop" }] }] },
    });
    // Ada, an admin, runs the Shop only.
    expect(t.noticesOf(ADA)[0].title).toBe("Your day: 1 post to approve");
    // A member has no Social media until it is given, and then "posts only" does not approve.
    expect(t.noticesOf(DANA)).toEqual([]);
    expect(t.noticesOf(VIC)).toEqual([]);
  });

  it("go to a member who was given all of Social media, and not to an admin for whom it is closed", async () => {
    const t = team("2026-12-11T13:30:00.000Z"); // 08:30 in New York, 13:30 in London (after the morning)
    t.store.setAccess(ORG, DANA, "social", "manage");
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "in_review", updatedAt: TWO_DAYS_AGO });
    await runMorning(t.ctx());
    expect(t.noticesOf(DANA)[0].title).toBe("Your day: 1 post to approve");

    const closed = team(NOW);
    closed.store.setAccess(ORG, ADA, "social", "off");
    closed.store.seedPost({ organizationId: ORG, workspaceId: SHOP, status: "in_review", updatedAt: TWO_DAYS_AGO });
    await runMorning(closed.ctx());
    expect(closed.noticesOf(ADA)).toEqual([]);
  });

  it("are a line of their own under Social media alerts when the summary is off", async () => {
    const t = team(NOW);
    t.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false } });
    t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "in_review", updatedAt: TWO_DAYS_AGO });
    await runMorning(t.ctx());
    expect(t.noticesOf(SAM)[0]).toMatchObject({ type: "social_alert", title: "Posts are waiting for your yes", message: "1 post has waited more than a day. A post is not sent until somebody says yes.", workspaceId: STUDIO });

    const off = team(NOW);
    off.store.seedPerson({ userId: SAM, timeZone: "Europe/London", prefs: { dailySummary: false, socialAlerts: false } });
    off.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "in_review", updatedAt: TWO_DAYS_AGO });
    await runMorning(off.ctx());
    expect(off.noticesOf(SAM)).toEqual([]);
  });
});

describe("nothing is decided by time", () => {
  it("the database only ever sends posts that were approved: one in review never goes out because its time came", () => {
    // The newest definition of the function that picks the posts to send.
    const dir = join(process.cwd(), "supabase", "migrations");
    const files = readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
    const sql = files.map((f) => readFileSync(join(dir, f), "utf8")).find((s) => /create or replace function public\.claim_social_posts/.test(s)) as string;
    const body = sql.slice(sql.indexOf("create or replace function public.claim_social_posts"));
    const fn = body.slice(0, body.indexOf("$$;") > 0 ? body.indexOf("$$;") : 4000);
    expect(fn).toMatch(/where status = 'scheduled' and scheduled_at <= now\(\)/);
    expect(fn).not.toMatch(/in_review/);
  });

  it("the waiting parts only read: a request that waits stays open, and nothing is written but the notice", async () => {
    const t = team(NOW);
    const leave = t.store.seedHrRequest({ kind: "leave", userId: DANA, organizationId: ORG, createdAt: "2026-10-01T09:00:00.000Z" });
    const post = t.store.seedPost({ organizationId: ORG, workspaceId: STUDIO, status: "in_review", scheduledAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-11-01T09:00:00.000Z" });
    await runMorning(t.ctx());
    expect(leave.open).toBe(true);
    expect(post.status).toBe("in_review");
  });
});
