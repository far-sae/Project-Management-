// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { replyLabelStore, tablesMissing } from "../../../../api/_automation/replyLabelStore";
import type { NewReplyLabel, ReplyToLabel } from "../../../../api/_automation/replyLabels";

/**
 * The labels of replies as they are read from and written to the database
 * (migration 276), against a stand-in for the database client that writes
 * down what it was asked.
 */

type Call = { table?: string; rpc?: string; op: string; payload?: unknown; options?: unknown; filters: string[]; args?: unknown };
type Answer = { data: unknown; error: null | { code?: string; message?: string } };

function fakeDb(answer: (call: Call) => Answer) {
  const calls: Call[] = [];
  const chain = (call: Call) => {
    calls.push(call);
    const link: Record<string, unknown> = {
      select: () => link,
      eq: (c: string, v: unknown) => { call.filters.push(`${c}=${String(v)}`); return link; },
      not: (c: string, op: string, v: unknown) => { call.filters.push(`${c} not ${op} ${String(v)}`); return link; },
      order: () => link,
      limit: () => link,
      maybeSingle: () => Promise.resolve(answer(call)),
      then: (ok: (v: Answer) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(answer(call)).then(ok, bad),
    };
    return link;
  };
  const sb = {
    from: (table: string) => ({
      select: () => chain({ table, op: "select", filters: [] }),
      upsert: (payload: unknown, options: unknown) => chain({ table, op: "upsert", payload, options, filters: [] }),
      update: (payload: unknown) => chain({ table, op: "update", payload, filters: [] }),
    }),
    rpc: (name: string, args: unknown) => {
      const call: Call = { rpc: name, op: "rpc", args, filters: [] };
      calls.push(call);
      return Promise.resolve(answer(call));
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

const REPLY: ReplyToLabel = {
  source: "campaign", id: "e1", organizationId: "org-1", workspaceId: "ws-1", contactId: "lead-1",
  address: "elena@harbour.example", subject: "Re: Your website", body: "Call me on Thursday.", at: "2026-12-01T10:00:00.000Z",
};
const NEW: NewReplyLabel = { reply: REPLY, label: "interested", setBy: "ai", userId: null, quote: "Call me on Thursday.", at: "2026-12-01T10:05:00.000Z" };
const ROW = {
  organization_id: "org-1", workspace_id: "ws-1", source: "campaign", event_id: "e1", crm_reply_id: null, contact_id: "lead-1", address: "elena@harbour.example",
  label: "interested", set_by: "ai", quote: "Call me on Thursday.", reply_at: "2026-12-01T10:00:00.000Z", suppressed_at: null, labelled_at: "2026-12-01T10:05:00.000Z",
};

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => { logged = vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { logged.mockRestore(); });

describe("before the database has the tables", () => {
  it("knows a missing table or function from any other failure", () => {
    expect(tablesMissing({ code: "42P01", message: 'relation "public.email_reply_label_settings" does not exist' })).toBe(true);
    expect(tablesMissing({ code: "PGRST205", message: "Could not find the table 'public.email_reply_label_settings' in the schema cache" })).toBe(true);
    expect(tablesMissing({ code: "PGRST202", message: "Could not find the function public.reply_labels_waiting" })).toBe(true);
    expect(tablesMissing({ code: "57014", message: "canceling statement due to statement timeout" })).toBe(false);
    expect(tablesMissing(null)).toBe(false);
  });

  it("is not ready, and says so without failing", async () => {
    const { sb } = fakeDb(() => ({ data: null, error: { code: "PGRST205", message: "Could not find the table 'public.email_reply_label_settings' in the schema cache" } }));
    expect(await replyLabelStore(sb).ready()).toBe(false);
  });

  it("is ready once the tables answer, and a real failure is a failure", async () => {
    expect(await replyLabelStore(fakeDb(() => ({ data: [], error: null })).sb).ready()).toBe(true);
    await expect(replyLabelStore(fakeDb(() => ({ data: null, error: { code: "57014", message: "timeout" } })).sb).ready()).rejects.toThrow("reply labels: 57014");
  });
});

describe("writing a label", () => {
  it("adds the AI's label only when the reply has none: the reply's own column decides", async () => {
    const { sb, calls } = fakeDb((call) => (call.op === "select" ? { data: ROW, error: null } : { data: null, error: null }));
    const stored = await replyLabelStore(sb).addLabel(NEW);
    const write = calls.find((c) => c.op === "upsert");
    expect(write).toMatchObject({ table: "email_reply_labels", options: { onConflict: "event_id", ignoreDuplicates: true } });
    expect(write?.payload).toMatchObject({ organization_id: "org-1", workspace_id: "ws-1", source: "campaign", event_id: "e1", contact_id: "lead-1", label: "interested", set_by: "ai", quote: "Call me on Thursday.", reply_at: REPLY.at });
    expect(stored).toMatchObject({ source: "campaign", replyId: "e1", label: "interested", setBy: "ai", quote: "Call me on Thursday.", contactId: "lead-1" });
  });

  it("lets a person's label take the place of what was there, and leaves the do-not-email mark alone", async () => {
    const { sb, calls } = fakeDb((call) => (call.op === "select" ? { data: { ...ROW, source: "crm", event_id: null, crm_reply_id: "r1", label: "not_now", set_by: "person" }, error: null } : { data: null, error: null }));
    const stored = await replyLabelStore(sb).setLabel({ ...NEW, reply: { ...REPLY, source: "crm", id: "r1" }, label: "not_now", setBy: "person", userId: "user-1", quote: null });
    const write = calls.find((c) => c.op === "upsert");
    expect(write?.options).toEqual({ onConflict: "crm_reply_id" });
    expect(write?.payload).toMatchObject({ source: "crm", crm_reply_id: "r1", label: "not_now", set_by: "person", set_by_user: "user-1", quote: null });
    expect(write?.payload).not.toHaveProperty("suppressed_at");
    expect(write?.payload).not.toHaveProperty("event_id");
    expect(stored).toMatchObject({ source: "crm", replyId: "r1", label: "not_now", setBy: "person" });
  });
});

describe("an address that asks to stop", () => {
  it("goes on the do-not-email list as unsubscribed, keeps an older reason, and ends its sequences", async () => {
    const { sb, calls } = fakeDb(() => ({ data: null, error: null }));
    expect(await replyLabelStore(sb).suppress("org-1", "elena@harbour.example")).toBe(true);
    expect(calls[0]).toMatchObject({
      table: "email_suppressions", op: "upsert", payload: { organization_id: "org-1", email: "elena@harbour.example", reason: "unsubscribed" },
      options: { onConflict: "organization_id,email", ignoreDuplicates: true },
    });
    expect(calls[1]).toMatchObject({ rpc: "stop_enrollments_for_address", args: { p_org: "org-1", p_address: "elena@harbour.example", p_reason: "unsubscribed" } });
  });

  it("is still on the list when its sequences could not be ended", async () => {
    const { sb } = fakeDb((call) => (call.rpc ? { data: null, error: { code: "42883", message: "function does not exist" } } : { data: null, error: null }));
    expect(await replyLabelStore(sb).suppress("org-1", "elena@harbour.example")).toBe(true);
  });
});

describe("the replies that wait for a label", () => {
  it("asks the database for one workspace's replies since the switch, oldest first, at most the limit", async () => {
    const rows = [
      { source: "crm", reply_id: "r1", organization_id: "org-1", workspace_id: "ws-1", contact_id: "lead-1", address: "a@x.example", subject: "s", body_text: "later", reply_at: "2026-12-01T12:00:00Z" },
      { source: "campaign", reply_id: "e1", organization_id: "org-1", workspace_id: "ws-1", contact_id: null, address: "b@x.example", subject: "s", body_text: "earlier", reply_at: "2026-12-01T11:00:00Z" },
      { source: "campaign", reply_id: "e2", organization_id: "org-1", workspace_id: "ws-1", contact_id: null, address: "c@x.example", subject: "s", body_text: "last", reply_at: "2026-12-01T13:00:00Z" },
    ];
    const { sb, calls } = fakeDb(() => ({ data: rows, error: null }));
    const due = await replyLabelStore(sb).waiting("ws-1", "2026-12-01T09:00:00Z", 2);
    expect(calls[0]).toMatchObject({ rpc: "reply_labels_waiting", args: { p_workspace: "ws-1", p_since: "2026-12-01T09:00:00Z", p_limit: 2 } });
    expect(due.map((r) => [r.source, r.id, r.body])).toEqual([["campaign", "e1", "earlier"], ["crm", "r1", "later"]]);
  });
});

describe("the switch", () => {
  it("counts from the moment it is turned on, and keeps that moment while it stays on", async () => {
    const first = fakeDb(() => ({ data: null, error: null }));
    await replyLabelStore(first.sb).saveSettings({ workspaceId: "ws-1", organizationId: "org-1", enabled: true, userId: "user-1", at: "2026-12-01T09:00:00Z" });
    expect(first.calls.find((c) => c.op === "upsert")).toMatchObject({
      table: "email_reply_label_settings", options: { onConflict: "workspace_id" },
      payload: { workspace_id: "ws-1", organization_id: "org-1", enabled: true, enabled_at: "2026-12-01T09:00:00Z", updated_by: "user-1" },
    });

    const again = fakeDb((call) => (call.op === "select" ? { data: { enabled: true, enabled_at: "2026-11-20T09:00:00Z" }, error: null } : { data: null, error: null }));
    await replyLabelStore(again.sb).saveSettings({ workspaceId: "ws-1", organizationId: "org-1", enabled: true, userId: "user-1", at: "2026-12-01T09:00:00Z" });
    expect(again.calls.find((c) => c.op === "upsert")?.payload).toMatchObject({ enabled_at: "2026-11-20T09:00:00Z" });

    const off = fakeDb(() => ({ data: null, error: null }));
    await replyLabelStore(off.sb).saveSettings({ workspaceId: "ws-1", organizationId: "org-1", enabled: false, userId: "user-1", at: "2026-12-02T09:00:00Z" });
    expect(off.calls.find((c) => c.op === "upsert")?.payload).toMatchObject({ enabled: false, enabled_at: null });
  });
});
