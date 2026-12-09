// @vitest-environment node
// The server's side of "an Org admin runs one workspace": the server reads
// with the service role, so the row rules of the database do not hold it. It
// asks where the Org admin was placed, and refuses every other workspace.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminHome, fencedOut, insideFence, outsideFence } from "../../../../api/_signroom/adminFence";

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
    expect(await outsideFence(fakeDb({ data: null }).sb, ORG, TOM, "admin", WS_B)).toBe(false);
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
