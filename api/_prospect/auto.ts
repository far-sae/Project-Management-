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
import { LookupRefused, checkPhones } from "./phoneLookup.js";
import type { CheckedPhone } from "./shared/phone.js";
import type { ProviderAccount } from "../_voice/numbersProvider.js";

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
 *    search by is not run;
 *  - phone numbers are checked (1 credit each) only when the search's own
 *    setting says so (off by default); a team that cannot pay for that still
 *    gets its people, unchecked. A number that is not real is not kept.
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
/** What a run writes down when the data provider's plan hides email addresses (it answers "true" where one would be). */
export const CONTACT_HIDDEN_NOTE = "Email addresses are not available right now, so nobody was added. Nothing was charged.";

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
  /** Check the new people's phone numbers too (1 credit each). Off when left out. */
  checkPhones?: boolean;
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
  /** What the phone check found, when the number was checked. */
  phoneCheck?: CheckedPhone | null;
  /** The saved search that found the person, so the results board can say what became of its people (migration 275). */
  searchId?: string;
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
  /** Which of these emails (lowercase) are on the organisation's do-not-contact list. Left out: none. */
  doNotContact?(organizationId: string, emails: string[]): Promise<Set<string>>;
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
  /** The site's phone account, for the searches that check phone numbers. Null (or left out) while calling is not set up. */
  phoneAccount?: () => ProviderAccount | null;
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
async function insertAll(d: AutoDeps, search: AutoSearch, leads: ProspectLead[], source: string, known: Known, phoneChecks: Map<string, CheckedPhone> = new Map()): Promise<number> {
  const companies = leads.flatMap((lead) => (lead.company ? [lead.company] : []));
  const companyIds = companies.length ? await d.store.companyIds(search.organizationId, search.workspaceId, companies, search.createdBy) : new Map<string, string>();
  let added = 0;
  for (const lead of leads) {
    await d.store.insertLead({
      organizationId: search.organizationId, workspaceId: search.workspaceId, ownerId: search.createdBy,
      companyId: lead.company ? companyIds.get(companyKeyOf(lead.company.name)) ?? null : null,
      firstName: lead.firstName, lastName: lead.lastName, email: lead.email, phone: lead.phone, jobTitle: lead.jobTitle,
      source, category: search.category.trim(), customFields: lead.customFields, searchId: search.id,
      ...(lead.phone && phoneChecks.get(lead.phone)?.checkedAt ? { phoneCheck: phoneChecks.get(lead.phone) } : {}),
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
  // The provider's plan hides the addresses: nobody can be added, so nothing is charged and the run says why.
  if (result.contactHidden) {
    await credits.refund(held);
    return { added: 0, note: CONTACT_HIDDEN_NOTE };
  }
  // Every lead that came back was paid for at the provider, added or not. All of them: what was taken is the payment.
  // Fewer: it is given back, and the people who came are charged.
  if (result.people.length < budget) {
    await credits.refund(held);
    if (result.people.length > 0) await credits.settle({ ...payer, action: "lead_found", units: result.people.length, ref: newRef(`leads-auto:${search.id}`) });
  }
  const found = count(result.people.length, "person was found", "people were found");
  // Somebody who asked to be deleted is never added again (the do-not-contact list, migration 279).
  const gone = d.store.doNotContact ? await d.store.doNotContact(search.organizationId, result.people.flatMap((p) => (p.email ? [p.email] : []))) : new Set<string>();
  const fresh = result.people.filter((p) => p.email !== "" && !known.emails.has(p.email.toLowerCase()) && !known.apolloIds.has(p.id) && !gone.has(p.email.toLowerCase()));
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
  const phones = search.checkPhones ? await checkAutoPhones(d, credits, search, payer, keep.flatMap((p) => (p.phone ? [p.phone] : []))) : { checks: new Map<string, CheckedPhone>(), note: "" };
  // A number that is not real is not kept; the person is, with their email.
  const invalid = (p: (typeof keep)[number]) => Boolean(p.phone) && phones.checks.get(p.phone ?? "")?.status === "invalid";
  const leads = keep.map((p) => pdlLeadOf(invalid(p) ? { ...p, phone: "" } : p, status.get(p.email.toLowerCase()) ?? "unknown", today));
  const added = await insertAll(d, search, leads, PDL_SOURCE, known, phones.checks);
  const failed = fresh.length - keep.length;
  const what = added > 0 ? `Added ${count(added, "new prospect", "new prospects")}` : "No new prospects were added";
  let note = `${what}. ${found}.`;
  if (failed > 0) note += ` ${count(failed, "email", "emails")} failed the check and ${failed === 1 ? "was" : "were"} left out.`;
  const notReal = keep.filter(invalid).length;
  if (notReal > 0) note += ` ${count(notReal, "phone number was", "phone numbers were")} not real and ${notReal === 1 ? "was" : "were"} left out.`;
  note += phones.note;
  return { added, note };
}

/**
 * The phone check of a search that asks for it: paid first (1 credit for each
 * number sent), given back for the numbers the phone company could not check.
 * It never stops the people from being added: without it they are added
 * unchecked, and the note says why.
 */
async function checkAutoPhones(
  d: AutoDeps, credits: Credits, search: AutoSearch, payer: { organizationId: string; workspaceId: string; userId: string | null }, numbers: string[],
): Promise<{ checks: Map<string, CheckedPhone>; note: string }> {
  const checks = new Map<string, CheckedPhone>();
  if (numbers.length === 0) return { checks, note: "" };
  const account = d.phoneAccount?.() ?? null;
  if (!account) {
    console.error("[prospect] phone numbers could not be checked: calling is not set up");
    return { checks, note: " Phone numbers were not checked today." };
  }
  const ref = newRef(`phone-auto:${search.id}`);
  let paid = false;
  try {
    const run = await checkPhones(account, numbers, {
      now: d.now(),
      pay: async (units) => {
        await credits.charge({ ...payer, action: "phone_check", units, ref });
        paid = true;
      },
    });
    if (run.answered < run.asked) {
      await credits.refund(ref);
      if (run.answered > 0) await credits.settle({ ...payer, action: "phone_check", units: run.answered, ref: newRef(`phone-auto:${search.id}`) });
    }
    for (const r of run.results) if (r.checkedAt) checks.set(r.number, r);
    return { checks, note: run.asked > 0 && run.answered === 0 ? " Phone numbers could not be checked today." : "" };
  } catch (e) {
    if (paid) await credits.refund(ref);
    if (e instanceof AppError && e.status === 402) return { checks: new Map(), note: " Phone numbers were not checked: your team is out of credits." };
    if (e instanceof LookupRefused) console.error("[prospect] the phone number check was refused", e.status);
    else console.error("[prospect] the phone number check failed", e instanceof Error ? e.name : "unknown");
    return { checks: new Map(), note: " Phone numbers could not be checked today." };
  }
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
