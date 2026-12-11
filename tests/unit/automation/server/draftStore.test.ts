// @vitest-environment node
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { AUTOPILOT_BRIEF, AUTOPILOT_WEBSITE, draftStore, tablesMissing } from "../../../../api/_automation/draftStore";

/**
 * The draft check's switch, the business's facts and the kept translations as
 * they are read from and written to the database (migration 280), against a
 * stand-in for the database client that writes down what it was asked.
 */

type Call = { table: string; op: string; payload?: unknown; options?: unknown; filters: string[] };
type Answer = { data: unknown; error: null | { code?: string; message?: string } };

function fakeDb(answer: (call: Call) => Answer) {
  const calls: Call[] = [];
  const chain = (call: Call) => {
    calls.push(call);
    const link: Record<string, unknown> = {
      select: () => link,
      eq: (c: string, v: unknown) => { call.filters.push(`${c}=${String(v)}`); return link; },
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
    }),
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

const MISSING = { code: "PGRST205", message: "Could not find the table 'public.email_draft_check_settings' in the schema cache" };

describe("before the database has the tables", () => {
  it("knows a missing table from any other failure", () => {
    expect(tablesMissing({ code: "42P01", message: 'relation "public.email_draft_check_settings" does not exist' })).toBe(true);
    expect(tablesMissing(MISSING)).toBe(true);
    expect(tablesMissing({ code: "57014", message: "canceling statement due to statement timeout" })).toBe(false);
    expect(tablesMissing(null)).toBe(false);
  });

  it("is not ready, without failing; ready once the table answers; a real failure is a failure", async () => {
    expect(await draftStore(fakeDb(() => ({ data: null, error: MISSING })).sb).ready()).toBe(false);
    expect(await draftStore(fakeDb(() => ({ data: [], error: null })).sb).ready()).toBe(true);
    await expect(draftStore(fakeDb(() => ({ data: null, error: { code: "57014", message: "timeout" } })).sb).ready()).rejects.toThrow("ai drafts: 57014");
  });
});

describe("the switch", () => {
  it("is on for a workspace that never chose", async () => {
    expect(await draftStore(fakeDb(() => ({ data: null, error: null })).sb).settings("ws-1")).toEqual({ enabled: true, offer: "" });
  });

  it("reads and writes one row for a workspace", async () => {
    const { sb, calls } = fakeDb((call) => ({ data: call.op === "select" ? { enabled: false, offer: "Websites for dentists." } : null, error: null }));
    const store = draftStore(sb);
    expect(await store.settings("ws-1")).toEqual({ enabled: false, offer: "Websites for dentists." });
    await store.saveSettings({ workspaceId: "ws-1", organizationId: "org-1", enabled: true, offer: "Websites.", userId: "u-1", at: "2026-12-01T10:00:00.000Z" });
    expect(calls[1]).toMatchObject({
      table: "email_draft_check_settings", op: "upsert", options: { onConflict: "workspace_id" },
      payload: { workspace_id: "ws-1", organization_id: "org-1", enabled: true, offer: "Websites.", updated_by: "u-1" },
    });
  });
});

describe("what the rest of the app knows about the business", () => {
  it("takes the social autopilot's brief and its notes of the website, of this workspace only", async () => {
    const { sb, calls } = fakeDb(() => ({ data: { brief: "Northwind Studio builds websites.", audience: "Dentists", website: "northwind.example", site_notes: "Websites from £2,000." }, error: null }));
    expect(await draftStore(sb).knownFacts("ws-1")).toEqual([
      { from: AUTOPILOT_BRIEF, text: "Northwind Studio builds websites.\nWho it is for: Dentists" },
      { from: AUTOPILOT_WEBSITE, text: "northwind.example\nWebsites from £2,000." },
    ]);
    expect(calls[0]).toMatchObject({ table: "social_autopilot", filters: ["workspace_id=ws-1"] });
  });

  it("has none when the autopilot was never set up, is empty, or cannot be read", async () => {
    expect(await draftStore(fakeDb(() => ({ data: null, error: null })).sb).knownFacts("ws-1")).toEqual([]);
    expect(await draftStore(fakeDb(() => ({ data: { brief: " ", site_notes: "" }, error: null })).sb).knownFacts("ws-1")).toEqual([]);
    expect(await draftStore(fakeDb(() => ({ data: null, error: { code: "42P01" } })).sb).knownFacts("ws-1")).toEqual([]);
  });
});

describe("the translation of a reply", () => {
  it("is read by the reply and the language", async () => {
    const { sb, calls } = fakeDb(() => ({ data: { language: "Italian", same: false, translation: "Good morning." }, error: null }));
    expect(await draftStore(sb).translation("crm", "r1", "en")).toEqual({ source: "crm", replyId: "r1", to: "en", language: "Italian", same: false, translation: "Good morning." });
    expect(calls[0]).toMatchObject({ table: "email_reply_translations", filters: ["crm_reply_id=r1", "to_language=en"] });
    expect(await draftStore(fakeDb(() => ({ data: null, error: null })).sb).translation("campaign", "e1", "en")).toBeNull();
  });

  it("is kept once: the one that is there stays", async () => {
    const { sb, calls } = fakeDb(() => ({ data: null, error: null }));
    await draftStore(sb).saveTranslation({ source: "campaign", replyId: "e1", to: "en", language: "Italian", same: false, translation: "Good morning.", organizationId: "org-1", workspaceId: "ws-1", at: "2026-12-01T10:00:00.000Z" });
    expect(calls[0]).toMatchObject({
      table: "email_reply_translations", op: "upsert", options: { onConflict: "event_id,to_language", ignoreDuplicates: true },
      payload: { organization_id: "org-1", workspace_id: "ws-1", source: "campaign", event_id: "e1", to_language: "en", language: "Italian", same: false, translation: "Good morning." },
    });
  });
});

describe("the language of a lead", () => {
  it("is the code on the lead, nothing when none is set, and not known before the column is there", async () => {
    expect(await draftStore(fakeDb(() => ({ data: { language: "it" }, error: null })).sb).contactLanguage("lead-1")).toBe("it");
    expect(await draftStore(fakeDb(() => ({ data: { language: null }, error: null })).sb).contactLanguage("lead-1")).toBeNull();
    expect(await draftStore(fakeDb(() => ({ data: { language: "klingon" }, error: null })).sb).contactLanguage("lead-1")).toBeNull();
    expect(await draftStore(fakeDb(() => ({ data: null, error: { code: "42703", message: "column crm_contacts.language does not exist" } })).sb).contactLanguage("lead-1")).toBeUndefined();
  });
});
