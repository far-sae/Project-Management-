// @vitest-environment node
// Finding leads through People Data Labs, and checking emails with
// MillionVerifier: the settings, the routes, and the daily search that runs by
// itself. Nothing here touches the network.
import { describe, expect, it, vi } from "vitest";
import { runAutoSearches, type AutoSearch, type AutoStore, type NewLead } from "../../../api/_prospect/auto";
import { KEY_SETTING, OLD_ORGS_SETTING, ORGS_SETTING, PDL_KEY_SETTING, VERIFY_KEY_SETTING, readProspectConfig } from "../../../api/_prospect/config";
import {
  PDL_CREDITS_MESSAGE, PDL_KEY_REFUSED_MESSAGE, VERIFY_CREDITS_MESSAGE, VERIFY_KEY_REFUSED_MESSAGE, VERIFY_NOT_SET_UP_MESSAGE, route, type ProspectDeps,
} from "../../../api/_prospect/router";
import { EMAIL_CHECK_FIELD, EMAIL_CHECKED_FIELD, PDL_ID_FIELD, PDL_SOURCE } from "../../../api/_prospect/shared/lead";
import type { ProspectSearch, ProspectVerify } from "../../../api/_prospect/shared/types";

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const MEMBER = "0c000000-0000-4000-8000-000000000003";
const NOW = new Date("2026-11-29T09:00:00Z");

const record = (id: string, over: Record<string, unknown> = {}) => ({
  id, first_name: "Priya", last_name: "Nair", job_title: "Practice Manager", work_email: `${id}@harbour.example`,
  linkedin_url: `linkedin.com/in/${id}`, mobile_phone: "+447700900123", location_locality: "Leeds", location_region: "England", location_country: "United Kingdom",
  job_company_name: "Harbour Dental", job_company_website: "harbour.example", job_company_industry: "Hospital & Health Care", job_company_size: "11-50",
  ...over,
});

type Answer = { status: number; json: unknown; headers?: Record<string, string> };
function setUp(over: { env?: Record<string, string | undefined>; pdl?: (url: URL) => Answer; mv?: (email: string) => Answer } = {}) {
  const calls: URL[] = [];
  const fetchFake = vi.fn(async (raw: string) => {
    const url = new URL(String(raw));
    calls.push(url);
    const out = url.hostname.includes("peopledatalabs")
      ? (over.pdl ?? (() => ({ status: 200, json: { total: 2, data: [record("p1"), record("p2")], scroll_token: "t1" }, headers: { "x-call-credits-spent": "2" } })))(url)
      : (over.mv ?? ((email: string) => ({ status: 200, json: { result: email.startsWith("p2") ? "invalid" : "ok", error: "" } })))(url.searchParams.get("email") ?? "");
    return new Response(JSON.stringify(out.json), { status: out.status, headers: { "content-type": "application/json", ...(out.headers ?? {}) } });
  });
  const env = over.env ?? { [PDL_KEY_SETTING]: "pdl-key", [VERIFY_KEY_SETTING]: "mv-key", [ORGS_SETTING]: ORG };
  const deps: ProspectDeps = {
    store: { workspaceOrg: async (id) => (id === WS ? ORG : null), orgRole: async (_o, user) => (user === OWNER ? "owner" : user === MEMBER ? "member" : null) },
    config: () => readProspectConfig(env),
    fetch: fetchFake as unknown as typeof fetch,
  };
  const ask = (method: string, path: string, body: Record<string, unknown> = {}, user = OWNER, query: Record<string, string> = {}) =>
    route(deps, { method, path: ["prospects", ...path.split("/")], body, query, user: { id: user } }, NOW);
  return { ask, calls, deps, fetchFake };
}

describe("the settings", () => {
  it("use People Data Labs when its key is set, else Apollo, and take either name for the organisations", () => {
    expect(readProspectConfig({ [PDL_KEY_SETTING]: "p", [KEY_SETTING]: "a", [ORGS_SETTING]: ORG, [VERIFY_KEY_SETTING]: " m " }))
      .toEqual({ key: "p", allowedOrgs: [ORG], source: "pdl", verifyKey: "m" });
    expect(readProspectConfig({ [KEY_SETTING]: "a", [OLD_ORGS_SETTING]: ORG })).toEqual({ key: "a", allowedOrgs: [ORG], source: "apollo", verifyKey: null });
    expect(readProspectConfig({ [VERIFY_KEY_SETTING]: "m" })).toBeNull();
  });
});

describe("the routes, with People Data Labs", () => {
  it("say which source is on and whether emails can be checked", async () => {
    const t = setUp();
    expect((await t.ask("GET", "setup", {}, OWNER, { workspaceId: WS })).json).toEqual({ configured: true, ready: true, problem: null, source: "pdl", verify: true });
  });

  it("search with the size asked for and give back the people with their details, what it cost, and the token for more", async () => {
    const t = setUp();
    const out = await t.ask("POST", "search", { workspaceId: WS, filters: { titles: ["Practice Manager"] }, perPage: 10, excludeEmails: ["old@harbour.example"] });
    expect(out.status).toBe(200);
    const json = out.json as ProspectSearch;
    expect(json).toMatchObject({ source: "pdl", total: 2, perPage: 10, credits: 2, nextToken: "t1", people: [] });
    expect(json.found?.map((p) => p.email)).toEqual(["p1@harbour.example", "p2@harbour.example"]);
    expect(t.calls[0]!.searchParams.get("size")).toBe("10");
    expect(t.calls[0]!.searchParams.get("query")).toContain("old@harbour.example");
  });

  it("go on from a token, and never ask for more than 100 at once", async () => {
    const t = setUp();
    await t.ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] }, perPage: 5000, nextToken: "t1" });
    expect(t.calls[0]!.searchParams.get("size")).toBe("25");
    expect(t.calls[0]!.searchParams.get("scroll_token")).toBe("t1");
  });

  it("say in our own words when the key is refused or the credits are used up", async () => {
    expect((await setUp({ pdl: () => ({ status: 401, json: {} }) }).ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] } })).json).toEqual({ error: PDL_KEY_REFUSED_MESSAGE });
    expect((await setUp({ pdl: () => ({ status: 402, json: {} }) }).ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] } }))).toEqual({ status: 402, json: { error: PDL_CREDITS_MESSAGE } });
  });

  it("check emails for the owner and admins only", async () => {
    const t = setUp();
    const out = await t.ask("POST", "verify", { workspaceId: WS, emails: ["p1@harbour.example", "p2@harbour.example"] });
    expect((out.json as ProspectVerify).results).toEqual([
      { email: "p1@harbour.example", status: "valid", role: false, free: false },
      { email: "p2@harbour.example", status: "invalid", role: false, free: false },
    ]);
    expect((await t.ask("POST", "verify", { workspaceId: WS, emails: ["a@b.example"] }, MEMBER)).status).toBe(403);
    expect((await t.ask("POST", "verify", { workspaceId: WS, emails: Array.from({ length: 101 }, (_, i) => `a${i}@b.example`) })).status).toBe(400);
  });

  it("say when emails cannot be checked, and why", async () => {
    expect((await setUp({ env: { [PDL_KEY_SETTING]: "p", [ORGS_SETTING]: ORG } }).ask("POST", "verify", { workspaceId: WS, emails: ["a@b.example"] }))).toEqual({ status: 503, json: { error: VERIFY_NOT_SET_UP_MESSAGE } });
    expect((await setUp({ mv: () => ({ status: 200, json: { error: "Invalid api key" } }) }).ask("POST", "verify", { workspaceId: WS, emails: ["a@b.example"] })).json).toEqual({ error: VERIFY_KEY_REFUSED_MESSAGE });
    expect((await setUp({ mv: () => ({ status: 200, json: { error: "Insufficient credits" } }) }).ask("POST", "verify", { workspaceId: WS, emails: ["a@b.example"] })).json).toEqual({ error: VERIFY_CREDITS_MESSAGE });
  });

  it("do not buy details from Apollo while People Data Labs is the source", async () => {
    const t = setUp();
    expect((await t.ask("POST", "reveal", { workspaceId: WS, ids: ["p1"] })).status).toBe(400);
    expect(t.calls).toHaveLength(0);
  });
});

describe("the daily search, with People Data Labs", () => {
  const search = (over: Partial<AutoSearch> = {}): AutoSearch => ({
    id: "s1", organizationId: ORG, workspaceId: WS, name: "UK dentists", filters: { titles: ["Practice Manager"], verifiedOnly: true },
    dailyLimit: 5, category: "Dentists", createdBy: OWNER, totalAdded: 0, ...over,
  });
  function run(env?: Record<string, string | undefined>) {
    const t = setUp(env ? { env } : {});
    const leads: NewLead[] = [];
    const finished: Array<{ note: string; added: number }> = [];
    const store: AutoStore = {
      dueSearches: async () => [search()],
      knownLeads: async () => ({ apolloIds: new Set(), emails: new Set(["old@harbour.example"]) }),
      addedSince: async () => 0,
      companyIds: async (_o, _w, companies) => new Map(companies.map((c) => [c.name.toLowerCase(), "company-1"])),
      insertLead: async (lead) => { leads.push(lead); },
      finishRun: async (_id, r) => { finished.push(r); },
    };
    return { t, leads, finished, go: () => runAutoSearches({ store, config: t.deps.config, fetch: t.deps.fetch, now: () => NOW }) };
  }

  it("leaves out people who are leads already, checks each email, and adds only the real ones", async () => {
    const r = run();
    expect(await r.go()).toEqual({ ran: 1, added: 1 });
    const pdlCall = r.t.calls.find((c) => c.hostname.includes("peopledatalabs"))!;
    expect(pdlCall.searchParams.get("size")).toBe("5");
    expect(pdlCall.searchParams.get("query")).toContain("old@harbour.example");
    expect(r.leads).toHaveLength(1);
    expect(r.leads[0]).toMatchObject({
      email: "p1@harbour.example", source: PDL_SOURCE, category: "Dentists", phone: "+447700900123",
      customFields: { [PDL_ID_FIELD]: "p1", [EMAIL_CHECK_FIELD]: "valid", [EMAIL_CHECKED_FIELD]: "2026-11-29" },
    });
    expect(r.finished[0]!.note).toBe("Added 1 new lead, using 2 People Data Labs credits. 1 email failed the check and was left out.");
  });

  it("adds people unchecked, and says so, when email checking is not set up", async () => {
    const r = run({ [PDL_KEY_SETTING]: "p", [ORGS_SETTING]: ORG });
    await r.go();
    expect(r.leads).toHaveLength(2);
    expect(r.leads[0]!.customFields[EMAIL_CHECK_FIELD]).toBe("not checked");
    expect(r.finished[0]!.note).toContain("Emails were not checked");
  });
});
