// @vitest-environment node
// Prospects of the Email page are not CRM leads (migration 235): the CRM
// automation never starts on one, and the test run's "newest lead" is the
// newest CRM lead. Before 235 is run (no is_prospect column) it reads as before.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseStore } from "../../../../api/_automation/supabaseStore";
import { ready, world, WS } from "./helpers";

type Op = [string, ...unknown[]];

/** crm_contacts answers with `rows`; with `noColumn` any query naming is_prospect fails as PostgREST does. */
function fakeSb(rows: Record<string, unknown>[], noColumn = false) {
  const calls: Op[][] = [];
  const sb = {
    from() {
      const ops: Op[] = [];
      calls.push(ops);
      const answer = () =>
        noColumn && ops.some((o) => o[1] === "is_prospect")
          ? { data: null, error: { code: "42703", message: "column crm_contacts.is_prospect does not exist" } }
          : { data: rows, error: null };
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit"]) b[m] = (...a: unknown[]) => { ops.push([m, ...a]); return b; };
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(answer()).then(res, rej);
      return b;
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

const ROW = { id: "c1", workspace_id: WS, organization_id: "o1", first_name: "Sam", lead_status: "new", created_at: "2026-12-01T10:00:00Z" };

describe("the test run's newest lead", () => {
  it("is the newest CRM lead, not a prospect", async () => {
    const { sb, calls } = fakeSb([{ ...ROW, is_prospect: false }]);
    const lead = await supabaseStore(sb).newestLead(WS);
    expect(lead?.firstName).toBe("Sam");
    expect(lead?.isProspect).toBe(false);
    expect(calls[0]).toContainEqual(["eq", "is_prospect", false]);
    expect(calls[0]).toContainEqual(["eq", "workspace_id", WS]);
  });

  it("is the newest person, as before, while the database has no prospects column", async () => {
    const { sb, calls } = fakeSb([ROW], true);
    const lead = await supabaseStore(sb).newestLead(WS);
    expect(lead?.firstName).toBe("Sam");
    expect(calls).toHaveLength(2);
    expect(calls[1].some((o) => o[1] === "is_prospect")).toBe(false);
  });
});

describe("the automation and prospects", () => {
  it("starts no run for a prospect, even when the database still reports it as a new lead", async () => {
    const w = world();
    await ready(w);
    const prospect = w.store.personAddsLead({ workspaceId: WS, firstName: "Priya", lastName: "Nair", email: "priya@harbour.example", isProspect: true });
    await w.cron();
    expect(w.store.runs().filter((r) => r.contactId === prospect.id)).toEqual([]);
    const lead = w.store.personAddsLead({ workspaceId: WS, firstName: "Elena", lastName: "Rossi", email: "elena@northwind.example" });
    await w.cron();
    expect(w.store.runs().filter((r) => r.contactId === lead.id)).toHaveLength(1);
  });
});
