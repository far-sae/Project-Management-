// @vitest-environment node
// Finding leads through People Data Labs, with every email checked: the
// settings, who may, the routes, and the daily search that runs by itself.
// Nothing here touches the network: domain lookups are pretend ones too.
import { describe, expect, it, vi } from "vitest";
import { fakeCredits } from "../credits/fakeCredits";
import { AUTO_EVERY_HOURS, ORG_DAILY_MAX, runAutoSearches, type AutoSearch, type AutoStore, type NewLead } from "../../../api/_prospect/auto";
import { OLD_ORGS_SETTING, ORGS_SETTING, PDL_KEY_SETTING, VERIFY_KEY_SETTING, readProspectConfig } from "../../../api/_prospect/config";
import type { MxResolver } from "../../../api/_prospect/ownCheck";
import {
  ADMINS_ONLY_MESSAGE, NOT_SET_UP_MESSAGE, PHONE_NOT_SET_UP_MESSAGE, PDL_CREDITS_MESSAGE, PDL_KEY_REFUSED_MESSAGE, VERIFY_CREDITS_MESSAGE, VERIFY_KEY_REFUSED_MESSAGE,
  orgNotAllowedMessage, route, type ProspectDeps,
} from "../../../api/_prospect/router";
import { EMAIL_CHECK_FIELD, EMAIL_CHECKED_FIELD, FOUND_FIELD, PDL_ID_FIELD, PDL_SOURCE } from "../../../api/_prospect/shared/lead";
import type { ProspectSearch, ProspectVerify } from "../../../api/_prospect/shared/types";

const ORG = "0b000000-0000-4000-8000-000000000001";
const OTHER_ORG = "0b000000-0000-4000-8000-000000000002";
const WS = "0a000000-0000-4000-8000-000000000001";
const OTHER_WS = "0a000000-0000-4000-8000-000000000002";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const ADMIN = "0c000000-0000-4000-8000-000000000002";
const MEMBER = "0c000000-0000-4000-8000-000000000003";
const NOW = new Date("2026-11-29T09:00:00Z");

const record = (id: string, over: Record<string, unknown> = {}) => ({
  id, first_name: "Priya", last_name: "Nair", job_title: "Practice Manager", work_email: `${id}@harbour.example`,
  linkedin_url: `linkedin.com/in/${id}`, mobile_phone: "+447700900123", location_locality: "Leeds", location_region: "England", location_country: "United Kingdom",
  job_company_name: "Harbour Dental", job_company_website: "harbour.example", job_company_industry: "Hospital & Health Care", job_company_size: "11-50",
  ...over,
});

/** Every domain takes mail except nomail.example. */
const dns: MxResolver = {
  mx: async (domain) => {
    if (domain === "nomail.example") throw Object.assign(new Error("x"), { code: "ENODATA" });
    return [{ exchange: `mx.${domain}`, priority: 10 }];
  },
  a: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); },
};

type Answer = { status: number; json: unknown; headers?: Record<string, string> };
const FULL_ENV = { [PDL_KEY_SETTING]: "pdl-key", [VERIFY_KEY_SETTING]: "mv-key", [ORGS_SETTING]: ORG };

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
  const env = over.env ?? FULL_ENV;
  const roles: Record<string, string> = { [OWNER]: "owner", [ADMIN]: "admin", [MEMBER]: "member" };
  const deps: ProspectDeps = {
    store: {
      workspaceOrg: async (id) => (id === WS ? ORG : id === OTHER_WS ? OTHER_ORG : null),
      orgRole: async (_o, user) => roles[user] ?? null,
    },
    config: () => readProspectConfig(env),
    fetch: fetchFake as unknown as typeof fetch,
    dns,
  };
  const ask = (method: string, path: string, body: Record<string, unknown> = {}, user = OWNER, query: Record<string, string> = {}) =>
    route(deps, { method, path: ["prospects", ...path.split("/")], body, query, user: { id: user } }, NOW);
  return { ask, calls, deps };
}

describe("the settings", () => {
  it("need the People Data Labs key, and take either name for the organisations", () => {
    expect(readProspectConfig({ [PDL_KEY_SETTING]: "p", [ORGS_SETTING]: ` ${ORG.toUpperCase()} , ${OTHER_ORG}`, [VERIFY_KEY_SETTING]: " m " }))
      .toEqual({ key: "p", allowedOrgs: [ORG, OTHER_ORG], verifyKey: "m" });
    expect(readProspectConfig({ [PDL_KEY_SETTING]: "p", [OLD_ORGS_SETTING]: ORG })).toEqual({ key: "p", allowedOrgs: [ORG], verifyKey: null });
    expect(readProspectConfig({ APOLLO_API_KEY: "a", [ORGS_SETTING]: ORG })).toBeNull();
    expect(readProspectConfig({ [PDL_KEY_SETTING]: "  " })).toBeNull();
  });
});

describe("who may find leads", () => {
  it("is the owner and admins only", async () => {
    const t = setUp();
    expect(await t.ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] } }, MEMBER)).toEqual({ status: 403, json: { error: ADMINS_ONLY_MESSAGE } });
    expect((await t.ask("GET", "setup", {}, ADMIN, { workspaceId: WS })).status).toBe(200);
    expect(t.calls).toHaveLength(0);
  });

  it("is nobody until the organisation is named: the credits are one account's", async () => {
    const t = setUp({ env: { [PDL_KEY_SETTING]: "p" } });
    expect((await t.ask("GET", "setup", {}, OWNER, { workspaceId: WS })).json).toEqual({ configured: true, ready: false, problem: orgNotAllowedMessage(ORG), phoneCheck: false, phoneProblem: PHONE_NOT_SET_UP_MESSAGE });
    expect(await t.ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] } })).toEqual({ status: 403, json: { error: orgNotAllowedMessage(ORG) } });
    expect(t.calls).toHaveLength(0);
  });

  it("is every team once credits are switched on: each team pays with its own, from the wallet that never guesses", async () => {
    const t = setUp({ env: { [PDL_KEY_SETTING]: "p" } });
    const usual = fakeCredits();
    const strict = fakeCredits();
    t.deps.credits = usual.credits;
    t.deps.everyTeam = { on: async () => true, credits: strict.credits };
    expect((await t.ask("GET", "setup", {}, OWNER, { workspaceId: WS })).json).toMatchObject({ configured: true, ready: true, problem: null });
    expect((await t.ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] }, perPage: 10 })).status).toBe(200);
    expect(t.calls.length).toBeGreaterThan(0);
    // The whole page was taken before the provider was asked; two people came back, so the rest was given back.
    expect(strict.entries[0]).toMatchObject({ verb: "charge", action: "lead_found", units: 10, organizationId: ORG });
    expect(usual.entries).toEqual([]);
  });

  it("stays closed to a team that is not named while credits are off, or while that cannot be told: search, AI help and the email check", async () => {
    for (const on of [async () => false, async () => { throw new Error("database down"); }, async () => "yes" as unknown as boolean]) {
      const t = setUp({ env: { [PDL_KEY_SETTING]: "p", [VERIFY_KEY_SETTING]: "m" } });
      const strict = fakeCredits();
      t.deps.everyTeam = { on, credits: strict.credits };
      t.deps.ai = { claude: null, spend: async () => undefined };
      expect((await t.ask("GET", "setup", {}, OWNER, { workspaceId: WS })).json).toMatchObject({ configured: true, ready: false });
      expect((await t.ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] } })).status).toBe(403);
      expect((await t.ask("POST", "assist", { workspaceId: WS, text: "dentists in London" })).status).toBe(403);
      expect((await t.ask("POST", "verify", { workspaceId: WS, emails: ["a@harbour.example"] })).status).toBe(403);
      expect(t.calls).toHaveLength(0);
      expect(strict.entries).toEqual([]);
    }
  });

  it("gives a team that is let in because it pays nothing it could not pay for: the provider is not asked", async () => {
    const t = setUp({ env: { [PDL_KEY_SETTING]: "p", [VERIFY_KEY_SETTING]: "m" } });
    t.deps.everyTeam = { on: async () => true, credits: fakeCredits({ empty: true }).credits };
    expect((await t.ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] } })).status).toBe(402);
    expect((await t.ask("POST", "verify", { workspaceId: WS, emails: ["a@harbour.example"] })).status).toBe(402);
    expect(t.calls).toHaveLength(0);
  });

  it("does not ask whether credits are on for a team that is named, and charges its usual wallet", async () => {
    const t = setUp();
    const on = vi.fn(async () => true);
    const usual = fakeCredits();
    const strict = fakeCredits();
    t.deps.credits = usual.credits;
    t.deps.everyTeam = { on, credits: strict.credits };
    expect((await t.ask("GET", "setup", {}, OWNER, { workspaceId: WS })).json).toMatchObject({ ready: true });
    expect((await t.ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] } })).status).toBe(200);
    expect(on).not.toHaveBeenCalled();
    expect(strict.entries).toEqual([]);
    expect(usual.entries.length).toBeGreaterThan(0);
  });

  it("says what is missing when there is no key", async () => {
    const t = setUp({ env: {} });
    expect((await t.ask("GET", "setup", {}, OWNER, { workspaceId: WS })).json).toEqual({ configured: false, ready: false, problem: NOT_SET_UP_MESSAGE, phoneCheck: false, phoneProblem: PHONE_NOT_SET_UP_MESSAGE });
    expect(NOT_SET_UP_MESSAGE).toContain("PDL_API_KEY");
  });

  it("is the same rule for another organisation's workspace", async () => {
    const t = setUp();
    expect((await t.ask("POST", "search", { workspaceId: OTHER_WS, filters: { titles: ["CEO"] } })).status).toBe(403);
  });
});

describe("the routes", () => {
  it("say the source, that emails are checked, and whether MillionVerifier checks too", async () => {
    expect((await setUp().ask("GET", "setup", {}, OWNER, { workspaceId: WS })).json).toEqual({ configured: true, ready: true, problem: null, source: "pdl", verify: true, deepVerify: true, phoneCheck: false, phoneProblem: PHONE_NOT_SET_UP_MESSAGE });
    const noDeep = setUp({ env: { [PDL_KEY_SETTING]: "p", [ORGS_SETTING]: ORG } });
    expect((await noDeep.ask("GET", "setup", {}, OWNER, { workspaceId: WS })).json).toMatchObject({ verify: true, deepVerify: false });
  });

  it("search with the size asked for and give back the people with their details, what it cost, and the token for more", async () => {
    const t = setUp();
    const out = await t.ask("POST", "search", { workspaceId: WS, filters: { titles: ["Practice Manager"] }, perPage: 10, excludeEmails: ["old@harbour.example"] });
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

  it("need something to search by", async () => {
    expect((await setUp().ask("POST", "search", { workspaceId: WS, filters: { notTitles: ["Intern"] } })).status).toBe(400);
  });

  it("say in our own words when the key is refused or the credits are used up", async () => {
    expect((await setUp({ pdl: () => ({ status: 401, json: {} }) }).ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] } })).json).toEqual({ error: PDL_KEY_REFUSED_MESSAGE });
    expect(await setUp({ pdl: () => ({ status: 402, json: {} }) }).ask("POST", "search", { workspaceId: WS, filters: { titles: ["CEO"] } })).toEqual({ status: 402, json: { error: PDL_CREDITS_MESSAGE } });
  });

  it("check emails with our own check, then MillionVerifier, for the owner and admins only", async () => {
    const t = setUp();
    const out = await t.ask("POST", "verify", { workspaceId: WS, emails: ["p1@harbour.example", "p2@harbour.example", "x@nomail.example"] });
    expect((out.json as ProspectVerify).results.map((r) => [r.email, r.status])).toEqual([
      ["p1@harbour.example", "valid"], ["p2@harbour.example", "invalid"], ["x@nomail.example", "invalid"],
    ]);
    // MillionVerifier was asked only about the two our own check passed.
    expect(t.calls).toHaveLength(2);
    expect((await t.ask("POST", "verify", { workspaceId: WS, emails: ["a@b.example"] }, MEMBER)).status).toBe(403);
    expect((await t.ask("POST", "verify", { workspaceId: WS, emails: Array.from({ length: 101 }, (_, i) => `a${i}@b.example`) })).status).toBe(400);
  });

  it("check emails with our own check alone when MillionVerifier is not set up", async () => {
    const t = setUp({ env: { [PDL_KEY_SETTING]: "p", [ORGS_SETTING]: ORG } });
    const out = await t.ask("POST", "verify", { workspaceId: WS, emails: ["a@harbour.example", "b@nomail.example", "c@mailinator.com"] });
    expect((out.json as ProspectVerify).results.map((r) => r.status)).toEqual(["domain_ok", "invalid", "disposable"]);
    expect(t.calls).toHaveLength(0);
  });

  it("say why MillionVerifier could not check", async () => {
    expect((await setUp({ mv: () => ({ status: 200, json: { error: "Invalid api key" } }) }).ask("POST", "verify", { workspaceId: WS, emails: ["a@b.example"] })).json).toEqual({ error: VERIFY_KEY_REFUSED_MESSAGE });
    expect((await setUp({ mv: () => ({ status: 200, json: { error: "Insufficient credits" } }) }).ask("POST", "verify", { workspaceId: WS, emails: ["a@b.example"] })).json).toEqual({ error: VERIFY_CREDITS_MESSAGE });
  });

  it("have no Apollo routes left", async () => {
    const t = setUp();
    expect((await t.ask("POST", "reveal", { workspaceId: WS, ids: ["p1"] })).status).toBe(404);
    expect((await t.ask("POST", "phones", { workspaceId: WS, requestIds: ["1"] })).status).toBe(404);
  });
});

describe("the daily search", () => {
  const search = (over: Partial<AutoSearch> = {}): AutoSearch => ({
    id: "s1", organizationId: ORG, workspaceId: WS, name: "UK dentists", filters: { titles: ["Practice Manager"], verifiedOnly: true },
    dailyLimit: 5, category: "Dentists", createdBy: OWNER, totalAdded: 0, ...over,
  });
  function run(over: { env?: Record<string, string | undefined>; searches?: AutoSearch[]; addedToday?: number; everyTeam?: ProspectDeps["everyTeam"] } = {}) {
    const t = setUp(over.env ? { env: over.env } : {});
    const leads: NewLead[] = [];
    const finished: Array<{ note: string; added: number }> = [];
    const asked: { before?: string; limit?: number } = {};
    const store: AutoStore = {
      dueSearches: async (before, limit) => { asked.before = before; asked.limit = limit; return (over.searches ?? [search()]).slice(0, limit); },
      knownLeads: async () => ({ apolloIds: new Set(), emails: new Set(["old@harbour.example"]) }),
      addedSince: async () => over.addedToday ?? 0,
      companyIds: async (_o, _w, companies) => new Map(companies.map((c) => [c.name.toLowerCase(), "company-1"])),
      insertLead: async (lead) => { leads.push(lead); },
      finishRun: async (_id, r) => { finished.push(r); },
    };
    return { t, leads, finished, asked, go: () => runAutoSearches({ store, config: t.deps.config, fetch: t.deps.fetch, now: () => NOW, dns, everyTeam: over.everyTeam }) };
  }

  it("runs the searches that are switched on and have not run for most of a day, one at a time", async () => {
    const r = run();
    await r.go();
    expect(AUTO_EVERY_HOURS).toBe(20);
    expect(r.asked).toEqual({ before: "2026-11-28T13:00:00.000Z", limit: 1 });
  });

  it("leaves out people who are leads already, checks each email, and adds only the real ones", async () => {
    const r = run();
    expect(await r.go()).toEqual({ ran: 1, added: 1 });
    const pdlCall = r.t.calls.find((c) => c.hostname.includes("peopledatalabs"))!;
    expect(pdlCall.searchParams.get("size")).toBe("5");
    expect(pdlCall.searchParams.get("query")).toContain("old@harbour.example");
    expect(r.leads[0]).toMatchObject({
      email: "p1@harbour.example", source: PDL_SOURCE, category: "Dentists", phone: "+447700900123",
      customFields: { [PDL_ID_FIELD]: "p1", [EMAIL_CHECK_FIELD]: "valid", [EMAIL_CHECKED_FIELD]: "2026-11-29" },
    });
    expect(r.finished[0]!.note).toBe("Added 1 new prospect. 2 people were found. 1 email failed the check and was left out.");
    // What a lead says of where it came from: "Lead search". The real source is kept on the
    // "Found" line only, so that the first email to that person can say where their details came from.
    expect(PDL_SOURCE).toBe("Lead search");
    expect(r.leads[0]!.source).toBe("Lead search");
    expect(r.leads[0]!.customFields[FOUND_FIELD]).toBe("People Data Labs, 2026-11-29");
  });

  it("checks with our own check alone when MillionVerifier is not set up", async () => {
    const r = run({ env: { [PDL_KEY_SETTING]: "p", [ORGS_SETTING]: ORG } });
    await r.go();
    expect(r.leads).toHaveLength(2);
    expect(r.leads[0]!.customFields[EMAIL_CHECK_FIELD]).toBe("domain_ok");
  });

  it("adds nobody for an organisation that is not named, or past the day's limit", async () => {
    const other = run({ searches: [search({ organizationId: OTHER_ORG })] });
    expect(await other.go()).toEqual({ ran: 1, added: 0 });
    expect(other.t.calls).toHaveLength(0);
    const full = run({ addedToday: ORG_DAILY_MAX });
    await full.go();
    expect(full.leads).toHaveLength(0);
    expect(full.finished[0]!.note).toContain("limit");
  });

  it("runs for a team that is not named once credits are switched on, paid from the wallet that never guesses", async () => {
    const strict = fakeCredits();
    const other = run({ searches: [search({ organizationId: OTHER_ORG })], everyTeam: { on: async () => true, credits: strict.credits } });
    expect(await other.go()).toEqual({ ran: 1, added: 1 });
    // The day's number of people is taken before the provider is asked.
    expect(strict.entries[0]).toMatchObject({ verb: "charge", action: "lead_found", units: 5, organizationId: OTHER_ORG });
    const closed = run({ searches: [search({ organizationId: OTHER_ORG })], everyTeam: { on: async () => { throw new Error("database down"); }, credits: fakeCredits().credits } });
    expect(await closed.go()).toEqual({ ran: 1, added: 0 });
    expect(closed.t.calls).toHaveLength(0);
    const broke = run({ searches: [search({ organizationId: OTHER_ORG })], everyTeam: { on: async () => true, credits: fakeCredits({ empty: true }).credits } });
    expect(await broke.go()).toEqual({ ran: 1, added: 0 });
    expect(broke.t.calls).toHaveLength(0);
  });

  it("does nothing while the key is not set", async () => {
    const r = run({ env: {} });
    expect(await r.go()).toEqual({ ran: 0, added: 0 });
  });
});
