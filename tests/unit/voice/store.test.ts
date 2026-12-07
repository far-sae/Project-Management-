// @vitest-environment node
// Who the app rings when a lead calls back, as the database says: the same
// people who may place calls, with their names.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseStore } from "../../../api/_voice/store";

const ORG = "22222222-2222-4222-8222-222222222222";

type Rows = Record<string, Array<Record<string, unknown>> | "missing">;

/** Just enough of the database client: select, eq, in, maybeSingle, and awaiting the query. */
function fakeDb(tables: Rows) {
  const from = (table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];
    let columns: string[] | null = null;
    const result = () => {
      const rows = tables[table];
      if (rows === "missing" || rows === undefined) return { data: null, error: { code: "42P01", message: `relation ${table} does not exist` } };
      // Like the database: a column that is not there is an error, and only the columns asked for come back.
      const known = new Set(rows.flatMap((r) => Object.keys(r)));
      const unknown = columns?.find((c) => rows.length > 0 && !known.has(c));
      if (unknown) return { data: null, error: { code: "42703", message: `column ${table}.${unknown} does not exist` } };
      const found = rows.filter((r) => filters.every((f) => f(r)));
      return { data: columns ? found.map((r) => Object.fromEntries((columns as string[]).map((c) => [c, r[c]]))) : found, error: null };
    };
    const q = {
      select: (cols?: string) => { columns = cols && cols !== "*" ? cols.split(",").map((c) => c.trim()) : null; return q; },
      limit: () => q,
      order: () => q,
      neq: (column: string, value: unknown) => { filters.push((r) => r[column] !== value); return q; },
      eq: (column: string, value: unknown) => { filters.push((r) => r[column] === value); return q; },
      gte: (column: string, value: unknown) => { filters.push((r) => String(r[column]) >= String(value)); return q; },
      in: (column: string, values: unknown[]) => { filters.push((r) => values.includes(r[column])); return q; },
      maybeSingle: async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad),
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const team = {
  organization_id: ORG,
  owner_id: "u-owner",
  members: [
    { userId: "u-owner", role: "owner", status: "active" },
    { userId: "u-admin", role: "admin", status: "active" },
    { userId: "u-all", role: "member", status: "active" },
    { userId: "u-own", role: "member", status: "active" },
    { userId: "u-none", role: "member", status: "active" },
    { userId: "u-left", role: "admin", status: "removed" },
    { userId: "u-viewer", role: "viewer", status: "active" },
  ],
};
const profiles = [
  { id: "u-owner", display_name: "Dana", email: "dana@example.test" },
  { id: "u-admin", display_name: "", email: "kit@example.test" },
  { id: "u-all", display_name: "Sam", email: "sam@example.test" },
  { id: "u-own", display_name: "Rob", email: "rob@example.test" },
];
const given = [
  { organization_id: ORG, user_id: "u-all", area: "calls", level: "manage" },
  { organization_id: ORG, user_id: "u-own", area: "calls", level: "use" },
  { organization_id: ORG, user_id: "u-none", area: "email", level: "manage" },
];

describe("the people the app rings for a call-back", () => {
  it("is everybody who may place calls: every call for the owner, admins and those given all, their own for the rest", async () => {
    const store = supabaseStore(fakeDb({ organizations: [team], org_member_access: given, user_profiles: profiles }));
    const people = await store.appPeople!(ORG);
    expect(people.sort((a, b) => a.userId.localeCompare(b.userId))).toEqual([
      { userId: "u-admin", name: "kit@example.test", reach: "all" },
      { userId: "u-all", name: "Sam", reach: "all" },
      { userId: "u-own", name: "Rob", reach: "own" },
      { userId: "u-owner", name: "Dana", reach: "all" },
    ]);
  });

  it("is the owner and admins only before calling can be given to members, and nobody for a team that is not there", async () => {
    const store = supabaseStore(fakeDb({ organizations: [team], org_member_access: "missing", user_profiles: profiles }));
    expect((await store.appPeople!(ORG)).map((p) => p.userId).sort()).toEqual(["u-admin", "u-owner"]);
    expect(await store.appPeople!("33333333-3333-4333-8333-333333333333")).toEqual([]);
  });

  it("counts for the shared numbers only a team with a phone on its list, so one that rings only the app does not make it several", async () => {
    const OTHER = "33333333-3333-4333-8333-333333333333";
    const store = supabaseStore(fakeDb({ crm_call_forwarding: [
      { organization_id: ORG, enabled: true, people: [{ name: "Priya", number: "+919812345678" }] },
      { organization_id: OTHER, enabled: true, people: [] },
    ] }));
    expect(await store.forwardingOrgs()).toEqual([ORG]);
  });
});

describe("a team's calls of the last day, for the daily limits", () => {
  it("counts the calls it placed, and the started minutes both ways, since the time asked", async () => {
    const OTHER = "33333333-3333-4333-8333-333333333333";
    const store = supabaseStore(fakeDb({ crm_calls: [
      // The length of a call is kept in duration_seconds (188).
      { organization_id: ORG, direction: "out", duration_seconds: 61, created_at: "2026-11-25T10:00:00Z" },
      { organization_id: ORG, direction: null, duration_seconds: 0, created_at: "2026-11-25T11:00:00Z" },
      { organization_id: ORG, direction: "in", duration_seconds: 120, created_at: "2026-11-25T12:00:00Z" },
      { organization_id: ORG, direction: "out", duration_seconds: 600, created_at: "2026-11-24T08:00:00Z" },
      { organization_id: OTHER, direction: "out", duration_seconds: 600, created_at: "2026-11-25T12:00:00Z" },
    ] }));
    expect(await store.orgCallsSince(ORG, "2026-11-25T00:00:00Z")).toEqual({ calls: 2, minutes: 4 });
  });

  it("does not let a call through when the calls cannot be counted", async () => {
    const store = supabaseStore(fakeDb({ crm_calls: "missing" }));
    await expect(store.orgCallsSince(ORG, "2026-11-25T00:00:00Z")).rejects.toThrow();
  });
});

describe("a team's own phone numbers", () => {
  const OTHER = "33333333-3333-4333-8333-333333333333";
  const SID = `PN${"c".repeat(32)}`;
  const rows = [
    { organization_id: ORG, number: "+12125550147", country: "US", status: "active", provider_sid: SID, bought_at: "2026-11-01T00:00:00Z" },
    { organization_id: ORG, number: "+442071234567", country: "GB", status: "unpaid", provider_sid: null, bought_at: "2026-11-02T00:00:00Z" },
    { organization_id: ORG, number: "+12125550148", country: "US", status: "released", provider_sid: "x", bought_at: "2026-10-01T00:00:00Z" },
    { organization_id: ORG, number: "+12125550149", country: "US", status: "pending", provider_sid: null, bought_at: "2026-11-03T00:00:00Z" },
    { organization_id: OTHER, number: "+12125550150", country: "US", status: "active", provider_sid: SID, bought_at: "2026-11-01T00:00:00Z" },
  ];

  it("are the ones in use or paused, with the phone company's id of each", async () => {
    const store = supabaseStore(fakeDb({ org_phone_numbers: rows }));
    expect(await store.orgNumbers?.(ORG)).toEqual([
      { number: "+12125550147", country: "US", status: "active", providerSid: SID },
      { number: "+442071234567", country: "GB", status: "unpaid", providerSid: null },
    ]);
  });

  it("are none when they cannot be read", async () => {
    expect(await supabaseStore(fakeDb({ org_phone_numbers: "missing" })).orgNumbers?.(ORG)).toEqual([]);
  });
});
