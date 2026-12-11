// @vitest-environment node
// A People Data Labs account on the free plan gets "true" where an email or a
// phone number would be. Such people cannot be written to, so they are not
// charged for, and the answer says the addresses are hidden.
import { describe, expect, it, vi } from "vitest";
import { pdlSearch } from "../../../api/_prospect/pdl";
import { readFilters } from "../../../api/_prospect/filters";
import { route, type ProspectDeps } from "../../../api/_prospect/router";
import { runAutoSearches, type AutoSearch, type AutoStore } from "../../../api/_prospect/auto";
import { ORGS_SETTING, PDL_KEY_SETTING, readProspectConfig } from "../../../api/_prospect/config";
import type { ProspectSearch } from "../../../api/_prospect/shared/types";
import { fakeCredits } from "../credits/fakeCredits";

const NOW = new Date("2026-12-11T10:00:00Z");
const ORG = "11111111-1111-4111-8111-111111111111";
const WS = "22222222-2222-4222-8222-222222222222";
const OWNER = "33333333-3333-4333-8333-333333333333";
const ENV = { [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: ORG };

const hidden = (id: string) => ({ id, first_name: id, last_name: "Test", job_title: "General Manager", work_email: true, mobile_phone: true, job_company_name: "Kestrel Gym", job_company_website: "kestrelgym.example" });
const answer = (data: unknown[]) => vi.fn(async () => new Response(JSON.stringify({ total: 40, data }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;

describe("People Data Labs on a plan that hides addresses", () => {
  it("says the addresses are hidden when it answers true for an email", async () => {
    const out = await pdlSearch(answer([hidden("a"), hidden("b")]), "k", readFilters({ titles: ["General Manager"] }), 10, null, NOW);
    expect(out.contactHidden).toBe(true);
    expect(out.people.map((p) => p.email)).toEqual(["", ""]);
  });

  it("does not say so when real addresses come back, or when a person simply has none", async () => {
    const real = { ...hidden("a"), work_email: "sam@kestrelgym.example", mobile_phone: null };
    const none = { ...hidden("b"), work_email: null, mobile_phone: null };
    expect((await pdlSearch(answer([real, none]), "k", readFilters({ titles: ["Owner"] }), 10, null, NOW)).contactHidden).toBe(false);
    expect((await pdlSearch(answer([none]), "k", readFilters({ titles: ["Owner"] }), 10, null, NOW)).contactHidden).toBe(false);
  });
});

describe("a search by hand when the addresses are hidden", () => {
  const run = async (data: unknown[], perPage: number) => {
    const wallet = fakeCredits();
    const deps: ProspectDeps = {
      store: { workspaceOrg: async () => ORG, orgRole: async () => "owner" },
      config: () => readProspectConfig(ENV), fetch: answer(data), credits: wallet.credits,
    };
    const out = await route(deps, { method: "POST", path: ["prospects", "search"], body: { workspaceId: WS, filters: { titles: ["General Manager"] }, perPage }, user: { id: OWNER } }, NOW);
    return { json: out.json as ProspectSearch, wallet };
  };

  it("charges nothing, and tells the page", async () => {
    const { json, wallet } = await run([hidden("a"), hidden("b")], 10);
    expect(json.contactHidden).toBe(true);
    expect(wallet.of("refund")).toHaveLength(1);
    expect(wallet.of("settle")).toEqual([]);
  });

  it("charges nothing for a whole page either", async () => {
    const { json, wallet } = await run(Array.from({ length: 10 }, (_, i) => hidden(`p${i}`)), 10);
    expect(json.contactHidden).toBe(true);
    expect(wallet.of("refund")).toHaveLength(1);
    expect(wallet.of("settle")).toEqual([]);
  });
});

describe("a saved search that runs by itself when the addresses are hidden", () => {
  it("adds nobody, charges nothing and writes down why", async () => {
    const wallet = fakeCredits();
    const notes: string[] = [];
    const search: AutoSearch = { id: "s1", organizationId: ORG, workspaceId: WS, name: "Gym managers", filters: { titles: ["General Manager"] }, dailyLimit: 10, category: "", createdBy: OWNER, totalAdded: 0 };
    const store: AutoStore = {
      dueSearches: async () => [search],
      knownLeads: async () => ({ apolloIds: new Set(), emails: new Set() }),
      addedSince: async () => 0,
      companyIds: async () => new Map(),
      insertLead: async () => { throw new Error("nobody may be added"); },
      finishRun: async (_id, run) => { notes.push(run.note); },
    };
    const out = await runAutoSearches({ store, config: () => readProspectConfig(ENV), fetch: answer([hidden("a"), hidden("b")]), now: () => NOW, credits: wallet.credits });
    expect(out).toEqual({ ran: 1, added: 0 });
    expect(wallet.of("settle")).toEqual([]);
    expect(wallet.of("refund")).toHaveLength(1);
    expect(notes[0]).toMatch(/Email addresses are not available/);
  });
});
