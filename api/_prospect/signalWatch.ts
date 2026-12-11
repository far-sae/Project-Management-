import { AppError } from "../_signroom/errors.js";
import { CREDITS_UNKNOWN_MESSAGE, newRef, type Credits } from "../_credits/credits.js";
import { OUT_OF_CREDITS_MESSAGE } from "../_credits/shared/actions.js";
import { prospectWallet, type EveryTeam, type ProspectConfig } from "./config.js";
import { PdlError } from "./pdl.js";
import { companyKeyOf } from "./shared/lead.js";
import { SIGNAL_TAG, type SignalKind, type SignalSettings } from "./shared/signals.js";
import { domainOf, pdlJobChanges, pdlJobPostings, pdlPeopleNow, pdlVersions, type JobPosting, type PersonNow } from "./signalPdl.js";

/**
 * Watching for buying signals. A workspace that switched it on is looked at
 * once a day, for the leads and the companies it has in the CRM already:
 *
 *  - a lead who changed job ("Elena Rossi moved to Northwind Studio as Head of Sales");
 *  - a company that is hiring ("Kestrel Gym is hiring a Marketing Manager").
 *
 * Each one becomes a signal: a line on the CRM, a tag on the lead, and a
 * follow-up when a person presses "Make a task" (or by itself, for the lead's
 * owner, when the workspace asked for that). Nothing is emailed, and no lead is
 * changed: a person reads the signal and decides.
 *
 * It spends credits with nobody watching, so it is bound on every side, like
 * the saved searches (auto.ts):
 *  - off unless a workspace switched it on;
 *  - at most the workspace's own number of signals a day and a month;
 *  - one credit action ("lead_found") for each signal found, and nothing for a
 *    look that found none: what is taken before the provider is asked is given
 *    back, and only the signals are charged;
 *  - only teams that may find leads (the named ones, or every team once credits are on);
 *  - nobody on the do-not-contact list is looked up, and nobody of another workspace.
 * What a run did is written on the workspace's settings, in words the owner reads.
 */

/** A workspace is due again when it has not been looked at for this long (once a day, see auto.ts). */
export const WATCH_EVERY_HOURS = 20;
/** One workspace a call: the function has 60 seconds. */
const WORKSPACES_A_RUN = 1;
/** The most people looked up, and the most postings asked for, in one run (each costs us a credit at the provider). */
export const LOOKUPS_A_RUN = 25;
/** The first look for job postings goes this many days back. */
export const HIRING_FIRST_DAYS = 30;
/** A workspace with more leads than this is not watched in full. */
export const LEADS_MAX = 20_000;

export type WatchSettings = SignalSettings & {
  workspaceId: string;
  organizationId: string;
  /** The data version the job changes were last looked at for, and the people still to look up. */
  jobVersion: string | null;
  jobPending: string[];
  /** Job postings were looked at up to this day (YYYY-MM-DD). */
  hiringSince: string | null;
  /** Who switched it on: whose team pays. */
  updatedBy: string | null;
};

/** A lead that can be watched: one that was found with People Data Labs, so it has an id there. */
export type WatchLead = {
  id: string;
  pdlId: string;
  name: string;
  email: string | null;
  jobTitle: string | null;
  companyId: string | null;
  companyName: string | null;
  ownerId: string | null;
};
export type WatchCompany = { id: string; name: string; domain: string; ownerId: string | null };

export type NewSignal = {
  organizationId: string;
  workspaceId: string;
  kind: SignalKind;
  contactId: string | null;
  companyId: string | null;
  summary: string;
  detail: Record<string, string>;
  dedupeKey: string;
  /** The tag for the lead, or for the leads of the company. */
  tag: string;
  /** Make the follow-up now, for this person. Null: a person presses "Make a task". */
  taskFor: string | null;
  taskDue: string;
};

export type WatchPatch = Partial<{ jobVersion: string; jobPending: string[]; hiringSince: string; hiringAccess: "yes" | "no" }>;

export type WatchStore = {
  /** Workspaces that are switched on and were not looked at since `before`, the longest-waiting first. */
  due(before: string, limit: number): Promise<WatchSettings[]>;
  /** How many signals the workspace got since this day (YYYY-MM-DD), that day counted. */
  foundSince(workspaceId: string, day: string): Promise<number>;
  leads(organizationId: string, workspaceId: string): Promise<WatchLead[]>;
  companies(organizationId: string, workspaceId: string): Promise<WatchCompany[]>;
  /** Which of these emails are on the organisation's do-not-contact list. */
  blocked(organizationId: string, emails: string[]): Promise<Set<string>>;
  /** Writes the signal, with its tag and (when asked) its follow-up. False when it was there already. */
  addSignal(signal: NewSignal): Promise<boolean>;
  /** The run's end: when, what it found, the note, and where it stopped. */
  finish(workspaceId: string, run: { at: string; found: number; note: string; patch: WatchPatch }): Promise<void>;
};

export type WatchDeps = {
  store: WatchStore;
  config: () => ProspectConfig | null;
  fetch: typeof fetch;
  now: () => Date;
  credits?: Credits;
  everyTeam?: EveryTeam;
};

type Step = { found: number; note: string; patch: WatchPatch; stop?: boolean };
type Payer = { organizationId: string; workspaceId: string; userId: string | null };

const day = (d: Date): string => d.toISOString().slice(0, 10);
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const sameText = (a: string | null | undefined, b: string | null | undefined): boolean => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
const titleCase = (s: string): string => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const article = (word: string): string => (/^[aeiou]/i.test(word) ? "an" : "a");

/** A customer reads these: what happened to their watch, never whose service it is. */
function pdlNote(e: PdlError, what: string): string {
  console.error("[signals] the provider answered", e.status);
  if (e.status === 429) return `${what} could not be looked at today: too many requests. It will try again tomorrow.`;
  return `${what} could not be looked at today. It will try again tomorrow.`;
}

/** What a failed charge leaves as the note, or null when it is not a credits problem. */
function creditsNote(e: unknown): string | null {
  if (e instanceof AppError && e.status === 402) return OUT_OF_CREDITS_MESSAGE;
  if (e instanceof AppError && e.message === CREDITS_UNKNOWN_MESSAGE) return "The team's credits could not be checked today. It will try again tomorrow.";
  return null;
}

/** The sentence for a lead whose job changed, or null when what they have now is what the CRM says already. */
export function jobChangeOf(lead: WatchLead, now: PersonNow): { summary: string; detail: Record<string, string> } | null {
  const moved = now.company !== "" && companyKeyOf(now.company) !== companyKeyOf(lead.companyName ?? "");
  const newTitle = now.title !== "" && !sameText(now.title, lead.jobTitle);
  if (!moved && !newTitle) return null;
  const detail: Record<string, string> = { company: now.company, title: now.title, previousCompany: lead.companyName ?? "", previousTitle: lead.jobTitle ?? "" };
  if (moved) return { summary: `${lead.name} moved to ${now.company}${now.title ? ` as ${now.title}` : ""}`.slice(0, 300), detail };
  return { summary: `${lead.name} is now ${now.title}${now.company ? ` at ${now.company}` : ""}`.slice(0, 300), detail };
}

/**
 * Takes the credits for `units` look-ups before the provider is asked, runs
 * them, then gives the credits back and charges only the signals found.
 */
async function paidLook(credits: Credits, payer: Payer, units: number, look: () => Promise<number>): Promise<number> {
  const held = newRef(`signals:${payer.workspaceId}`);
  await credits.charge({ ...payer, action: "lead_found", units, ref: held, note: "Buying signals" });
  let found = 0;
  try {
    found = await look();
  } finally {
    await credits.refund(held);
    if (found > 0) await credits.settle({ ...payer, action: "lead_found", units: found, ref: newRef(`signals:${payer.workspaceId}`), note: "Buying signals" });
  }
  return found;
}

/** Leads who changed job. `left`: how many signals the limits still allow. */
async function jobChanges(d: WatchDeps, config: ProspectConfig, credits: Credits, s: WatchSettings, payer: Payer, left: number): Promise<Step> {
  const patch: WatchPatch = {};
  let pending = s.jobPending;
  let leads: WatchLead[] | null = null;
  try {
    if (pending.length === 0) {
      const versions = await pdlVersions(d.fetch, config.key);
      // The data is renewed once a month: until then there is nothing new to learn.
      if (!versions || versions.current === s.jobVersion) return { found: 0, note: "", patch };
      leads = await d.store.leads(s.organizationId, s.workspaceId);
      pending = leads.length ? await pdlJobChanges(d.fetch, config.key, versions, leads.map((l) => l.pdlId)) : [];
      patch.jobVersion = versions.current;
      patch.jobPending = pending;
    }
    if (pending.length === 0) return { found: 0, note: "", patch };

    leads = leads ?? (await d.store.leads(s.organizationId, s.workspaceId));
    const byPdlId = new Map(leads.map((l) => [l.pdlId, l]));
    const batch = pending.slice(0, Math.min(left, LOOKUPS_A_RUN));
    const rest = pending.slice(batch.length);
    // Only people who are still leads here, and never somebody who asked to be deleted.
    const still = batch.flatMap((id) => (byPdlId.has(id) ? [byPdlId.get(id) as WatchLead] : []));
    const blocked = await d.store.blocked(s.organizationId, still.flatMap((l) => (l.email ? [l.email] : [])));
    const look = still.filter((l) => !l.email || !blocked.has(l.email.trim().toLowerCase()));
    if (look.length === 0) return { found: 0, note: "", patch: { ...patch, jobPending: rest } };

    const today = d.now();
    const found = await paidLook(credits, payer, look.length, async () => {
      const people = await pdlPeopleNow(d.fetch, config.key, look.map((l) => l.pdlId));
      let added = 0;
      for (const person of people) {
        const lead = byPdlId.get(person.id);
        const change = lead ? jobChangeOf(lead, person) : null;
        if (!lead || !change) continue;
        const ok = await d.store.addSignal({
          organizationId: s.organizationId, workspaceId: s.workspaceId, kind: "job_change", contactId: lead.id, companyId: null,
          summary: change.summary, detail: change.detail, dedupeKey: `job:${lead.id}:${patch.jobVersion ?? s.jobVersion ?? ""}`,
          tag: SIGNAL_TAG.job_change, taskFor: s.autoTasks ? lead.ownerId : null, taskDue: new Date(today.getTime() + 86_400_000).toISOString(),
        });
        if (ok) added += 1;
      }
      return added;
    });
    return { found, note: found > 0 ? `${count(found, "lead", "leads")} changed job.` : "", patch: { ...patch, jobPending: rest } };
  } catch (e) {
    // The people stay waiting: nothing was looked up, or it could not be finished.
    const waiting = { ...patch, jobPending: pending };
    const note = creditsNote(e);
    if (note) return { found: 0, note, patch: waiting, stop: true };
    if (e instanceof PdlError) return { found: 0, note: pdlNote(e, "Job changes"), patch: waiting };
    throw e;
  }
}

/** Companies that are hiring. */
async function hiring(d: WatchDeps, config: ProspectConfig, credits: Credits, s: WatchSettings, payer: Payer, left: number): Promise<Step> {
  const companies = (await d.store.companies(s.organizationId, s.workspaceId)).filter((c) => domainOf(c.domain));
  if (companies.length === 0) return { found: 0, note: "", patch: {} };
  const byDomain = new Map<string, WatchCompany>();
  for (const c of companies) if (!byDomain.has(domainOf(c.domain))) byDomain.set(domainOf(c.domain), c);
  const today = d.now();
  const since = s.hiringSince ?? day(new Date(today.getTime() - HIRING_FIRST_DAYS * 86_400_000));
  const size = Math.min(left, LOOKUPS_A_RUN);
  let postings: JobPosting[] = [];
  try {
    const found = await paidLook(credits, payer, size, async () => {
      postings = await pdlJobPostings(d.fetch, config.key, { domains: [...byDomain.keys()], titles: s.hiringTitles, since, size });
      let added = 0;
      for (const p of postings) {
        const company = byDomain.get(p.domain);
        if (!company) continue;
        const title = titleCase(p.title);
        const ok = await d.store.addSignal({
          organizationId: s.organizationId, workspaceId: s.workspaceId, kind: "hiring", contactId: null, companyId: company.id,
          summary: `${company.name} is hiring ${article(title)} ${title}`.slice(0, 300),
          detail: { title, ...(p.url ? { url: p.url } : {}), ...(p.firstSeen ? { firstSeen: p.firstSeen } : {}) },
          // The same job at the same company in the same month is one signal, however many postings there are.
          dedupeKey: `hire:${company.id}:${title.toLowerCase()}:${(p.firstSeen || day(today)).slice(0, 7)}`,
          tag: SIGNAL_TAG.hiring, taskFor: s.autoTasks ? company.ownerId : null, taskDue: new Date(today.getTime() + 86_400_000).toISOString(),
        });
        if (ok) added += 1;
      }
      return added;
    });
    // A full answer may have left postings behind: the next look starts at the newest one seen. Else: from today.
    const newest = postings.map((p) => p.firstSeen).filter(Boolean).sort().pop();
    const patch: WatchPatch = { hiringAccess: "yes", hiringSince: postings.length >= size && newest ? newest : day(today) };
    return { found, note: found > 0 ? `${count(found, "company is", "companies are")} hiring.` : "", patch };
  } catch (e) {
    const note = creditsNote(e);
    if (note) return { found: 0, note, patch: {}, stop: true };
    if (e instanceof PdlError) {
      // The account was not given job postings: the people who run the site are told on the settings page; a customer reads nothing.
      if (e.status === 401 || e.status === 403) {
        console.error("[signals] job postings are not switched on for the lead search account", e.status);
        return { found: 0, note: "", patch: { hiringAccess: "no" } };
      }
      return { found: 0, note: pdlNote(e, "Hiring"), patch: {} };
    }
    throw e;
  }
}

async function runOne(d: WatchDeps, config: ProspectConfig, s: WatchSettings): Promise<{ found: number; note: string; patch: WatchPatch }> {
  const credits = await prospectWallet(config, s.organizationId, d.credits, d.everyTeam);
  if (!credits) return { found: 0, note: "Buying signals are not switched on for this organisation.", patch: {} };
  const now = d.now();
  const today = await d.store.foundSince(s.workspaceId, day(now));
  const month = await d.store.foundSince(s.workspaceId, `${day(now).slice(0, 8)}01`);
  if (month >= s.monthlyCap) return { found: 0, note: "This month's limit of signals is reached.", patch: {} };
  if (today >= s.dailyCap) return { found: 0, note: "Today's limit of signals is reached.", patch: {} };
  let left = Math.min(s.dailyCap - today, s.monthlyCap - month);

  const payer: Payer = { organizationId: s.organizationId, workspaceId: s.workspaceId, userId: s.updatedBy };
  const notes: string[] = [];
  let found = 0;
  let patch: WatchPatch = {};
  for (const step of [s.jobChanges ? jobChanges : null, s.hiring ? hiring : null]) {
    if (!step || left <= 0) continue;
    const r = await step(d, config, credits, s, payer, left);
    found += r.found;
    left -= r.found;
    patch = { ...patch, ...r.patch };
    if (r.note) notes.push(r.note);
    if (r.stop) break;
  }
  return { found, note: notes.join(" ") || "Nothing new today.", patch };
}

/**
 * Looks at the workspaces that are due (one a call). A workspace always gets
 * its run written down, also when it failed, so one that cannot run is not
 * tried again every few minutes.
 */
export async function runSignalWatch(d: WatchDeps): Promise<{ ran: number; found: number }> {
  const config = d.config();
  if (!config) return { ran: 0, found: 0 };
  const before = new Date(d.now().getTime() - WATCH_EVERY_HOURS * 3_600_000).toISOString();
  const due = await d.store.due(before, WORKSPACES_A_RUN);
  let total = 0;
  for (const s of due) {
    let result: { found: number; note: string; patch: WatchPatch };
    try {
      result = await runOne(d, config, s);
    } catch (e) {
      // The name only: an error's text can carry what was sent.
      console.error("[signals] the watch failed", e instanceof Error ? e.name : "unknown");
      result = { found: 0, note: "The look for signals failed. It will try again tomorrow.", patch: {} };
    }
    total += result.found;
    await d.store.finish(s.workspaceId, { at: d.now().toISOString(), found: result.found, note: result.note.slice(0, 300), patch: result.patch });
  }
  return { ran: due.length, found: total };
}
