// @vitest-environment node
import { describe, expect, it } from "vitest";
import { OLD_BOOKING_PART, bookingOpenFor, withBookingCarriedOver } from "../../../api/_booking/shared/access";
import { supabaseStore } from "../../../api/_booking/store";
import * as appAccess from "@/lib/memberAccess";
import { resolvePagePermissions } from "@/lib/pagePermissions";

/**
 * Who has Booking: one rule, read by the app (the menu, the page and the
 * person's link in the app) and by the server (the public booking page).
 */

const ORG = "0b000000-0000-4000-8000-000000000001";
const SAM = "0c000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000009";

describe("who has Booking", () => {
  it("the owner always, whatever a row says", () => {
    expect(bookingOpenFor({ role: "owner", rows: {} })).toBe(true);
    expect(bookingOpenFor({ role: "owner", rows: { booking: "off", crm: "off" } })).toBe(true);
  });

  it("an admin until a row closes it", () => {
    expect(bookingOpenFor({ role: "admin", rows: {} })).toBe(true);
    expect(bookingOpenFor({ role: "admin", rows: { booking: "manage" } })).toBe(true);
    expect(bookingOpenFor({ role: "admin", rows: { booking: "off" } })).toBe(false);
    // Left on by the owner while the CRM is closed for them.
    expect(bookingOpenFor({ role: "admin", rows: { crm: "off", booking: "manage" } })).toBe(true);
  });

  it("a member by their rows: closed only by a row that says so", () => {
    expect(bookingOpenFor({ role: "member", rows: {} })).toBe(true);
    expect(bookingOpenFor({ role: "member", rows: { booking: "use" } })).toBe(true);
    expect(bookingOpenFor({ role: "member", rows: { booking: "off" } })).toBe(false);
    expect(bookingOpenFor({ role: "member", rows: { crm: "use", booking: "off" } })).toBe(false);
    expect(bookingOpenFor({ role: "member", rows: { social: "off" } })).toBe(true);
  });

  it("as they had it while Booking was a part of the CRM, when they have no row for Booking itself", () => {
    expect(bookingOpenFor({ role: "member", rows: { crm: "use" } })).toBe(true);
    expect(bookingOpenFor({ role: "member", rows: { crm: "off" } })).toBe(false);
    expect(bookingOpenFor({ role: "member", rows: { crm: "use", [OLD_BOOKING_PART]: "off" } })).toBe(false);
    expect(bookingOpenFor({ role: "admin", rows: { [OLD_BOOKING_PART]: "off" } })).toBe(false);
    // A row for Booking itself always wins.
    expect(bookingOpenFor({ role: "member", rows: { crm: "off", booking: "use" } })).toBe(true);
    expect(bookingOpenFor({ role: "member", rows: { crm: "use", [OLD_BOOKING_PART]: "off", booking: "use" } })).toBe(true);
  });

  it("a viewer never, and nobody who is not in the organisation any more", () => {
    expect(bookingOpenFor({ role: "viewer", rows: {} })).toBe(false);
    expect(bookingOpenFor({ role: "viewer", rows: { booking: "use" } })).toBe(false);
    expect(bookingOpenFor({ role: null, rows: {} })).toBe(false);
    expect(bookingOpenFor({ role: null, rows: { booking: "manage" } })).toBe(false);
  });

  it("reads only words it knows: a level that is not one says nothing", () => {
    expect(bookingOpenFor({ role: "member", rows: { booking: "closed" } })).toBe(true);
    expect(bookingOpenFor({ role: "member", rows: { booking: undefined } })).toBe(true);
  });
});

describe("one rule for the app and the server", () => {
  it("is the very code the app carries Booking over with", () => {
    expect(appAccess.withBookingCarriedOver).toBe(withBookingCarriedOver);
    expect(appAccess.OLD_BOOKING_PART).toBe(OLD_BOOKING_PART);
  });

  it("gives the page in the app the same answer, for every role and every choice", () => {
    const levels = [undefined, "off", "use", "manage"] as const;
    for (const role of ["owner", "admin", "member", "viewer"] as const) {
      for (const booking of levels) {
        for (const crm of levels) {
          const rows = { ...(booking ? { booking } : {}), ...(crm ? { crm } : {}) };
          // The app reads a person's rows with Booking carried over from the CRM (services/supabase/memberAccess.ts).
          const inApp = resolvePagePermissions({ isOwner: role === "owner", builtinRole: role, customRole: null, access: withBookingCarriedOver(rows) }).booking !== "none";
          expect(inApp, `${role} ${JSON.stringify(rows)}`).toBe(bookingOpenFor({ role, rows }));
        }
      }
    }
  });
});

describe("what the server reads to know it", () => {
  type Reply = { data: unknown; error: { code: string; message: string } | null };
  /** A database client that answers each table with what the test lined up, and keeps what was asked. */
  function fakeDb(tables: Record<string, Reply>) {
    const asked: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
    const sb = {
      from: (table: string) => {
        const call = { table, filters: [] as Array<[string, unknown]> };
        const chain: Record<string, unknown> = new Proxy({}, {
          get: (_t, key: string) => {
            if (key === "then") {
              asked.push(call);
              return (resolve: (v: unknown) => unknown) => Promise.resolve(tables[table] ?? { data: null, error: null }).then(resolve);
            }
            return (...args: unknown[]) => {
              if (key === "eq" || key === "in") call.filters.push([String(args[0]), args[1]]);
              return chain;
            };
          },
        });
        return chain;
      },
    };
    return { store: supabaseStore(sb as never), asked };
  }
  const org = (members: unknown[]): Reply => ({ data: { owner_id: OWNER, members }, error: null });
  const rows = (list: Array<{ area: string; level: string }>): Reply => ({ data: list, error: null });

  it("the person's place in the organisation, and their own rows for Booking and the CRM", async () => {
    const db = fakeDb({
      organizations: org([{ userId: SAM, role: "member", status: "active" }]),
      org_member_access: rows([{ area: "crm", level: "use" }, { area: "booking", level: "off" }]),
    });
    expect(await db.store.hostAccess!(ORG, SAM)).toEqual({ role: "member", rows: { crm: "use", booking: "off" } });
    expect(db.asked.find((c) => c.table === "organizations")?.filters).toEqual([["organization_id", ORG]]);
    // And the Email button of a lead: "Email this link" needs it too.
    expect(db.asked.find((c) => c.table === "org_member_access")?.filters).toEqual([["organization_id", ORG], ["user_id", SAM], ["area", ["booking", "crm", OLD_BOOKING_PART, "crm_lead_email"]]]);
  });

  it("the owner by the organisation itself, and an admin or a viewer by their place in it", async () => {
    const members = [{ userId: SAM, role: "admin" }, { userId: "dana", role: "viewer", status: "active" }];
    const db = fakeDb({ organizations: org(members), org_member_access: rows([]) });
    expect((await db.store.hostAccess!(ORG, OWNER)).role).toBe("owner");
    // No word on whether they are active: they are, as everywhere else in the app.
    expect((await db.store.hostAccess!(ORG, SAM)).role).toBe("admin");
    expect((await db.store.hostAccess!(ORG, "dana")).role).toBe("viewer");
  });

  it("nobody for a person who left, was switched off, or whose organisation is gone", async () => {
    const left = fakeDb({ organizations: org([{ userId: "dana", role: "member" }]), org_member_access: rows([{ area: "booking", level: "use" }]) });
    expect((await left.store.hostAccess!(ORG, SAM)).role).toBeNull();
    const off = fakeDb({ organizations: org([{ userId: SAM, role: "member", status: "inactive" }]), org_member_access: rows([]) });
    expect((await off.store.hostAccess!(ORG, SAM)).role).toBeNull();
    const gone = fakeDb({ organizations: { data: null, error: null }, org_member_access: rows([]) });
    expect((await gone.store.hostAccess!(ORG, SAM)).role).toBeNull();
  });

  it("no rows where the database cannot keep them yet: nothing was chosen for anybody", async () => {
    const old = fakeDb({
      organizations: org([{ userId: SAM, role: "member" }]),
      org_member_access: { data: null, error: { code: "42P01", message: 'relation "org_member_access" does not exist' } },
    });
    expect(await old.store.hostAccess!(ORG, SAM)).toEqual({ role: "member", rows: {} });
  });

  it("says so when it cannot be read, so the page is not closed by an outage", async () => {
    const noOrg = fakeDb({ organizations: { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }, org_member_access: rows([]) });
    await expect(noOrg.store.hostAccess!(ORG, SAM)).rejects.toThrow();
    const noRows = fakeDb({ organizations: org([{ userId: SAM, role: "member" }]), org_member_access: { data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } } });
    await expect(noRows.store.hostAccess!(ORG, SAM)).rejects.toThrow();
  });
});
