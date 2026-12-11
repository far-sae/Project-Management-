// @vitest-environment node
// What "Email this link" reads of the real database: the person's own page,
// who is on the do-not-email list, and the line it writes to the Activity
// tab. The database is a fake that remembers what it was asked.
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { shareStore } from "../../../api/_booking/shareStore";
import type { BookingEvent, BookingStore } from "../../../api/_booking/store";

type Asked = { table: string; filters: Array<[string, unknown]> };

function fakeDb(answers: Record<string, (asked: Asked) => { data: unknown; error: unknown }>) {
  const asked: Asked[] = [];
  const from = (table: string) => {
    const call: Asked = { table, filters: [] };
    asked.push(call);
    const done = () => (answers[table] ? answers[table](call) : { data: null, error: { code: "42P01" } });
    const q: Record<string, unknown> = {
      select: () => q,
      eq: (column: string, value: unknown) => { call.filters.push([column, value]); return q; },
      in: (column: string, value: unknown) => { call.filters.push([column, value]); return q; },
      limit: () => q,
      maybeSingle: async () => done(),
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(done()).then(resolve),
    };
    return q;
  };
  const rpc = vi.fn(async () => ({ data: { emails: ["gone@erased.example"] }, error: null }));
  return { sb: { from, rpc } as unknown as SupabaseClient, asked, rpc };
}

const store = (over: Partial<BookingStore> = {}): BookingStore => over as BookingStore;

describe("what “Email this link” reads of the database", () => {
  it("finds the person's own page of the workspace, and none where there is none", async () => {
    const db = fakeDb({ crm_booking_pages: () => ({ data: { id: "page-1", slug: "sam-carter", enabled: true }, error: null }) });
    const share = shareStore(db.sb, store(), "https://taskcalendar.example");
    expect(await share.page("ws-1", "sam")).toEqual({ id: "page-1", slug: "sam-carter", enabled: true });
    expect(db.asked[0].filters).toEqual([["workspace_id", "ws-1"], ["user_id", "sam"]]);
    // Before the booking pages are there, or with no page saved: no link to send.
    expect(await shareStore(fakeDb({}).sb, store(), "x").page("ws-1", "sam")).toBeNull();
    expect(await shareStore(fakeDb({ crm_booking_pages: () => ({ data: null, error: null }) }).sb, store(), "x").page("ws-1", "sam")).toBeNull();
  });

  it("asks the do-not-email list in parts, and reads why each address is on it", async () => {
    const db = fakeDb({
      email_suppressions: (asked) => {
        const emails = asked.filters.find((f) => f[0] === "email")?.[1] as string[];
        return { data: emails.includes("tom@okafor.example") ? [{ email: "Tom@Okafor.example", reason: "bounced" }, { email: "x@list.example", reason: "something new" }] : [], error: null };
      },
    });
    const share = shareStore(db.sb, store(), "x");
    const emails = [...Array.from({ length: 250 }, (_, i) => `person${i}@list.example`), "tom@okafor.example"];
    const got = await share.suppressed("org-1", emails);
    expect(db.asked).toHaveLength(2);
    expect(db.asked.every((a) => a.filters[0][0] === "organization_id" && a.filters[0][1] === "org-1")).toBe(true);
    expect(got.get("tom@okafor.example")).toBe("bounced");
    // A reason that is not known counts as "asked not to be emailed".
    expect(got.get("x@list.example")).toBe("unsubscribed");
    // Where the list is not there, nobody can be on it.
    expect((await shareStore(fakeDb({}).sb, store(), "x").suppressed("org-1", ["a@b.example"])).size).toBe(0);
  });

  it("asks the do-not-contact list, which only knows fingerprints", async () => {
    const db = fakeDb({});
    const gone = await shareStore(db.sb, store(), "x").doNotContact("org-1", ["gone@erased.example", "kim@studio.example"]);
    expect([...gone]).toEqual(["gone@erased.example"]);
    expect(db.rpc).toHaveBeenCalledWith("crm_do_not_contact_check", { p_org: "org-1", p_emails: ["gone@erased.example", "kim@studio.example"], p_phones: [] });
  });

  it("uses the Booking page's own rules for who has Booking, the lead of an address and the log", async () => {
    const logged: BookingEvent[] = [];
    const own = store({
      hostAccess: async () => ({ role: "member", rows: { crm_lead_email: "off" } }),
      leadByEmail: async (_ws, email) => (email === "elena@harbourdental.example" ? { id: "l1", ownerId: null } : null),
      logEvent: async (event) => void logged.push(event),
    });
    const share = shareStore(fakeDb({}).sb, own, "x");
    expect(await share.access("org-1", "sam")).toEqual({ role: "member", rows: { crm_lead_email: "off" } });
    expect(await share.leadByEmail("ws-1", "elena@harbourdental.example")).toEqual({ id: "l1", ownerId: null });
    const event: BookingEvent = { organizationId: "org-1", workspaceId: "ws-1", userId: "sam", pageId: "page-1", bookingId: null, kind: "link_emailed", actor: { kind: "member", id: "sam" }, detail: { sent: 2, queued: 0 } };
    await share.logEvent(event);
    expect(logged).toEqual([event]);
    // A database that does not know the new kind of line yet refuses it: that reaches the caller, who goes on.
    const refuses = shareStore(fakeDb({}).sb, store({ logEvent: async () => { throw new Error("23514"); } }), "x");
    await expect(refuses.logEvent(event)).rejects.toThrow();
  });
});
