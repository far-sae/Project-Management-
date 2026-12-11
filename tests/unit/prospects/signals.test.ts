// @vitest-environment node
// Buying signals: what People Data Labs is asked, what a run finds and writes,
// what it charges, and who may switch it on. Nothing here touches the network.
import { describe, expect, it, vi } from "vitest";
import { OUT_OF_CREDITS_MESSAGE } from "../../../api/_credits/shared/actions";
import { ORGS_SETTING, PDL_KEY_SETTING, readProspectConfig } from "../../../api/_prospect/config";
import { crmOpen, mayErase, mayRunSignals } from "../../../api/_prospect/crmAccess";
import { SIGNAL_DEFAULTS, cleanTitles, readSignalSettings, type SignalSettings, type SignalSetup } from "../../../api/_prospect/shared/signals";
import { CHANGELOG_URL, JOB_POSTING_URL, domainOf, pdlJobChanges, pdlJobPostings, pdlPeopleNow, pdlVersions } from "../../../api/_prospect/signalPdl";
import { route, SIGNALS_CHANGE_MESSAGE, SIGNALS_NOT_READY_MESSAGE, SIGNALS_NOT_SET_UP_MESSAGE, type SignalRouteDeps } from "../../../api/_prospect/signalRouter";
import type { SettingsRow } from "../../../api/_prospect/signalStore";
import { jobChangeOf, runSignalWatch, type NewSignal, type WatchCompany, type WatchLead, type WatchPatch, type WatchSettings, type WatchStore } from "../../../api/_prospect/signalWatch";
import { voiceHandler, type VoiceHandlerDeps } from "../../../api/voice";
import { fakeCredits } from "../credits/fakeCredits";

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-11T09:00:00Z");
const ENV = { [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: ORG };

const ELENA: WatchLead = { id: "lead-elena", pdlId: "pdl-elena", name: "Elena Rossi", email: "elena@harbourdental.example", jobTitle: "Sales Manager", companyId: "co-harbour", companyName: "Harbour Dental", ownerId: OWNER };
const TOM: WatchLead = { id: "lead-tom", pdlId: "pdl-tom", name: "Tom Okafor", email: "tom@kestrelgym.example", jobTitle: "Owner", companyId: "co-kestrel", companyName: "Kestrel Gym", ownerId: null };
const KESTREL: WatchCompany = { id: "co-kestrel", name: "Kestrel Gym", domain: "https://www.kestrelgym.example/about", ownerId: OWNER };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** People Data Labs, as far as signals ask it. Every request is written down. */
function pdl(over: { versions?: string[]; changed?: Array<{ id: string; fields: string[] }>; people?: unknown[]; postings?: unknown[]; postingStatus?: number; peopleStatus?: number } = {}) {
  const asked: Array<{ url: URL; method: string; body: Record<string, unknown> | null; key: string | null }> = [];
  const fetchFake = vi.fn(async (raw: string, init?: RequestInit) => {
    const url = new URL(String(raw));
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    asked.push({ url, method: String(init?.method), body, key: (init?.headers as Record<string, string>)?.["X-Api-Key"] ?? null });
    if (url.href.startsWith(CHANGELOG_URL)) {
      if (body?.origin_version === "0.0") return json({ status: 400, error: { type: "invalid_request_error", message: "invalid version", valid_versions: over.versions ?? ["36.2", "36.1", "36.0", "35.2", "35.0"] } }, 400);
      return json({ status: 200, data: { updated: (over.changed ?? []).map((c) => ({ id: c.id, additional_metadata: { fields_updated: c.fields } })), scroll_token: null } });
    }
    if (url.href.startsWith(JOB_POSTING_URL)) return over.postingStatus ? json({ error: { type: "authentication_error" } }, over.postingStatus) : json({ status: 200, data: over.postings ?? [], total: (over.postings ?? []).length });
    return over.peopleStatus ? json({}, over.peopleStatus) : json({ status: 200, data: over.people ?? [], total: (over.people ?? []).length });
  });
  const to = (start: string) => asked.filter((a) => a.url.href.startsWith(start));
  return { fetch: fetchFake as unknown as typeof fetch, asked, to };
}

const settings = (over: Partial<WatchSettings> = {}): WatchSettings => ({
  ...SIGNAL_DEFAULTS, enabled: true, workspaceId: WS, organizationId: ORG, jobVersion: null, jobPending: [], hiringSince: null, updatedBy: OWNER, ...over,
});

function world(over: { settings?: WatchSettings; leads?: WatchLead[]; companies?: WatchCompany[]; blocked?: string[]; foundToday?: number; foundMonth?: number; known?: string[]; empty?: boolean; pdl?: Parameters<typeof pdl>[0]; env?: Record<string, string> } = {}) {
  const signals: NewSignal[] = [];
  const finished: Array<{ at: string; found: number; note: string; patch: WatchPatch }> = [];
  const known = new Set(over.known ?? []);
  const lookedUp: string[][] = [];
  const store: WatchStore = {
    due: async () => [over.settings ?? settings()],
    foundSince: async (_ws, day) => (day.endsWith("-01") ? over.foundMonth ?? over.foundToday ?? 0 : over.foundToday ?? 0),
    leads: async () => over.leads ?? [ELENA, TOM],
    companies: async () => over.companies ?? [KESTREL],
    blocked: async (_org, emails) => { lookedUp.push(emails); return new Set(over.blocked ?? []); },
    addSignal: async (s) => {
      if (known.has(s.dedupeKey)) return false;
      known.add(s.dedupeKey);
      signals.push(s);
      return true;
    },
    finish: async (_ws, run) => { finished.push(run); },
  };
  const api = pdl(over.pdl);
  const wallet = fakeCredits({ empty: over.empty });
  const run = () => runSignalWatch({ store, config: () => readProspectConfig(over.env ?? ENV), fetch: api.fetch, now: () => NOW, credits: wallet.credits });
  return { run, signals, finished, api, wallet };
}

const ELENA_NOW = { id: "pdl-elena", job_title: "Head Of Sales", job_company_name: "Northwind Studio", job_company_website: "northwind.example" };
const POSTING = { id: "post-1", title: "marketing manager", company_website: "kestrelgym.example", first_seen: "2026-12-09", posting_url: "https://jobs.example/kestrel/1" };

describe("what People Data Labs is asked", () => {
  it("learns the two newest data versions from the changelog's own list, with the key in the header", async () => {
    const api = pdl({ versions: ["35.2", "36.0", "36.2", "36.1", "35.0"] });
    expect(await pdlVersions(api.fetch, "pdl-key")).toEqual({ origin: "36.1", current: "36.2" });
    expect(api.asked[0]).toMatchObject({ method: "POST", key: "pdl-key" });
    expect(api.asked[0].url.href).toBe(CHANGELOG_URL);
    expect(await pdlVersions(pdl({ versions: ["37.0", "36.2", "36.1"] }).fetch, "k")).toEqual({ origin: "36.2", current: "37.0" });
    expect(await pdlVersions(pdl({ versions: [] }).fetch, "k")).toBeNull();
  });

  it("asks the changelog about our own people only, and keeps the ones whose job changed", async () => {
    const api = pdl({ changed: [{ id: "pdl-elena", fields: ["job_title", "num_sources"] }, { id: "pdl-tom", fields: ["skills"] }] });
    expect(await pdlJobChanges(api.fetch, "pdl-key", { origin: "36.1", current: "36.2" }, ["pdl-elena", "pdl-tom"])).toEqual(["pdl-elena"]);
    expect(api.asked[0].body).toEqual({ origin_version: "36.1", current_version: "36.2", ids: ["pdl-elena", "pdl-tom"] });
  });

  it("reads the job people have now by their ids, and nothing else about them", async () => {
    const api = pdl({ people: [ELENA_NOW] });
    expect(await pdlPeopleNow(api.fetch, "pdl-key", ["pdl-elena"])).toEqual([{ id: "pdl-elena", title: "Head Of Sales", company: "Northwind Studio", website: "northwind.example" }]);
    const q = api.asked[0].url.searchParams;
    expect(JSON.parse(q.get("query") ?? "")).toEqual({ bool: { filter: [{ terms: { id: ["pdl-elena"] } }] } });
    expect(q.get("size")).toBe("1");
    expect(q.get("data_include")).toBe("id,job_title,job_company_name,job_company_website");
    expect(api.asked[0].url.href).not.toContain("pdl-key");
  });

  it("searches open job postings of our companies by website, date and title words", async () => {
    const api = pdl({ postings: [POSTING, { id: "", title: "x" }] });
    const found = await pdlJobPostings(api.fetch, "pdl-key", { domains: ["https://www.KestrelGym.example/about", "not a site"], titles: ["Marketing"], since: "2026-11-11", size: 7 });
    expect(found).toEqual([{ id: "post-1", title: "marketing manager", domain: "kestrelgym.example", firstSeen: "2026-12-09", url: "https://jobs.example/kestrel/1" }]);
    const q = api.asked[0].url.searchParams;
    expect(q.get("size")).toBe("7");
    expect(JSON.parse(q.get("query") ?? "")).toEqual({
      bool: {
        filter: [{ terms: { company_website: ["kestrelgym.example"] } }, { range: { first_seen: { gte: "2026-11-11" } } }],
        must_not: [{ exists: { field: "deactivated_date" } }],
        must: [{ bool: { should: [{ match_phrase: { title: "marketing" } }] } }],
      },
    });
    expect(domainOf("kestrelgym.example")).toBe("kestrelgym.example");
    expect(domainOf("")).toBe("");
  });
});

describe("a lead who changed job", () => {
  it("is a move when the company is another one, a new title when only that changed, and nothing when the CRM says it already", () => {
    expect(jobChangeOf(ELENA, { id: "x", title: "Head of Sales", company: "Northwind Studio", website: "" })?.summary).toBe("Elena Rossi moved to Northwind Studio as Head of Sales");
    expect(jobChangeOf(ELENA, { id: "x", title: "Sales Director", company: "harbour  dental", website: "" })?.summary).toBe("Elena Rossi is now Sales Director at harbour  dental");
    expect(jobChangeOf(ELENA, { id: "x", title: "sales manager", company: "Harbour Dental", website: "" })).toBeNull();
    expect(jobChangeOf(ELENA, { id: "x", title: "", company: "", website: "" })).toBeNull();
  });
});

describe("the daily look", () => {
  it("finds a job change and a hiring company, writes a signal with a tag for each, and charges only what was found", async () => {
    const t = world({ pdl: { changed: [{ id: "pdl-elena", fields: ["job_company_name"] }], people: [ELENA_NOW], postings: [POSTING] } });
    expect(await t.run()).toEqual({ ran: 1, found: 2 });
    expect(t.signals.map((s) => [s.kind, s.summary, s.tag, s.contactId, s.companyId, s.taskFor])).toEqual([
      ["job_change", "Elena Rossi moved to Northwind Studio as Head Of Sales", "Changed job", "lead-elena", null, null],
      ["hiring", "Kestrel Gym is hiring a Marketing Manager", "Hiring", null, "co-kestrel", null],
    ]);
    expect(t.signals[1].detail).toMatchObject({ title: "Marketing Manager", url: "https://jobs.example/kestrel/1" });
    // Each look takes its credits first, gives them back, and charges the signals found: "lead_found", one each.
    const settled = t.wallet.of("settle") as Array<{ action: string; units: number }>;
    expect(settled.map((e) => [e.action, e.units])).toEqual([["lead_found", 1], ["lead_found", 1]]);
    expect(t.wallet.of("refund")).toHaveLength(2);
    expect((t.wallet.of("charge") as Array<{ units: number; organizationId: string; workspaceId: string }>)[0]).toMatchObject({ units: 1, organizationId: ORG, workspaceId: WS });
    expect(t.finished[0]).toMatchObject({ found: 2, note: "1 lead changed job. 1 company is hiring.", patch: { jobVersion: "36.2", jobPending: [], hiringAccess: "yes", hiringSince: "2026-12-11" } });
    // Only the one person whose job changed was looked up (and paid for at the provider).
    expect(JSON.parse(t.api.to("https://api.peopledatalabs.com/v5/person/search")[0].url.searchParams.get("query") ?? "").bool.filter[0].terms.id).toEqual(["pdl-elena"]);
    // Job postings from the last 30 days on the first look.
    expect(t.api.to(JOB_POSTING_URL)[0].url.searchParams.get("query")).toContain('"gte":"2026-11-11"');
  });

  it("charges nothing when nothing was found", async () => {
    const t = world({ pdl: { changed: [{ id: "pdl-elena", fields: ["job_title"] }], people: [{ ...ELENA_NOW, job_title: "Sales Manager", job_company_name: "Harbour Dental" }] } });
    expect(await t.run()).toEqual({ ran: 1, found: 0 });
    expect(t.wallet.of("settle")).toHaveLength(0);
    expect(t.wallet.of("refund")).toHaveLength(t.wallet.of("charge").length);
    expect(t.finished[0].note).toBe("Nothing new today.");
  });

  it("does not ask the changelog again until the data is renewed, and makes no paid look-up then", async () => {
    const t = world({ settings: settings({ jobVersion: "36.2", hiring: false }) });
    expect(await t.run()).toEqual({ ran: 1, found: 0 });
    expect(t.api.to(CHANGELOG_URL)).toHaveLength(1); // the versions only
    expect(t.api.to("https://api.peopledatalabs.com/v5/person/search")).toHaveLength(0);
    expect(t.wallet.entries).toHaveLength(0);
  });

  it("never looks up somebody on the do-not-contact list", async () => {
    const t = world({ settings: settings({ hiring: false }), blocked: ["elena@harbourdental.example"], pdl: { changed: [{ id: "pdl-elena", fields: ["job_title"] }], people: [ELENA_NOW] } });
    expect(await t.run()).toEqual({ ran: 1, found: 0 });
    expect(t.api.to("https://api.peopledatalabs.com/v5/person/search")).toHaveLength(0);
    expect(t.signals).toHaveLength(0);
    expect(t.finished[0].patch.jobPending).toEqual([]);
  });

  it("keeps to the day's and the month's limit", async () => {
    const day = world({ settings: settings({ dailyCap: 3 }), foundToday: 3, foundMonth: 3 });
    await day.run();
    expect(day.finished[0].note).toBe("Today's limit of signals is reached.");
    expect(day.api.asked).toHaveLength(0);
    const month = world({ settings: settings({ monthlyCap: 20 }), foundToday: 0, foundMonth: 20 });
    await month.run();
    expect(month.finished[0].note).toBe("This month's limit of signals is reached.");
    // One left today: one person is looked up, the others wait for tomorrow, and hiring is not asked.
    const one = world({
      settings: settings({ dailyCap: 5 }), foundToday: 4, foundMonth: 4,
      pdl: { changed: [{ id: "pdl-elena", fields: ["job_title"] }, { id: "pdl-tom", fields: ["job_title"] }], people: [ELENA_NOW] },
    });
    expect(await one.run()).toEqual({ ran: 1, found: 1 });
    expect(one.finished[0].patch.jobPending).toEqual(["pdl-tom"]);
    expect(one.api.to(JOB_POSTING_URL)).toHaveLength(0);
  });

  it("stops and keeps the people waiting when the team is out of credits", async () => {
    const t = world({ empty: true, pdl: { changed: [{ id: "pdl-elena", fields: ["job_title"] }], people: [ELENA_NOW], postings: [POSTING] } });
    expect(await t.run()).toEqual({ ran: 1, found: 0 });
    expect(t.finished[0].note).toBe(OUT_OF_CREDITS_MESSAGE);
    expect(t.finished[0].patch).toMatchObject({ jobVersion: "36.2", jobPending: ["pdl-elena"] });
    expect(t.api.to("https://api.peopledatalabs.com/v5/person/search")).toHaveLength(0);
    expect(t.api.to(JOB_POSTING_URL)).toHaveLength(0);
  });

  it("writes down that job postings are not switched on at the provider, says nothing of it to the customer, and takes no credits", async () => {
    for (const status of [401, 403]) {
      const t = world({ settings: settings({ jobChanges: false }), pdl: { postingStatus: status } });
      expect(await t.run()).toEqual({ ran: 1, found: 0 });
      expect(t.finished[0]).toMatchObject({ note: "Nothing new today.", patch: { hiringAccess: "no" } });
      expect(t.wallet.of("settle")).toHaveLength(0);
      expect(t.wallet.of("refund")).toHaveLength(1);
    }
  });

  it("leaves a plain note when the provider fails, never its own words", async () => {
    const t = world({ settings: settings({ jobChanges: false }), pdl: { postingStatus: 500 } });
    await t.run();
    expect(t.finished[0].note).toBe("Hiring could not be looked at today. It will try again tomorrow.");
    expect(t.finished[0].patch.hiringAccess).toBeUndefined();
  });

  it("counts the same job at the same company once, and does not charge for it again", async () => {
    const t = world({ settings: settings({ jobChanges: false }), known: ["hire:co-kestrel:marketing manager:2026-12"], pdl: { postings: [POSTING, { ...POSTING, id: "post-2" }] } });
    expect(await t.run()).toEqual({ ran: 1, found: 0 });
    expect(t.wallet.of("settle")).toHaveLength(0);
  });

  it("makes the follow-up for the owner only when the workspace asked for that", async () => {
    const t = world({ settings: settings({ autoTasks: true }), pdl: { changed: [{ id: "pdl-elena", fields: ["job_title"] }], people: [ELENA_NOW], postings: [POSTING] } });
    await t.run();
    expect(t.signals.map((s) => s.taskFor)).toEqual([OWNER, OWNER]);
    expect(t.signals[0].taskDue).toBe("2026-12-12T09:00:00.000Z");
  });

  it("does nothing for a team that may not find leads, or while the lead search has no key", async () => {
    const other = world({ env: { [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: "0b000000-0000-4000-8000-00000000ffff" } });
    await other.run();
    expect(other.finished[0].note).toBe("Buying signals are not switched on for this organisation.");
    expect(other.api.asked).toHaveLength(0);
    expect(await world({ env: {} }).run()).toEqual({ ran: 0, found: 0 });
  });
});

describe("settings as they are kept", () => {
  it("are off by default, and every field is made safe", () => {
    expect(readSignalSettings(undefined)).toEqual(SIGNAL_DEFAULTS);
    expect(SIGNAL_DEFAULTS.enabled).toBe(false);
    expect(readSignalSettings({ enabled: true, dailyCap: 9999, monthlyCap: -4, hiringTitles: [" Sales ", "sales", 7, "Marketing Manager"], autoTasks: "yes" })).toEqual({
      enabled: true, jobChanges: true, hiring: true, hiringTitles: ["Sales", "Marketing Manager"], autoTasks: false, dailyCap: 50, monthlyCap: 100,
    });
    expect(cleanTitles(Array.from({ length: 30 }, (_, i) => `word ${i}`))).toHaveLength(10);
  });
});

describe("who may do what", () => {
  it("opens the CRM, the switch and the erase by role and by what the owner gave", () => {
    expect(crmOpen("owner", {})).toBe(true);
    expect(crmOpen("admin", {})).toBe(true);
    expect(crmOpen("admin", { crm: "off" })).toBe(false);
    expect(crmOpen("member", {})).toBe(false);
    expect(crmOpen("member", { crm: "use" })).toBe(true);
    expect(crmOpen("viewer", { crm: "use" })).toBe(false);
    expect(crmOpen(null, {})).toBe(false);
    // The switch: the owner, an admin until closed, a member only when given.
    expect(mayRunSignals("owner", {})).toBe(true);
    expect(mayRunSignals("admin", {})).toBe(true);
    expect(mayRunSignals("admin", { crm_buyer_groups: "off" })).toBe(false);
    expect(mayRunSignals("member", { crm: "use" })).toBe(false);
    expect(mayRunSignals("member", { crm: "use", crm_buyer_groups: "use" })).toBe(true);
    expect(mayRunSignals("member", { crm: "use", crm_buyer_groups: "use", crm_find_leads: "off" })).toBe(false);
    // Erasing: the CRM, Leads, and the Delete action not closed.
    expect(mayErase("member", { crm: "use" })).toBe(true);
    expect(mayErase("member", { crm: "use", action_delete: "off" })).toBe(false);
    expect(mayErase("admin", { crm_leads: "off" })).toBe(false);
    expect(mayErase("viewer", { crm: "use" })).toBe(false);
  });
});

describe("the switch on the settings page", () => {
  const MEMBER = "0c000000-0000-4000-8000-000000000002";
  const GIVEN = "0c000000-0000-4000-8000-000000000003";
  function setUp(over: { row?: SettingsRow | null; env?: Record<string, string> } = {}) {
    let row: SettingsRow | null = over.row === undefined ? { settings: SIGNAL_DEFAULTS, lastRunAt: null, lastRunNote: null, hiringAccess: "unknown" } : over.row;
    const saved: Array<{ settings: SignalSettings; by: string }> = [];
    const deps: SignalRouteDeps = {
      store: {
        workspaceOrg: async (id) => (id === WS ? ORG : null),
        orgRole: async (_o, user) => (user === OWNER ? "owner" : user === MEMBER || user === GIVEN ? "member" : null),
        access: async (_o, user) => (user === GIVEN ? { crm: "use", crm_buyer_groups: "use" } : user === MEMBER ? { crm: "use" } : {}),
      },
      settings: {
        read: async () => row,
        save: async (_o, _w, s, by) => { saved.push({ settings: s, by }); if (row) row = { ...row, settings: s }; },
        foundSince: async (_w, day) => (day.endsWith("-01") ? 12 : 2),
      },
      config: () => readProspectConfig(over.env ?? ENV),
      now: () => NOW,
    };
    const get = (user: string) => route(deps, { method: "GET", path: ["signals", "settings"], body: {}, query: { workspaceId: WS }, user: { id: user } });
    const post = (user: string, body: Record<string, unknown>) => route(deps, { method: "POST", path: ["signals", "settings"], body: { workspaceId: WS, ...body }, user: { id: user } });
    return { get, post, saved };
  }

  it("shows everybody with the CRM the switch, what was spent and whether they may change it", async () => {
    const t = setUp();
    const owner = (await t.get(OWNER)).json as SignalSetup;
    expect(owner).toMatchObject({ setUp: true, ready: true, mayChange: true, spent: { today: 2, month: 12 }, hiringAccess: null });
    expect(owner.settings.enabled).toBe(false);
    expect(((await t.get(MEMBER)).json as SignalSetup).mayChange).toBe(false);
    expect(((await t.get(GIVEN)).json as SignalSetup).mayChange).toBe(true);
    expect((await t.get("0c000000-0000-4000-8000-00000000ffff")).status).toBe(403);
  });

  it("lets the owner and somebody who was given buyer groups switch it on, and nobody else", async () => {
    const t = setUp();
    const refused = await t.post(MEMBER, { enabled: true });
    expect(refused).toEqual({ status: 403, json: { error: SIGNALS_CHANGE_MESSAGE } });
    const ok = await t.post(GIVEN, { enabled: true, dailyCap: 5, monthlyCap: 40, hiringTitles: ["Marketing"], autoTasks: true });
    expect(ok.status).toBe(200);
    expect(t.saved).toEqual([{ by: GIVEN, settings: { enabled: true, jobChanges: true, hiring: true, hiringTitles: ["Marketing"], autoTasks: true, dailyCap: 5, monthlyCap: 40 } }]);
    expect((ok.json as SignalSetup).settings.enabled).toBe(true);
  });

  it("cannot be switched on where the lead search is not open to the team, but can always be switched off", async () => {
    const t = setUp({ env: { [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: "0b000000-0000-4000-8000-00000000ffff" } });
    expect(((await t.get(OWNER)).json as SignalSetup).ready).toBe(false);
    expect(await t.post(OWNER, { enabled: true })).toEqual({ status: 409, json: { error: SIGNALS_NOT_READY_MESSAGE } });
    expect((await t.post(OWNER, { enabled: false })).status).toBe(200);
  });

  it("works before the SQL is run: it reads as off, and saving says it is not set up", async () => {
    const t = setUp({ row: null });
    expect((await t.get(OWNER)).json).toMatchObject({ setUp: false, settings: SIGNAL_DEFAULTS, spent: { today: 0, month: 0 } });
    expect(await t.post(OWNER, { enabled: true })).toEqual({ status: 503, json: { error: SIGNALS_NOT_SET_UP_MESSAGE } });
    expect(t.saved).toHaveLength(0);
  });
});

describe("the way in", () => {
  type Res = { statusCode: number; body: unknown; status(c: number): Res; json(b: unknown): Res; send(b: unknown): Res; setHeader(k: string, v: string): Res };
  const res = (): Res => {
    const r: Res = { statusCode: 200, body: undefined, status(c) { r.statusCode = c; return r; }, json(b) { r.body = b; return r; }, send(b) { r.body = b; return r; }, setHeader() { return r; } };
    return r;
  };
  const deps = (over: Partial<VoiceHandlerDeps>): VoiceHandlerDeps => ({
    signedIn: vi.fn(async () => ({ id: OWNER })),
    route: vi.fn(async () => ({ status: 200, json: { ok: true } })),
    webhook: vi.fn(async () => "<Response/>"),
    build: () => ({ store: { orgRole: async () => "owner", workspaceOrg: async () => ORG } }) as never,
    authToken: () => null,
    ...over,
  });

  it("runs the daily look only for the scheduler, by its secret", async () => {
    const signalsCron = vi.fn(async () => ({ ran: 1, found: 2 }));
    const d = deps({ signalsCron, cronSecret: () => "cron-secret-for-tests" });
    const cron = (authorization?: string) => ({ method: "GET", url: "/api/voice?path=signals/ops/run", headers: authorization ? { authorization } : {}, query: { path: "signals/ops/run" }, body: {} }) as never;
    const ok = res();
    await voiceHandler(d)(cron("Bearer cron-secret-for-tests"), ok as never);
    expect(ok.body).toEqual({ ran: 1, found: 2 });
    expect(d.signedIn).not.toHaveBeenCalled();
    const no = res();
    await voiceHandler(d)(cron("Bearer wrong"), no as never);
    expect(no.statusCode).toBe(401);
    expect(signalsCron).toHaveBeenCalledTimes(1);
  });

  it("sends signals and privacy requests of a signed-in person to their own router", async () => {
    const saved = { ...process.env };
    process.env.PUBLIC_SITE_URL = "https://app.example.com";
    try {
      const crmExtras = vi.fn(async () => ({ status: 200, json: { ok: true } }));
      const d = deps({ crmExtras });
      for (const path of ["signals/settings", "privacy/list"]) {
        const out = res();
        await voiceHandler(d)(({ method: "GET", url: `/api/voice?path=${path}`, headers: { origin: "https://app.example.com", host: "app.example.com" }, query: { path }, body: {} }) as never, out as never);
        expect(out.body).toEqual({ ok: true });
      }
      expect(crmExtras).toHaveBeenCalledTimes(2);
      expect(crmExtras.mock.calls[1][1 as never]).toMatchObject({ method: "GET", path: ["privacy", "list"], user: { id: OWNER } });
      expect(d.route).not.toHaveBeenCalled();
    } finally {
      process.env = { ...saved };
    }
  });
});
