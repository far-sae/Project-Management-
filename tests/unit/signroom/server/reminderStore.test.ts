// @vitest-environment node
// The automatic reminders' database access (api/_signroom/reminderStore.ts):
// what it asks the database, and how it reads the answers.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StoreError } from "../../../../api/_signroom/errors";
import {
  claimReminder,
  getReminderPlan,
  listReminderPlansDue,
  noEmailReason,
  retryReminder,
  saveReminderPlan,
  settleReminder,
  stopReminderPlan,
} from "../../../../api/_signroom/reminderStore";
import { supabaseStore } from "../../../../api/_signroom/store";

type Call = { table?: string; rpc?: string; ops: [string, ...unknown[]][]; args?: unknown };
type Answer = { data?: unknown; error?: { message: string; code?: string } | null };

/** A chainable stand-in for the Supabase client: records each call and answers the next one in `answers`. */
function fakeSb(answers: Answer[]) {
  const calls: Call[] = [];
  const done = () => ({ data: null, error: null, ...(answers.shift() ?? {}) });
  const builder = (call: Call) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "insert", "update", "upsert", "eq", "in", "gte", "lte", "order", "limit"]) {
      b[m] = (...a: unknown[]) => {
        call.ops.push([m, ...a]);
        return b;
      };
    }
    b.maybeSingle = () => Promise.resolve(done());
    b.single = () => Promise.resolve(done());
    b.then = (res: (v: unknown) => unknown) => Promise.resolve(done()).then(res);
    return b;
  };
  const sb = {
    from(table: string) {
      const c: Call = { table, ops: [] };
      calls.push(c);
      return builder(c);
    },
    rpc(fn: string, args: unknown) {
      calls.push({ rpc: fn, ops: [], args });
      return Promise.resolve(done());
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

const op = (c: Call, name: string) => c.ops.filter((o) => o[0] === name).map((o) => o.slice(1));

const PLAN_ROW = {
  id: "p1", workspace_id: "w1", agreement_id: null, invoice_id: "i1", active: true, due_date: "2026-12-14",
  attach_pdf: false, include_link: true, link_origin: "https://app.example.com", changed_by: "elena@northwind.example", updated_at: "2026-12-01T10:00:00Z",
};
const REMINDER_ROW = {
  id: "r1", plan_id: "p1", workspace_id: "w1", kind: "before", recipient_key: "tom@harbourdental.example", recipient: "tom@harbourdental.example",
  status: "sending", reason: null, retry: false, attempts: 1, job_id: null, claimed_at: "2026-12-12T09:00:00Z", sent_at: null,
};

describe("reminder plans", () => {
  it("reads a document's plan, by its agreement or its invoice", async () => {
    const { sb, calls } = fakeSb([{ data: PLAN_ROW }, { data: null }]);
    expect(await getReminderPlan(sb, { invoiceId: "i1" })).toEqual({
      id: "p1", workspaceId: "w1", invoiceId: "i1", active: true, dueDate: "2026-12-14", attachPdf: false, includeLink: true,
      linkOrigin: "https://app.example.com", changedBy: "elena@northwind.example", updated: "2026-12-01T10:00:00Z",
    });
    expect(op(calls[0], "eq")).toEqual([["invoice_id", "i1"]]);
    expect(await getReminderPlan(sb, { agreementId: "a1" })).toBeNull();
    expect(op(calls[1], "eq")).toEqual([["agreement_id", "a1"]]);
  });

  it("switches a document on or off in its one row", async () => {
    const { sb, calls } = fakeSb([{ data: PLAN_ROW }, { data: [{ id: "p1" }] }, { data: [] }]);
    await saveReminderPlan(sb, { workspaceId: "w1", agreementId: "a1", active: true, dueDate: "", attachPdf: false, includeLink: true, changedBy: "elena@northwind.example" });
    const [row, options] = op(calls[0], "upsert")[0] as [Record<string, unknown>, unknown];
    expect(row).toMatchObject({ workspace_id: "w1", agreement_id: "a1", invoice_id: null, active: true, due_date: null, link_origin: null });
    expect(options).toEqual({ onConflict: "agreement_id" });
    expect(await stopReminderPlan(sb, { invoiceId: "i1" }, "elena@northwind.example")).toBe(true);
    expect((op(calls[1], "update")[0] as [Record<string, unknown>])[0]).toMatchObject({ active: false, changed_by: "elena@northwind.example" });
    expect(await stopReminderPlan(sb, { invoiceId: "i2" }, "elena@northwind.example")).toBe(false);
  });

  it("lists only switched-on plans with a deadline between two days", async () => {
    const { sb, calls } = fakeSb([{ data: [PLAN_ROW] }]);
    expect(await listReminderPlansDue(sb, "2026-12-11", "2026-12-15", 200)).toHaveLength(1);
    expect(op(calls[0], "eq")).toEqual([["active", true]]);
    expect(op(calls[0], "gte")).toEqual([["due_date", "2026-12-11"]]);
    expect(op(calls[0], "lte")).toEqual([["due_date", "2026-12-15"]]);
    expect(op(calls[0], "limit")).toEqual([[200]]);
  });
});

describe("claiming a reminder", () => {
  const claim = { planId: "p1", workspaceId: "w1", kind: "before" as const, recipientKey: "tom@harbourdental.example", recipient: "tom@harbourdental.example" };

  it("makes its row in 'sending'", async () => {
    const { sb, calls } = fakeSb([{ data: REMINDER_ROW }]);
    expect(await claimReminder(sb, claim)).toMatchObject({ id: "r1", status: "sending", attempts: 1, kind: "before" });
    expect((op(calls[0], "insert")[0] as [Record<string, unknown>])[0]).toMatchObject({ plan_id: "p1", kind: "before", recipient_key: "tom@harbourdental.example", status: "sending", attempts: 1 });
  });

  it("is null when the row is already there: another run has it", async () => {
    const { sb } = fakeSb([{ error: { code: "23505", message: 'duplicate key value violates unique constraint "sr_reminders_once"' } }]);
    expect(await claimReminder(sb, claim)).toBeNull();
  });

  it("throws any other database error", async () => {
    const { sb } = fakeSb([{ error: { message: "Could not find the table 'public.sr_reminders' in the schema cache" } }]);
    await expect(claimReminder(sb, claim)).rejects.toBeInstanceOf(StoreError);
  });

  it("retries only the failed row it read, and settles only a row still in the state it left it", async () => {
    const { sb, calls } = fakeSb([{ data: [{ id: "r1" }] }, { data: [] }, { data: [{ id: "r1" }] }]);
    expect(await retryReminder(sb, "r1", 1)).toBe(true);
    expect(op(calls[0], "eq")).toEqual([["id", "r1"], ["status", "failed"], ["retry", true], ["attempts", 1]]);
    expect((op(calls[0], "update")[0] as [Record<string, unknown>])[0]).toMatchObject({ status: "sending", attempts: 2, retry: false });
    expect(await retryReminder(sb, "r1", 1)).toBe(false);
    expect(await settleReminder(sb, "r1", "sending", { status: "sent", sentAt: "2026-12-12T09:00:05Z" })).toBe(true);
    expect(op(calls[2], "eq")).toEqual([["id", "r1"], ["status", "sending"]]);
    expect((op(calls[2], "update")[0] as [Record<string, unknown>])[0]).toMatchObject({ status: "sent", sent_at: "2026-12-12T09:00:05Z" });
  });
});

describe("who must get no email", () => {
  it("an address on the organisation's do-not-email list", async () => {
    const { sb, calls } = fakeSb([{ data: { organization_id: "o1" } }, { data: [{ email: "tom@harbourdental.example" }] }]);
    expect(await noEmailReason(sb, "w1", " Tom@HarbourDental.example ")).toBe("list");
    expect(calls.map((c) => c.table)).toEqual(["workspaces", "email_suppressions"]);
    expect(op(calls[1], "eq")).toEqual([["organization_id", "o1"], ["email", "tom@harbourdental.example"]]);
  });

  it("a person who asked to be deleted", async () => {
    const { sb, calls } = fakeSb([{ data: { organization_id: "o1" } }, { data: [] }, { data: { emails: ["tom@harbourdental.example"], phones: [] } }]);
    expect(await noEmailReason(sb, "w1", "tom@harbourdental.example")).toBe("erased");
    expect(calls[2]).toMatchObject({ rpc: "crm_do_not_contact_check", args: { p_org: "o1", p_emails: ["tom@harbourdental.example"], p_phones: [] } });
  });

  it("nobody else, also where a list is not there", async () => {
    const missing = { error: { message: 'relation "email_suppressions" does not exist' } };
    const { sb } = fakeSb([{ data: { organization_id: "o1" } }, missing, { error: { message: "function crm_do_not_contact_check does not exist" } }]);
    expect(await noEmailReason(sb, "w1", "tom@harbourdental.example")).toBeNull();
    expect(await noEmailReason(fakeSb([{ data: null }]).sb, "w1", "tom@harbourdental.example")).toBeNull();
  });
});

describe("the store's wiring", () => {
  it("keeps the workspace's choice for new documents, and writes it only when asked", async () => {
    const off = fakeSb([{ data: { id: "w1", name: "Northwind Studio", retention_days: 2555, auto_reminders: false, created_at: "2026-11-01T10:00:00Z" } }]);
    expect((await supabaseStore(off.sb).getWorkspace("w1"))?.autoReminders).toBe(false);
    // Before the column is there, and when it is on: nothing is set, which the screens read as on.
    const on = fakeSb([{ data: { id: "w1", name: "Northwind Studio", retention_days: 2555, created_at: "2026-11-01T10:00:00Z" } }]);
    expect((await supabaseStore(on.sb).getWorkspace("w1"))?.autoReminders).toBeUndefined();

    const save = fakeSb([{ data: { id: "w1", name: "Northwind Studio", retention_days: 30 } }, { data: { id: "w1", name: "Northwind Studio", retention_days: 30, auto_reminders: false } }]);
    await supabaseStore(save.sb).updateWorkspace("w1", { retentionDays: 30 });
    expect((op(save.calls[0], "update")[0] as [Record<string, unknown>])[0]).not.toHaveProperty("auto_reminders");
    await supabaseStore(save.sb).updateWorkspace("w1", { autoReminders: false });
    expect((op(save.calls[1], "update")[0] as [Record<string, unknown>])[0]).toMatchObject({ auto_reminders: false });
  });

  it("never touches an agreement or its history", () => {
    const code = readFileSync(resolve(process.cwd(), "api/_signroom/reminderStore.ts"), "utf8");
    const tables = new Set([...code.matchAll(/\.from\(("?\w+"?)\)/g)].map((m) => m[1]));
    expect(tables).toEqual(new Set(["PLANS", "REMINDERS", '"workspaces"', '"email_suppressions"']));
    expect(code).toContain('export const PLANS = "sr_reminder_plans"');
    expect(code).toContain('export const REMINDERS = "sr_reminders"');
    const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/282_document_reminders.sql"), "utf8");
    for (const table of ["sr_reminder_plans", "sr_reminders"]) expect(sql).toContain(`create table if not exists public.${table}`);
    expect(sql).not.toMatch(/alter table public\.sr_agreements|update public\.sr_agreements/);
  });
});
