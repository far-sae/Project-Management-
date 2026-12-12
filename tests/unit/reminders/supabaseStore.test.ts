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
    for (const m of ["select", "insert", "eq", "neq", "in", "is", "not", "contains", "order", "limit", "gte", "lte", "gt", "lt"]) {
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

  it("has nothing for the later reminders either: no HR, no accounts, no plans, no numbers, no social media", async () => {
    const gone = { __error: { code: "42P01", message: 'relation "public.x" does not exist' } };
    const noColumn = { __error: { code: "42703", message: "column crm_client_accounts.due_day does not exist" } };
    const { sb } = fakeSb({
      leave_requests: [gone], hr_clock_out_requests: [gone], hr_time_fix_requests: [gone], expenses: [gone], social_content: [gone], social_accounts: [gone],
      social_autopilot_notes: [gone], org_member_access: [gone], crm_client_accounts: [noColumn], crm_account_payments: [gone], sr_projects: [gone],
      org_phone_numbers: [gone], subscriptions: [gone], time_entries: [gone], employee_documents: [gone], payroll_runs: [gone], crm_meetings: [gone],
    });
    const store = reminderStore(sb);
    const [from, until] = ["2026-12-10T00:00:00.000Z", "2026-12-12T00:00:00.000Z"];
    expect(await store.hrWaiting(ORG, from)).toEqual([]);
    expect(await store.postsInReview([STUDIO], from)).toEqual({});
    expect(await store.clientAccounts([STUDIO], null)).toEqual([]);
    expect(await store.accountPayments(["a1"])).toEqual([]);
    expect(await store.billingPlans([STUDIO], "2026-12")).toEqual([]);
    expect(await store.numbersToWatch(until, 10)).toEqual([]);
    expect(await store.subscriptionsToWatch(from, until, 10)).toEqual([]);
    expect(await store.openShifts(from, 10)).toEqual([]);
    expect(await store.documentsExpiring(ORG, "2026-12-11", "2027-01-10", null)).toEqual([]);
    expect(await store.draftPayRuns(ORG, "2026-12-11", "2026-12-13")).toEqual([]);
    expect(await store.failedPosts(from, 10)).toEqual([]);
    expect(await store.postsToApproveSoon(from, until, 10)).toEqual([]);
    expect(await store.socialAccounts(["x"])).toEqual([]);
    expect(await store.socialGiven(ORG)).toEqual([]);
    expect(await store.autopilotProblems("Your team is out of credits", from, 10)).toEqual([]);
    expect(await store.plannedMeetings(from, until, 10)).toEqual([]);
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

  it("the log can be asked for one person", async () => {
    const { sb, calls } = fakeSb({ reminder_log: [[{ subject_id: "a1" }]] });
    expect(await reminderStore(sb).claimed("fee_not_received", ["a1", "a2"], "2026-12", SAM)).toEqual(["a1"]);
    expect(has(calls[0], "eq", "slot", "2026-12")).toBe(true);
    expect(has(calls[0], "eq", "user_id", SAM)).toBe(true);
  });

  it("meetings planned by hand: not cancelled, with a host, and never one a booking made", async () => {
    const { sb, calls } = fakeSb({
      crm_meetings: [[
        { id: "m1", title: "Website review", starts_at: "2026-12-12T15:00:00Z", organization_id: ORG, workspace_id: STUDIO, contact_id: "l1", created_by: SAM },
        { id: "m2", title: "Intro call: Priya Nair", starts_at: "2026-12-12T16:00:00Z", organization_id: ORG, workspace_id: STUDIO, contact_id: "l2", created_by: SAM },
      ]],
      crm_bookings: [[{ meeting_id: "m2" }]],
    });
    const out = await reminderStore(sb).plannedMeetings("2026-12-11T09:00:00.000Z", "2026-12-13T11:00:00.000Z", 300);
    expect(out).toEqual([{ id: "m1", title: "Website review", startsAt: "2026-12-12T15:00:00Z", hostId: SAM, organizationId: ORG, workspaceId: STUDIO, contactId: "l1" }]);
    expect(has(calls[0], "is", "cancelled_at", null)).toBe(true);
    expect(has(calls[0], "not", "created_by", "is", null)).toBe(true);
    expect(has(calls[1], "in", "meeting_id", ["m1", "m2"])).toBe(true);
  });

  it("what waits in HR: each kind by its own open status, made before the moment", async () => {
    const { sb, calls } = fakeSb({
      leave_requests: [[{ user_id: "u1" }]], hr_clock_out_requests: [[{ user_id: "u2" }]], hr_time_fix_requests: [[{ user_id: "u3" }]], expenses: [[{ user_id: "u4" }, { user_id: "u5" }]],
    });
    expect(await reminderStore(sb).hrWaiting(ORG, "2026-12-10T09:00:00.000Z")).toEqual([
      { kind: "leave", userId: "u1" }, { kind: "clock_out", userId: "u2" }, { kind: "time_fix", userId: "u3" }, { kind: "expense", userId: "u4" }, { kind: "expense", userId: "u5" },
    ]);
    const of = (table: string) => calls.find((c) => c.table === table) as Call;
    expect(has(of("leave_requests"), "eq", "status", "pending")).toBe(true);
    expect(has(of("hr_clock_out_requests"), "eq", "status", "pending")).toBe(true);
    expect(has(of("hr_time_fix_requests"), "eq", "status", "open")).toBe(true);
    expect(has(of("expenses"), "eq", "status", "pending")).toBe(true);
    for (const table of ["leave_requests", "hr_clock_out_requests", "hr_time_fix_requests", "expenses"]) {
      expect(has(of(table), "eq", "organization_id", ORG), table).toBe(true);
      expect(has(of(table), "lte", "created_at", "2026-12-10T09:00:00.000Z"), table).toBe(true);
    }
  });

  it("approvals and posts that wait are counted by workspace, only those older than the moment", async () => {
    const { sb, calls } = fakeSb({ auto_approvals: [[{ workspace_id: SHOP }, { workspace_id: SHOP }]], social_content: [[{ workspace_id: STUDIO }]] });
    const store = reminderStore(sb);
    expect(await store.approvalsWaiting([STUDIO, SHOP], "2026-12-10T09:00:00.000Z")).toEqual({ [SHOP]: 2 });
    expect(has(calls[0], "lte", "created_at", "2026-12-10T09:00:00.000Z")).toBe(true);
    expect(await store.postsInReview([STUDIO, SHOP], "2026-12-10T09:00:00.000Z")).toEqual({ [STUDIO]: 1 });
    expect(has(calls[1], "eq", "status", "in_review")).toBe(true);
    expect(has(calls[1], "lte", "updated_at", "2026-12-10T09:00:00.000Z")).toBe(true);
  });

  it("client services come with their lead; with a lead owner, only that person's", async () => {
    const dana = "0c000000-0000-4000-8000-000000000002";
    const rows = {
      crm_client_accounts: [[
        { id: "a1", organization_id: ORG, workspace_id: STUDIO, contact_id: "l1", service_name: "Website care", billing_type: "monthly", agreed_amount: "450.00", opening_paid: "0", service_start: "2026-10-01", service_end: null, due_day: 5, due_date: null, currency: "USD" },
        { id: "a2", organization_id: ORG, workspace_id: STUDIO, contact_id: "l2", service_name: "Logo", billing_type: "one_time", agreed_amount: 3000, opening_paid: 1000, service_start: null, service_end: null, due_day: null, due_date: "2026-12-10", currency: null },
      ]],
      crm_contacts: [[{ id: "l1", first_name: "Elena", last_name: "Rossi", owner_id: dana }, { id: "l2", first_name: "Tom", last_name: "Okafor", owner_id: null }]],
    };
    const all = await reminderStore(fakeSb(rows).sb).clientAccounts([STUDIO], null);
    expect(all).toEqual([
      { id: "a1", organizationId: ORG, workspaceId: STUDIO, contactId: "l1", serviceName: "Website care", billingType: "monthly", agreedAmount: 450, openingPaid: 0, serviceStart: "2026-10-01", serviceEnd: null, dueDay: 5, dueDate: null, currency: "USD", leadName: "Elena Rossi", leadOwnerId: dana },
      { id: "a2", organizationId: ORG, workspaceId: STUDIO, contactId: "l2", serviceName: "Logo", billingType: "one_time", agreedAmount: 3000, openingPaid: 1000, serviceStart: null, serviceEnd: null, dueDay: null, dueDate: "2026-12-10", currency: "", leadName: "Tom Okafor", leadOwnerId: null },
    ]);
    expect((await reminderStore(fakeSb(rows).sb).clientAccounts([STUDIO], dana)).map((a) => a.id)).toEqual(["a1"]);
    const { sb } = fakeSb({ crm_account_payments: [[{ account_id: "a1", amount: "450.00", paid_on: "2026-12-02", billing_month: null }]] });
    expect(await reminderStore(sb).accountPayments(["a1"])).toEqual([{ accountId: "a1", amount: 450, paidOn: "2026-12-02", billingMonth: null }]);
  });

  it("billing plans: active ones, what the month should bring, what came in, and whether an invoice was issued in it", async () => {
    const { sb, calls } = fakeSb({
      sr_projects: [[
        { id: "p1", workspace_id: STUDIO, client_id: "c1", name: "Retainer", billing_type: "Monthly", currency: "GBP", monthly_fee_minor: 120000, start_month: "2026-01", end_month: "", monthly_entries: {} },
        { id: "p2", workspace_id: STUDIO, client_id: "c1", name: "Hosting", billing_type: "Monthly", currency: "GBP", monthly_fee_minor: 2000, start_month: "2026-01", end_month: "2026-11", monthly_entries: {} },
        { id: "p3", workspace_id: STUDIO, client_id: "c1", name: "Care", billing_type: "Monthly", currency: "GBP", monthly_fee_minor: 5000, start_month: "2026-01", end_month: "", monthly_entries: { "2026-12": { paidMinor: 5000, expectedMinor: 5000 } } },
      ]],
      sr_clients: [[{ id: "c1", name: "Harbour Dental" }]],
      // Issued in the month (the first read), then the plans' invoices that were paid in it (the second).
      sr_invoices: [
        [{ id: "i1", project_id: "p1", status: "Draft", currency: "GBP" }, { id: "i3", project_id: "p3", status: "Issued", currency: "GBP" }],
        [{ id: "i0", project_id: "p1", status: "Issued", currency: "GBP" }, { id: "i9", project_id: "p1", status: "Voided", currency: "GBP" }],
      ],
      sr_payments: [[
        { invoice_id: "i0", amount_minor: 30000, paid_on: "2026-12-03" },
        // A voided invoice's payment does not count.
        { invoice_id: "i9", amount_minor: 90000, paid_on: "2026-12-04" },
      ]],
    });
    expect(await reminderStore(sb).billingPlans([STUDIO], "2026-12")).toEqual([
      // A draft is not an invoice that went out.
      // An invoice from November paid on 3 December counts for December; a draft is not an invoice that went out.
      { id: "p1", name: "Retainer", clientName: "Harbour Dental", workspaceId: STUDIO, currency: "GBP", expectedMinor: 120000, receivedMinor: 30000, invoiced: false },
      // Ended in November: nothing is expected in December.
      { id: "p2", name: "Hosting", clientName: "Harbour Dental", workspaceId: STUDIO, currency: "GBP", expectedMinor: 0, receivedMinor: 0, invoiced: false },
      // Written down by hand for the month.
      { id: "p3", name: "Care", clientName: "Harbour Dental", workspaceId: STUDIO, currency: "GBP", expectedMinor: 5000, receivedMinor: 5000, invoiced: true },
    ]);
    const plans = calls.find((c) => c.table === "sr_projects") as Call;
    expect(has(plans, "eq", "status", "Active")).toBe(true);
    expect(has(plans, "eq", "archived", false)).toBe(true);
    const invoices = calls.find((c) => c.table === "sr_invoices") as Call;
    expect(has(invoices, "gte", "issue_date", "2026-12-01")).toBe(true);
    expect(has(invoices, "lt", "issue_date", "2027-01-01")).toBe(true);
  });

  it("phone numbers: with their price, their wallet, and whether the plan includes them; not knowing counts as included", async () => {
    const { sb, calls } = fakeSb({
      org_phone_numbers: [[
        { id: "n1", organization_id: ORG, number: "+442079460000", country: "GB", status: "active", paid_until: "2026-12-14T05:00:00Z", unpaid_since: null },
        { id: "n2", organization_id: ORG, number: "+14155550132", country: "US", status: "unpaid", paid_until: "2026-12-06T05:00:00Z", unpaid_since: "2026-12-06T05:20:00Z" },
        { id: "n3", organization_id: ORG, number: "+14155550133", country: "US", status: "active", paid_until: "2026-12-14T06:00:00Z", unpaid_since: null },
      ]],
      credit_costs: [[{ action: "phone_number_month_us", credits: 300 }, { action: "phone_number_month_uk", credits: 500 }]],
      organizations: [[{ organization_id: ORG, owner_id: SAM }]],
      credit_wallets: [[{ owner_id: SAM, plan_credits: "120", topup_credits: 0, plan_grant: 1000, period_end: "2026-12-31T00:00:00Z", unlimited: false }]],
      phone_number_included: [false, BROKEN],
    });
    const out = await reminderStore(sb).numbersToWatch("2026-12-14T09:00:00.000Z", 300);
    const wallet = { ownerId: SAM, unlimited: false, planCredits: 120, topupCredits: 0, planGrant: 1000, periodEnd: "2026-12-31T00:00:00Z" };
    expect(out).toEqual([
      { id: "n1", number: "+442079460000", organizationId: ORG, status: "active", paidUntil: "2026-12-14T05:00:00Z", unpaidSince: null, included: false, cost: 500, wallet },
      { id: "n2", number: "+14155550132", organizationId: ORG, status: "unpaid", paidUntil: "2026-12-06T05:00:00Z", unpaidSince: "2026-12-06T05:20:00Z", included: true, cost: 300, wallet },
      { id: "n3", number: "+14155550133", organizationId: ORG, status: "active", paidUntil: "2026-12-14T06:00:00Z", unpaidSince: null, included: true, cost: 300, wallet },
    ]);
    expect(has(calls[0], "in", "status", ["active", "unpaid"])).toBe(true);
    expect(has(calls[0], "lte", "paid_until", "2026-12-14T09:00:00.000Z")).toBe(true);
    // Only the numbers in use are asked about, with a function that reads and changes nothing.
    expect(calls.filter((c) => c.rpc).map((c) => c.rpc)).toEqual(["phone_number_included", "phone_number_included"]);
  });

  it("the owner and the active admins of an organisation", async () => {
    const { sb } = fakeSb({ organizations: [[{ owner_id: SAM, members: [{ userId: "a1", role: "admin" }, { userId: "a2", role: "admin", status: "removed" }, { userId: "m1", role: "member" }] }]] });
    expect(await reminderStore(sb).orgAdmins(ORG)).toEqual([SAM, "a1"]);
  });

  it("plans: the ones set to end in the window, and the ones that stopped lately; read from what the app stores", async () => {
    const { sb, calls } = fakeSb({
      subscriptions: [
        [{ user_id: SAM, status: "active", plan: "advanced", cancel_at_period_end: true, current_period_end: "2026-12-14T00:00:00Z", updated_at: "2026-12-01T00:00:00Z" }],
        [{ user_id: "u2", status: "expired", plan: "starter", cancel_at_period_end: false, current_period_end: "2026-12-11T00:00:00Z", updated_at: "2026-12-11T01:58:00Z" }],
      ],
    });
    expect(await reminderStore(sb).subscriptionsToWatch("2026-12-09T09:00:00.000Z", "2026-12-14T09:00:00.000Z", 200)).toEqual([
      { userId: SAM, status: "active", plan: "advanced", cancelAtPeriodEnd: true, periodEnd: "2026-12-14T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" },
      { userId: "u2", status: "expired", plan: "starter", cancelAtPeriodEnd: false, periodEnd: "2026-12-11T00:00:00Z", updatedAt: "2026-12-11T01:58:00Z" },
    ]);
    expect(has(calls[0], "eq", "cancel_at_period_end", true)).toBe(true);
    expect(has(calls[1], "in", "status", ["expired", "cancelled"])).toBe(true);
    expect(has(calls[1], "gte", "updated_at", "2026-12-09T09:00:00.000Z")).toBe(true);
  });

  it("the clock is only read: shifts that are still open and began before the moment", async () => {
    const { sb, calls } = fakeSb({ time_entries: [[{ entry_id: "s1", user_id: SAM, organization_id: ORG, clocked_in_at: "2026-12-11T08:02:00Z" }]] });
    expect(await reminderStore(sb).openShifts("2026-12-11T10:00:00.000Z", 300)).toEqual([{ id: "s1", userId: SAM, organizationId: ORG, clockedInAt: "2026-12-11T08:02:00Z" }]);
    expect(has(calls[0], "is", "clocked_out_at", null)).toBe(true);
    expect(has(calls[0], "lte", "clocked_in_at", "2026-12-11T10:00:00.000Z")).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].ops.map((o) => o[0])).toEqual(["select", "is", "lte", "order", "limit"]);
  });

  it("documents: by expiry date, with the person's name for somebody who sees everybody's; one's own without it", async () => {
    const all = fakeSb({
      employee_documents: [[{ id: "d1", title: "Work visa", user_id: "u1", organization_id: ORG, expires_on: "2027-01-10" }]],
      organizations: [[{ members: [{ userId: "u1", displayName: "Priya Nair" }] }]],
    });
    expect(await reminderStore(all.sb).documentsExpiring(ORG, "2026-12-11", "2027-01-10", null)).toEqual([{ id: "d1", title: "Work visa", userId: "u1", personName: "Priya Nair", organizationId: ORG, expiresOn: "2027-01-10" }]);
    const own = fakeSb({ employee_documents: [[{ id: "d1", title: "Work visa", user_id: "u1", organization_id: ORG, expires_on: "2027-01-10" }]] });
    expect((await reminderStore(own.sb).documentsExpiring(ORG, "2026-12-11", "2027-01-10", "u1"))[0].personName).toBe("");
    expect(has(own.calls[0], "eq", "user_id", "u1")).toBe(true);
    expect(own.calls.some((c) => c.table === "organizations")).toBe(false);
  });

  it("pay runs: drafts only, by pay day", async () => {
    const { sb, calls } = fakeSb({ payroll_runs: [[{ run_id: "r1", organization_id: ORG, period_start: "2026-12-01", period_end: "2026-12-31", pay_date: "2026-12-13" }]] });
    expect(await reminderStore(sb).draftPayRuns(ORG, "2026-12-11", "2026-12-13")).toEqual([{ id: "r1", organizationId: ORG, periodStart: "2026-12-01", periodEnd: "2026-12-31", payDate: "2026-12-13" }]);
    expect(has(calls[0], "eq", "status", "draft")).toBe(true);
  });

  it("social media: posts that failed lately, posts in review with a time, accounts, who was given all of it, and the autopilot's note", async () => {
    const post = { id: "p1", title: "Winter offer", organization_id: ORG, workspace_id: STUDIO, created_by: SAM, account_id: "acc1", scheduled_at: "2026-12-12T08:00:00Z", updated_at: "2026-12-11T08:57:00Z", last_error: "The post could not be sent. Try again.", origin: "autopilot" };
    const { sb, calls } = fakeSb({
      social_content: [[post]],
      social_accounts: [[{ id: "acc1", display_name: "", provider: "instagram", status: "error", last_error: "Connect this account again." }]],
      org_member_access: [[{ user_id: "u1" }]],
      social_autopilot_notes: [[{ organization_id: ORG, workspace_id: SHOP }, { organization_id: ORG, workspace_id: SHOP }]],
    });
    const store = reminderStore(sb);
    const shaped = { id: "p1", title: "Winter offer", organizationId: ORG, workspaceId: STUDIO, createdBy: SAM, accountId: "acc1", scheduledAt: "2026-12-12T08:00:00Z", updatedAt: "2026-12-11T08:57:00Z", lastError: "The post could not be sent. Try again.", fromAutopilot: true };
    expect(await store.failedPosts("2026-12-11T07:00:00.000Z", 100)).toEqual([shaped]);
    expect(has(calls[0], "eq", "status", "failed")).toBe(true);
    expect(has(calls[0], "gte", "updated_at", "2026-12-11T07:00:00.000Z")).toBe(true);
    expect(await store.postsToApproveSoon("2026-12-11T09:00:00.000Z", "2026-12-12T09:00:00.000Z", 100)).toEqual([shaped]);
    expect(has(calls[1], "eq", "status", "in_review")).toBe(true);
    expect(await store.socialAccounts(["acc1"])).toEqual([{ id: "acc1", name: "instagram", status: "error", lastError: "Connect this account again." }]);
    expect(await store.socialGiven(ORG)).toEqual(["u1"]);
    expect(has(calls[3], "eq", "level", "manage")).toBe(true);
    expect(await store.autopilotProblems("Your team is out of credits", "2026-12-10T09:00:00.000Z", 100)).toEqual([{ organizationId: ORG, workspaceId: SHOP }]);
    expect(has(calls[4], "eq", "title", "Your team is out of credits")).toBe(true);
  });
});
