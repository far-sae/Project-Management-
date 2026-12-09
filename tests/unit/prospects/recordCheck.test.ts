// @vitest-environment node
// Checking the email and the phone number of leads and companies that are in
// the CRM already (when one is added or imported, and from its own page): the
// shared helpers and the route. Our own email check is free and for everybody
// on the team; the deep email check and the phone look-up use credits and are
// for the owner and admins. The outside services are pretend ones.
import { describe, expect, it, vi } from "vitest";
import { fakeCredits } from "../credits/fakeCredits";
import { OUT_OF_CREDITS_MESSAGE } from "../../../api/_credits/shared/actions";
import { ORGS_SETTING, PDL_KEY_SETTING, VERIFY_KEY_SETTING, readLeadOrgs, readProspectConfig } from "../../../api/_prospect/config";
import type { MxResolver } from "../../../api/_prospect/ownCheck";
import type { CheckRecord, RecordCheckStore, RecordKind, RecordPatch } from "../../../api/_prospect/recordStore";
import { RECORD_CHECK_MAX, RECORD_COUNT_MESSAGE, TEAM_ONLY_MESSAGE, route, type ProspectDeps } from "../../../api/_prospect/router";
import {
  EMAIL_RECHECK_DAYS, currentEmailCheck, emailBadge, emailCheckColumns, emailFails, isEmailCheckColumnMissing, storedEmailCheckOf,
} from "../../../api/_prospect/shared/emailCheck";
import type { ProspectRecordCheck } from "../../../api/_prospect/shared/types";
import { MV_URL } from "../../../api/_prospect/verify";

const ORG = "0b000000-0000-4000-8000-000000000001";
const OTHER_ORG = "0b000000-0000-4000-8000-000000000002";
const WS = "0a000000-0000-4000-8000-000000000001";
const OTHER_WS = "0a000000-0000-4000-8000-000000000002";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const MEMBER = "0c000000-0000-4000-8000-000000000003";
const STRANGER = "0c000000-0000-4000-8000-000000000009";
const LEAD = "0d000000-0000-4000-8000-000000000001";
const LEAD_2 = "0d000000-0000-4000-8000-000000000002";
const COMPANY = "0e000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-09T09:00:00Z");
const SID = "AC" + "0".repeat(32);
const MOBILE = "+447700900123";

describe("the shared helpers of the email check", () => {
  it("say what a check found, in plain words", () => {
    expect(emailBadge(null)).toMatchObject({ text: "Not checked", tone: "neutral" });
    expect(emailBadge({ status: "valid" })).toMatchObject({ text: "Verified ✓", tone: "success" });
    expect(emailBadge({ status: "domain_ok" })).toMatchObject({ text: "Looks right", tone: "neutral" });
    expect(emailBadge({ status: "catch_all" })).toMatchObject({ text: "Cannot be confirmed", tone: "warning" });
    expect(emailBadge({ status: "unknown" })).toMatchObject({ text: "Unknown", tone: "neutral" });
    expect(emailBadge({ status: "invalid" })).toMatchObject({ text: "Invalid", tone: "danger" });
    expect(emailBadge({ status: "disposable" })).toMatchObject({ text: "Throw-away", tone: "danger" });
    for (const status of ["valid", "domain_ok", "catch_all", "unknown", "invalid", "disposable"] as const) {
      expect(emailBadge({ status }).hint.length).toBeGreaterThan(20);
    }
  });

  it("know which answers mean an email would bounce", () => {
    expect(emailFails("invalid")).toBe(true);
    expect(emailFails("disposable")).toBe(true);
    expect(emailFails("valid")).toBe(false);
    expect(emailFails("domain_ok")).toBe(false);
    expect(emailFails(null)).toBe(false);
  });

  it("show a check only for the address it was made for", () => {
    const stored = { status: "valid" as const, checkedAt: "2026-12-01T09:00:00.000Z", address: "elena@northwind.example" };
    expect(currentEmailCheck(" Elena@Northwind.example ", stored)).toBe(stored);
    expect(currentEmailCheck("priya@northwind.example", stored)).toBeNull();
    expect(currentEmailCheck(null, stored)).toBeNull();
    expect(currentEmailCheck("elena@northwind.example", null)).toBeNull();
  });

  it("read and write the columns of a lead or a company", () => {
    const columns = emailCheckColumns({ email: "Elena@Northwind.example", status: "valid", role: false, free: false }, "2026-12-09T09:00:00.000Z");
    expect(columns).toEqual({ email_status: "valid", email_checked_at: "2026-12-09T09:00:00.000Z", email_checked_address: "elena@northwind.example" });
    expect(storedEmailCheckOf(columns)).toEqual({ status: "valid", checkedAt: "2026-12-09T09:00:00.000Z", address: "elena@northwind.example" });
    expect(storedEmailCheckOf({ email_status: null })).toBeNull();
    expect(storedEmailCheckOf({ email_status: "made up" })).toBeNull();
    expect(EMAIL_RECHECK_DAYS).toBe(30);
  });

  it("know when the database does not have the columns yet", () => {
    expect(isEmailCheckColumnMissing({ code: "42703", message: 'column crm_contacts.email_status does not exist' })).toBe(true);
    expect(isEmailCheckColumnMissing({ code: "PGRST204", message: "Could not find the 'email_checked_address' column of 'crm_companies' in the schema cache" })).toBe(true);
    expect(isEmailCheckColumnMissing({ code: "42703", message: 'column crm_contacts.phone_status does not exist' })).toBe(false);
    expect(isEmailCheckColumnMissing({ code: "23505", message: "duplicate key" })).toBe(false);
    expect(isEmailCheckColumnMissing(null)).toBe(false);
  });
});

type Outside = { verifier: URL[]; lookups: string[] };

/** MillionVerifier and the phone company, as one pretend network. */
function fakeFetch(over: { verifier?: (email: string) => string } = {}) {
  const seen: Outside = { verifier: [], lookups: [] };
  const fn = vi.fn(async (raw: string) => {
    const url = new URL(String(raw));
    if (String(raw).startsWith(MV_URL)) {
      seen.verifier.push(url);
      const email = url.searchParams.get("email") ?? "";
      const result = over.verifier ? over.verifier(email) : email.startsWith("gone") ? "invalid" : "ok";
      return new Response(JSON.stringify({ result, role: false, free: false }), { status: 200, headers: { "content-type": "application/json" } });
    }
    const e164 = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    seen.lookups.push(e164);
    return new Response(JSON.stringify({
      phone_number: e164, country_code: "GB", valid: true, line_type_intelligence: { type: "mobile", carrier_name: "Vodafone UK", error_code: null },
    }), { status: 200, headers: { "content-type": "application/json" } });
  });
  return { fetch: fn as unknown as typeof fetch, seen };
}

/** A domain takes mail unless it is "nomail.example". */
const dns: MxResolver = {
  mx: async (domain) => {
    if (domain === "nomail.example") throw Object.assign(new Error("none"), { code: "ENOTFOUND" });
    return [{ exchange: `mx.${domain}`, priority: 10 }];
  },
  a: async () => { throw Object.assign(new Error("none"), { code: "ENOTFOUND" }); },
};

const lead = (over: Partial<CheckRecord> = {}): CheckRecord => ({
  kind: "lead", id: LEAD, organizationId: ORG, workspaceId: WS, email: "elena@northwind.example", phone: "07700 900123", emailCheck: null, phoneCheck: null, ...over,
});

function setUp(over: { records?: CheckRecord[]; env?: Record<string, string | undefined>; empty?: boolean; saves?: boolean; verifier?: (email: string) => string } = {}) {
  const f = fakeFetch({ verifier: over.verifier });
  const wallet = fakeCredits({ empty: over.empty });
  const records = over.records ?? [lead()];
  const saved: Array<{ kind: RecordKind; id: string; patch: RecordPatch }> = [];
  const recordStore: RecordCheckStore = {
    records: async (kind, ids) => records.filter((r) => r.kind === kind && ids.includes(r.id)),
    save: async (kind, id, patch) => { saved.push({ kind, id, patch }); return over.saves ?? true; },
  };
  const env = over.env ?? { [PDL_KEY_SETTING]: "pdl-key", [VERIFY_KEY_SETTING]: "mv-key", [ORGS_SETTING]: ORG };
  const deps: ProspectDeps = {
    store: {
      workspaceOrg: async (id) => (id === WS ? ORG : id === OTHER_WS ? OTHER_ORG : null),
      orgRole: async (_o, user) => (user === OWNER ? "owner" : user === MEMBER ? "member" : null),
    },
    config: () => readProspectConfig(env),
    leadOrgs: () => readLeadOrgs(env),
    fetch: f.fetch,
    dns,
    credits: wallet.credits,
    phoneAccount: () => ({ fetch: f.fetch, accountSid: SID, authToken: "token-1234567890abcdef" }),
    recordStore,
  };
  const ask = async (body: Record<string, unknown>, user = OWNER) => {
    const out = await route(deps, { method: "POST", path: ["prospects", "check"], body: { workspaceId: WS, ...body }, user: { id: user } }, NOW);
    return { status: out.status, json: out.json as ProspectRecordCheck & { error?: string } };
  };
  return { ask, f, wallet, saved };
}

describe("checking the leads and companies of the CRM", () => {
  it("is for the people of the team only", async () => {
    const t = setUp();
    const out = await t.ask({ contactIds: [LEAD] }, STRANGER);
    expect(out).toEqual({ status: 403, json: { error: TEAM_ONLY_MESSAGE } });
    expect(t.saved).toEqual([]);
  });

  it("checks between 1 and 50 leads and companies at a time", async () => {
    const t = setUp();
    expect(RECORD_CHECK_MAX).toBe(50);
    expect(await t.ask({})).toEqual({ status: 400, json: { error: RECORD_COUNT_MESSAGE } });
    expect((await t.ask({ contactIds: Array.from({ length: 51 }, (_, i) => `0d000000-0000-4000-8000-${String(i).padStart(12, "0")}`) })).status).toBe(400);
    expect((await t.ask({ contactIds: ["not an id"] })).status).toBe(400);
  });

  it("gives a member our own email check for free: no credits, no outside checker, no phone look-up", async () => {
    const t = setUp();
    const out = await t.ask({ contactIds: [LEAD], paid: true }, MEMBER);
    expect(out.status).toBe(200);
    expect(out.json.results).toEqual([
      { kind: "lead", id: LEAD, email: { status: "domain_ok", checkedAt: NOW.toISOString(), address: "elena@northwind.example" }, phone: null },
    ]);
    expect(out.json).toMatchObject({ saved: true, deepEmail: false, phones: false, problem: null });
    expect(t.f.seen).toEqual({ verifier: [], lookups: [] });
    expect(t.wallet.entries).toEqual([]);
    expect(t.saved).toEqual([{ kind: "lead", id: LEAD, patch: { email: { email: "elena@northwind.example", status: "domain_ok", role: false, free: false, checkedAt: NOW.toISOString() } } }]);
  });

  it("gives the owner only the free check as well, until they ask for the paid one", async () => {
    const t = setUp();
    const out = await t.ask({ contactIds: [LEAD] });
    expect(out.json.results[0]).toMatchObject({ email: { status: "domain_ok" }, phone: null });
    expect(t.f.seen).toEqual({ verifier: [], lookups: [] });
    expect(t.wallet.entries).toEqual([]);
  });

  it("asks the mailbox and the phone company for the owner, 1 credit each, and keeps both on the lead", async () => {
    const t = setUp();
    const out = await t.ask({ contactIds: [LEAD], paid: true });
    expect(out.status).toBe(200);
    expect(out.json).toMatchObject({ saved: true, deepEmail: true, phones: true, problem: null });
    expect(out.json.results[0]).toMatchObject({
      kind: "lead", id: LEAD,
      email: { status: "valid", address: "elena@northwind.example" },
      phone: { status: "valid", lineType: "mobile", carrier: "Vodafone UK", e164: MOBILE, checkedAt: NOW.toISOString() },
    });
    expect(t.f.seen.verifier).toHaveLength(1);
    expect(t.f.seen.lookups).toEqual([MOBILE]);
    expect(t.wallet.of("charge").map((e) => [e.action, e.units])).toEqual([["email_check", 1], ["phone_check", 1]]);
    expect(t.saved).toHaveLength(1);
    expect(t.saved[0]!.patch.email).toMatchObject({ status: "valid" });
    expect(t.saved[0]!.patch.phone).toMatchObject({ e164: MOBILE, lineType: "mobile" });
  });

  it("checks a company the same way, and keeps it on the company", async () => {
    const company: CheckRecord = { kind: "company", id: COMPANY, organizationId: ORG, workspaceId: WS, email: "hello@northwind.example", phone: "+44 7700 900123", emailCheck: null, phoneCheck: null };
    const t = setUp({ records: [company] });
    const out = await t.ask({ companyIds: [COMPANY], paid: true });
    expect(out.json.results[0]).toMatchObject({ kind: "company", id: COMPANY, email: { status: "valid" }, phone: { lineType: "mobile" } });
    expect(t.saved.map((s) => [s.kind, s.id])).toEqual([["company", COMPANY]]);
  });

  it("says an address is invalid when its domain takes no mail, without paying for it", async () => {
    const t = setUp({ records: [lead({ email: "sam@nomail.example", phone: null })] });
    const out = await t.ask({ contactIds: [LEAD], paid: true });
    expect(out.json.results[0]).toMatchObject({ email: { status: "invalid" }, phone: null });
    expect(t.f.seen.verifier).toEqual([]);
    expect(t.wallet.entries).toEqual([]);
  });

  it("leaves out a lead of another workspace or organisation, as if it were not there", async () => {
    const t = setUp({ records: [lead({ workspaceId: OTHER_WS }), lead({ id: LEAD_2, organizationId: OTHER_ORG })] });
    const out = await t.ask({ contactIds: [LEAD, LEAD_2], paid: true });
    expect(out.status).toBe(200);
    expect(out.json.results).toEqual([]);
    expect(t.f.seen).toEqual({ verifier: [], lookups: [] });
    expect(t.saved).toEqual([]);
  });

  it("still gives the free check when the team is out of credits, and says why the rest was not done", async () => {
    const t = setUp({ empty: true });
    const out = await t.ask({ contactIds: [LEAD], paid: true });
    expect(out.status).toBe(200);
    expect(out.json.results[0]).toMatchObject({ email: { status: "domain_ok" }, phone: null });
    expect(out.json).toMatchObject({ deepEmail: false, phones: false, problem: OUT_OF_CREDITS_MESSAGE });
    expect(t.f.seen).toEqual({ verifier: [], lookups: [] });
  });

  it("does not check again what was checked in the last 30 days for the same address and number", async () => {
    const recent = "2026-12-04T09:00:00.000Z";
    const t = setUp({ records: [lead({
      emailCheck: { status: "valid", checkedAt: recent, address: "elena@northwind.example" },
      phoneCheck: { status: "valid", lineType: "mobile", carrier: "Vodafone UK", checkedAt: recent, e164: MOBILE },
    })] });
    const out = await t.ask({ contactIds: [LEAD], paid: true });
    expect(out.json.results[0]).toMatchObject({ email: { status: "valid", checkedAt: recent }, phone: { lineType: "mobile", checkedAt: recent } });
    expect(t.f.seen).toEqual({ verifier: [], lookups: [] });
    expect(t.wallet.entries).toEqual([]);
    expect(t.saved).toEqual([]);
  });

  it("checks again when the address changed, or when the free answer can now be made a deep one", async () => {
    const recent = "2026-12-04T09:00:00.000Z";
    const changed = setUp({ records: [lead({ phone: null, emailCheck: { status: "invalid", checkedAt: recent, address: "old@northwind.example" } })] });
    expect((await changed.ask({ contactIds: [LEAD] })).json.results[0]).toMatchObject({ email: { status: "domain_ok", address: "elena@northwind.example" } });
    const deeper = setUp({ records: [lead({ phone: null, emailCheck: { status: "domain_ok", checkedAt: recent, address: "elena@northwind.example" } })] });
    expect((await deeper.ask({ contactIds: [LEAD], paid: true })).json.results[0]).toMatchObject({ email: { status: "valid" } });
    expect(deeper.f.seen.verifier).toHaveLength(1);
  });

  it("has nothing to say about a lead with no email and no phone", async () => {
    const t = setUp({ records: [lead({ email: null, phone: " " })] });
    const out = await t.ask({ contactIds: [LEAD], paid: true });
    expect(out.json.results).toEqual([{ kind: "lead", id: LEAD, email: null, phone: null }]);
    expect(t.saved).toEqual([]);
    expect(t.wallet.entries).toEqual([]);
  });

  it("checks each different address once for several leads, and pays for it once", async () => {
    const t = setUp({ records: [lead({ phone: null }), lead({ id: LEAD_2, phone: null, email: "Elena@Northwind.example" })] });
    const out = await t.ask({ contactIds: [LEAD, LEAD_2], paid: true });
    expect(out.json.results.map((r) => r.email?.status)).toEqual(["valid", "valid"]);
    expect(t.f.seen.verifier).toHaveLength(1);
    expect(t.wallet.of("charge").map((e) => [e.action, e.units])).toEqual([["email_check", 1]]);
    expect(t.saved).toHaveLength(2);
  });

  it("does only the email, or only the phone, when one of the two is asked for", async () => {
    const email = setUp();
    const first = await email.ask({ contactIds: [LEAD], paid: true, only: "email" });
    expect(first.json.results[0]).toMatchObject({ email: { status: "valid" }, phone: null });
    expect(email.f.seen.lookups).toEqual([]);
    expect(email.wallet.of("charge").map((e) => e.action)).toEqual(["email_check"]);
    const phone = setUp();
    const second = await phone.ask({ contactIds: [LEAD], paid: true, only: "phone" });
    expect(second.json.results[0]).toMatchObject({ email: null, phone: { lineType: "mobile" } });
    expect(phone.f.seen.verifier).toEqual([]);
    expect(phone.wallet.of("charge").map((e) => e.action)).toEqual(["phone_check"]);
  });

  it("says so when the result could not be kept (the database is older)", async () => {
    const t = setUp({ saves: false });
    const out = await t.ask({ contactIds: [LEAD] });
    expect(out.json.saved).toBe(false);
    expect(out.json.results[0]).toMatchObject({ email: { status: "domain_ok" } });
  });

  it("works without the outside email checker: the owner still gets the free check and the phone look-up", async () => {
    const t = setUp({ env: { [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: ORG } });
    const out = await t.ask({ contactIds: [LEAD], paid: true });
    expect(out.json).toMatchObject({ deepEmail: false, phones: true });
    expect(out.json.results[0]).toMatchObject({ email: { status: "domain_ok" }, phone: { lineType: "mobile" } });
    expect(t.wallet.of("charge").map((e) => e.action)).toEqual(["phone_check"]);
  });
});
