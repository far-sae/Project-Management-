// @vitest-environment node
// Checking lead phone numbers (Twilio Lookup, line type), like emails are
// checked: the shared helpers, the look-up itself, the route of Find leads and
// of a lead's page, credits, and the daily searches. The phone company is a
// pretend one: nothing here touches the network.
import { describe, expect, it, vi } from "vitest";
import { fakeCredits } from "../credits/fakeCredits";
import { OUT_OF_CREDITS_MESSAGE } from "../../../api/_credits/shared/actions";
import { runAutoSearches, type AutoSearch, type AutoStore, type NewLead } from "../../../api/_prospect/auto";
import { ORGS_SETTING, PDL_KEY_SETTING, readLeadOrgs, readProspectConfig } from "../../../api/_prospect/config";
import type { MxResolver } from "../../../api/_prospect/ownCheck";
import { LOOKUP_URL, LookupRefused, checkPhones, lookupPhone } from "../../../api/_prospect/phoneLookup";
import type { PhoneCheckStore, PhoneLead } from "../../../api/_prospect/phoneStore";
import {
  ADMINS_ONLY_MESSAGE, PHONE_COUNT_MESSAGE, PHONE_KEY_REFUSED_MESSAGE, PHONE_NOT_SET_UP_MESSAGE, PHONE_UNREACHABLE_MESSAGE, route, type ProspectDeps,
} from "../../../api/_prospect/router";
import {
  PHONE_CHECK_MAX, PHONE_RECHECK_DAYS, currentPhoneCheck, isFreshCheck, phoneBadge, phoneLookupTarget, type CheckedPhone,
} from "../../../api/_prospect/shared/phone";
import type { ProspectPhoneCheck, ProspectSetup } from "../../../api/_prospect/shared/types";

const ORG = "0b000000-0000-4000-8000-000000000001";
const OTHER_ORG = "0b000000-0000-4000-8000-000000000002";
const WS = "0a000000-0000-4000-8000-000000000001";
const OTHER_WS = "0a000000-0000-4000-8000-000000000002";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const MEMBER = "0c000000-0000-4000-8000-000000000003";
const LEAD = "0d000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-07T09:00:00Z");
const SID = "AC" + "0".repeat(32);

const MOBILE = "+447700900123";
const LANDLINE = "+442079460958";
const VOIP = "+14155550132";
const BAD = "+447700900999";

type Twilio = { status: number; json: unknown };
const twilioSays = (e164: string): Twilio => {
  if (e164 === BAD) return { status: 200, json: { phone_number: e164, country_code: "GB", valid: false, validation_errors: ["TOO_SHORT"], line_type_intelligence: null } };
  const type = e164 === MOBILE ? "mobile" : e164 === LANDLINE ? "landline" : "nonFixedVoip";
  const carrier = e164 === MOBILE ? "Vodafone UK" : e164 === LANDLINE ? "BT" : "Google (Grand Central) - SVR";
  return { status: 200, json: { phone_number: e164, country_code: e164.startsWith("+44") ? "GB" : "US", valid: true, line_type_intelligence: { type, carrier_name: carrier, error_code: null } } };
};

function fakeFetch(answer: (e164: string) => Twilio = twilioSays) {
  const calls: URL[] = [];
  const auth: string[] = [];
  const fn = vi.fn(async (raw: string, init?: RequestInit) => {
    const url = new URL(String(raw));
    calls.push(url);
    auth.push(String((init?.headers as Record<string, string> | undefined)?.Authorization ?? ""));
    const e164 = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    const out = answer(e164);
    return new Response(JSON.stringify(out.json), { status: out.status, headers: { "content-type": "application/json" } });
  });
  return { fetch: fn as unknown as typeof fetch, calls, auth };
}

const checked = (e164: string, over: Partial<CheckedPhone> = {}): CheckedPhone => ({
  number: e164, e164, status: "valid", lineType: "mobile", carrier: "Vodafone UK", country: "GB", checkedAt: "2026-12-01T09:00:00.000Z", ...over,
});

describe("the shared helpers", () => {
  it("read a number as the international form the look-up takes", () => {
    expect(phoneLookupTarget("+44 20 7946 0958")).toBe(LANDLINE);
    expect(phoneLookupTarget("+44 (0)20 7946 0958")).toBe(LANDLINE);
    expect(phoneLookupTarget("0044 7700 900123")).toBe(MOBILE);
    expect(phoneLookupTarget("020 7946 0958")).toBe(LANDLINE);
    expect(phoneLookupTarget("(415) 555-0132")).toBe(VOIP);
    expect(phoneLookupTarget("+49 30 1234567")).toBe("+49301234567");
    expect(phoneLookupTarget("+44 20 7946 0958 ext. 12")).toBe(LANDLINE);
    // Written the local way of a country that cannot be told, or not a number at all.
    expect(phoneLookupTarget("06 12 34 56")).toBeNull();
    expect(phoneLookupTarget("call me")).toBeNull();
    expect(phoneLookupTarget("")).toBeNull();
    expect(phoneLookupTarget("+0 123 456 789")).toBeNull();
  });

  it("say what a check found, in plain words", () => {
    expect(phoneBadge(null).text).toBe("Not checked");
    expect(phoneBadge(checked(MOBILE)).text).toBe("Mobile ✓");
    expect(phoneBadge(checked(MOBILE)).tone).toBe("success");
    expect(phoneBadge(checked(LANDLINE, { lineType: "landline" })).text).toBe("Landline");
    expect(phoneBadge(checked(VOIP, { lineType: "voip" })).text).toBe("Internet number (VoIP)");
    expect(phoneBadge(checked(BAD, { status: "invalid", lineType: "unknown" })).text).toBe("Invalid");
    expect(phoneBadge(checked(BAD, { status: "invalid" })).tone).toBe("danger");
    expect(phoneBadge(checked(VOIP, { lineType: "unknown" })).text).toBe("Unknown");
    expect(phoneBadge(checked(VOIP, { lineType: "toll-free" })).text).toBe("Toll-free");
    for (const b of [phoneBadge(null), phoneBadge(checked(MOBILE)), phoneBadge(checked(BAD, { status: "invalid" }))]) {
      expect(b.hint.length).toBeGreaterThan(10);
      expect(b.hint).not.toMatch(/twilio/i);
    }
  });

  it("keep a check for 30 days, and only for the number it was made for", () => {
    expect(PHONE_RECHECK_DAYS).toBe(30);
    expect(isFreshCheck("2026-11-08T10:00:00Z", NOW)).toBe(true);
    expect(isFreshCheck("2026-11-07T08:00:00Z", NOW)).toBe(false);
    expect(isFreshCheck(null, NOW)).toBe(false);
    const stored = { status: "valid" as const, lineType: "mobile" as const, carrier: "Vodafone UK", checkedAt: "2026-12-01T09:00:00Z", e164: MOBILE };
    expect(currentPhoneCheck("07700 900123", stored)).toEqual(stored);
    expect(currentPhoneCheck("+44 20 7946 0958", stored)).toBeNull();
    expect(currentPhoneCheck(null, stored)).toBeNull();
    expect(currentPhoneCheck("07700 900123", { ...stored, status: null })).toBeNull();
  });
});

describe("the look-up", () => {
  const account = (f: ReturnType<typeof fakeFetch>) => ({ fetch: f.fetch, accountSid: SID, authToken: "token-1234567890abcdef" });

  it("asks for the line type of one number, signed in as the site's phone account", async () => {
    const f = fakeFetch();
    const out = await lookupPhone(account(f), MOBILE, NOW);
    expect(out).toEqual({ number: MOBILE, e164: MOBILE, status: "valid", lineType: "mobile", carrier: "Vodafone UK", country: "GB", checkedAt: NOW.toISOString() });
    expect(f.calls[0]!.origin + f.calls[0]!.pathname).toBe(`${LOOKUP_URL}${encodeURIComponent(MOBILE)}`);
    expect(f.calls[0]!.searchParams.get("Fields")).toBe("line_type_intelligence");
    expect(f.auth[0]).toBe("Basic " + Buffer.from(`${SID}:token-1234567890abcdef`).toString("base64"));
  });

  it("reads the line types the phone company names, and a number that is not real", async () => {
    const f = fakeFetch();
    expect((await lookupPhone(account(f), LANDLINE, NOW)).lineType).toBe("landline");
    expect((await lookupPhone(account(f), VOIP, NOW)).lineType).toBe("voip");
    expect(await lookupPhone(account(f), BAD, NOW)).toMatchObject({ status: "invalid", lineType: "unknown", checkedAt: NOW.toISOString() });
    const toll = fakeFetch(() => ({ status: 200, json: { valid: true, country_code: "US", phone_number: "+18005550100", line_type_intelligence: { type: "tollFree", carrier_name: null } } }));
    expect(await lookupPhone(account(toll), "+18005550100", NOW)).toMatchObject({ lineType: "toll-free", carrier: null });
    const odd = fakeFetch(() => ({ status: 200, json: { valid: true, country_code: "US", line_type_intelligence: { type: "pager" } } }));
    expect((await lookupPhone(account(odd), VOIP, NOW)).lineType).toBe("unknown");
    const missing = fakeFetch(() => ({ status: 404, json: { code: 20404 } }));
    expect((await lookupPhone(account(missing), VOIP, NOW)).status).toBe("invalid");
  });

  it("stops at a refused account, and leaves a number unchecked when the phone company was busy or down", async () => {
    await expect(lookupPhone(account(fakeFetch(() => ({ status: 401, json: { code: 20003 } }))), MOBILE, NOW)).rejects.toBeInstanceOf(LookupRefused);
    for (const status of [429, 500, 503]) {
      expect(await lookupPhone(account(fakeFetch(() => ({ status, json: {} }))), MOBILE, NOW)).toMatchObject({ status: "unknown", checkedAt: null });
    }
    const down = { fetch: (async () => { throw new Error("ECONNRESET"); }) as unknown as typeof fetch, accountSid: SID, authToken: "token-1234567890abcdef" };
    expect(await lookupPhone(down, MOBILE, NOW)).toMatchObject({ status: "unknown", checkedAt: null });
  });

  it("checks each number once, pays first for the ones it asks about, and reuses what is known", async () => {
    const f = fakeFetch();
    const paid: number[] = [];
    const out = await checkPhones(account(f), ["+44 7700 900123", "07700 900123", "020 7946 0958", "06 12 34 56", VOIP], {
      now: NOW,
      known: async (e164s) => new Map(e164s.includes(VOIP) ? [[VOIP, checked(VOIP, { lineType: "voip" })]] : []),
      pay: async (n) => { paid.push(n); },
    });
    expect(paid).toEqual([2]);
    expect(f.calls).toHaveLength(2);
    expect(out.asked).toBe(2);
    expect(out.answered).toBe(2);
    expect(out.results.map((r) => [r.number, r.status, r.lineType])).toEqual([
      ["+44 7700 900123", "valid", "mobile"],
      ["07700 900123", "valid", "mobile"],
      ["020 7946 0958", "valid", "landline"],
      ["06 12 34 56", "unknown", "unknown"],
      [VOIP, "valid", "voip"],
    ]);
    expect(out.results[3]!.checkedAt).toBeNull();
  });

  it("asks nothing when the payment is refused", async () => {
    const f = fakeFetch();
    await expect(checkPhones(account(f), [MOBILE], { now: NOW, pay: async () => { throw new Error("no credits"); } })).rejects.toThrow("no credits");
    expect(f.calls).toHaveLength(0);
  });
});

function setUp(over: { env?: Record<string, string | undefined>; twilio?: (e164: string) => Twilio; noAccount?: boolean; empty?: boolean; store?: Partial<PhoneCheckStore>; lead?: Partial<PhoneLead> | null; everyTeamOn?: boolean } = {}) {
  const f = fakeFetch(over.twilio);
  const wallet = fakeCredits({ empty: over.empty });
  const strict = fakeCredits({ empty: over.empty });
  const saved: Array<{ contactId: string; check: CheckedPhone }> = [];
  const lead: PhoneLead | null = over.lead === null ? null : {
    id: LEAD, organizationId: ORG, workspaceId: WS, phone: "07700 900123", check: null, ...(over.lead ?? {}),
  };
  const phoneStore: PhoneCheckStore = {
    lead: async (id) => (lead && id === lead.id ? lead : null),
    recent: async () => [],
    save: async (contactId, check) => { saved.push({ contactId, check }); return true; },
    ...(over.store ?? {}),
  };
  const deps: ProspectDeps = {
    store: {
      workspaceOrg: async (id) => (id === WS ? ORG : id === OTHER_WS ? OTHER_ORG : null),
      orgRole: async (_o, user) => (user === OWNER ? "owner" : user === MEMBER ? "member" : null),
    },
    config: () => readProspectConfig(over.env ?? { [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: ORG }),
    leadOrgs: () => readLeadOrgs(over.env ?? { [ORGS_SETTING]: ORG }),
    fetch: f.fetch,
    credits: wallet.credits,
    everyTeam: over.everyTeamOn === undefined ? undefined : { on: async () => over.everyTeamOn === true, credits: strict.credits },
    phoneAccount: () => (over.noAccount ? null : { fetch: f.fetch, accountSid: SID, authToken: "token-1234567890abcdef" }),
    phoneStore,
  };
  const ask = (body: Record<string, unknown>, user = OWNER) => route(deps, { method: "POST", path: ["prospects", "phone-check"], body, user: { id: user } }, NOW);
  const setup = (workspaceId = WS) => route(deps, { method: "GET", path: ["prospects", "setup"], body: {}, query: { workspaceId }, user: { id: OWNER } }, NOW);
  return { ask, setup, f, wallet, strict, saved, deps };
}

describe("checking numbers in Find leads", () => {
  it("is for the owner and admins only, like finding leads", async () => {
    const t = setUp();
    expect(await t.ask({ workspaceId: WS, phones: [MOBILE] }, MEMBER)).toEqual({ status: 403, json: { error: ADMINS_ONLY_MESSAGE } });
    expect(t.f.calls).toHaveLength(0);
  });

  it("is for the named teams before credits are switched on, and every team after", async () => {
    const before = setUp({ everyTeamOn: false });
    expect((await before.ask({ workspaceId: OTHER_WS, phones: [MOBILE] })).status).toBe(403);
    expect(before.f.calls).toHaveLength(0);
    const after = setUp({ everyTeamOn: true });
    expect((await after.ask({ workspaceId: OTHER_WS, phones: [MOBILE] })).status).toBe(200);
    // A team let in because it pays, pays from the strict wallet.
    expect(after.strict.of("charge")).toEqual([expect.objectContaining({ action: "phone_check", units: 1, organizationId: OTHER_ORG })]);
  });

  it("says it is not set up while the phone account is missing, and the setup says so too", async () => {
    const t = setUp({ noAccount: true });
    expect(await t.ask({ workspaceId: WS, phones: [MOBILE] })).toEqual({ status: 503, json: { error: PHONE_NOT_SET_UP_MESSAGE } });
    const setup = (await t.setup()).json as ProspectSetup;
    expect(setup.phoneCheck).toBe(false);
    expect(setup.phoneProblem).toBe(PHONE_NOT_SET_UP_MESSAGE);
    const on = (await setUp().setup()).json as ProspectSetup;
    expect(on).toMatchObject({ ready: true, phoneCheck: true, phoneProblem: null });
  });

  it("tells the phone check from finding leads: it works without the lead search's key, for a named team", async () => {
    const t = setUp({ env: { [ORGS_SETTING]: ORG } });
    expect((await t.ask({ workspaceId: WS, phones: [MOBILE] })).status).toBe(200);
    expect(((await t.setup()).json as ProspectSetup).phoneCheck).toBe(true);
  });

  it("checks between 1 and 100 numbers", async () => {
    const t = setUp();
    expect(PHONE_CHECK_MAX).toBe(100);
    expect(await t.ask({ workspaceId: WS, phones: [] })).toEqual({ status: 400, json: { error: PHONE_COUNT_MESSAGE } });
    expect((await t.ask({ workspaceId: WS, phones: Array.from({ length: 101 }, (_, i) => `+4477009${String(i).padStart(5, "0")}`) })).status).toBe(400);
    expect((await t.ask({ workspaceId: WS, phones: [42] })).status).toBe(400);
  });

  it("charges 1 credit for each number it asks about, before the first is sent", async () => {
    const t = setUp();
    const out = await t.ask({ workspaceId: WS, phones: [MOBILE, LANDLINE, BAD, "07700 900123"] });
    expect(out.status).toBe(200);
    const results = (out.json as ProspectPhoneCheck).results;
    expect(results.map((r) => r.status)).toEqual(["valid", "valid", "invalid", "valid"]);
    expect(t.wallet.entries).toEqual([expect.objectContaining({ verb: "charge", action: "phone_check", units: 3, organizationId: ORG, workspaceId: WS, userId: OWNER })]);
  });

  it("reuses a check of the same number from the last 30 days, without paying for it again", async () => {
    let since = "";
    const t = setUp({ store: { recent: async (_o, _w, e164s, after) => { since = after; return e164s.includes(MOBILE) ? [checked(MOBILE)] : []; } } });
    const out = await t.ask({ workspaceId: WS, phones: [MOBILE, LANDLINE] });
    expect((out.json as ProspectPhoneCheck).results[0]).toMatchObject({ number: MOBILE, lineType: "mobile", checkedAt: "2026-12-01T09:00:00.000Z" });
    expect(t.f.calls).toHaveLength(1);
    expect(t.wallet.of("charge")).toEqual([expect.objectContaining({ units: 1 })]);
    expect(since).toBe(new Date(NOW.getTime() - 30 * 86_400_000).toISOString());
  });

  it("refuses with the out-of-credits sentence and asks the phone company nothing", async () => {
    const t = setUp({ empty: true });
    expect(await t.ask({ workspaceId: WS, phones: [MOBILE] })).toEqual({ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } });
    expect(t.f.calls).toHaveLength(0);
  });

  it("gives the credits back when the phone company refused the account, and says so in words for the people who run the site", async () => {
    const t = setUp({ twilio: () => ({ status: 401, json: { code: 20003 } }) });
    expect(await t.ask({ workspaceId: WS, phones: [MOBILE] })).toEqual({ status: 502, json: { error: PHONE_KEY_REFUSED_MESSAGE } });
    const [held] = t.wallet.of("charge");
    expect(t.wallet.of("refund")).toEqual([{ verb: "refund", ref: "ref" in held! ? held.ref : "" }]);
  });

  it("charges only the numbers that were answered when some could not be checked", async () => {
    const t = setUp({ twilio: (e164) => (e164 === LANDLINE ? { status: 503, json: {} } : twilioSays(e164)) });
    const out = await t.ask({ workspaceId: WS, phones: [MOBILE, LANDLINE] });
    expect(out.status).toBe(200);
    const [held] = t.wallet.of("charge");
    expect(held).toMatchObject({ units: 2 });
    expect(t.wallet.of("refund")).toEqual([{ verb: "refund", ref: "ref" in held! ? held.ref : "" }]);
    expect(t.wallet.of("settle")).toEqual([expect.objectContaining({ action: "phone_check", units: 1 })]);
  });

  it("gives everything back and says so when nothing could be checked", async () => {
    const t = setUp({ twilio: () => ({ status: 500, json: {} }) });
    expect(await t.ask({ workspaceId: WS, phones: [MOBILE] })).toEqual({ status: 502, json: { error: PHONE_UNREACHABLE_MESSAGE } });
    expect(t.wallet.of("refund")).toHaveLength(1);
    expect(t.wallet.of("settle")).toEqual([]);
  });

  it("asks nothing and charges nothing for a number that cannot be read", async () => {
    const t = setUp();
    const out = await t.ask({ workspaceId: WS, phones: ["06 12 34 56"] });
    expect(out.status).toBe(200);
    expect((out.json as ProspectPhoneCheck).results[0]).toMatchObject({ status: "unknown", checkedAt: null });
    expect(t.wallet.entries).toEqual([]);
    expect(t.f.calls).toHaveLength(0);
  });
});

describe("checking the number on a lead's page", () => {
  it("checks the lead's own number and keeps the result on the lead", async () => {
    const t = setUp();
    const out = await t.ask({ workspaceId: WS, contactId: LEAD });
    expect(out.status).toBe(200);
    const json = out.json as ProspectPhoneCheck;
    expect(json.results).toEqual([expect.objectContaining({ number: "07700 900123", e164: MOBILE, lineType: "mobile" })]);
    expect(json.saved).toBe(true);
    expect(t.saved).toEqual([{ contactId: LEAD, check: expect.objectContaining({ e164: MOBILE, status: "valid", carrier: "Vodafone UK" }) }]);
    expect(t.wallet.of("charge")).toEqual([expect.objectContaining({ action: "phone_check", units: 1 })]);
  });

  it("reuses the lead's own check from the last 30 days, for free", async () => {
    const t = setUp({ lead: { check: { status: "valid", lineType: "landline", carrier: "BT", checkedAt: "2026-11-20T09:00:00Z", e164: MOBILE } } });
    const out = await t.ask({ workspaceId: WS, contactId: LEAD });
    expect((out.json as ProspectPhoneCheck).results[0]).toMatchObject({ lineType: "landline", carrier: "BT" });
    expect(t.f.calls).toHaveLength(0);
    expect(t.wallet.entries).toEqual([]);
    expect(t.saved).toEqual([]);
  });

  it("checks again after 30 days, or when the number changed", async () => {
    const old = setUp({ lead: { check: { status: "valid", lineType: "landline", carrier: "BT", checkedAt: "2026-10-01T09:00:00Z", e164: MOBILE } } });
    await old.ask({ workspaceId: WS, contactId: LEAD });
    expect(old.f.calls).toHaveLength(1);
    const changed = setUp({ lead: { check: { status: "valid", lineType: "landline", carrier: "BT", checkedAt: "2026-12-06T09:00:00Z", e164: LANDLINE } } });
    await changed.ask({ workspaceId: WS, contactId: LEAD });
    expect(changed.f.calls).toHaveLength(1);
  });

  it("is only for a lead of the workspace asked about, with a number", async () => {
    const elsewhere = setUp({ lead: { workspaceId: OTHER_WS } });
    expect((await elsewhere.ask({ workspaceId: WS, contactId: LEAD })).status).toBe(404);
    const gone = setUp({ lead: null });
    expect((await gone.ask({ workspaceId: WS, contactId: LEAD })).status).toBe(404);
    const none = setUp({ lead: { phone: null } });
    expect((await none.ask({ workspaceId: WS, contactId: LEAD })).status).toBe(400);
    for (const t of [elsewhere, gone, none]) {
      expect(t.f.calls).toHaveLength(0);
      expect(t.wallet.entries).toEqual([]);
    }
  });

  it("still shows the result when it could not be kept (the database is older)", async () => {
    const t = setUp({ store: { save: async () => false } });
    const json = (await t.ask({ workspaceId: WS, contactId: LEAD })).json as ProspectPhoneCheck;
    expect(json.saved).toBe(false);
    expect(json.results[0]!.lineType).toBe("mobile");
  });
});

describe("the daily searches", () => {
  const dns: MxResolver = { mx: async (domain) => [{ exchange: `mx.${domain}`, priority: 10 }], a: async () => [] as never };
  const person = (id: string, phone: string) => ({
    id, first_name: "Tom", last_name: "Okafor", job_title: "Owner", work_email: `${id}@harbour.example`, mobile_phone: phone, job_company_name: "Harbour Dental",
  });
  const search = (over: Partial<AutoSearch> = {}): AutoSearch => ({
    id: "s1", organizationId: ORG, workspaceId: WS, name: "UK dentists", filters: { titles: ["Owner"] }, dailyLimit: 3, category: "Dentists", createdBy: OWNER, totalAdded: 0, ...over,
  });
  function run(over: { search?: Partial<AutoSearch>; empty?: boolean; twilio?: (e164: string) => Twilio } = {}) {
    const people = [person("p1", MOBILE), person("p2", BAD), person("p3", LANDLINE)];
    const calls: URL[] = [];
    const fetchFake = vi.fn(async (raw: string) => {
      const url = new URL(String(raw));
      calls.push(url);
      if (url.hostname.includes("twilio")) {
        const out = (over.twilio ?? twilioSays)(decodeURIComponent(url.pathname.split("/").pop() ?? ""));
        return new Response(JSON.stringify(out.json), { status: out.status, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({ total: 3, data: people }), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const wallet = fakeCredits();
    const leads: NewLead[] = [];
    const finished: Array<{ note: string }> = [];
    const store: AutoStore = {
      dueSearches: async () => [search(over.search)],
      knownLeads: async () => ({ apolloIds: new Set(), emails: new Set() }),
      addedSince: async () => 0,
      companyIds: async () => new Map(),
      insertLead: async (lead) => { leads.push(lead); },
      finishRun: async (_id, r) => { finished.push(r); },
    };
    if (over.empty) {
      const real = wallet.credits.charge;
      wallet.credits.charge = async (c) => { if (c.action === "phone_check") throw new (await import("../../../api/_signroom/errors")).AppError(OUT_OF_CREDITS_MESSAGE, 402); return real(c); };
    }
    const go = () => runAutoSearches({
      store, config: () => readProspectConfig({ [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: ORG }), fetch: fetchFake, now: () => NOW, dns, credits: wallet.credits,
      phoneAccount: () => ({ fetch: fetchFake, accountSid: SID, authToken: "token-1234567890abcdef" }),
    });
    return { go, calls, wallet, leads, finished };
  }
  const twilioCalls = (calls: URL[]) => calls.filter((u) => u.hostname.includes("twilio")).length;

  it("check no phones unless the search says so", async () => {
    const r = run();
    await r.go();
    expect(twilioCalls(r.calls)).toBe(0);
    expect(r.leads.map((l) => l.phone)).toEqual([MOBILE, BAD, LANDLINE]);
    expect(r.wallet.entries.some((e) => "action" in e && e.action === "phone_check")).toBe(false);
  });

  it("check the phones when the search says so: an invalid number is not kept, the person still is", async () => {
    const r = run({ search: { checkPhones: true } });
    expect(await r.go()).toEqual({ ran: 1, added: 3 });
    expect(twilioCalls(r.calls)).toBe(3);
    expect(r.leads.map((l) => l.phone)).toEqual([MOBILE, null, LANDLINE]);
    expect(r.leads[0]!.phoneCheck).toMatchObject({ e164: MOBILE, status: "valid", lineType: "mobile" });
    expect(r.leads[1]!.phoneCheck ?? null).toBeNull();
    expect(r.leads[1]!.customFields["Phone type"]).toBeUndefined();
    expect(r.wallet.of("charge").filter((e) => "action" in e && e.action === "phone_check")).toEqual([expect.objectContaining({ units: 3, organizationId: ORG })]);
    expect(r.finished[0]!.note).toMatch(/1 phone number was not real/);
  });

  it("still add the people, unchecked, when the team cannot pay for the phone check", async () => {
    const r = run({ search: { checkPhones: true }, empty: true });
    expect(await r.go()).toEqual({ ran: 1, added: 3 });
    expect(twilioCalls(r.calls)).toBe(0);
    expect(r.leads.map((l) => l.phone)).toEqual([MOBILE, BAD, LANDLINE]);
    expect(r.finished[0]!.note).toMatch(/Phone numbers were not checked: your team is out of credits/);
  });

  it("give the phone check back when the phone company refused, and add the people unchecked", async () => {
    const r = run({ search: { checkPhones: true }, twilio: () => ({ status: 401, json: {} }) });
    expect(await r.go()).toEqual({ ran: 1, added: 3 });
    const held = r.wallet.of("charge").find((e) => "action" in e && e.action === "phone_check");
    expect(r.wallet.of("refund")).toContainEqual({ verb: "refund", ref: held && "ref" in held ? held.ref : "x" });
    expect(r.leads.map((l) => l.phone)).toEqual([MOBILE, BAD, LANDLINE]);
    expect(r.finished[0]!.note).not.toMatch(/twilio/i);
  });
});
