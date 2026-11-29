// @vitest-environment node
// Finding leads by itself: a saved search that is switched on runs once a
// day, adds the new people it finds as leads, and never more than its day's
// number. It spends Apollo credits, so what it may do is checked here.
import { describe, expect, it, vi } from "vitest";
import { AUTO_EVERY_HOURS, ORG_DAILY_MAX, runAutoSearches, type AutoSearch, type AutoStore, type NewLead } from "../../../api/_prospect/auto";
import { KEY_SETTING, ORGS_SETTING, readProspectConfig } from "../../../api/_prospect/config";
import { leadOf } from "../../../api/_prospect/shared/lead";

const ORG = "0b000000-0000-4000-8000-000000000001";
const OTHER_ORG = "0b000000-0000-4000-8000-000000000002";
const WS = "0a000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const KEY = "apollo-key-for-tests-0123456789";
const NOW = new Date("2026-11-29T09:00:00Z");

const found = (id: string, over: Record<string, unknown> = {}) => ({ id, first_name: `First${id}`, last_name_obfuscated: "Ro***i", title: "Practice Manager", has_email: true, organization: { name: "Harbour Dental" }, ...over });
const match = (id: string, over: Record<string, unknown> = {}) => ({
  id, first_name: `First${id}`, last_name: "Rossi", title: "Practice Manager", email: `${id}@harbour.example`, email_status: "verified",
  linkedin_url: `http://www.linkedin.com/in/${id}`, city: "Leeds", state: "England", country: "United Kingdom",
  organization: { name: "Harbour Dental", website_url: "http://www.harbour.example", industry: "hospital & health care", estimated_num_employees: 30, city: "Leeds", state: "England", country: "United Kingdom", phone: "+44 113 496 0000" },
  ...over,
});
const search = (over: Partial<AutoSearch> = {}): AutoSearch => ({
  id: "s1", organizationId: ORG, workspaceId: WS, name: "UK dentists", filters: { titles: ["Practice Manager"], locations: ["United Kingdom"], verifiedOnly: true },
  dailyLimit: 5, category: "Dentists", createdBy: OWNER, totalAdded: 12, ...over,
});

function setUp(over: {
  searches?: AutoSearch[]; people?: unknown[][]; matches?: (ids: string[]) => unknown[]; known?: { apolloIds?: string[]; emails?: string[] };
  addedToday?: number; env?: Record<string, string | undefined>; apolloStatus?: number;
} = {}) {
  const calls: Array<{ url: string; body: unknown }> = [];
  const fetchFake = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: String(url), body });
    if (over.apolloStatus) return new Response("{}", { status: over.apolloStatus });
    if (String(url).includes("/mixed_people/api_search")) {
      const page = Number(new URL(String(url)).searchParams.get("page"));
      const people = (over.people ?? [[found("p1"), found("p2"), found("p3")]])[page - 1] ?? [];
      return new Response(JSON.stringify({ total_entries: 500, people }), { status: 200 });
    }
    const ids = ((body as { details: Array<{ id: string }> }).details ?? []).map((d) => d.id);
    const matches = over.matches ? over.matches(ids) : ids.map((id) => match(id));
    return new Response(JSON.stringify({ credits_consumed: matches.length, matches }), { status: 200 });
  });
  const leads: NewLead[] = [];
  const finished: Array<{ id: string; at: string; added: number; note: string; totalAdded: number }> = [];
  const asked: { before?: string; limit?: number } = {};
  const store: AutoStore = {
    dueSearches: async (before, limit) => { asked.before = before; asked.limit = limit; return (over.searches ?? [search()]).slice(0, limit); },
    knownLeads: async () => ({ apolloIds: new Set(over.known?.apolloIds ?? []), emails: new Set(over.known?.emails ?? []) }),
    addedSince: async () => over.addedToday ?? 0,
    companyIds: async (_org, _ws, companies) => new Map(companies.map((c) => [c.name.toLowerCase(), `company-${c.name.toLowerCase().replace(/\s+/g, "-")}`])),
    insertLead: async (lead) => { leads.push(lead); },
    finishRun: async (id, run) => { finished.push({ id, ...run }); },
  };
  const run = () => runAutoSearches({ store, config: () => readProspectConfig(over.env ?? { [KEY_SETTING]: KEY, [ORGS_SETTING]: ORG }), fetch: fetchFake as unknown as typeof fetch, now: () => NOW });
  const reveals = () => calls.filter((c) => c.url.includes("/people/bulk_match"));
  const searches = () => calls.filter((c) => c.url.includes("/mixed_people/api_search"));
  return { run, calls, reveals, searches, leads, finished, asked };
}

describe("which searches run", () => {
  it("are the ones that are switched on and have not run for most of a day, one at a time", async () => {
    const t = setUp();
    await t.run();
    expect(AUTO_EVERY_HOURS).toBe(20);
    expect(t.asked).toEqual({ before: "2026-11-28T13:00:00.000Z", limit: 1 });
  });

  it("do nothing at all, and ask nothing of Apollo, when no search is due", async () => {
    const t = setUp({ searches: [] });
    expect(await t.run()).toEqual({ ran: 0, added: 0 });
    expect(t.calls).toHaveLength(0);
  });

  it("do nothing while the key is not set", async () => {
    const t = setUp({ env: {} });
    expect(await t.run()).toEqual({ ran: 0, added: 0 });
    expect(t.calls).toHaveLength(0);
    expect(t.finished).toHaveLength(0);
  });
});

describe("a run", () => {
  it("adds the new people as leads, in the search's category, owned by who saved the search", async () => {
    const t = setUp();
    expect(await t.run()).toEqual({ ran: 1, added: 3 });
    expect(t.leads).toHaveLength(3);
    expect(t.leads[0]).toEqual({
      organizationId: ORG, workspaceId: WS, ownerId: OWNER, companyId: "company-harbour-dental",
      firstName: "Firstp1", lastName: "Rossi", email: "p1@harbour.example", phone: "+44 113 496 0000", jobTitle: "Practice Manager",
      source: "Apollo", category: "Dentists",
      customFields: leadOf({ id: "p1", firstName: "Firstp1", lastName: "Rossi", title: "Practice Manager", email: "p1@harbour.example", emailStatus: "verified", linkedinUrl: "http://www.linkedin.com/in/p1", city: "Leeds", state: "England", country: "United Kingdom",
        company: { name: "Harbour Dental", website: "harbour.example", industry: "hospital & health care", size: 30, city: "Leeds", state: "England", country: "United Kingdom", phone: "+44 113 496 0000" } }).customFields,
    });
    expect(t.leads[0].customFields["Apollo ID"]).toBe("p1");
    expect(t.finished).toEqual([{ id: "s1", at: NOW.toISOString(), added: 3, note: "Added 3 new leads, using 3 Apollo credits.", totalAdded: 15 }]);
  });

  it("asks Apollo with the saved filters, and never for phone numbers: those cost eight credits each", async () => {
    const t = setUp();
    await t.run();
    const q = new URL(t.searches()[0]!.url).searchParams;
    expect(q.getAll("person_titles[]")).toEqual(["Practice Manager"]);
    expect(q.getAll("person_locations[]")).toEqual(["United Kingdom"]);
    expect(q.get("per_page")).toBe("100");
    expect(t.reveals()).toHaveLength(1);
    expect(t.reveals()[0]!.url).toContain("reveal_phone_number=false");
    expect(t.reveals()[0]!.body).toEqual({ details: [{ id: "p1" }, { id: "p2" }, { id: "p3" }] });
  });

  it("pays for nobody who is a lead already, and for nobody Apollo has no email of", async () => {
    const t = setUp({ people: [[found("p1"), found("p2"), found("p3", { has_email: false }), found("p4")]], known: { apolloIds: ["p2"] } });
    await t.run();
    expect(t.reveals()[0]!.body).toEqual({ details: [{ id: "p1" }, { id: "p4" }] });
    expect(t.leads.map((l) => l.email)).toEqual(["p1@harbour.example", "p4@harbour.example"]);
  });

  it("never pays for more people than the day's number", async () => {
    const many = Array.from({ length: 100 }, (_, n) => found(`p${n}`));
    const t = setUp({ people: [many], searches: [search({ dailyLimit: 12 })] });
    expect(await t.run()).toEqual({ ran: 1, added: 12 });
    const asked = t.reveals().flatMap((c) => (c.body as { details: unknown[] }).details);
    expect(asked).toHaveLength(12);
    // Ten people a request is Apollo's own limit.
    expect(t.reveals().map((c) => (c.body as { details: unknown[] }).details.length)).toEqual([10, 2]);
  });

  it("looks on the next pages when the first is full of people who are leads already", async () => {
    const first = Array.from({ length: 100 }, (_, n) => found(`old${n}`));
    const t = setUp({ people: [first, [found("new1"), found("new2")]], known: { apolloIds: first.map((p) => p.id) } });
    expect(await t.run()).toEqual({ ran: 1, added: 2 });
    expect(t.searches().map((c) => new URL(c.url).searchParams.get("page"))).toEqual(["1", "2"]);
  });

  it("does not add somebody twice whose email is a lead already under another Apollo person", async () => {
    const t = setUp({ known: { emails: ["P2@Harbour.example"] } });
    expect(await t.run()).toEqual({ ran: 1, added: 2 });
    expect(t.leads.map((l) => l.email)).toEqual(["p1@harbour.example", "p3@harbour.example"]);
    // The credit for p2 was spent: the note says what was added and what was paid.
    expect(t.finished[0]!.note).toBe("Added 2 new leads, using 3 Apollo credits.");
  });

  it("leaves out an email that is not verified when the search asks for verified ones", async () => {
    const t = setUp({ matches: (ids) => ids.map((id) => match(id, id === "p2" ? { email_status: "unverified" } : {})) });
    expect(await t.run()).toEqual({ ran: 1, added: 2 });
  });

  it("says so, and spends nothing, when nobody new matches", async () => {
    const t = setUp({ known: { apolloIds: ["p1", "p2", "p3"] } });
    expect(await t.run()).toEqual({ ran: 1, added: 0 });
    expect(t.reveals()).toHaveLength(0);
    expect(t.finished[0]).toMatchObject({ added: 0, note: "Nobody new matched today.", totalAdded: 12 });
  });
});

describe("what a run may not do", () => {
  it("add more in a day, for a whole organisation, than its cap", async () => {
    const t = setUp({ addedToday: ORG_DAILY_MAX - 2, searches: [search({ dailyLimit: 50 })] });
    expect(await t.run()).toEqual({ ran: 1, added: 2 });
    const full = setUp({ addedToday: ORG_DAILY_MAX });
    expect(await full.run()).toEqual({ ran: 1, added: 0 });
    expect(full.calls).toHaveLength(0);
    expect(full.finished[0]!.note).toBe("Today's limit of new leads for the whole organisation is reached.");
  });

  it("run for an organisation that may not use the key", async () => {
    const t = setUp({ searches: [search({ organizationId: OTHER_ORG })] });
    expect(await t.run()).toEqual({ ran: 1, added: 0 });
    expect(t.calls).toHaveLength(0);
    expect(t.finished[0]!.note).toBe("Finding leads is not switched on for this organisation.");
  });

  it("run a search with nothing to search by: that would be everybody", async () => {
    const t = setUp({ searches: [search({ filters: { notTitles: ["Intern"], verifiedOnly: true } })] });
    await t.run();
    expect(t.calls).toHaveLength(0);
    expect(t.finished[0]!.note).toBe("This search has nothing to search by. Open it, add a filter and save it again.");
  });

  it("go over a day's number that somebody wrote into the database by hand", async () => {
    const many = Array.from({ length: 100 }, (_, n) => found(`p${n}`));
    const t = setUp({ people: [many], searches: [search({ dailyLimit: 5000 })] });
    expect((await t.run()).added).toBe(50);
  });
});

describe("when something goes wrong", () => {
  it("writes down in plain words that Apollo said no, and waits for the next day", async () => {
    const limit = setUp({ apolloStatus: 429 });
    expect(await limit.run()).toEqual({ ran: 1, added: 0 });
    expect(limit.finished[0]).toMatchObject({ added: 0, note: "Apollo's limit for this hour was reached. It will try again tomorrow." });
    const key = setUp({ apolloStatus: 401 });
    await key.run();
    expect(key.finished[0]!.note).toBe("Apollo did not accept the key. It will try again tomorrow.");
    expect(key.finished[0]!.note).not.toContain(KEY);
  });

  it("keeps the leads it added before Apollo stopped answering", async () => {
    const many = Array.from({ length: 15 }, (_, n) => found(`p${n}`));
    let reveals = 0;
    const t = setUp({ people: [many], searches: [search({ dailyLimit: 15 })], matches: (ids) => { reveals += 1; if (reveals === 2) throw new Error("boom"); return ids.map((id) => match(id)); } });
    const out = await t.run();
    expect(out.added).toBe(10);
    expect(t.finished[0]!.note).toBe("Added 10 new leads, using 10 Apollo credits. It stopped early and will go on tomorrow.");
  });
});
