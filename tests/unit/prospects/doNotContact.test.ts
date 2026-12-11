// @vitest-environment node
// Somebody who asked to be deleted is never added again: by a search by hand,
// by a saved search that runs by itself, or by the public lead form. (The
// database keeps them out in any case: tests/sql/erasureAndSignals.test.ts.)
import { describe, expect, it, vi } from "vitest";
import { runAutoSearches, type AutoSearch, type AutoStore, type NewLead } from "../../../api/_prospect/auto";
import { ORGS_SETTING, PDL_KEY_SETTING, readProspectConfig } from "../../../api/_prospect/config";
import { doNotContactEmails } from "../../../api/_prospect/doNotContact";
import type { MxResolver } from "../../../api/_prospect/ownCheck";
import { route, type ProspectDeps } from "../../../api/_prospect/router";
import type { ProspectSearch } from "../../../api/_prospect/shared/types";
import { route as formRoute, type LeadFormDeps } from "../../../api/_leadForm/router";
import type { LeadFormStore, StoredForm } from "../../../api/_leadForm/store";
import { fakeCredits } from "../credits/fakeCredits";

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-11T09:00:00Z");
const ENV = { [PDL_KEY_SETTING]: "pdl-key", [ORGS_SETTING]: ORG };
const ERASED = "elena@northwind.example";

const person = (id: string, email: string) => ({ id, first_name: id, last_name: "Test", job_title: "Owner", work_email: email, job_company_name: "Kestrel Gym", job_company_website: "kestrelgym.example" });
const PEOPLE = [person("elena", "Elena@Northwind.example"), person("tom", "tom@kestrelgym.example")];
const fetchPeople = vi.fn(async () => new Response(JSON.stringify({ total: 2, data: PEOPLE }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
const dns: MxResolver = { mx: async (domain) => [{ exchange: `mx.${domain}`, priority: 10 }], a: async () => { throw Object.assign(new Error("x"), { code: "ENOTFOUND" }); } };
const onList = async (_org: string, emails: string[]) => new Set(emails.map((e) => e.toLowerCase()).filter((e) => e === ERASED));

describe("the do-not-contact list, asked from the server", () => {
  it("answers with the emails that are on it, lowercase, and with none when it cannot be asked", async () => {
    const rpc = vi.fn(async () => ({ data: { emails: ["Elena@Northwind.example"], phones: [] }, error: null }));
    expect(await doNotContactEmails({ rpc } as never, ORG, ["Elena@Northwind.example", "tom@kestrelgym.example", "not an email"])).toEqual(new Set([ERASED]));
    expect(rpc).toHaveBeenCalledWith("crm_do_not_contact_check", { p_org: ORG, p_emails: [ERASED, "tom@kestrelgym.example"], p_phones: [] });
    // Before the SQL is run there is no list.
    expect(await doNotContactEmails({ rpc: async () => ({ data: null, error: { code: "PGRST202" } }) } as never, ORG, [ERASED])).toEqual(new Set());
    expect(await doNotContactEmails({ rpc } as never, ORG, [])).toEqual(new Set());
  });
});

describe("a search by hand", () => {
  it("does not hand back somebody who asked to be deleted, and does not charge for them", async () => {
    const wallet = fakeCredits();
    const deps: ProspectDeps = {
      store: { workspaceOrg: async () => ORG, orgRole: async () => "owner" },
      config: () => readProspectConfig(ENV), fetch: fetchPeople, credits: wallet.credits, doNotContact: onList,
    };
    const out = await route(deps, { method: "POST", path: ["prospects", "search"], body: { workspaceId: WS, filters: { titles: ["Owner"] }, perPage: 10 }, user: { id: OWNER } }, NOW);
    expect(((out.json as ProspectSearch).found ?? []).map((p) => p.email)).toEqual(["tom@kestrelgym.example"]);
    expect((wallet.of("settle") as Array<{ action: string; units: number }>).map((e) => [e.action, e.units])).toEqual([["lead_found", 1]]);
  });
});

describe("a saved search that runs by itself", () => {
  it("never adds somebody who asked to be deleted", async () => {
    const added: NewLead[] = [];
    const search: AutoSearch = { id: "s1", organizationId: ORG, workspaceId: WS, name: "Gym owners", filters: { titles: ["Owner"] }, dailyLimit: 10, category: "", createdBy: OWNER, totalAdded: 0 };
    const store: AutoStore = {
      dueSearches: async () => [search],
      knownLeads: async () => ({ apolloIds: new Set(), emails: new Set() }),
      addedSince: async () => 0,
      companyIds: async () => new Map(),
      insertLead: async (lead) => { added.push(lead); },
      doNotContact: onList,
      finishRun: async () => undefined,
    };
    expect(await runAutoSearches({ store, config: () => readProspectConfig(ENV), fetch: fetchPeople, now: () => NOW, dns })).toEqual({ ran: 1, added: 1 });
    expect(added.map((l) => l.email)).toEqual(["tom@kestrelgym.example"]);
  });
});

describe("the public lead form", () => {
  const FORM = "0f000000-0000-4000-8000-000000000001";
  const form: StoredForm = {
    id: FORM, organizationId: ORG, workspaceId: WS, name: "Contact us", enabled: true, askPhone: true, askCompany: true, askMessage: true,
    heading: "Talk to us", intro: "", buttonLabel: "Send", thankYou: "Thank you.", source: "Website form", ownerId: OWNER, shareWith: [], shareNext: 0,
  };
  it("makes no lead and no company for somebody on the list, and the visitor reads the usual thank-you", async () => {
    const made: string[] = [];
    const submissions: string[] = [];
    const store: LeadFormStore = {
      form: async () => form,
      sentBySender: async () => 0,
      sentToForm: async () => 0,
      recordSubmission: async (_f, _s, result) => { submissions.push(result); },
      leadByEmail: async () => null,
      companyByName: async (_o, _w, name) => { made.push(`company:${name}`); return "company-1"; },
      insertLead: async (lead) => { made.push(`lead:${lead.email}`); return "lead-1"; },
      doNotContact: async (_org, email) => email === ERASED,
      note: async () => undefined,
      admins: async () => [OWNER],
      notify: async () => { made.push("notice"); },
      activeMembers: async () => [OWNER],
      takeTurn: async () => undefined,
    };
    const deps: LeadFormDeps = { store, now: () => NOW };
    const send = (email: string) => formRoute(deps, { method: "POST", formId: FORM, body: { name: "Elena Rossi", email, company: "Northwind Studio" }, senderHash: "visitor-1" });
    expect(await send("Elena@Northwind.example")).toEqual({ status: 200, json: { ok: true, thankYou: "Thank you." } });
    expect(made).toEqual([]);
    expect(submissions).toEqual(["refused"]);
    // Anybody else becomes a lead as before.
    await send("tom@kestrelgym.example");
    expect(made).toContain("lead:tom@kestrelgym.example");
  });
});
