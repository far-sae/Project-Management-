// @vitest-environment node
// What finding leads costs a team: each lead that comes back, each address
// sent to the outside checker, and the AI help. Nothing here touches the network.
import { describe, expect, it, vi } from "vitest";
import { OUT_OF_CREDITS_MESSAGE } from "../../../api/_credits/shared/actions";
import { runAutoSearches, type AutoSearch, type AutoStore, type NewLead } from "../../../api/_prospect/auto";
import { ORGS_SETTING, PDL_KEY_SETTING, VERIFY_KEY_SETTING, readProspectConfig } from "../../../api/_prospect/config";
import type { MxResolver } from "../../../api/_prospect/ownCheck";
import { route, type ProspectDeps } from "../../../api/_prospect/router";
import { fakeCredits } from "../credits/fakeCredits";
import { fakeClaude } from "../automation/server/helpers";

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-11-29T09:00:00Z");
const FULL_ENV = { [PDL_KEY_SETTING]: "pdl-key", [VERIFY_KEY_SETTING]: "mv-key", [ORGS_SETTING]: ORG };

const record = (id: string) => ({
  id, first_name: "Priya", last_name: "Nair", job_title: "Practice Manager", work_email: `${id}@harbour.example`,
  job_company_name: "Harbour Dental", job_company_website: "harbour.example",
});
const dns: MxResolver = {
  mx: async (domain) => {
    if (domain === "nomail.example") throw Object.assign(new Error("x"), { code: "ENODATA" });
    return [{ exchange: `mx.${domain}`, priority: 10 }];
  },
  a: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); },
};

function setUp(over: { env?: Record<string, string | undefined>; people?: string[]; ai?: ProspectDeps["ai"]; empty?: boolean; checker?: unknown } = {}) {
  const calls: URL[] = [];
  const people = over.people ?? ["p1", "p2", "p3"];
  const fetchFake = vi.fn(async (raw: string) => {
    const url = new URL(String(raw));
    calls.push(url);
    const json = url.hostname.includes("peopledatalabs") ? { total: people.length, data: people.map(record) } : (over.checker ?? { result: "ok", error: "" });
    return new Response(JSON.stringify(json), { status: 200, headers: { "content-type": "application/json", "x-call-credits-spent": String(people.length) } });
  });
  const wallet = fakeCredits({ empty: over.empty });
  const deps: ProspectDeps = {
    store: { workspaceOrg: async (id) => (id === WS ? ORG : null), orgRole: async (_o, user) => (user === OWNER ? "owner" : null) },
    config: () => readProspectConfig(over.env ?? FULL_ENV),
    fetch: fetchFake as unknown as typeof fetch,
    dns,
    ai: over.ai,
    credits: wallet.credits,
  };
  const ask = (path: string, body: Record<string, unknown> = {}) => route(deps, { method: "POST", path: ["prospects", path], body, user: { id: OWNER } }, NOW);
  const provider = (host: string) => calls.filter((c) => c.hostname.includes(host)).length;
  return { ask, calls, deps, wallet, provider };
}
const FILTERS = { titles: ["Practice Manager"] };

describe("credits for a search by hand", () => {
  it("takes the whole page before the provider is asked, then gives it back and charges the leads that really came back", async () => {
    const t = setUp();
    let takenFirst = false;
    const real = t.deps.fetch;
    t.deps.fetch = (async (...a: Parameters<typeof fetch>) => { takenFirst = t.wallet.of("charge").length === 1; return real(...a); }) as typeof fetch;
    expect((await t.ask("search", { workspaceId: WS, filters: FILTERS, perPage: 50 })).status).toBe(200);
    expect(takenFirst).toBe(true);
    const [held, back, settled] = t.wallet.entries;
    expect(held).toMatchObject({ verb: "charge", action: "lead_found", units: 50, organizationId: ORG, workspaceId: WS, userId: OWNER });
    expect(back).toEqual({ verb: "refund", ref: "ref" in held ? held.ref : "" });
    expect(settled).toMatchObject({ verb: "settle", action: "lead_found", units: 3, organizationId: ORG, workspaceId: WS, userId: OWNER });
    expect(t.wallet.entries).toHaveLength(3);
    expect("ref" in settled && settled.ref).toMatch(/^leads:/);
    expect("ref" in settled && settled.ref).not.toBe("ref" in held ? held.ref : "");
  });

  it("keeps what it took as the payment when the whole page came back", async () => {
    const t = setUp({ people: ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10"] });
    expect((await t.ask("search", { workspaceId: WS, filters: FILTERS, perPage: 10 })).status).toBe(200);
    expect(t.wallet.entries).toEqual([expect.objectContaining({ verb: "charge", action: "lead_found", units: 10 })]);
  });

  it("asks the provider for nothing when the team could not pay for the page", async () => {
    const t = setUp({ empty: true });
    expect(await t.ask("search", { workspaceId: WS, filters: FILTERS, perPage: 25 })).toEqual({ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } });
    expect(t.provider("peopledatalabs")).toBe(0);
    expect(t.wallet.of("settle")).toEqual([]);
  });

  it("gives everything back when nobody came back or the provider failed, and takes nothing for a search that was refused first", async () => {
    const none = setUp({ people: [] });
    expect((await none.ask("search", { workspaceId: WS, filters: FILTERS })).status).toBe(200);
    expect(none.wallet.of("settle")).toEqual([]);
    expect(none.wallet.of("refund")).toHaveLength(1);
    const down = setUp();
    down.deps.fetch = (async () => new Response("{}", { status: 500 })) as unknown as typeof fetch;
    expect((await down.ask("search", { workspaceId: WS, filters: FILTERS })).status).toBe(502);
    const [held] = down.wallet.of("charge");
    expect(down.wallet.of("refund")).toEqual([{ verb: "refund", ref: "ref" in held ? held.ref : "" }]);
    expect(down.wallet.of("settle")).toEqual([]);
    const bad = setUp();
    expect((await bad.ask("search", { workspaceId: WS, filters: {} })).status).toBe(400);
    expect(bad.wallet.entries).toEqual([]);
  });
});

describe("credits for checking addresses", () => {
  const emails = ["a@harbour.example", "b@harbour.example", "A@harbour.example", "c@nomail.example", "not an address"];

  it("charges the addresses that go to the outside checker, before the first one is sent", async () => {
    const t = setUp();
    expect((await t.ask("verify", { workspaceId: WS, emails })).status).toBe(200);
    // Two different addresses passed our own check: only those are sent, and paid for.
    expect(t.wallet.entries).toEqual([expect.objectContaining({ verb: "charge", action: "email_check", units: 2, organizationId: ORG, workspaceId: WS, userId: OWNER })]);
    expect(t.provider("millionverifier")).toBe(2);
  });

  it("sends none when the team could not pay", async () => {
    const t = setUp({ empty: true });
    expect(await t.ask("verify", { workspaceId: WS, emails })).toEqual({ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } });
    expect(t.provider("millionverifier")).toBe(0);
  });

  it("gives the credits back when the outside checker could not check", async () => {
    // The site's own account at the checker is empty: nobody got an answer, so nobody pays.
    const t = setUp({ checker: { result: "", error: "Insufficient credits" } });
    expect((await t.ask("verify", { workspaceId: WS, emails })).status).toBe(402);
    const [charge] = t.wallet.of("charge");
    expect(charge).toMatchObject({ action: "email_check", units: 2 });
    expect(t.wallet.of("refund")).toEqual([{ verb: "refund", ref: "ref" in charge ? charge.ref : "" }]);
  });

  it("is free while only our own check runs, or when no address passed it", async () => {
    const own = setUp({ env: { [PDL_KEY_SETTING]: "p", [ORGS_SETTING]: ORG } });
    expect((await own.ask("verify", { workspaceId: WS, emails })).status).toBe(200);
    expect(own.wallet.entries).toEqual([]);
    const none = setUp();
    expect((await none.ask("verify", { workspaceId: WS, emails: ["c@nomail.example"] })).status).toBe(200);
    expect(none.wallet.entries).toEqual([]);
  });
});

describe("credits for the AI help", () => {
  const drafted = {
    titles: ["Practice Manager"], notTitles: [], name: "", seniorities: [], locations: ["United Kingdom"], notLocations: [], keywords: "", domains: [], notDomains: [],
    companyLocations: [], notCompanyLocations: [], industries: [], sizes: [], revenueMin: null, revenueMax: null, hiringTitles: [], hiringLocations: [],
    exactTitles: false, verifiedOnly: true, note: "Practice managers in the United Kingdom.",
  };
  const words = { workspaceId: WS, text: "practice managers at dental clinics" };

  it("is short writing, charged after the person's own hourly limit and before the AI is asked", async () => {
    const ai = fakeClaude();
    ai.next(drafted);
    const order: string[] = [];
    const t = setUp({ ai: { claude: ai.claude, spend: async () => { order.push("limit"); } } });
    const charge = t.deps.credits!.charge;
    t.deps.credits!.charge = async (c) => { order.push("charge"); await charge(c); };
    expect((await t.ask("assist", words)).status).toBe(200);
    expect(order).toEqual(["limit", "charge"]);
    expect(t.wallet.of("charge")).toEqual([expect.objectContaining({ action: "ai_short", units: 1, organizationId: ORG, workspaceId: WS, userId: OWNER })]);
    expect(t.wallet.of("refund")).toEqual([]);
  });

  it("gives the credits back when the AI gave nothing, and does not ask it when the team cannot pay", async () => {
    const down = fakeClaude();
    down.next(new Error("socket hang up"));
    const t = setUp({ ai: { claude: down.claude, spend: async () => undefined } });
    expect((await t.ask("assist", words)).status).toBe(503);
    const [charge] = t.wallet.of("charge");
    expect(t.wallet.of("refund")).toEqual([{ verb: "refund", ref: "ref" in charge ? charge.ref : "" }]);

    const ai = fakeClaude();
    const broke = setUp({ empty: true, ai: { claude: ai.claude, spend: async () => undefined } });
    expect(await broke.ask("assist", words)).toEqual({ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } });
    expect(ai.parses()).toHaveLength(0);
  });
});

describe("credits for the searches that run by themselves", () => {
  const search = (over: Partial<AutoSearch> = {}): AutoSearch => ({
    id: "s1", organizationId: ORG, workspaceId: WS, name: "UK dentists", filters: FILTERS, dailyLimit: 5, category: "Dentists", createdBy: OWNER, totalAdded: 0, ...over,
  });
  function run(over: { empty?: boolean; people?: string[]; searches?: AutoSearch[]; checker?: unknown } = {}) {
    const t = setUp({ empty: over.empty, people: over.people, checker: over.checker });
    const leads: NewLead[] = [];
    const finished: Array<{ note: string; added: number }> = [];
    const store: AutoStore = {
      dueSearches: async (_before, limit) => (over.searches ?? [search()]).slice(0, limit),
      knownLeads: async () => ({ apolloIds: new Set(), emails: new Set() }),
      addedSince: async () => 0,
      companyIds: async (_o, _w, companies) => new Map(companies.map((c) => [c.name.toLowerCase(), "company-1"])),
      insertLead: async (lead) => { leads.push(lead); },
      finishRun: async (_id, r) => { finished.push(r); },
    };
    return { t, leads, finished, go: () => runAutoSearches({ store, config: t.deps.config, fetch: t.deps.fetch, now: () => NOW, dns, credits: t.wallet.credits }) };
  }

  it("charges the leads that came back and the addresses checked, to the organisation of the search", async () => {
    const r = run();
    expect(await r.go()).toEqual({ ran: 1, added: 3 });
    const [held, back] = r.t.wallet.entries;
    // The day's number of people (5) is taken before the provider is asked; three came back.
    expect(held).toMatchObject({ verb: "charge", action: "lead_found", units: 5, organizationId: ORG, workspaceId: WS, userId: OWNER });
    expect(back).toEqual({ verb: "refund", ref: "ref" in held ? held.ref : "" });
    expect(r.t.wallet.entries.slice(2)).toEqual([
      expect.objectContaining({ verb: "settle", action: "lead_found", units: 3, organizationId: ORG, workspaceId: WS, userId: OWNER }),
      // The leads are paid for by now: their check is settled, never refused.
      expect.objectContaining({ verb: "settle", action: "email_check", units: 3, organizationId: ORG }),
    ]);
    const refs = r.t.wallet.of("settle").map((e) => ("ref" in e ? e.ref : ""));
    expect(refs[0]).toMatch(/^leads-auto:s1:/);
  });

  it("skips the search of a team that is out of credits, says why, and asks the provider for nothing", async () => {
    const r = run({ empty: true });
    expect(await r.go()).toEqual({ ran: 1, added: 0 });
    expect(r.finished[0]!.note).toBe(OUT_OF_CREDITS_MESSAGE);
    expect(r.t.provider("peopledatalabs")).toBe(0);
    expect(r.leads).toEqual([]);
  });

  it("gives the check back when the outside checker could not check; the leads that came back stay charged", async () => {
    const r = run({ checker: { result: "", error: "Insufficient credits" } });
    expect(await r.go()).toEqual({ ran: 1, added: 0 });
    const settled = r.t.wallet.of("settle");
    expect(settled.map((e) => ("action" in e ? e.action : ""))).toEqual(["lead_found", "email_check"]);
    const check = settled[1];
    const [held] = r.t.wallet.of("charge");
    // Two things came back: what was held for the day's five people (three came, and were charged), and the check.
    expect(r.t.wallet.of("refund")).toEqual([
      { verb: "refund", ref: "ref" in held ? held.ref : "" },
      { verb: "refund", ref: "ref" in check ? check.ref : "" },
    ]);
    expect(settled[0]).toMatchObject({ action: "lead_found", units: 3 });
  });

  it("charges nothing when nobody came back", async () => {
    const r = run({ people: [] });
    await r.go();
    expect(r.t.wallet.of("settle")).toEqual([]);
  });
});
