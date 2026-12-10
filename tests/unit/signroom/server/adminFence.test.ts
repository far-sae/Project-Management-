// @vitest-environment node
// The server's side of "an Org admin runs one workspace": the server reads
// with the service role, so the row rules of the database do not hold it. It
// asks where the Org admin was placed, and refuses every other workspace.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminHome, adminReach, fencedOut, insideFence, outsideFence } from "../../../../api/_signroom/adminFence";

const ORG = "0b000000-0000-4000-8000-000000000001";
const TOM = "0c000000-0000-4000-8000-000000000002";
const WS_A = "0a000000-0000-4000-8000-00000000000a";
const WS_B = "0a000000-0000-4000-8000-00000000000b";

/** A pretend database: one table, one answer, and what was asked of it. */
function fakeDb(answer: { data?: unknown; error?: { code?: string; message?: string } | null }) {
  const asked: Array<[string, unknown]> = [];
  let table = "";
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => { asked.push([column, value]); return query; },
    maybeSingle: async () => ({ data: answer.data ?? null, error: answer.error ?? null }),
  };
  const sb = { from: (name: string) => { table = name; return query; } } as unknown as SupabaseClient;
  return { sb, asked, table: () => table };
}

describe("where an Org admin was placed", () => {
  it("is read from the Team page's table, for that organisation and that person", async () => {
    const db = fakeDb({ data: { workspace_id: WS_A } });
    expect(await adminHome(db.sb, ORG, TOM, "admin")).toBe(WS_A);
    expect(db.table()).toBe("hr_person_workspaces");
    expect(db.asked).toEqual([["organization_id", ORG], ["user_id", TOM]]);
  });

  it("is not asked for anybody but an Org admin: the owner, a member and a viewer have no fence", async () => {
    for (const role of ["owner", "member", "viewer", null]) {
      const db = fakeDb({ data: { workspace_id: WS_A } });
      expect(await adminHome(db.sb, ORG, TOM, role)).toBeNull();
      expect(db.asked).toEqual([]);
    }
  });

  it("is nothing for an Org admin who is not placed yet, and while the table is not there", async () => {
    expect(await adminHome(fakeDb({ data: null }).sb, ORG, TOM, "admin")).toBeNull();
    expect(await adminHome(fakeDb({ error: { code: "42P01", message: 'relation "public.hr_person_workspaces" does not exist' } }).sb, ORG, TOM, "admin")).toBeNull();
    expect(await adminHome(fakeDb({ error: { code: "PGRST205", message: "Could not find the table 'public.hr_person_workspaces' in the schema cache" } }).sb, ORG, TOM, "admin")).toBeNull();
  });

  it("never opens the fence because the answer could not be read", async () => {
    await expect(adminHome(fakeDb({ error: { code: "57014", message: "canceling statement due to statement timeout" } }).sb, ORG, TOM, "admin")).rejects.toThrow(/could not be read/);
  });
});

describe("the fence", () => {
  it("lets a placed Org admin into their own workspace only; something in no workspace is outside", () => {
    expect(insideFence(WS_A, WS_A)).toBe(true);
    expect(insideFence(WS_A, WS_B)).toBe(false);
    expect(insideFence(WS_A, null)).toBe(false);
    expect(insideFence(null, WS_B)).toBe(true);
    expect(insideFence(null, null)).toBe(true);
  });

  it("is asked of the database in one step", async () => {
    expect(await outsideFence(fakeDb({ data: { workspace_id: WS_A } }).sb, ORG, TOM, "admin", WS_B)).toBe(true);
    expect(await outsideFence(fakeDb({ data: { workspace_id: WS_A } }).sb, ORG, TOM, "admin", WS_A)).toBe(false);
    expect(await outsideFence(fakeDb({ data: { workspace_id: WS_A } }).sb, ORG, TOM, "member", WS_B)).toBe(false);
    // Put nowhere and given nothing: fenced, with nothing inside (272). Before 272 this was "every workspace".
    expect(await outsideFence(fakeDb({ data: null }).sb, ORG, TOM, "admin", WS_B)).toBe(true);
  });

  it("is asked of a store that knows its Org admins; a store that does not, fences nobody", async () => {
    const store = { adminHome: async () => WS_A };
    expect(await fencedOut(store, "admin", ORG, TOM, WS_B)).toBe(true);
    expect(await fencedOut(store, "admin", ORG, TOM, WS_A)).toBe(false);
    expect(await fencedOut(store, "owner", ORG, TOM, WS_B)).toBe(false);
    expect(await fencedOut(store, "member", ORG, TOM, WS_B)).toBe(false);
    expect(await fencedOut({}, "admin", ORG, TOM, WS_B)).toBe(false);
    expect(await fencedOut({ adminHome: async () => null }, "admin", ORG, TOM, WS_B)).toBe(false);
  });
});

// Since 272 an Org admin opens more than one workspace: their own, the ones
// they made and the ones the owner gave them (org_admin_workspaces).
describe("every workspace an Org admin opens", () => {
  type Answer = { data?: unknown; error?: { code?: string; message?: string } | null };
  /** A pretend database with an answer for each table, and the tables that were asked. */
  function tables(answers: Record<string, Answer>) {
    const asked: string[] = [];
    const sb = {
      from(name: string) {
        asked.push(name);
        const answer = { data: answers[name]?.data ?? null, error: answers[name]?.error ?? null };
        const query: Record<string, unknown> = {
          select: () => query,
          eq: () => query,
          maybeSingle: async () => answer,
          then: (resolve: (v: unknown) => unknown) => Promise.resolve(answer).then(resolve),
        };
        return query;
      },
    } as unknown as SupabaseClient;
    return { sb, asked };
  }
  const home = (ws: string | null): Answer => ({ data: ws ? { workspace_id: ws } : null });
  const given = (...ws: string[]): Answer => ({ data: ws.map((workspace_id) => ({ workspace_id })) });
  const WS_C = "0a000000-0000-4000-8000-00000000000c";

  it("is their own workspace and the ones given to them, each once", async () => {
    const db = tables({ hr_person_workspaces: home(WS_A), org_admin_workspaces: given(WS_B, WS_A) });
    expect(await adminReach(db.sb, ORG, TOM, "admin")).toEqual([WS_A, WS_B]);
    expect(db.asked).toEqual(["hr_person_workspaces", "org_admin_workspaces"]);
    expect(await adminReach(tables({ hr_person_workspaces: home(null), org_admin_workspaces: given(WS_B) }).sb, ORG, TOM, "admin")).toEqual([WS_B]);
  });

  it("is no workspace at all for an Org admin who was given nothing: they are fenced, not free", async () => {
    const reach = await adminReach(tables({ hr_person_workspaces: home(null), org_admin_workspaces: given() }).sb, ORG, TOM, "admin");
    expect(reach).toEqual([]);
    expect(insideFence(reach, WS_A)).toBe(false);
  });

  it("is not asked for anybody but an Org admin", async () => {
    for (const role of ["owner", "member", "viewer", null]) {
      const db = tables({ hr_person_workspaces: home(WS_A), org_admin_workspaces: given(WS_B) });
      expect(await adminReach(db.sb, ORG, TOM, role)).toBeNull();
      expect(db.asked).toEqual([]);
    }
  });

  it("while the database is older than 272, the rule of before holds: the one workspace, or all of them when put nowhere", async () => {
    for (const error of [{ code: "42P01", message: 'relation "public.org_admin_workspaces" does not exist' }, { code: "PGRST205", message: "Could not find the table 'public.org_admin_workspaces' in the schema cache" }]) {
      expect(await adminReach(tables({ hr_person_workspaces: home(WS_A), org_admin_workspaces: { error } }).sb, ORG, TOM, "admin")).toEqual([WS_A]);
      expect(await adminReach(tables({ hr_person_workspaces: home(null), org_admin_workspaces: { error } }).sb, ORG, TOM, "admin")).toBeNull();
    }
  });

  it("never opens the fence because the answer could not be read", async () => {
    const timeout = { code: "57014", message: "canceling statement due to statement timeout" };
    await expect(adminReach(tables({ hr_person_workspaces: home(WS_A), org_admin_workspaces: { error: timeout } }).sb, ORG, TOM, "admin")).rejects.toThrow(/could not be read/);
    await expect(adminReach(tables({ hr_person_workspaces: { error: timeout }, org_admin_workspaces: given(WS_B) }).sb, ORG, TOM, "admin")).rejects.toThrow(/could not be read/);
  });

  it("the fence takes a list: inside when the workspace is one of them", async () => {
    expect(insideFence([WS_A, WS_B], WS_B)).toBe(true);
    expect(insideFence([WS_A, WS_B], WS_C)).toBe(false);
    expect(insideFence([WS_A], null)).toBe(false);
    expect(insideFence([], WS_A)).toBe(false);
    const db = tables({ hr_person_workspaces: home(WS_A), org_admin_workspaces: given(WS_B) });
    expect(await outsideFence(db.sb, ORG, TOM, "admin", WS_B)).toBe(false);
    expect(await outsideFence(db.sb, ORG, TOM, "admin", WS_C)).toBe(true);
    expect(await outsideFence(db.sb, ORG, TOM, "member", WS_C)).toBe(false);
    // A store that knows its Org admins answers with the list.
    const store = { adminHome: async () => [WS_A, WS_B] };
    expect(await fencedOut(store, "admin", ORG, TOM, WS_B)).toBe(false);
    expect(await fencedOut(store, "admin", ORG, TOM, WS_C)).toBe(true);
  });
});
