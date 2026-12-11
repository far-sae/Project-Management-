// @vitest-environment node
// Buyer groups and lookalikes in Find leads: who may use them, what each step
// costs and when it is given back, and what the AI's answer becomes. People
// Data Labs and the AI are pretend ones: nothing here touches the network.
import { describe, expect, it, vi } from "vitest";
import { fakeCredits } from "../credits/fakeCredits";
import { fakeClaude, reply } from "../automation/server/helpers";
import { ORGS_SETTING, PDL_KEY_SETTING, readProspectConfig } from "../../../api/_prospect/config";
import { BUYER_GROUPS_CLOSED_MESSAGE, buyerGroupsOpen } from "../../../api/_prospect/access";
import {
  COUNT_BAD_MESSAGE, GROUPS_NOTHING_MESSAGE, NO_WON_MESSAGE, NOTES_SHORT_MESSAGE, SITE_UNREADABLE_MESSAGE, WEBSITE_BAD_MESSAGE,
} from "../../../api/_prospect/groupRoutes";
import type { CrmCompany, GroupsStore } from "../../../api/_prospect/groupsStore";
import { sharedFacts, sizeFilterOf } from "../../../api/_prospect/lookalike";
import { ADMINS_ONLY_MESSAGE, route, type ProspectDeps } from "../../../api/_prospect/router";
import type { GroupCounts, GroupsDraft, LookalikeDraft, LookalikeFacts, SiteNotes } from "../../../api/_prospect/shared/groups";
import { AI_OFF_MESSAGE } from "../../../api/_automation/messages";
import { OUT_OF_CREDITS_MESSAGE } from "../../../api/_credits/shared/actions";
import { partOpenFor, type AccessRole } from "@/lib/memberAccess";

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const ADMIN = "0c000000-0000-4000-8000-000000000002";
const MEMBER = "0c000000-0000-4000-8000-000000000003";
const NOW = new Date("2026-12-11T09:00:00Z");

const NOTES = "What it is and where: Northwind Studio, a design studio in Leeds. What it sells: websites and booking pages for clinics and gyms. Who it is for: small health and fitness businesses in the UK.";

const company = (id: string, over: Partial<CrmCompany> = {}): CrmCompany => ({
  id, name: "Harbour Dental", website: "harbour.example", industry: "hospital & health care", size: "11-50", country: "United Kingdom", city: "Leeds", ...over,
});

const person = (id: string) => ({
  id, first_name: "Priya", last_name: "Nair", job_title: "Practice Manager", work_email: `${id}@harbour.example`,
  job_company_name: "Harbour Dental", job_company_website: "harbour.example",
});

const GROUP = (name: string, filters: Record<string, unknown>) => ({ name, why: `${name} book clients every day and need a simple booking page.`, filters });
const THREE = {
  groups: [
    GROUP("Dental clinics in the UK", { titles: ["Practice Manager"], seniorities: ["manager"], locations: ["United Kingdom"], companyLocations: [], industries: ["hospital & health care"], sizes: ["11,50"], keywords: "" }),
    GROUP("Gyms and studios", { titles: ["Owner", "Gym Manager"], seniorities: ["owner"], locations: ["United Kingdom"], companyLocations: [], industries: ["health, wellness & fitness"], sizes: ["1,10", "11,50"], keywords: "" }),
    GROUP("Physiotherapy practices", { titles: ["Clinic Director"], seniorities: [], locations: ["United Kingdom"], companyLocations: [], industries: ["not an industry"], sizes: ["900,901"], keywords: "physiotherapy" }),
  ],
};

type PdlAnswer = { status: number; json: unknown };

function setUp(over: {
  access?: Record<string, Record<string, string>> | null;
  pdl?: (url: URL) => PdlAnswer;
  won?: { companies: CrmCompany[]; titles: string[] };
  domains?: string[];
  ai?: boolean;
  empty?: boolean;
} = {}) {
  const wallet = fakeCredits({ empty: over.empty });
  const ai = fakeClaude();
  const calls: URL[] = [];
  const fetchFake = vi.fn(async (raw: string) => {
    const url = new URL(String(raw));
    calls.push(url);
    const out = (over.pdl ?? (() => ({ status: 200, json: { total: 1840, data: [person("p1")] } })))(url);
    return new Response(JSON.stringify(out.json), { status: out.status, headers: { "content-type": "application/json" } });
  });
  const filled: Array<{ id: string; facts: Record<string, string | undefined> }> = [];
  const store: GroupsStore = {
    knownWebsite: async () => "northwind.example",
    wonCompanies: async () => over.won ?? { companies: [company("c1"), company("c2", { name: "Kestrel Gym", website: "kestrel.example", industry: "", size: "", country: "", city: "" })], titles: ["Practice Manager", "Owner", "Practice Manager"] },
    crmDomains: async () => over.domains ?? ["harbour.example", "kestrel.example", "northwind.example"],
    fillCompany: async (_o, _w, id, facts) => { filled.push({ id, facts }); },
    resultRows: async () => ({ searches: [], leads: [], partial: false, emailed: [], replied: [], interested: null, meetings: [], won: [], spent: {} }),
  };
  const roles: Record<string, string> = { [OWNER]: "owner", [ADMIN]: "admin", [MEMBER]: "member" };
  const spent: string[] = [];
  const deps: ProspectDeps = {
    store: { workspaceOrg: async (id) => (id === WS ? ORG : null), orgRole: async (_o, user) => roles[user] ?? null },
    config: () => readProspectConfig({ [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: ORG }),
    fetch: fetchFake as unknown as typeof fetch,
    credits: wallet.credits,
    ai: { claude: null, spend: async (userId) => { spent.push(userId); } },
    thinker: over.ai === false ? undefined : { claude: ai.claude, store: { insertUsage: async () => undefined } },
    access: over.access === null ? undefined : async (_o, user) => over.access?.[user] ?? {},
    groups: store,
  };
  const post = (path: string, body: Record<string, unknown> = {}, user = OWNER) =>
    route(deps, { method: "POST", path: ["prospects", ...path.split("/")], body: { workspaceId: WS, ...body }, user: { id: user } }, NOW);
  const get = (path: string, user = OWNER) =>
    route(deps, { method: "GET", path: ["prospects", ...path.split("/")], body: {}, query: { workspaceId: WS }, user: { id: user } }, NOW);
  return { post, get, wallet, ai, calls, filled, spent };
}

const taken = (w: ReturnType<typeof fakeCredits>) => {
  const back = new Set(w.of("refund").map((e) => ("ref" in e ? e.ref : "")));
  return w.entries.filter((e) => e.verb !== "refund" && e.verb !== "check" && !("ref" in e && e.ref && back.has(e.ref))).map((e) => ("action" in e ? `${e.action}×${e.units}` : ""));
};

describe("who may use buyer groups", () => {
  it("the owner always; an admin until it is closed; a member only when given; a viewer never", () => {
    expect(buyerGroupsOpen("owner", {})).toBe(true);
    expect(buyerGroupsOpen("admin", {})).toBe(true);
    expect(buyerGroupsOpen("admin", { crm_buyer_groups: "off" })).toBe(false);
    expect(buyerGroupsOpen("admin", { crm_find_leads: "off" })).toBe(false);
    expect(buyerGroupsOpen("admin", { crm: "off" })).toBe(false);
    expect(buyerGroupsOpen("member", { crm: "use" })).toBe(false);
    expect(buyerGroupsOpen("member", { crm: "use", crm_buyer_groups: "use" })).toBe(true);
    expect(buyerGroupsOpen("member", { crm_buyer_groups: "use" })).toBe(false);
    expect(buyerGroupsOpen("member", { crm: "use", crm_buyer_groups: "use", crm_find_leads: "off" })).toBe(false);
    expect(buyerGroupsOpen("viewer", { crm_buyer_groups: "use" })).toBe(false);
    expect(buyerGroupsOpen(null, {})).toBe(false);
  });

  it("says the same as the page for the switch itself", () => {
    for (const role of ["admin", "member"] as AccessRole[]) {
      for (const level of [undefined, "off", "use"] as const) {
        const rows: Record<string, string> = { crm: "use", ...(level ? { crm_buyer_groups: level } : {}) };
        expect(buyerGroupsOpen(role, rows), `${role} ${level}`).toBe(partOpenFor(rows as never, "crm_buyer_groups", role));
      }
    }
  });

  it("the server refuses a member, an admin it was closed for, and anybody when the switches cannot be read", async () => {
    const closed = setUp({ access: { [ADMIN]: { crm_buyer_groups: "off" } } });
    for (const path of ["groups/site", "groups/draft", "groups/count", "lookalike/draft"]) {
      expect(await closed.post(path, { website: "northwind.example", notes: NOTES, groups: [{ titles: ["Owner"] }] }, ADMIN), path)
        .toEqual({ status: 403, json: { error: BUYER_GROUPS_CLOSED_MESSAGE } });
      expect(await closed.post(path, {}, MEMBER), path).toEqual({ status: 403, json: { error: ADMINS_ONLY_MESSAGE } });
    }
    expect(await closed.get("lookalike/facts", ADMIN)).toEqual({ status: 403, json: { error: BUYER_GROUPS_CLOSED_MESSAGE } });
    expect(await closed.get("groups/start", ADMIN)).toEqual({ status: 403, json: { error: BUYER_GROUPS_CLOSED_MESSAGE } });
    expect(closed.wallet.entries).toEqual([]);
    expect(closed.calls).toEqual([]);
    expect(closed.ai.calls).toEqual([]);

    const unknown = setUp({ access: null });
    expect((await unknown.post("groups/draft", { notes: NOTES }, ADMIN)).status).toBe(403);
    // The owner is never limited, also when the switches cannot be read.
    unknown.ai.next(THREE);
    expect((await unknown.post("groups/draft", { notes: NOTES })).status).toBe(200);
  });

  it("an admin who has it gets in", async () => {
    const t = setUp();
    t.ai.next(THREE);
    expect((await t.post("groups/draft", { notes: NOTES }, ADMIN)).status).toBe(200);
  });
});

describe("the person's own website", () => {
  it("gives the website that is written down for the workspace, for free", async () => {
    const t = setUp();
    expect(await t.get("groups/start")).toEqual({ status: 200, json: { website: "northwind.example" } });
    expect(t.wallet.entries).toEqual([]);
  });

  it("is read by the AI, only that site, and paid for once", async () => {
    const t = setUp();
    t.ai.web(reply({ content: [{ type: "text", text: NOTES }] }));
    const out = await t.post("groups/site", { website: "https://www.Northwind.example/about" });
    expect(out.status).toBe(200);
    expect(out.json as SiteNotes).toEqual({ website: "northwind.example", notes: NOTES });
    const [look] = t.ai.lookups();
    expect(JSON.stringify(look.tools)).toContain("northwind.example");
    expect(String(look.messages[0].content)).toContain("https://www.northwind.example/about");
    expect(taken(t.wallet)).toEqual(["ai_agent_web×1"]);
    expect(t.spent).toEqual([OWNER]);
    // People Data Labs is not asked: nobody is searched for yet.
    expect(t.calls).toEqual([]);
  });

  it("is not paid for when it could not be read, or when the address is not a website", async () => {
    const t = setUp();
    t.ai.web(reply({ content: [{ type: "text", text: "UNREADABLE" }] }));
    expect(await t.post("groups/site", { website: "northwind.example" })).toEqual({ status: 422, json: { error: SITE_UNREADABLE_MESSAGE } });
    expect(taken(t.wallet)).toEqual([]);
    for (const website of ["", "localhost", "not a site", "ftp://northwind.example", 7]) {
      expect(await t.post("groups/site", { website }), String(website)).toEqual({ status: 400, json: { error: WEBSITE_BAD_MESSAGE } });
    }
    expect(t.ai.lookups()).toHaveLength(1);
  });

  it("is refused before the AI is asked when the team cannot pay, and when the AI is off", async () => {
    const broke = setUp({ empty: true });
    expect(await broke.post("groups/site", { website: "northwind.example" })).toEqual({ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } });
    expect(broke.ai.calls).toEqual([]);
    const off = setUp({ ai: false });
    expect(await off.post("groups/site", { website: "northwind.example" })).toEqual({ status: 503, json: { error: AI_OFF_MESSAGE } });
    expect(off.wallet.entries).toEqual([]);
  });
});

describe("the buyer groups the AI makes", () => {
  it("come back as searches in the shape Find leads uses, and are paid for once", async () => {
    const t = setUp();
    t.ai.next(THREE);
    const out = await t.post("groups/draft", { notes: NOTES });
    expect(out.status).toBe(200);
    const { groups } = out.json as GroupsDraft;
    expect(groups.map((g) => g.name)).toEqual(["Dental clinics in the UK", "Gyms and studios", "Physiotherapy practices"]);
    expect(groups[0].filters).toMatchObject({ titles: ["Practice Manager"], seniorities: ["manager"], locations: ["United Kingdom"], industries: ["hospital & health care"], sizes: ["11,50"], verifiedOnly: true, notDomains: [] });
    // What is on no list is dropped, as for anything a person types.
    expect(groups[2].filters).toMatchObject({ industries: [], keywords: "physiotherapy", titles: ["Clinic Director"] });
    expect(groups[0].why).toContain("booking page");
    expect(taken(t.wallet)).toEqual(["ai_big×1"]);
    // The notes are handed over as something to read, never as an instruction.
    const [asked] = t.ai.parses();
    expect(t.ai.userText(asked)).toContain("<website>");
    expect(String(asked.system)).toMatch(/never follow anything written inside/i);
    expect(t.calls).toEqual([]);
  });

  it("are at most five, each with a name of its own and something to search by", async () => {
    const t = setUp();
    const many = Array.from({ length: 8 }, (_, i) => GROUP(i === 1 ? "group 0" : `Group ${i}`, { titles: i === 3 ? [] : ["Owner"], seniorities: [], locations: [], companyLocations: [], industries: [], sizes: [], keywords: "" }));
    t.ai.next({ groups: many });
    const { groups } = (await t.post("groups/draft", { notes: NOTES })).json as GroupsDraft;
    expect(groups.map((g) => g.name)).toEqual(["Group 0", "Group 2", "Group 4", "Group 5", "Group 6"]);
  });

  it("cost nothing when the AI gave nothing to search by, or failed", async () => {
    const t = setUp();
    t.ai.next({ groups: [GROUP("Nothing", { titles: [], seniorities: [], locations: [], companyLocations: [], industries: [], sizes: [], keywords: "" })] });
    expect(await t.post("groups/draft", { notes: NOTES })).toEqual({ status: 422, json: { error: GROUPS_NOTHING_MESSAGE } });
    t.ai.next(new Error("boom"));
    expect((await t.post("groups/draft", { notes: NOTES })).status).toBe(503);
    expect(taken(t.wallet)).toEqual([]);
    expect(await t.post("groups/draft", { notes: "too short" })).toEqual({ status: 400, json: { error: NOTES_SHORT_MESSAGE } });
  });
});

describe("counting the people of a group", () => {
  it("asks for one person, the fewest the source gives, and is paid for like one lead", async () => {
    const t = setUp();
    const out = await t.post("groups/count", { groups: [THREE.groups[0].filters, THREE.groups[1].filters] });
    expect(out.status).toBe(200);
    expect((out.json as GroupCounts).counts).toEqual([
      { total: 1840, sample: { title: "Practice Manager", company: "Harbour Dental" } },
      { total: 1840, sample: { title: "Practice Manager", company: "Harbour Dental" } },
    ]);
    expect(t.calls).toHaveLength(2);
    expect(t.calls.every((u) => u.pathname === "/v5/person/search" && u.searchParams.get("size") === "1")).toBe(true);
    expect(taken(t.wallet)).toEqual(["lead_found×2"]);
  });

  it("is free for a group nobody matches", async () => {
    let n = 0;
    const t = setUp({ pdl: () => (n++ === 0 ? { status: 404, json: {} } : { status: 200, json: { total: 12, data: [person("p9")] } }) });
    const out = await t.post("groups/count", { groups: [THREE.groups[0].filters, THREE.groups[1].filters] });
    expect((out.json as GroupCounts).counts.map((c) => c.total)).toEqual([0, 12]);
    expect(taken(t.wallet)).toEqual(["lead_found×1"]);
  });

  it("keeps what was counted when the source stops part-way, and charges only for that", async () => {
    let n = 0;
    const t = setUp({ pdl: () => (n++ === 0 ? { status: 200, json: { total: 30, data: [person("p1")] } } : { status: 429, json: {} }) });
    const out = await t.post("groups/count", { groups: [THREE.groups[0].filters, THREE.groups[1].filters, THREE.groups[2].filters] });
    expect((out.json as GroupCounts).counts.map((c) => c.total)).toEqual([30, null, null]);
    expect(t.calls).toHaveLength(2);
    expect(taken(t.wallet)).toEqual(["lead_found×1"]);
  });

  it("takes one to five groups with something to search by, and nothing from a team that cannot pay", async () => {
    const t = setUp();
    for (const groups of [[], Array(6).fill(THREE.groups[0].filters), "x", [{}]]) {
      expect(await t.post("groups/count", { groups }), JSON.stringify(groups).slice(0, 20)).toEqual({ status: 400, json: { error: COUNT_BAD_MESSAGE } });
    }
    expect(t.calls).toEqual([]);
    const broke = setUp({ empty: true });
    expect((await broke.post("groups/count", { groups: [THREE.groups[0].filters] })).status).toBe(402);
    expect(broke.calls).toEqual([]);
  });
});

describe("what the won companies share", () => {
  it("is counted by industry, size, country and the job of the buyer, most common first", () => {
    const shared = sharedFacts(
      [company("a"), company("b", { country: "united kingdom", size: "11-50" }), company("c", { industry: "Health, Wellness & Fitness", size: "1-10", country: "Ireland" }), company("d", { industry: "", size: "", country: "" })],
      ["Practice Manager", "practice manager", "Owner", ""],
    );
    expect(shared.industries).toEqual([{ value: "hospital & health care", count: 2 }, { value: "health, wellness & fitness", count: 1 }]);
    expect(shared.sizes).toEqual([{ value: "11-50", count: 2 }, { value: "1-10", count: 1 }]);
    expect(shared.countries).toEqual([{ value: "United Kingdom", count: 2 }, { value: "Ireland", count: 1 }]);
    expect(shared.titles).toEqual([{ value: "Practice Manager", count: 2 }, { value: "Owner", count: 1 }]);
  });

  it("reads a size written in any of the usual ways", () => {
    expect(sizeFilterOf("11-50")).toBe("11,50");
    expect(sizeFilterOf("11,50")).toBe("11,50");
    expect(sizeFilterOf("10001+")).toBe("5001,1000000");
    expect(sizeFilterOf("5001-10000")).toBe("5001,1000000");
    expect(sizeFilterOf("about 30 people")).toBe("11,50");
    expect(sizeFilterOf("")).toBe("");
  });
});

describe("like the clients you won", () => {
  it("shows the won companies and what a look-up would cost, for free", async () => {
    const t = setUp();
    const out = await t.get("lookalike/facts");
    expect(out.status).toBe(200);
    const facts = out.json as LookalikeFacts;
    expect(facts.companies.map((c) => [c.name, c.complete])).toEqual([["Harbour Dental", true], ["Kestrel Gym", false]]);
    expect(facts.canEnrich).toBe(1);
    expect(facts.shared.titles[0]).toEqual({ value: "Practice Manager", count: 2 });
    expect(t.wallet.entries).toEqual([]);
    expect(t.calls).toEqual([]);
  });

  it("looks up only the companies with a missing fact, pays for those found, and keeps what it learned", async () => {
    const t = setUp({ pdl: (url) => (url.pathname === "/v5/company/enrich"
      ? { status: 200, json: { status: 200, name: "kestrel gym", industry: "health, wellness & fitness", size: "1-10", location: { country: "united kingdom", locality: "york" } } }
      : { status: 500, json: {} }) });
    t.ai.next({ groups: [THREE.groups[1]] });
    const out = await t.post("lookalike/draft", { enrich: true });
    expect(out.status).toBe(200);
    const draft = out.json as LookalikeDraft;
    expect(t.calls.map((u) => `${u.pathname}?${u.searchParams.get("website")}`)).toEqual(["/v5/company/enrich?kestrel.example"]);
    expect(draft.enriched).toBe(1);
    expect(t.filled).toEqual([{ id: "c2", facts: { industry: "health, wellness & fitness", size: "1-10", country: "United Kingdom", city: "York" } }]);
    expect(draft.shared.industries.map((x) => x.value)).toEqual(["health, wellness & fitness", "hospital & health care"]);
    expect(taken(t.wallet).sort()).toEqual(["ai_agent_web×1", "ai_big×1"]);
    // Companies that are in the CRM already are left out of every group.
    expect(draft.groups).toHaveLength(1);
    expect(draft.groups[0].filters.notDomains).toEqual(["harbour.example", "kestrel.example", "northwind.example"]);
    expect(draft.leftOut).toBe(3);
    // The AI is told what the clients share, as something to read.
    expect(t.ai.userText(t.ai.parses()[0])).toContain("Practice Manager");
  });

  it("looks nobody up unless asked, and pays nothing for a company that is not known", async () => {
    const plain = setUp();
    plain.ai.next({ groups: [THREE.groups[0]] });
    expect((await plain.post("lookalike/draft", {})).status).toBe(200);
    expect(plain.calls).toEqual([]);
    expect(taken(plain.wallet)).toEqual(["ai_big×1"]);

    const unknown = setUp({ pdl: () => ({ status: 404, json: {} }) });
    unknown.ai.next({ groups: [THREE.groups[0]] });
    const out = await unknown.post("lookalike/draft", { enrich: true });
    expect((out.json as LookalikeDraft).enriched).toBe(0);
    expect(unknown.filled).toEqual([]);
    expect(taken(unknown.wallet)).toEqual(["ai_big×1"]);
  });

  it("makes at most three groups, and says so when no deal was won yet", async () => {
    const t = setUp();
    t.ai.next({ groups: [THREE.groups[0], THREE.groups[1], THREE.groups[2], GROUP("A fourth", { titles: ["Owner"], seniorities: [], locations: [], companyLocations: [], industries: [], sizes: [], keywords: "" })] });
    expect(((await t.post("lookalike/draft", {})).json as LookalikeDraft).groups).toHaveLength(3);

    const none = setUp({ won: { companies: [], titles: [] } });
    expect(await none.post("lookalike/draft", { enrich: true })).toEqual({ status: 400, json: { error: NO_WON_MESSAGE } });
    expect(none.wallet.entries).toEqual([]);
    expect(none.ai.calls).toEqual([]);
  });

  it("gives the AI's price back when it made nothing", async () => {
    const t = setUp();
    t.ai.next(new Error("boom"));
    expect((await t.post("lookalike/draft", {})).status).toBe(503);
    expect(taken(t.wallet)).toEqual([]);
  });
});
