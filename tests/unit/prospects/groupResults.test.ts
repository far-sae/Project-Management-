// @vitest-environment node
// The results board of Find leads: what became of the people each saved search
// found, the one-word state of a search, and when a pause is suggested. The
// database is a pretend one.
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseAutoStore } from "../../../api/_prospect/autoStore";
import type { NewLead } from "../../../api/_prospect/auto";
import { SEARCH_REF, supabaseGroupsStore, type ResultRows } from "../../../api/_prospect/groupsStore";
import { boardOf } from "../../../api/_prospect/results";
import { ORGS_SETTING, PDL_KEY_SETTING, readProspectConfig } from "../../../api/_prospect/config";
import { ADMINS_ONLY_MESSAGE, route, type ProspectDeps } from "../../../api/_prospect/router";
import { WEAK_AFTER_EMAILED, costPer, pauseSuggestion, stateOf, weakWords, type GroupResults } from "../../../api/_prospect/shared/groups";
import { fakeCredits } from "../credits/fakeCredits";

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const ADMIN = "0c000000-0000-4000-8000-000000000002";
const MEMBER = "0c000000-0000-4000-8000-000000000003";
const S1 = "0d000000-0000-4000-8000-000000000001";
const S2 = "0d000000-0000-4000-8000-000000000002";
const S3 = "0d000000-0000-4000-8000-000000000003";

const search = (id: string, name: string, over: Partial<ResultRows["searches"][number]> = {}) => ({ id, name, autoEnabled: true, lastRunAt: "2026-12-10T06:00:00Z", totalAdded: 0, ...over });

const ROWS: ResultRows = {
  searches: [search(S1, "Dental clinics in the UK"), search(S2, "Gyms and studios"), search(S3, "Physiotherapy practices", { autoEnabled: false, lastRunAt: null })],
  leads: [
    ...["a1", "a2", "a3", "a4"].map((id) => ({ id, searchId: S1 })),
    ...Array.from({ length: 40 }, (_, i) => ({ id: `b${i}`, searchId: S2 })),
  ],
  partial: false,
  emailed: ["a1", "a2", "a3", ...Array.from({ length: 35 }, (_, i) => `b${i}`), "somebody-else"],
  replied: ["a1", "a2"],
  interested: ["a1"],
  meetings: ["a1", "a1", "a2"],
  won: ["a1"],
  spent: { [S1]: 200, [S2]: 1650 },
};

describe("the one-word state of a saved search", () => {
  const base = { autoEnabled: true, lastRunAt: "2026-12-10T06:00:00Z", leads: 10, replied: 0, meetings: 0, won: 0 };
  it("is Growing while it runs and nobody answered, Working once somebody did, Stopped when it does not run", () => {
    expect(stateOf(base)).toBe("growing");
    expect(stateOf({ ...base, replied: 1 })).toBe("working");
    expect(stateOf({ ...base, meetings: 1 })).toBe("working");
    expect(stateOf({ ...base, won: 1 })).toBe("working");
    expect(stateOf({ ...base, autoEnabled: false, replied: 4 })).toBe("stopped");
    // Counts that are not known are not answers.
    expect(stateOf({ ...base, replied: null, meetings: null, won: null })).toBe("growing");
  });

  it("is Not started for a search that was saved and never searched", () => {
    expect(stateOf({ autoEnabled: false, lastRunAt: null, leads: 0, replied: null, meetings: null, won: null })).toBe("new");
    expect(stateOf({ autoEnabled: false, lastRunAt: null, leads: 3, replied: 0, meetings: 0, won: 0 })).toBe("stopped");
  });
});

describe("suggesting a pause", () => {
  const weak = { autoEnabled: true, emailed: WEAK_AFTER_EMAILED, replied: 0, meetings: 0, won: 0 };
  it("is only for a search that runs by itself, after enough emails with no answer at all", () => {
    expect(pauseSuggestion(weak)).toBe(weakWords(WEAK_AFTER_EMAILED));
    expect(pauseSuggestion({ ...weak, emailed: WEAK_AFTER_EMAILED - 1 })).toBeNull();
    expect(pauseSuggestion({ ...weak, replied: 1 })).toBeNull();
    expect(pauseSuggestion({ ...weak, meetings: 1 })).toBeNull();
    expect(pauseSuggestion({ ...weak, won: 1 })).toBeNull();
    expect(pauseSuggestion({ ...weak, autoEnabled: false })).toBeNull();
    // Not knowing whether anybody answered is no reason to pause.
    expect(pauseSuggestion({ ...weak, replied: null })).toBeNull();
    expect(pauseSuggestion({ ...weak, emailed: null })).toBeNull();
  });
});

describe("the cost of a result", () => {
  it("is the credits for each one, and nothing when there is none or it is not known", () => {
    expect(costPer(200, 3)).toBe(66.7);
    expect(costPer(200, 1)).toBe(200);
    expect(costPer(200, 0)).toBeNull();
    expect(costPer(null, 2)).toBeNull();
    expect(costPer(200, null)).toBeNull();
    expect(costPer(0, 2)).toBeNull();
  });
});

describe("the board", () => {
  it("counts, for each search, only the people that search found", () => {
    const board = boardOf(ROWS);
    expect(board.tracked).toBe(true);
    const [dental, gyms, physio] = board.groups;
    expect(dental).toMatchObject({
      name: "Dental clinics in the UK", leads: 4, emailed: 3, replied: 2, interested: 1, meetings: 3, won: 1, credits: 200,
      perMeeting: 66.7, perWon: 200, state: "working", suggestPause: null,
    });
    expect(gyms).toMatchObject({ leads: 40, emailed: 35, replied: 0, interested: 0, meetings: 0, won: 0, credits: 1650, perMeeting: null, perWon: null, state: "growing" });
    expect(gyms.suggestPause).toBe(weakWords(35));
    expect(physio).toMatchObject({ leads: 0, emailed: 0, credits: 0, state: "new", suggestPause: null });
  });

  it("shows what is not known as not known, never as nought", () => {
    const board = boardOf({ ...ROWS, interested: null, spent: null, meetings: null });
    expect(board.groups[0]).toMatchObject({ interested: null, credits: null, meetings: null, perMeeting: null, perWon: null, state: "working" });
  });

  it("falls back on each search's own count while the database does not say who found whom", () => {
    const board = boardOf({ ...ROWS, searches: [search(S1, "Dental clinics in the UK", { totalAdded: 12 })], leads: null, emailed: null, replied: null, interested: null, meetings: null, won: null });
    expect(board.tracked).toBe(false);
    expect(board.groups[0]).toMatchObject({ leads: 12, emailed: null, replied: null, meetings: null, won: null, state: "growing", suggestPause: null });
  });
});

// ── the database ────────────────────────────────────────────────────────────

type Call = { table: string; verb: string; filters: Array<[string, ...unknown[]]>; values?: unknown };
type Answer = { data?: unknown; error?: { code?: string; message?: string } | null };

/** A pretend database: every request is written down, and answered by `answer`. */
function fakeDb(answer: (call: Call) => Answer) {
  const calls: Call[] = [];
  const builder = (call: Call) => {
    const b: Record<string, unknown> = {};
    for (const op of ["eq", "in", "is", "not", "or", "like", "order", "limit", "range", "gte"]) {
      b[op] = (...args: unknown[]) => { call.filters.push([op, ...args]); return b; };
    }
    b.select = (columns?: string) => { if (call.verb === "from") { call.verb = "select"; call.values = columns; } return b; };
    b.update = (values: unknown) => { call.verb = "update"; call.values = values; return b; };
    b.insert = (values: unknown) => { call.verb = "insert"; call.values = values; return b; };
    b.maybeSingle = () => b;
    b.then = (ok: (v: Answer) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data: null, error: null, ...answer(call) }).then(ok, bad);
    return b;
  };
  const sb = { from: (table: string) => { const call: Call = { table, verb: "from", filters: [] }; calls.push(call); return builder(call); } } as unknown as SupabaseClient;
  return { sb, calls };
}
const has = (call: Call, op: string, column: string, value?: unknown) => call.filters.some((f) => f[0] === op && f[1] === column && (value === undefined || JSON.stringify(f[2]) === JSON.stringify(value)));

describe("reading the board from the database", () => {
  const SEARCHES = [{ id: S1, name: "Dental clinics in the UK", auto_enabled: true, last_run_at: "2026-12-10T06:00:00Z", total_added: 4 }];

  it("stays inside the workspace, and adds up what the runs of each search used", async () => {
    const db = fakeDb((call) => {
      if (call.table === "crm_lead_searches") return { data: SEARCHES };
      if (call.table === "crm_contacts") return { data: [{ id: "a1", lead_search_id: S1 }, { id: "a2", lead_search_id: S1 }] };
      // Campaign emails carry no label here: that place is skipped, and the other one is used.
      if (call.table === "email_messages" && has(call, "eq", "reply_label")) return { error: { code: "42703", message: "column email_messages.reply_label does not exist" } };
      if (call.table === "email_messages") return { data: [{ contact_id: "a1", replied_at: "2026-12-09T10:00:00Z" }, { contact_id: "a2", replied_at: null }] };
      if (call.table === "crm_lead_emails") return { data: [{ contact_id: "a2", replied_at: null }] };
      if (call.table === "crm_meetings") return { data: [{ contact_id: "a1" }] };
      if (call.table === "crm_deals") return { data: [] };
      if (call.table === "crm_email_replies") return { data: [{ contact_id: "a1" }] };
      if (call.table === "credit_ledger") {
        if (!has(call, "like", "ref", "leads-auto:%")) return { data: [] };
        return { data: [
          { kind: "spend", credits: -400, ref: `leads-auto:${S1}:x1` },
          { kind: "refund", credits: 400, ref: `leads-auto:${S1}:x1` },
          { kind: "spend", credits: -80, ref: `leads-auto:${S1}:x2` },
          // Another workspace's search, and a line that names no search: not this board's.
          { kind: "spend", credits: -999, ref: `leads-auto:${S2}:x3` },
          { kind: "spend", credits: -999, ref: "leads:x4" },
        ] };
      }
      return { data: [] };
    });
    const rows = await supabaseGroupsStore(db.sb).resultRows(ORG, WS);
    expect(rows.leads).toEqual([{ id: "a1", searchId: S1 }, { id: "a2", searchId: S1 }]);
    expect(rows.emailed?.sort()).toEqual(["a1", "a2"]);
    expect(rows.replied).toEqual(["a1"]);
    expect(rows.meetings).toEqual(["a1"]);
    expect(rows.won).toEqual([]);
    expect(rows.interested).toEqual(["a1"]);
    expect(rows.spent).toEqual({ [S1]: 80 });
    // Every read of the CRM names the organisation or the workspace it is for.
    for (const call of db.calls) expect(has(call, "eq", "organization_id", ORG) || has(call, "eq", "workspace_id", WS), call.table).toBe(true);
    const found = db.calls.find((c) => c.table === "crm_contacts") as Call;
    expect(has(found, "eq", "workspace_id", WS) && has(found, "in", "lead_search_id", [S1])).toBe(true);
  });

  it("says it does not know who found whom before the database is updated, and nothing about labels that are not there", async () => {
    const db = fakeDb((call) => {
      if (call.table === "crm_lead_searches") return { data: SEARCHES };
      if (call.table === "crm_contacts") return { error: { code: "42703", message: "column crm_contacts.lead_search_id does not exist" } };
      if (call.table === "credit_ledger") return { data: [] };
      return { data: [] };
    });
    const rows = await supabaseGroupsStore(db.sb).resultRows(ORG, WS);
    expect(rows).toMatchObject({ leads: null, emailed: null, replied: null, interested: null, meetings: null, won: null, spent: {} });
    expect(boardOf(rows).tracked).toBe(false);

    const noLabels = fakeDb((call) => {
      if (call.table === "crm_lead_searches") return { data: SEARCHES };
      if (call.table === "crm_contacts") return { data: [{ id: "a1", lead_search_id: S1 }] };
      if (call.table === "crm_email_replies" || (call.table === "email_messages" && has(call, "eq", "reply_label"))) return { error: { code: "42703", message: "column does not exist" } };
      return { data: [] };
    });
    expect((await supabaseGroupsStore(noLabels.sb).resultRows(ORG, WS)).interested).toBeNull();
  });

  it("has nothing to show before saved searches exist", async () => {
    const db = fakeDb(() => ({ error: { code: "42P01", message: 'relation "crm_lead_searches" does not exist' } }));
    expect(boardOf(await supabaseGroupsStore(db.sb).resultRows(ORG, WS))).toEqual({ groups: [], tracked: false, partial: false });
  });
});

describe("the companies of the Won deals", () => {
  it("are read for the workspace only: the deal's own company, else the company of its person", async () => {
    const db = fakeDb((call) => {
      if (call.table === "crm_deals") return { data: [{ company_id: "c1", contact_id: "p1" }, { company_id: null, contact_id: "p2" }, { company_id: "c1", contact_id: null }] };
      if (call.table === "crm_contacts") return { data: [{ id: "p1", company_id: "c9", job_title: "Practice Manager" }, { id: "p2", company_id: "c2", job_title: "Owner" }] };
      if (call.table === "crm_companies") return { data: [
        { id: "c2", name: "Kestrel Gym", website: "https://www.Kestrel.example/join", industry: "Health, Wellness & Fitness", company_size: "1-10", country: "United Kingdom", city: "York" },
        { id: "c1", name: "Harbour Dental", website: null, industry: null, company_size: null, country: null, city: null },
      ] };
      return { data: [] };
    });
    const won = await supabaseGroupsStore(db.sb).wonCompanies(ORG, WS);
    expect(won.companies).toEqual([
      { id: "c1", name: "Harbour Dental", website: "", industry: "", size: "", country: "", city: "" },
      { id: "c2", name: "Kestrel Gym", website: "kestrel.example", industry: "health, wellness & fitness", size: "1-10", country: "United Kingdom", city: "York" },
    ]);
    expect(won.titles).toEqual(["Practice Manager", "Owner"]);
    const deals = db.calls[0];
    expect(has(deals, "eq", "organization_id", ORG) && has(deals, "eq", "workspace_id", WS) && has(deals, "eq", "status", "won")).toBe(true);
    for (const call of db.calls) expect(has(call, "eq", "workspace_id", WS), call.table).toBe(true);
  });

  it("keeps a looked-up fact only where the CRM had nothing", async () => {
    const db = fakeDb(() => ({ data: null }));
    await supabaseGroupsStore(db.sb).fillCompany(ORG, WS, "c1", { industry: "hospital & health care", country: "United Kingdom" });
    expect(db.calls.map((c) => c.values)).toEqual([{ industry: "hospital & health care" }, { country: "United Kingdom" }]);
    for (const call of db.calls) {
      expect(call.verb).toBe("update");
      expect(has(call, "eq", "id", "c1") && has(call, "eq", "organization_id", ORG) && has(call, "eq", "workspace_id", WS)).toBe(true);
    }
    expect(has(db.calls[0], "or", "industry.is.null,industry.eq.")).toBe(true);
  });
});

describe("the route", () => {
  const deps = (rows: ResultRows | null): ProspectDeps => ({
    store: { workspaceOrg: async (id) => (id === WS ? ORG : null), orgRole: async (_o, user) => ({ [OWNER]: "owner", [ADMIN]: "admin", [MEMBER]: "member" })[user] ?? null },
    config: () => readProspectConfig({ [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: ORG }),
    fetch: (async () => { throw new Error("the board asks nobody outside"); }) as unknown as typeof fetch,
    credits: fakeCredits().credits,
    groups: rows ? { knownWebsite: async () => "", wonCompanies: async () => ({ companies: [], titles: [] }), crmDomains: async () => [], fillCompany: async () => undefined, resultRows: async () => rows } : undefined,
  });
  const ask = (d: ProspectDeps, user: string) => route(d, { method: "GET", path: ["prospects", "results"], body: {}, query: { workspaceId: WS }, user: { id: user } });

  it("is for the people who may find leads, with or without buyer groups, and costs nothing", async () => {
    for (const user of [OWNER, ADMIN]) {
      const out = await ask(deps(ROWS), user);
      expect(out.status).toBe(200);
      expect((out.json as GroupResults).groups.map((g) => g.state)).toEqual(["working", "growing", "new"]);
    }
    expect(await ask(deps(ROWS), MEMBER)).toEqual({ status: 403, json: { error: ADMINS_ONLY_MESSAGE } });
    expect((await ask(deps(null), OWNER)).json).toEqual({ groups: [], tracked: true, partial: false });
  });
});

describe("a search made from a saved search", () => {
  it("names the search in what it charges, so the board can say what the search cost", async () => {
    const wallet = fakeCredits();
    const d: ProspectDeps = {
      store: { workspaceOrg: async () => ORG, orgRole: async () => "owner" },
      config: () => readProspectConfig({ [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: ORG }),
      fetch: (async () => new Response(JSON.stringify({ total: 1, data: [{ id: "p1", first_name: "Priya", work_email: "priya@harbour.example" }] }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch,
      credits: wallet.credits,
    };
    const search = (body: Record<string, unknown>) => route(d, { method: "POST", path: ["prospects", "search"], body: { workspaceId: WS, filters: { titles: ["Practice Manager"] }, perPage: 10, ...body }, user: { id: OWNER } });
    expect((await search({ searchId: S1.toUpperCase() })).status).toBe(200);
    const refs = wallet.entries.map((e) => ("ref" in e ? e.ref ?? "" : ""));
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(SEARCH_REF.exec(ref)?.[2]).toBe(S1);

    wallet.clear();
    // Anything that is not the id of a search names none.
    expect((await search({ searchId: "'; drop table" })).status).toBe(200);
    expect(wallet.entries.every((e) => "ref" in e && /^leads:/.test(e.ref ?? ""))).toBe(true);
  });
});

describe("a person found by a saved search", () => {
  const LEAD: NewLead = {
    organizationId: ORG, workspaceId: WS, ownerId: OWNER, companyId: null, firstName: "Priya", lastName: "Nair", email: "priya@harbour.example", phone: null,
    jobTitle: "Practice Manager", source: "Lead search", category: "Dentists", customFields: {}, searchId: S1,
  };

  it("carries the search that found them", async () => {
    const db = fakeDb(() => ({}));
    await supabaseAutoStore(db.sb).insertLead(LEAD);
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0].values).toMatchObject({ first_name: "Priya", lead_search_id: S1, is_prospect: true });
  });

  it("is still added while the database cannot say which search it was", async () => {
    const db = fakeDb((call) => ("lead_search_id" in (call.values as object) ? { error: { code: "PGRST204", message: "Could not find the 'lead_search_id' column of 'crm_contacts' in the schema cache" } } : {}));
    await supabaseAutoStore(db.sb).insertLead(LEAD);
    expect(db.calls).toHaveLength(2);
    expect(db.calls[1].values).toMatchObject({ first_name: "Priya", is_prospect: true });
    expect(db.calls[1].values).not.toHaveProperty("lead_search_id");
  });
});
