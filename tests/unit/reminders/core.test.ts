// @vitest-environment node
import { describe, expect, it } from "vitest";
import { appPath, claimReminder, NOBODY, notifyPerson, opens, opensCrm, plain, reminderContext } from "../../../api/_reminders/core";
import { reachFrom } from "../../../api/_reminders/reach";
import { ADA, DANA, OLGA, ORG, ORG_OTHER, SAM, SHOP, STUDIO, team, VIC } from "./helpers";

/**
 * The groundwork of the reminders: a reminder goes out exactly once, a person
 * who switched a kind of notice off is not told, and nobody is told about a
 * workspace they cannot open.
 */
describe("claimReminder: exactly once", () => {
  it("is true for the first call only", async () => {
    const { store } = team();
    expect(await claimReminder(store, "crm_follow_up_due", "f1", SAM, "due:2026-12-11")).toBe(true);
    expect(await claimReminder(store, "crm_follow_up_due", "f1", SAM, "due:2026-12-11")).toBe(false);
    // Another slot, another person, another thing, another kind: each its own chance.
    expect(await claimReminder(store, "crm_follow_up_due", "f1", SAM, "due:2026-12-12")).toBe(true);
    expect(await claimReminder(store, "crm_follow_up_due", "f1", DANA, "due:2026-12-11")).toBe(true);
    expect(await claimReminder(store, "crm_follow_up_due", "f2", SAM, "due:2026-12-11")).toBe(true);
    expect(await claimReminder(store, "crm_follow_up_soon", "f1", SAM, "due:2026-12-11")).toBe(true);
    expect(store.log()).toHaveLength(5);
  });

  it("gives one of two calls at the same moment the chance", async () => {
    const { store } = team();
    const both = await Promise.all([claimReminder(store, "morning", SAM, SAM, "2026-12-11"), claimReminder(store, "morning", SAM, SAM, "2026-12-11")]);
    expect(both.filter(Boolean)).toHaveLength(1);
  });

  it("claims nothing without a kind, a thing, a person or a slot", async () => {
    const { store } = team();
    expect(await claimReminder(store, "", "f1", SAM, "once")).toBe(false);
    expect(await claimReminder(store, "k", "", SAM, "once")).toBe(false);
    expect(await claimReminder(store, "k", "f1", "", "once")).toBe(false);
    expect(await claimReminder(store, "k", "f1", SAM, "")).toBe(false);
    expect(store.log()).toEqual([]);
  });
});

describe("notifyPerson: the bell row, under the person's own switch", () => {
  const notice = { userId: SAM, type: "crm_follow_up", title: "Follow-up due today: Call Elena Rossi", message: "Due today at 15:00.", link: "/crm/tasks?follow-up=f1", workspaceId: STUDIO, prefKey: "crmReminders" } as const;

  it("writes the row with its page and its workspace", async () => {
    const { store } = team();
    expect(await notifyPerson(store, notice)).toBe(true);
    expect(store.notices()).toEqual([{ userId: SAM, type: "crm_follow_up", title: "Follow-up due today: Call Elena Rossi", message: "Due today at 15:00.", link: "/crm/tasks?follow-up=f1", workspaceId: STUDIO, details: null }]);
  });

  it("writes nothing when the person switched that kind off, and still writes when another switch is off", async () => {
    const { store } = team();
    store.seedPerson({ userId: SAM, prefs: { crmReminders: false } });
    expect(await notifyPerson(store, notice)).toBe(false);
    expect(store.notices()).toEqual([]);
    store.seedPerson({ userId: SAM, prefs: { hrReminders: false, email: false } });
    expect(await notifyPerson(store, notice)).toBe(true);
    // A switch that was never touched counts as on.
    store.seedPerson({ userId: SAM, prefs: {} });
    expect(await notifyPerson(store, notice)).toBe(true);
    expect(store.notices()).toHaveLength(2);
  });

  it("no switch stops a notice that has none", async () => {
    const { store } = team();
    store.seedPerson({ userId: SAM, prefs: { crmReminders: false, moneyAlerts: false } });
    expect(await notifyPerson(store, { ...notice, type: "credits", prefKey: null })).toBe(true);
  });

  it("tells nobody who is not there", async () => {
    const { store } = team();
    expect(await notifyPerson(store, { ...notice, userId: "0c000000-0000-4000-8000-0000000000ff" })).toBe(false);
    expect(await notifyPerson(store, { ...notice, userId: NOBODY })).toBe(false);
    expect(await notifyPerson(store, { ...notice, userId: "" })).toBe(false);
    expect(store.notices()).toEqual([]);
  });

  it("keeps words plain and short, and opens pages of this app only", async () => {
    const { store } = team();
    await notifyPerson(store, { ...notice, title: `Elena\nRossi\t answered ${"x".repeat(400)}`, message: "<b>Hello</b>\r\n\u0000there", link: "https://elsewhere.example/crm" });
    const [row] = store.notices();
    expect(row.title.startsWith("Elena Rossi answered xxx")).toBe(true);
    expect(row.title.length).toBeLessThanOrEqual(200);
    expect(row.title.endsWith("…")).toBe(true);
    // Never treated as HTML: the tags stay as the letters they are.
    expect(row.message).toBe("<b>Hello</b> there");
    expect(row.link).toBeNull();
  });

  it("carries the lists an email shows, and none when they are empty", async () => {
    const { store } = team();
    await notifyPerson(store, { ...notice, details: { groups: [{ title: "Tasks due today", items: [{ text: "Send the quote", link: "/project/p1" }] }] } });
    await notifyPerson(store, { ...notice, details: { groups: [] } });
    expect(store.notices().map((n) => n.details)).toEqual([{ groups: [{ title: "Tasks due today", items: [{ text: "Send the quote", link: "/project/p1" }] }] }, null]);
  });

  it("plain and appPath on their own", () => {
    expect(plain("  a \n b\tc  ", 50)).toBe("a b c");
    expect(plain("abcdefghij", 5)).toBe("abcd…");
    expect(appPath("/crm/contacts/abc?tab=notes")).toBe("/crm/contacts/abc?tab=notes");
    for (const bad of [null, undefined, "", "/", "crm", "//elsewhere.example", "/\\elsewhere", "/crm tasks", "javascript:alert(1)", `/${"x".repeat(400)}`]) expect(appPath(bad as string), String(bad)).toBeNull();
  });
});

describe("who opens which workspace", () => {
  it("the owner every one, an Org admin those inside their fence, a member those with a project of theirs", async () => {
    const { store } = team();
    const names = async (userId: string) => (await store.reach(userId)).workspaces.map((w) => w.name).sort();
    expect(await names(SAM)).toEqual(["Shop", "Studio"]);
    expect(await names(ADA)).toEqual(["Shop"]);
    expect(await names(DANA)).toEqual(["Studio"]);
    expect(await names(VIC)).toEqual(["Studio"]);
    expect(await names(OLGA)).toEqual(["Elsewhere"]);
    expect((await store.reach(ADA)).orgs).toEqual([{ organizationId: ORG, role: "admin", fenced: true, ownerId: SAM, access: {} }]);
  });

  it("an Org admin with no fence opens every workspace; one who was given nothing opens none", () => {
    const rows = {
      orgs: [{ organization_id: ORG, owner_id: SAM, members: [{ userId: ADA, role: "admin" }] }],
      workspaces: [{ workspace_id: STUDIO, organization_id: ORG, name: "Studio" }, { workspace_id: SHOP, organization_id: ORG, name: "Shop" }],
      projectWorkspaces: [],
    };
    expect(reachFrom(ADA, { ...rows, fences: {} }).workspaces.map((w) => w.name)).toEqual(["Studio", "Shop"]);
    expect(reachFrom(ADA, { ...rows, fences: { [ORG]: [] } }).workspaces).toEqual([]);
    // Somebody who was removed, or only invited, opens nothing.
    expect(reachFrom(DANA, { ...rows, orgs: [{ organization_id: ORG, owner_id: SAM, members: [{ userId: DANA, role: "member", status: "removed" }] }], fences: {}, projectWorkspaces: [STUDIO] })).toEqual({ workspaces: [], orgs: [] });
  });

  it("opens and opensCrm: never another team's, never a workspace outside the fence, and no CRM for a viewer", async () => {
    const { store } = team();
    const sam = await store.reach(SAM);
    const dana = await store.reach(DANA);
    const ada = await store.reach(ADA);
    const vic = await store.reach(VIC);
    expect(opensCrm(sam, ORG, STUDIO)).toBe(true);
    expect(opensCrm(sam, ORG_OTHER, "0a000000-0000-4000-8000-000000000009")).toBe(false);
    expect(opensCrm(dana, ORG, STUDIO)).toBe(true);
    expect(opensCrm(dana, ORG, SHOP)).toBe(false);
    expect(opensCrm(ada, ORG, SHOP)).toBe(true);
    expect(opensCrm(ada, ORG, STUDIO)).toBe(false);
    expect(opens(vic, ORG, STUDIO)).toBe(true);
    expect(opensCrm(vic, ORG, STUDIO)).toBe(false);
    // Something in no workspace: the owner only, and an Org admin who is not fenced.
    expect(opensCrm(sam, ORG, null)).toBe(true);
    expect(opensCrm(ada, ORG, null)).toBe(false);
    expect(opensCrm(dana, ORG, null)).toBe(false);
  });
});

describe("one run's context", () => {
  it("reads a person once, and gives UTC and every switch on to somebody with no profile", async () => {
    const { store } = team();
    let reads = 0;
    const people = store.people.bind(store);
    store.people = async (ids) => {
      reads += 1;
      return people(ids);
    };
    const ctx = reminderContext(store, new Date("2026-12-11T09:00:00.000Z"));
    expect((await ctx.person(DANA)).timeZone).toBe("America/New_York");
    await ctx.person(DANA);
    expect(reads).toBe(1);
    await ctx.preload([DANA, SAM, OLGA]);
    await ctx.person(SAM);
    await ctx.person(OLGA);
    expect(reads).toBe(2);
    expect(await ctx.person("0c000000-0000-4000-8000-0000000000ff")).toEqual({ userId: "0c000000-0000-4000-8000-0000000000ff", timeZone: "UTC", prefs: {} });
    store.seedPerson({ userId: VIC, timeZone: "Mars/Olympus" });
    expect((await ctx.person(VIC)).timeZone).toBe("UTC");
    // Who opens what, for a reminder to ask in one line.
    expect(await ctx.canOpen(VIC, ORG, STUDIO)).toBe(true);
    expect(await ctx.canOpenCrm(VIC, ORG, STUDIO)).toBe(false);
    expect(await ctx.canOpenCrm(DANA, ORG, STUDIO)).toBe(true);
    expect(await ctx.canOpen(DANA, ORG, SHOP)).toBe(false);
  });
});
