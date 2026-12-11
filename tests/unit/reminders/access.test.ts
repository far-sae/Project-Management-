// @vitest-environment node
import { describe, expect, it } from "vitest";
import { remindColdDeals } from "../../../api/_reminders/deals";
import { remindFollowUps } from "../../../api/_reminders/followUps";
import { tellLeadReplies } from "../../../api/_reminders/leads";
import { runMorning } from "../../../api/_reminders/morning";
import { areaPageOpen, hrDecides, type PageRole } from "../../../api/_reminders/shared/pageAccess";
import { ACCESS_AREAS, hrRights, type AccessLevel, type MemberAccess } from "../../../src/lib/memberAccess";
import { resolvePagePermissions } from "../../../src/lib/pagePermissions";
import { ADA, DANA, ORG, SAM, STUDIO, team, VIC } from "./helpers";

/**
 * A person whose page is switched off on the Team page (CRM off, HR off…)
 * gets none of that area's reminders. The rule is the app's own, shared: the
 * menu and the reminders cannot disagree.
 */

describe("whether a page is open for a person", () => {
  const roles: PageRole[] = ["owner", "admin", "member", "viewer"];
  const levels: Array<AccessLevel | undefined> = [undefined, "off", "use", "manage"];

  it("is the same answer the app's menu gives, for every role, page and choice", () => {
    for (const role of roles) {
      for (const area of ACCESS_AREAS) {
        // Booking has a rule of its own (the public booking page asks it too).
        if (area === "booking") continue;
        for (const level of levels) {
          const access: MemberAccess = level ? { [area]: level } : {};
          const inApp = resolvePagePermissions({ isOwner: role === "owner", builtinRole: role, customRole: null, access })[area] !== "none";
          expect(areaPageOpen(role, access, area), `${role} ${area} ${level ?? "no row"}`).toBe(inApp);
        }
      }
    }
  });

  it("the owner has every page, a viewer none, an admin until one is closed, a member what was given", () => {
    expect(areaPageOpen("owner", { crm: "off" }, "crm")).toBe(true);
    expect(areaPageOpen("viewer", { crm: "manage" }, "crm")).toBe(false);
    expect(areaPageOpen("admin", {}, "crm")).toBe(true);
    expect(areaPageOpen("admin", { crm: "off" }, "crm")).toBe(false);
    expect(areaPageOpen("admin", {}, "hr")).toBe(false);
    expect(areaPageOpen("admin", { hr: "use" }, "hr")).toBe(true);
    expect(areaPageOpen("member", {}, "crm")).toBe(true);
    expect(areaPageOpen("member", {}, "social")).toBe(false);
    expect(areaPageOpen("member", { social: "use" }, "social")).toBe(true);
    expect(areaPageOpen(null, {}, "crm")).toBe(false);
  });

  it("who decides in HR is what the app says: the owner all, HR 'use' the requests, HR 'manage' expenses too", () => {
    for (const role of roles) {
      for (const level of levels) {
        const rights = hrRights({ isOwner: role === "owner", hrAccess: role === "admin" || role === "member" ? (level === "use" || level === "manage" ? level : "none") : "none" });
        expect(hrDecides(role, level ? { hr: level } : {}), `${role} ${level ?? "no row"}`).toEqual({ requests: rights.seeAllTime, expenses: rights.manageExpenses });
      }
    }
  });
});

describe("a person whose CRM is switched off", () => {
  it("gets no follow-up reminder, and gets it again when the page is opened", async () => {
    const t = team("2026-12-11T15:00:00.000Z");
    t.store.setAccess(ORG, DANA, "crm", "off");
    t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T00:00:00.000Z", assignedTo: DANA, organizationId: ORG, workspaceId: STUDIO });
    await t.morningDone(DANA);
    expect(await remindFollowUps(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);

    t.store.setAccess(ORG, DANA, "crm", "use");
    expect(await remindFollowUps(t.ctx())).toBe(1);
  });

  it("is not told that their lead answered: the owner is", async () => {
    const t = team();
    t.store.setAccess(ORG, DANA, "crm", "off");
    const lead = t.store.seedLead({ organizationId: ORG, workspaceId: STUDIO, name: "Elena Rossi", ownerId: DANA });
    t.store.seedReply({ organizationId: ORG, workspaceId: STUDIO, contactId: lead.id, at: "2026-12-11T08:58:00.000Z" });
    expect(await tellLeadReplies(t.ctx())).toBe(1);
    expect(t.noticesOf(DANA)).toEqual([]);
    expect(t.noticesOf(SAM)).toHaveLength(1);
  });

  it("gets no line about cold deals", async () => {
    // Monday morning in New York.
    const t = team("2026-12-14T14:00:00.000Z");
    t.store.setAccess(ORG, DANA, "crm", "off");
    t.store.seedDeal({ name: "Harbour Dental website", ownerId: DANA, organizationId: ORG, workspaceId: STUDIO, updatedAt: "2026-11-01T09:00:00.000Z" });
    expect(await remindColdDeals(t.ctx())).toBe(0);
    expect(t.store.notices()).toEqual([]);
  });

  it("has a morning summary without the CRM: tasks stay, follow-ups and meetings with leads go", async () => {
    // 09:00 in New York.
    const t = team("2026-12-11T14:00:00.000Z");
    t.store.setAccess(ORG, DANA, "crm", "off");
    t.store.seedTask({ title: "Write the brief", projectId: "0e000000-0000-4000-8000-000000000001", dueDate: "2026-12-11T17:00:00.000Z", assignees: [DANA] });
    t.store.seedFollowUp({ title: "Call Elena Rossi", dueDate: "2026-12-11T00:00:00.000Z", assignedTo: DANA, organizationId: ORG, workspaceId: STUDIO });
    t.store.seedCrmMeeting({ title: "Meeting with Elena Rossi", startsAt: "2026-12-11T20:00:00.000Z", createdBy: DANA, organizationId: ORG, workspaceId: STUDIO });
    await runMorning(t.ctx());
    expect(t.noticesOf(DANA)).toHaveLength(1);
    expect(t.noticesOf(DANA)[0].title).toBe("Your day: 1 task");
  });
});

describe("a person whose Email page is switched off", () => {
  it("has no email tasks in the morning summary", async () => {
    const t = team("2026-12-11T09:00:00.000Z");
    t.store.setAccess(ORG, ADA, "email", "off");
    t.store.seedSequenceTask({ assignedTo: ADA, dueAt: "2026-12-11T08:00:00.000Z", organizationId: ORG, workspaceId: "0a000000-0000-4000-8000-000000000002" });
    t.store.seedSequenceTask({ assignedTo: SAM, dueAt: "2026-12-11T08:00:00.000Z", organizationId: ORG, workspaceId: STUDIO });
    await runMorning(t.ctx());
    expect(t.noticesOf(ADA)).toEqual([]);
    expect(t.noticesOf(SAM)[0].title).toBe("Your day: 1 email task");
  });
});

describe("the context's own check", () => {
  it("answers for a page and a workspace: the workspace must be open and the page too", async () => {
    const t = team();
    const ctx = t.ctx();
    expect(await ctx.canUsePage(SAM, ORG, STUDIO, "social")).toBe(true);
    // A member has no Social media until it is given.
    expect(await ctx.canUsePage(DANA, ORG, STUDIO, "social")).toBe(false);
    t.store.setAccess(ORG, DANA, "social", "use");
    expect(await t.ctx().canUsePage(DANA, ORG, STUDIO, "social")).toBe(true);
    // Given the page, but not a workspace she is not in.
    expect(await t.ctx().canUsePage(DANA, ORG, "0a000000-0000-4000-8000-000000000002", "social")).toBe(false);
    expect(await t.ctx().canUsePage(VIC, ORG, STUDIO, "crm")).toBe(false);
  });
});
