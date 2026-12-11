// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { notThere, reminderStore } from "../../../api/_reminders/supabaseStore";

/**
 * The reminder store on Supabase, against a recording stand-in for the
 * client: what it asks the database for, what it writes, and what it does
 * when a part of the product is not set up.
 */

type Call = { table?: string; rpc?: string; ops: Array<[string, ...unknown[]]>; args?: unknown };
type Answer = unknown | { __error: { message: string; code?: string } };

/** Answers each table's (or function's) calls from its own queue (the last answer repeats), and records every call. */
function fakeSb(results: Record<string, Answer[]>) {
  const calls: Call[] = [];
  const next = (key: string) => {
    const queue = results[key] ?? [];
    const v = queue.length > 1 ? queue.shift() : queue[0];
    if (v && typeof v === "object" && "__error" in v) return { data: null, error: (v as { __error: unknown }).__error };
    return { data: v ?? null, error: null };
  };
  const builder = (call: Call, key: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "insert", "eq", "neq", "in", "is", "not", "contains", "order", "limit", "gte", "lte"]) {
      b[m] = (...a: unknown[]) => {
        call.ops.push([m, ...a]);
        return b;
      };
    }
    b.maybeSingle = () => Promise.resolve(next(key));
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(next(key)).then(res, rej);
    return b;
  };
  const sb = {
    from(table: string) {
      const c: Call = { table, ops: [] };
      calls.push(c);
      return builder(c, table);
    },
    rpc(fn: string, args: unknown) {
      calls.push({ rpc: fn, ops: [], args });
      return Promise.resolve(next(fn));
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

const SAM = "0c000000-0000-4000-8000-000000000001";
const ORG = "0b000000-0000-4000-8000-000000000001";
const STUDIO = "0a000000-0000-4000-8000-000000000001";
const SHOP = "0a000000-0000-4000-8000-000000000002";
const MISSING = { __error: { code: "PGRST205", message: "Could not find the table 'public.reminder_log' in the schema cache" } };
const BROKEN = { __error: { code: "57014", message: "canceling statement due to statement timeout" } };
const has = (c: Call, ...op: unknown[]) => c.ops.some((o) => JSON.stringify(o) === JSON.stringify(op));

describe("whether the reminders can run", () => {
  it("is false while migration 285 has not been run, true after, and asked once", async () => {
    const before = fakeSb({ reminder_log: [MISSING] });
    expect(await reminderStore(before.sb).ready()).toBe(false);

    const after = fakeSb({ reminder_log: [[]] });
    const store = reminderStore(after.sb);
    expect(await store.ready()).toBe(true);
    expect(await store.ready()).toBe(true);
    expect(after.calls).toHaveLength(1);
  });

  it("throws when it cannot be told, with the database's code and never its words", async () => {
    const { sb } = fakeSb({ reminder_log: [BROKEN] });
    await expect(reminderStore(sb).ready()).rejects.toThrow("reminders: the log could not be read: 57014");
  });

  it("knows a table, a column or a function that is not there", () => {
    for (const code of ["42P01", "42703", "42883", "PGRST202", "PGRST204", "PGRST205"]) expect(notThere({ code, message: "" }), code).toBe(true);
    expect(notThere({ code: "57014", message: "canceling statement due to statement timeout" })).toBe(false);
    expect(notThere(null)).toBe(false);
  });
});

describe("the log and the bell", () => {
  it("claims through the database function, and is true only when it says so", async () => {
    const { sb, calls } = fakeSb({ claim_reminder: [true, false] });
    const store = reminderStore(sb);
    expect(await store.claim("morning", SAM, SAM, "2026-12-11")).toBe(true);
    expect(await store.claim("morning", SAM, SAM, "2026-12-11")).toBe(false);
    expect(calls[0]).toMatchObject({ rpc: "claim_reminder", args: { p_kind: "morning", p_subject: SAM, p_user: SAM, p_slot: "2026-12-11" } });
    await expect(reminderStore(fakeSb({ claim_reminder: [BROKEN] }).sb).claim("morning", SAM, SAM, "x")).rejects.toThrow("reminders: claim: 57014");
  });

  it("asks which things were claimed, in any slot or in one", async () => {
    const { sb, calls } = fakeSb({ reminder_log: [[{ subject_id: "a" }, { subject_id: "a" }]] });
    const store = reminderStore(sb);
    expect(await store.claimed("crm_lead_reply", ["a", "b"])).toEqual(["a"]);
    expect(has(calls[0], "eq", "kind", "crm_lead_reply")).toBe(true);
    expect(has(calls[0], "in", "subject_id", ["a", "b"])).toBe(true);
    expect(calls[0].ops.some((o) => o[0] === "eq" && o[1] === "slot")).toBe(false);
    await store.claimed("morning", [SAM], "2026-12-11");
    expect(has(calls[1], "eq", "slot", "2026-12-11")).toBe(true);
    expect(await store.claimed("morning", [])).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it("writes a notice with its page, its workspace and its lists", async () => {
    const { sb, calls } = fakeSb({ notifications: [null] });
    const details = { groups: [{ title: "Tasks due today", items: [{ text: "Send the quote" }] }] };
    await reminderStore(sb).insertNotice({ userId: SAM, type: "daily_summary", title: "Your day: 1 task", message: "1 task due today.", link: "/tasks", workspaceId: STUDIO, details });
    const [, row] = calls[0].ops.find((o) => o[0] === "insert") as [string, Record<string, unknown>];
    expect(row).toMatchObject({ user_id: SAM, type: "daily_summary", title: "Your day: 1 task", message: "1 task due today.", link: "/tasks", workspace_id: STUDIO, details, read: false, task_id: null, project_id: null, actor_user_id: null });
    await expect(reminderStore(fakeSb({ notifications: [BROKEN] }).sb).insertNotice({ userId: SAM, type: "t", title: "t", message: "m", link: null, workspaceId: null, details: null })).rejects.toThrow("reminders: notice: 57014");
  });

  it("reads people with their time zone and switches", async () => {
    const { sb } = fakeSb({ user_profiles: [[{ id: SAM, timezone: "Europe/London", notification_preferences: { crmReminders: false } }, { id: "x", timezone: null, notification_preferences: null }]] });
    expect(await reminderStore(sb).people([SAM, "x"])).toEqual([
      { userId: SAM, timeZone: "Europe/London", prefs: { crmReminders: false } },
      { userId: "x", timeZone: null, prefs: {} },
    ]);
  });

  it("asks the database for the people whose time has come", async () => {
    const { sb, calls } = fakeSb({ reminder_time_zones: [["Europe/London", ""]], reminder_people_to_serve: [[{ user_id: SAM, time_zone: "Europe/London" }]] });
    const store = reminderStore(sb);
    expect(await store.timeZones()).toEqual(["Europe/London", ""]);
    const zones = [{ zone: "Europe/London", slot: "2026-12-11" }];
    expect(await store.peopleToServe("morning", zones, 40)).toEqual([{ userId: SAM, timeZone: "Europe/London" }]);
    expect(calls[1]).toMatchObject({ rpc: "reminder_people_to_serve", args: { p_kind: "morning", p_zones: zones, p_limit: 40 } });
    expect(await store.peopleToServe("morning", [], 40)).toEqual([]);
    expect(calls).toHaveLength(2);
  });
});

describe("who opens what", () => {
  it("the owner opens every workspace of their organisation", async () => {
    const org = { organization_id: ORG, owner_id: SAM, members: [] };
    const { sb, calls } = fakeSb({
      organizations: [[org], []],
      workspaces: [[{ workspace_id: STUDIO, organization_id: ORG, name: "Studio" }, { workspace_id: SHOP, organization_id: ORG, name: "Shop" }]],
    });
    const reach = await reminderStore(sb).reach(SAM);
    expect(reach.workspaces.map((w) => [w.name, w.role])).toEqual([["Studio", "owner"], ["Shop", "owner"]]);
    expect(reach.orgs).toEqual([{ organizationId: ORG, role: "owner", fenced: false, ownerId: SAM, access: {} }]);
    // Asked by owner and by the members list; no project is read for an owner.
    expect(has(calls[0], "eq", "owner_id", SAM)).toBe(true);
    expect(has(calls[1], "contains", "members", [{ userId: SAM }])).toBe(true);
    expect(calls.some((c) => c.table === "projects")).toBe(false);
  });

  it("a member opens only the workspaces with a project of theirs; somebody removed opens nothing", async () => {
    const dana = "0c000000-0000-4000-8000-000000000002";
    const org = { organization_id: ORG, owner_id: SAM, members: [{ userId: dana, role: "member", status: "active" }] };
    const { sb } = fakeSb({
      organizations: [[], [org]],
      workspaces: [[{ workspace_id: STUDIO, organization_id: ORG, name: "Studio" }, { workspace_id: SHOP, organization_id: ORG, name: "Shop" }]],
      projects: [[], [{ workspace_id: STUDIO }]],
    });
    expect((await reminderStore(sb).reach(dana)).workspaces.map((w) => w.name)).toEqual(["Studio"]);

    // The pages the owner chose for her on the Team page come with it; a database from before them has none.
    const chosen = fakeSb({
      organizations: [[], [org]], workspaces: [[]], projects: [[], []],
      org_member_access: [[{ organization_id: ORG, area: "crm", level: "off" }, { organization_id: ORG, area: "hr", level: "use" }]],
    });
    expect((await reminderStore(chosen.sb).reach(dana)).orgs[0].access).toEqual({ crm: "off", hr: "use" });
    expect(has(chosen.calls.find((c) => c.table === "org_member_access") as Call, "eq", "user_id", dana)).toBe(true);
    const before = fakeSb({ organizations: [[], [org]], workspaces: [[]], projects: [[], []], org_member_access: [MISSING] });
    expect((await reminderStore(before.sb).reach(dana)).orgs[0].access).toEqual({});

    const gone = fakeSb({ organizations: [[], [{ ...org, members: [{ userId: dana, role: "member", status: "removed" }] }]] });
    expect(await reminderStore(gone.sb).reach(dana)).toEqual({ workspaces: [], orgs: [] });
    expect(gone.calls.some((c) => c.table === "workspaces")).toBe(false);
  });

  it("an Org admin opens the workspaces inside their fence, and nothing when the fence cannot be read", async () => {
    const ada = "0c000000-0000-4000-8000-000000000003";
    const org = { organization_id: ORG, owner_id: SAM, members: [{ userId: ada, role: "admin" }] };
    const rows = {
      organizations: [[], [org]],
      workspaces: [[{ workspace_id: STUDIO, organization_id: ORG, name: "Studio" }, { workspace_id: SHOP, organization_id: ORG, name: "Shop" }]],
    };
    const fenced = fakeSb({ ...rows, hr_person_workspaces: [null], org_admin_workspaces: [[{ workspace_id: SHOP }]] });
    expect((await reminderStore(fenced.sb).reach(ada)).workspaces.map((w) => w.name)).toEqual(["Shop"]);

    const broken = fakeSb({ ...rows, hr_person_workspaces: [null], org_admin_workspaces: [BROKEN] });
    await expect(reminderStore(broken.sb).reach(ada)).rejects.toThrow();
  });
});

describe("a part of the product that is not set up", () => {
  it("has nothing to remind about: no bookings, no meetings, no sequences, no approvals, no replies", async () => {
    const gone = { __error: { code: "42P01", message: 'relation "public.x" does not exist' } };
    const { sb } = fakeSb({ crm_bookings: [gone], crm_meetings: [gone], email_sequence_tasks: [gone], auto_approvals: [gone], crm_email_replies: [gone], email_inbox_events: [gone] });
    const store = reminderStore(sb);
    const [from, until] = ["2026-12-10T00:00:00.000Z", "2026-12-12T00:00:00.000Z"];
    expect(await store.bookings(SAM, from, until)).toEqual([]);
    expect(await store.crmMeetings(SAM, from, until)).toEqual([]);
    expect(await store.sequenceTasks(SAM, until, 10)).toEqual([]);
    expect(await store.approvalsWaiting([STUDIO])).toEqual({});
    expect(await store.repliesBetween(from, until, 10)).toEqual([]);
  });

  it("but a real failure is a failure", async () => {
    const { sb } = fakeSb({ crm_bookings: [BROKEN], crm_tasks: [BROKEN] });
    const store = reminderStore(sb);
    await expect(store.bookings(SAM, "a", "b")).rejects.toThrow("reminders: bookings: 57014");
    await expect(store.followUpsDue("a", "b", 10)).rejects.toThrow("reminders: follow-ups: 57014");
  });
});

describe("what the reads ask for", () => {
  it("follow-ups: open, with no project, given to somebody, in the window", async () => {
    const { sb, calls } = fakeSb({ crm_tasks: [[{ id: "f1", title: "Call Elena Rossi", due_date: "2026-12-11T15:00:00+00:00", assigned_to: SAM, organization_id: ORG, workspace_id: STUDIO, contact_id: null }]] });
    expect(await reminderStore(sb).followUpsDue("2026-12-10T00:00:00.000Z", "2026-12-12T00:00:00.000Z", 500)).toEqual([
      { id: "f1", title: "Call Elena Rossi", dueDate: "2026-12-11T15:00:00+00:00", assignedTo: SAM, organizationId: ORG, workspaceId: STUDIO, contactId: null },
    ]);
    const c = calls[0];
    expect(has(c, "in", "status", ["pending", "in_progress"])).toBe(true);
    expect(has(c, "is", "project_id", null)).toBe(true);
    expect(has(c, "not", "assigned_to", "is", null)).toBe(true);
    expect(has(c, "limit", 500)).toBe(true);
  });

  it("replies: both kinds, oldest first, the lead's own words cut to a length", async () => {
    const { sb } = fakeSb({
      crm_email_replies: [[{ id: "r1", organization_id: ORG, workspace_id: STUDIO, contact_id: "l1", address: "elena@harbour.example", body_text: "x".repeat(9000), received_at: "2026-12-11T10:00:00Z", created_at: "2026-12-11T10:02:00Z" }]],
      email_inbox_events: [[{ id: "e1", organization_id: ORG, address: "tom@northwind.example", message_id: "m1", created_at: "2026-12-11T10:01:00Z" }]],
      email_reply_texts: [[{ event_id: "e1", workspace_id: SHOP, body_text: "Yes please." }]],
      email_messages: [[{ id: "m1", contact_id: "l2", campaign_id: "c1" }]],
    });
    const out = await reminderStore(sb).repliesBetween("2026-12-11T04:00:00.000Z", "2026-12-11T10:05:00.000Z", 200);
    expect(out.map((r) => [r.source, r.id, r.workspaceId, r.contactId, r.at])).toEqual([
      ["campaign", "e1", SHOP, "l2", "2026-12-11T10:01:00Z"],
      ["crm", "r1", STUDIO, "l1", "2026-12-11T10:00:00Z"],
    ]);
    expect(out[0].body).toBe("Yes please.");
    expect(out[1].body).toHaveLength(4000);
  });

  it("touches: never the lead's own reply or a bounce", async () => {
    const { sb } = fakeSb({
      crm_activities: [[
        { contact_id: "l1", type: "email", created_at: "2026-12-11T10:00:00Z", metadata: { direction: "in" } },
        { contact_id: "l1", type: "email", created_at: "2026-12-11T10:01:00Z", metadata: { direction: "bounce" } },
        { contact_id: "l1", type: "call", created_at: "2026-12-11T11:00:00Z", metadata: {} },
        { contact_id: "l1", type: "email", created_at: "2026-12-11T12:00:00Z", metadata: { direction: "out" } },
      ]],
      crm_lead_emails: [[{ contact_id: "l1", sent_at: "2026-12-11T13:00:00Z" }]],
    });
    expect(await reminderStore(sb).touchesSince(["l1"], "2026-12-11T00:00:00.000Z")).toEqual([
      { contactId: "l1", type: "call", at: "2026-12-11T11:00:00Z" },
      { contactId: "l1", type: "email", at: "2026-12-11T12:00:00Z" },
      { contactId: "l1", type: "email", at: "2026-12-11T13:00:00Z" },
    ]);
  });
});
