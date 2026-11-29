import { ApolloError, BATCH, hasFilters, readFilters, revealBatch, searchPeople } from "./apollo.js";
import { orgMayProspect, type ProspectConfig } from "./config.js";
import { PdlError, pdlSearch } from "./pdl.js";
import { APOLLO_SOURCE, PDL_SOURCE, companyKeyOf, leadOf, pdlLeadOf, type ProspectLead } from "./shared/lead.js";
import type { FullProspectFilters, RevealedPerson } from "./shared/types.js";
import { VerifyError, verifyEmails } from "./verify.js";

/**
 * Finding leads by itself. A saved search (crm_lead_searches) that somebody
 * switched on is run once a day: the people it finds who are not leads yet
 * are bought from Apollo (1 credit each) and added to the CRM, in the search's
 * category, owned by the person who saved the search.
 *
 * It spends credits with nobody watching, so it is bound on every side:
 *  - off unless switched on, for each search;
 *  - at most the search's own number of new people a day, never above 50;
 *  - at most ORG_DAILY_MAX new people a day for a whole organisation;
 *  - only organisations named in APOLLO_ALLOWED_ORGS;
 *  - never a phone number (8 credits each): those are asked for by hand;
 *  - nobody who is a lead already is paid for, and a search with nothing to
 *    search by is not run.
 * What a run did is written on the search, in words the owner reads.
 */

/** A search is due again when it has not run for this long: once a day, a little earlier each day so it does not drift later. */
export const AUTO_EVERY_HOURS = 20;
/** The most new people one search may add in a day, whatever its row says. */
export const SEARCH_DAILY_MAX = 50;
/** The most new people all the searches of one organisation may add in a day. */
export const ORG_DAILY_MAX = 100;
/** How many pages of people are looked through for new ones. */
const PAGES_MAX = 3;
const PAGE_SIZE = 100;
/** One search a call: the function has 60 seconds, and a search can take most of them. */
const SEARCHES_A_RUN = 1;

export type AutoSearch = {
  id: string;
  organizationId: string;
  workspaceId: string;
  name: string;
  /** As it was saved: read through readFilters() before use. */
  filters: unknown;
  dailyLimit: number;
  category: string;
  /** Who saved the search: the new leads are theirs. */
  createdBy: string | null;
  totalAdded: number;
};

export type NewLead = {
  organizationId: string;
  workspaceId: string;
  ownerId: string | null;
  companyId: string | null;
  firstName: string;
  lastName: string | null;
  email: string;
  phone: string | null;
  jobTitle: string | null;
  source: string;
  category: string;
  customFields: Record<string, string>;
};

export type CompanySeed = { name: string } & Record<string, unknown>;

export type AutoStore = {
  /** Searches that are switched on and have not run since `before`, the longest-waiting first. */
  dueSearches(before: string, limit: number): Promise<AutoSearch[]>;
  /** Who is a lead in the workspace already: by Apollo person, and by email (lowercase). */
  knownLeads(organizationId: string, workspaceId: string): Promise<{ apolloIds: Set<string>; emails: Set<string> }>;
  /** How many leads the organisation's searches added by themselves since `since`. */
  addedSince(organizationId: string, since: string): Promise<number>;
  /** The ids of these companies in the workspace, by companyKeyOf(name); the missing ones are created. */
  companyIds(organizationId: string, workspaceId: string, companies: CompanySeed[], ownerId: string | null): Promise<Map<string, string>>;
  insertLead(lead: NewLead): Promise<void>;
  finishRun(id: string, run: { at: string; added: number; note: string; totalAdded: number }): Promise<void>;
};

export type AutoDeps = {
  store: AutoStore;
  config: () => ProspectConfig | null;
  fetch: typeof fetch;
  now: () => Date;
};

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Apollo's answer as a sentence for the owner. Nothing Apollo wrote, and never the key. */
function apolloNote(e: ApolloError): string {
  if (e.status === 401 || e.status === 403) return "Apollo did not accept the key. It will try again tomorrow.";
  if (e.status === 429) return "Apollo's limit for this hour was reached. It will try again tomorrow.";
  if (e.status === 400 || e.status === 422) return "Apollo could not read this search. Open it, check the filters and save it again.";
  return "Apollo could not be reached. It will try again tomorrow.";
}

/** A person is worth adding when there is an email, and it is verified when only those were asked for. */
const usable = (p: RevealedPerson, verifiedOnly: boolean): boolean => p.email !== "" && (!verifiedOnly || p.emailStatus === "verified");

/** People Data Labs' answer as a sentence for the owner. */
function pdlNote(e: PdlError): string {
  if (e.status === 401 || e.status === 403) return "People Data Labs did not accept the key. It will try again tomorrow.";
  if (e.status === 402) return "Your People Data Labs credits are used up. It will try again tomorrow.";
  if (e.status === 429) return "People Data Labs' limit was reached. It will try again tomorrow.";
  if (e.status === 400) return "People Data Labs could not read this search. Open it, check the filters and save it again.";
  return "People Data Labs could not be reached. It will try again tomorrow.";
}

type Known = { apolloIds: Set<string>; emails: Set<string> };

/** Writes the leads, with their companies, and marks them known. */
async function insertAll(d: AutoDeps, search: AutoSearch, leads: ProspectLead[], source: string, known: Known): Promise<number> {
  const companies = leads.flatMap((lead) => (lead.company ? [lead.company] : []));
  const companyIds = companies.length ? await d.store.companyIds(search.organizationId, search.workspaceId, companies, search.createdBy) : new Map<string, string>();
  let added = 0;
  for (const lead of leads) {
    await d.store.insertLead({
      organizationId: search.organizationId, workspaceId: search.workspaceId, ownerId: search.createdBy,
      companyId: lead.company ? companyIds.get(companyKeyOf(lead.company.name)) ?? null : null,
      firstName: lead.firstName, lastName: lead.lastName, email: lead.email, phone: lead.phone, jobTitle: lead.jobTitle,
      source, category: search.category.trim(), customFields: lead.customFields,
    });
    known.emails.add(lead.email.toLowerCase());
    known.apolloIds.add(lead.apolloId);
    added += 1;
  }
  return added;
}

/**
 * People Data Labs: one search of at most the day's number of people (each one
 * costs a credit), leaving out everybody who is a lead already. Each email is
 * checked with MillionVerifier when it is set up, and only the real ones are
 * added.
 */
async function runPdl(d: AutoDeps, config: ProspectConfig, search: AutoSearch, filters: FullProspectFilters, budget: number, known: Known): Promise<{ added: number; note: string }> {
  let result: Awaited<ReturnType<typeof pdlSearch>>;
  try {
    result = await pdlSearch(d.fetch, config.key, filters, budget, null, d.now(), [...known.emails]);
  } catch (e) {
    if (e instanceof PdlError) return { added: 0, note: pdlNote(e) };
    throw e;
  }
  const spent = count(result.credits, "People Data Labs credit", "People Data Labs credits");
  const fresh = result.people.filter((p) => p.email !== "" && !known.emails.has(p.email.toLowerCase()) && !known.apolloIds.has(p.id));
  if (fresh.length === 0) return { added: 0, note: result.credits ? `Nobody new matched today (${spent} used).` : "Nobody new matched today." };

  const today = d.now().toISOString().slice(0, 10);
  let keep = fresh;
  let checked = false;
  if (config.verifyKey) {
    try {
      const results = await verifyEmails(d.fetch, config.verifyKey, fresh.map((p) => p.email));
      const valid = new Set(results.filter((r) => r.status === "valid").map((r) => r.email.toLowerCase()));
      keep = fresh.filter((p) => valid.has(p.email.toLowerCase()));
      checked = true;
    } catch (e) {
      if (!(e instanceof VerifyError)) throw e;
      const why = e.kind === "credits" ? "Your MillionVerifier credits are used up" : "MillionVerifier did not accept the key";
      return { added: 0, note: `${why}, so nobody was added. The search used ${spent}.` };
    }
  }
  const added = await insertAll(d, search, keep.map((p) => pdlLeadOf(p, checked ? "valid" : "not checked", today)), PDL_SOURCE, known);
  const failed = fresh.length - keep.length;
  const what = added > 0 ? `Added ${count(added, "new lead", "new leads")}` : "No new leads were added";
  let note = `${what}, using ${spent}.`;
  if (checked && failed > 0) note += ` ${count(failed, "email", "emails")} failed the check and ${failed === 1 ? "was" : "were"} left out.`;
  if (!checked) note += " Emails were not checked: set up MillionVerifier to check them.";
  return { added, note };
}

async function runOne(d: AutoDeps, key: string, config: ProspectConfig, search: AutoSearch): Promise<{ added: number; note: string }> {
  if (!orgMayProspect(config, search.organizationId)) return { added: 0, note: "Finding leads is not switched on for this organisation." };
  const filters = readFilters(search.filters);
  if (!hasFilters(filters)) return { added: 0, note: "This search has nothing to search by. Open it, add a filter and save it again." };

  const dayAgo = new Date(d.now().getTime() - 24 * 3_600_000).toISOString();
  const left = ORG_DAILY_MAX - (await d.store.addedSince(search.organizationId, dayAgo));
  const budget = Math.min(Math.max(1, Math.min(SEARCH_DAILY_MAX, Math.floor(search.dailyLimit) || 1)), left);
  if (budget <= 0) return { added: 0, note: "Today's limit of new leads for the whole organisation is reached." };

  const read = await d.store.knownLeads(search.organizationId, search.workspaceId);
  // Emails are compared without regard to capitals, however they were typed into the CRM.
  const known = { apolloIds: new Set(read.apolloIds), emails: new Set([...read.emails].map((email) => email.trim().toLowerCase())) };
  if (config.source === "pdl") return runPdl(d, config, search, filters, budget, known);

  // People who are not leads yet and whom Apollo has an email of. Looking is free.
  const wanted: string[] = [];
  try {
    for (let page = 1; page <= PAGES_MAX && wanted.length < budget; page += 1) {
      const found = await searchPeople(d.fetch, key, filters, page, PAGE_SIZE);
      for (const person of found.people) {
        if (wanted.length === budget) break;
        if (person.hasEmail && !known.apolloIds.has(person.id) && !wanted.includes(person.id)) wanted.push(person.id);
      }
      if (found.people.length < PAGE_SIZE) break;
    }
  } catch (e) {
    if (e instanceof ApolloError) return { added: 0, note: apolloNote(e) };
    throw e;
  }
  if (wanted.length === 0) return { added: 0, note: "Nobody new matched today." };

  // Buying is what costs: ten people a request, and what was bought before a failure is kept.
  let added = 0;
  let credits = 0;
  let stopped = false;
  for (let i = 0; i < wanted.length; i += BATCH) {
    let bought: Awaited<ReturnType<typeof revealBatch>>;
    try {
      bought = await revealBatch(d.fetch, key, wanted.slice(i, i + BATCH), false);
    } catch (e) {
      if (!(e instanceof ApolloError)) throw e;
      if (added === 0 && credits === 0) return { added: 0, note: apolloNote(e) };
      stopped = true;
      break;
    }
    credits += bought.credits;
    const fresh = bought.people.filter((p) => usable(p, filters.verifiedOnly) && !known.emails.has(p.email.toLowerCase()));
    const leads = fresh.map(leadOf);
    const companies = leads.flatMap((lead) => (lead.company ? [lead.company] : []));
    const companyIds = companies.length ? await d.store.companyIds(search.organizationId, search.workspaceId, companies, search.createdBy) : new Map<string, string>();
    for (const lead of leads) {
      await d.store.insertLead({
        organizationId: search.organizationId, workspaceId: search.workspaceId, ownerId: search.createdBy,
        companyId: lead.company ? companyIds.get(companyKeyOf(lead.company.name)) ?? null : null,
        firstName: lead.firstName, lastName: lead.lastName, email: lead.email, phone: lead.phone, jobTitle: lead.jobTitle,
        source: APOLLO_SOURCE, category: search.category.trim(), customFields: lead.customFields,
      });
      // Nobody is added twice within one run either.
      known.emails.add(lead.email.toLowerCase());
      known.apolloIds.add(lead.apolloId);
      added += 1;
    }
  }

  const what = added > 0 ? `Added ${count(added, "new lead", "new leads")}` : "No new leads were added";
  const note = `${what}, using ${count(credits, "Apollo credit", "Apollo credits")}.${stopped ? " It stopped early and will go on tomorrow." : ""}`;
  return { added, note };
}

/**
 * Runs the searches that are due (one a call). Returns how many ran and how
 * many leads they added. A search always gets its run written down, also when
 * it failed, so one that cannot run is not tried again every few minutes.
 */
export async function runAutoSearches(d: AutoDeps): Promise<{ ran: number; added: number }> {
  const config = d.config();
  if (!config) return { ran: 0, added: 0 };
  const before = new Date(d.now().getTime() - AUTO_EVERY_HOURS * 3_600_000).toISOString();
  const due = await d.store.dueSearches(before, SEARCHES_A_RUN);
  let total = 0;
  for (const search of due) {
    let result: { added: number; note: string };
    try {
      result = await runOne(d, config.key, config, search);
    } catch (e) {
      // The name only: an error's text can carry what was sent.
      console.error("[prospect] auto search failed", e instanceof Error ? e.name : "unknown");
      result = { added: 0, note: "The run failed. It will try again tomorrow." };
    }
    total += result.added;
    await d.store.finishRun(search.id, { at: d.now().toISOString(), added: result.added, note: result.note.slice(0, 300), totalAdded: search.totalAdded + result.added });
  }
  return { ran: due.length, added: total };
}
