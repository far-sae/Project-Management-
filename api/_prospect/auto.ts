import { AppError } from "../_signroom/errors.js";
import { CREDITS_UNKNOWN_MESSAGE, newRef, type Credits } from "../_credits/credits.js";
import { OUT_OF_CREDITS_MESSAGE } from "../_credits/shared/actions.js";
import { hasFilters, readFilters } from "./filters.js";
import { prospectWallet, type EveryTeam, type ProspectConfig } from "./config.js";
import { systemResolver, type MxResolver } from "./ownCheck.js";
import { PdlError, pdlSearch } from "./pdl.js";
import { PDL_SOURCE, companyKeyOf, pdlLeadOf, type ProspectLead } from "./shared/lead.js";
import type { FullProspectFilters } from "./shared/types.js";
import { VerifyError, checkEmails } from "./verify.js";

/**
 * Finding leads by itself. A saved search (crm_lead_searches) that somebody
 * switched on is run once a day: the people it finds who are not leads yet
 * are found with People Data Labs (1 credit each), their emails are checked,
 * and the real ones are added to the CRM, in the search's
 * category, owned by the person who saved the search.
 *
 * It spends credits with nobody watching, so it is bound on every side:
 *  - off unless switched on, for each search;
 *  - at most the search's own number of new people a day, never above 50;
 *  - at most ORG_DAILY_MAX new people a day for a whole organisation;
 *  - only organisations named in LEADS_ALLOWED_ORGS, until credits are switched on: then every team, with its own credits;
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
  /** Domain lookups for our own email check. The system's when left out. */
  dns?: MxResolver;
  /** The team's credits: each lead that comes back and each address checked outside are charged to them. Nothing is charged when left out. */
  credits?: Credits;
  /** Every team may find leads once credits are switched on, paying from this wallet. Only the named teams when left out. */
  everyTeam?: EveryTeam;
};

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * What a search that could not run leaves as its note. A customer reads these,
 * so they say what happened to their search and never whose service it is or
 * how it is set up; that goes to the server's log, for the people who run the site.
 */
function pdlNote(e: PdlError): string {
  console.error("[prospect] the lead search answered", e.status);
  if (e.status === 400) return "This search could not be read. Open it, check the filters and save it again.";
  if (e.status === 429) return "Too many searches were made today. It will try again tomorrow.";
  return "Finding leads was not available today. It will try again tomorrow.";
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
async function runPdl(d: AutoDeps, config: ProspectConfig, credits: Credits, search: AutoSearch, filters: FullProspectFilters, budget: number, known: Known): Promise<{ added: number; note: string }> {
  const payer = { organizationId: search.organizationId, workspaceId: search.workspaceId, userId: search.createdBy };
  // The day's number of people is taken before the provider is asked: a team that cannot pay for them is not searched for today.
  const held = newRef(`leads-auto:${search.id}`);
  try {
    await credits.charge({ ...payer, action: "lead_found", units: budget, ref: held });
  } catch (e) {
    if (e instanceof AppError && e.status === 402) return { added: 0, note: OUT_OF_CREDITS_MESSAGE };
    if (e instanceof AppError && e.message === CREDITS_UNKNOWN_MESSAGE) return { added: 0, note: "The team's credits could not be checked today. It will try again tomorrow." };
    throw e;
  }
  let result: Awaited<ReturnType<typeof pdlSearch>>;
  try {
    result = await pdlSearch(d.fetch, config.key, filters, budget, null, d.now(), [...known.emails]);
  } catch (e) {
    await credits.refund(held);
    if (e instanceof PdlError) return { added: 0, note: pdlNote(e) };
    throw e;
  }
  // Every lead that came back was paid for at the provider, added or not. All of them: what was taken is the payment.
  // Fewer: it is given back, and the people who came are charged.
  if (result.people.length < budget) {
    await credits.refund(held);
    if (result.people.length > 0) await credits.settle({ ...payer, action: "lead_found", units: result.people.length, ref: newRef(`leads-auto:${search.id}`) });
  }
  const found = count(result.people.length, "person was found", "people were found");
  const fresh = result.people.filter((p) => p.email !== "" && !known.emails.has(p.email.toLowerCase()) && !known.apolloIds.has(p.id));
  if (fresh.length === 0) return { added: 0, note: "Nobody new matched today." };

  const today = d.now().toISOString().slice(0, 10);
  // Our own check always; MillionVerifier too when it is set up. Only addresses that pass are added.
  let status: Map<string, string>;
  const checkRef = newRef(`check-auto:${search.id}`);
  try {
    // The leads are paid for by now, so their check is settled and never refused.
    const pay = (addresses: number) => credits.settle({ ...payer, action: "email_check", units: addresses, ref: checkRef });
    const results = await checkEmails(d.fetch, d.dns ?? systemResolver, config.verifyKey ?? null, fresh.map((p) => p.email), pay);
    status = new Map(results.map((r) => [r.email.toLowerCase(), r.status]));
  } catch (e) {
    // The outside checker could not check: what was settled for it comes back.
    await credits.refund(checkRef);
    if (!(e instanceof VerifyError)) throw e;
    console.error("[prospect] the email check answered", e.kind);
    return { added: 0, note: "The emails could not be checked today, so nobody was added. It will try again tomorrow." };
  }
  const passes = (s: string | undefined) => s === "valid" || s === "domain_ok";
  const keep = fresh.filter((p) => passes(status.get(p.email.toLowerCase())));
  const added = await insertAll(d, search, keep.map((p) => pdlLeadOf(p, status.get(p.email.toLowerCase()) ?? "unknown", today)), PDL_SOURCE, known);
  const failed = fresh.length - keep.length;
  const what = added > 0 ? `Added ${count(added, "new prospect", "new prospects")}` : "No new prospects were added";
  let note = `${what}. ${found}.`;
  if (failed > 0) note += ` ${count(failed, "email", "emails")} failed the check and ${failed === 1 ? "was" : "were"} left out.`;
  return { added, note };
}

async function runOne(d: AutoDeps, config: ProspectConfig, search: AutoSearch): Promise<{ added: number; note: string }> {
  const credits = await prospectWallet(config, search.organizationId, d.credits, d.everyTeam);
  if (!credits) return { added: 0, note: "Finding leads is not switched on for this organisation." };
  const filters = readFilters(search.filters);
  if (!hasFilters(filters)) return { added: 0, note: "This search has nothing to search by. Open it, add a filter and save it again." };

  const dayAgo = new Date(d.now().getTime() - 24 * 3_600_000).toISOString();
  const left = ORG_DAILY_MAX - (await d.store.addedSince(search.organizationId, dayAgo));
  const budget = Math.min(Math.max(1, Math.min(SEARCH_DAILY_MAX, Math.floor(search.dailyLimit) || 1)), left);
  if (budget <= 0) return { added: 0, note: "Today's limit of new people for the whole organisation is reached." };

  const read = await d.store.knownLeads(search.organizationId, search.workspaceId);
  // Emails are compared without regard to capitals, however they were typed into the CRM.
  const known = { apolloIds: new Set(read.apolloIds), emails: new Set([...read.emails].map((email) => email.trim().toLowerCase())) };
  return runPdl(d, config, credits, search, filters, budget, known);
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
      result = await runOne(d, config, search);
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
