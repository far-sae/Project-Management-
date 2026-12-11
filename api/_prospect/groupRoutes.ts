import { AiError, aiAppError, type AiDeps } from "../_automation/ai.js";
import { AI_OFF_MESSAGE } from "../_automation/messages.js";
import { billOf, newRef, type Credits } from "../_credits/credits.js";
import { AppError } from "../_signroom/errors.js";
import { readSite } from "../_social/autopilot/brain.js";
import { siteOf } from "../_social/shared/autopilot.js";
import { BUYER_GROUPS_CLOSED_MESSAGE, buyerGroupsOpen } from "./access.js";
import { pdlCompany, type CompanyFacts } from "./company.js";
import type { ProspectConfig } from "./config.js";
import { LIST_MAX, hasFilters, readFilters } from "./filters.js";
import { groupsFromClients, groupsFromSite } from "./groups.js";
import type { CrmCompany } from "./groupsStore.js";
import { isComplete, sharedFacts, titleCase, wonCompanyOf } from "./lookalike.js";
import { PdlError, pdlSearch } from "./pdl.js";
import { boardOf } from "./results.js";
import type { ProspectDeps, RouteRequest, RouteResult } from "./router.js";
import {
  COMPANY_ACTION, COUNT_ACTION, ENRICH_MAX, GROUPS_ACTION, GROUPS_MAX, NOTES_MAX, SITE_ACTION,
  type BuyerGroup, type GroupCount, type GroupCounts, type GroupResults, type GroupsDraft, type LookalikeDraft, type LookalikeFacts, type SiteNotes,
} from "./shared/groups.js";

/**
 * Buyer groups, lookalikes and the results board, reached under
 * /api/voice/prospects/ like the rest of Find leads (router.ts):
 *
 *   GET  groups/start?workspaceId=     the website written down for the workspace (free)
 *   POST groups/site                   the AI reads the person's own website (paid once)
 *   POST groups/draft                  the AI makes three to five buyer groups from the notes (paid once)
 *   POST groups/count                  how many people match each group (paid for each group somebody matches)
 *   GET  lookalike/facts?workspaceId=  the companies of the Won deals and what they share (free)
 *   POST lookalike/draft               `enrich`: look up the companies with a missing fact (paid for each one
 *                                      found); then the AI makes one to three groups like them (paid once)
 *   GET  results?workspaceId=          what became of the people each saved search found (free)
 *
 * Who: the same people as Find leads (the owner and admins), and for all but
 * `results` only with the part "Buyer groups and lookalikes (AI)" open for
 * them (access.ts). Nothing here saves a search, finds a lead or sends
 * anything: the page saves the groups the person ticked as ordinary saved
 * searches, under the person's own sign-in.
 *
 * Money: every paid step is taken before the work and given back when the
 * work gave nothing. What each step costs is in shared/groups.ts.
 */

export const WEBSITE_BAD_MESSAGE = "The website address does not look right. It should look like yourbusiness.com.";
export const SITE_UNREADABLE_MESSAGE = "Your website could not be read. Check the address and try again. Nothing was charged.";
export const NOTES_SHORT_MESSAGE = "There is too little about the business to find buyer groups. Read your website again.";
export const GROUPS_NOTHING_MESSAGE = "The AI found no group it could search for. Nothing was charged. Please try again.";
export const COUNT_BAD_MESSAGE = `Count between 1 and ${GROUPS_MAX} groups at a time, each with something to search by.`;
export const NO_WON_MESSAGE = "There is no Won deal with a company in this workspace yet. Win a deal first, or start from your website.";
export const GROUPS_OFF_MESSAGE = "Buyer groups are temporarily unavailable. Please try again in a minute.";

/** The fewest notes worth asking the AI about. */
const NOTES_MIN = 40;

type Helpers = {
  /** The organisation of the workspace, once the caller is its owner or an admin. */
  adminOrg: (d: ProspectDeps, r: RouteRequest, workspaceId: unknown) => Promise<string>;
  /** The settings and the wallet, once finding leads is set up and the organisation may use it. */
  readyConfig: (d: ProspectDeps, organizationId: string) => Promise<{ config: ProspectConfig; credits: Credits }>;
};

/** The organisation, once the person may find leads there and has buyer groups. Anybody else is refused before anything is read or paid. */
async function groupsOrg(d: ProspectDeps, h: Helpers, r: RouteRequest, workspaceId: unknown): Promise<string> {
  const organizationId = await h.adminOrg(d, r, workspaceId);
  const role = await d.store.orgRole(organizationId, r.user.id);
  if (role === "owner") return organizationId;
  let rows: Record<string, string> | null = null;
  try {
    rows = d.access ? await d.access(organizationId, r.user.id) : null;
  } catch {
    rows = null;
  }
  // Not knowing what the owner closed is a no: this spends credits.
  if (!rows || !buyerGroupsOpen(role, rows)) throw new AppError(BUYER_GROUPS_CLOSED_MESSAGE, 403);
  return organizationId;
}

const workspaceOf = (r: RouteRequest): string => String(r.method === "GET" ? r.query?.workspaceId ?? "" : r.body.workspaceId ?? "");
const payerOf = (organizationId: string, r: RouteRequest) => ({ organizationId, workspaceId: workspaceOf(r), userId: r.user.id });

/** The AI, or the sentence that it is off. Each use counts against the person's hourly limit. */
async function thinkerOf(d: ProspectDeps, r: RouteRequest): Promise<AiDeps> {
  if (!d.thinker?.claude) throw new AppError(AI_OFF_MESSAGE, 503);
  await d.ai?.spend(r.user.id);
  return d.thinker;
}

/** One piece of AI work: taken before the AI is asked, given back when it gave nothing. */
async function paid<T>(credits: Credits, payer: ReturnType<typeof payerOf>, action: typeof SITE_ACTION, what: string, work: () => Promise<T>): Promise<T> {
  const bill = billOf(credits, what);
  await bill.take({ ...payer, action });
  try {
    return await work();
  } catch (e) {
    await bill.undo();
    throw e instanceof AiError ? aiAppError(e) : e;
  }
}

async function start(d: ProspectDeps, h: Helpers, r: RouteRequest): Promise<RouteResult> {
  await groupsOrg(d, h, r, r.query?.workspaceId);
  let website = "";
  try {
    website = siteOf((await d.groups?.knownWebsite(workspaceOf(r))) ?? "")?.domain ?? "";
  } catch {
    website = "";
  }
  return { status: 200, json: { website } };
}

async function site(d: ProspectDeps, h: Helpers, r: RouteRequest): Promise<RouteResult> {
  const organizationId = await groupsOrg(d, h, r, r.body.workspaceId);
  const { credits } = await h.readyConfig(d, organizationId);
  const where = siteOf(typeof r.body.website === "string" ? r.body.website : "");
  if (!where) throw new AppError(WEBSITE_BAD_MESSAGE, 400);
  const ai = await thinkerOf(d, r);
  const notes = await paid(credits, payerOf(organizationId, r), SITE_ACTION, "groups-site", async () => {
    const read = await readSite(ai, { workspaceId: workspaceOf(r), feature: "web", userId: r.user.id }, where);
    // Nothing read: nothing is paid (the throw gives it back).
    if (!read) throw new AppError(SITE_UNREADABLE_MESSAGE, 422);
    return read;
  });
  const out: SiteNotes = { website: where.domain, notes };
  return { status: 200, json: out };
}

async function draft(d: ProspectDeps, h: Helpers, r: RouteRequest): Promise<RouteResult> {
  const organizationId = await groupsOrg(d, h, r, r.body.workspaceId);
  const { credits } = await h.readyConfig(d, organizationId);
  const notes = typeof r.body.notes === "string" ? r.body.notes.replace(/\s+/g, " ").trim().slice(0, NOTES_MAX) : "";
  if (notes.length < NOTES_MIN) throw new AppError(NOTES_SHORT_MESSAGE, 400);
  const ai = await thinkerOf(d, r);
  const groups = await paid(credits, payerOf(organizationId, r), GROUPS_ACTION, "groups-ai", async () => {
    const made = await groupsFromSite(ai, { workspaceId: workspaceOf(r), feature: "step", userId: r.user.id }, notes);
    if (made.length === 0) throw new AppError(GROUPS_NOTHING_MESSAGE, 422);
    return made;
  });
  const out: GroupsDraft = { groups };
  return { status: 200, json: out };
}

/**
 * How many people match each group. The data source has no free count: the
 * smallest search it takes returns one person with the count, and that person
 * is paid for. So a count costs what one found lead costs, and only for a
 * group that somebody matches. All the counts are taken first, so a team that
 * cannot pay is refused before the source is asked; what was not used comes back.
 */
async function count(d: ProspectDeps, h: Helpers, r: RouteRequest, now: Date): Promise<RouteResult> {
  const organizationId = await groupsOrg(d, h, r, r.body.workspaceId);
  const { config, credits } = await h.readyConfig(d, organizationId);
  const raw = Array.isArray(r.body.groups) ? r.body.groups : [];
  const filters = raw.map(readFilters);
  if (raw.length === 0 || raw.length > GROUPS_MAX || !filters.every(hasFilters)) throw new AppError(COUNT_BAD_MESSAGE, 400);
  const payer = payerOf(organizationId, r);
  const held = newRef("groups-count");
  await credits.charge({ ...payer, action: COUNT_ACTION, units: filters.length, ref: held });
  const counts: GroupCount[] = [];
  let found = 0;
  let stopped: unknown = null;
  for (const f of filters) {
    if (stopped) { counts.push({ total: null, sample: null }); continue; }
    try {
      const result = await pdlSearch(d.fetch, config.key, f, 1, null, now);
      const first = result.people[0];
      if (first) found += 1;
      counts.push({ total: result.total, sample: first ? { title: first.title, company: first.company?.name ?? "" } : null });
    } catch (e) {
      stopped = e;
      counts.push({ total: null, sample: null });
    }
  }
  if (found < filters.length) {
    await credits.refund(held);
    if (found > 0) await credits.settle({ ...payer, action: COUNT_ACTION, units: found, ref: newRef("groups-count") });
  }
  // Nothing was counted at all: the person is told why, as for a search.
  if (stopped && counts.every((c) => c.total === null)) throw stopped;
  if (stopped) console.error("[prospect] counting stopped part-way", stopped instanceof PdlError ? stopped.status : "unknown");
  const out: GroupCounts = { counts };
  return { status: 200, json: out };
}

async function facts(d: ProspectDeps, h: Helpers, r: RouteRequest): Promise<RouteResult> {
  const organizationId = await groupsOrg(d, h, r, r.query?.workspaceId);
  if (!d.groups) throw new AppError(GROUPS_OFF_MESSAGE, 503);
  const workspaceId = workspaceOf(r);
  const won = await d.groups.wonCompanies(organizationId, workspaceId);
  let website = "";
  try {
    website = siteOf(await d.groups.knownWebsite(workspaceId))?.domain ?? "";
  } catch {
    website = "";
  }
  const out: LookalikeFacts = {
    companies: won.companies.map(wonCompanyOf),
    shared: sharedFacts(won.companies, won.titles),
    canEnrich: Math.min(ENRICH_MAX, won.companies.filter((c) => !isComplete(c) && c.website).length),
    website,
  };
  return { status: 200, json: out };
}

/** What a look-up adds to a company: only the facts the CRM does not have. */
function missingFacts(c: CrmCompany, found: CompanyFacts): Partial<Pick<CrmCompany, "industry" | "size" | "country" | "city">> {
  const out: Partial<Pick<CrmCompany, "industry" | "size" | "country" | "city">> = {};
  if (!c.industry && found.industry) out.industry = found.industry;
  if (!c.size && found.size) out.size = found.size;
  if (!c.country && found.country) out.country = titleCase(found.country);
  if (!c.city && found.city) out.city = titleCase(found.city);
  return out;
}

/**
 * Looks up the won companies that lack a fact and have a website, at most
 * ENRICH_MAX. Paid like the counts: all taken first, what was not found comes
 * back. What was learned is written on the company (only where the CRM had
 * nothing), so it is never paid for again.
 */
async function enrich(d: ProspectDeps, config: ProspectConfig, credits: Credits, payer: ReturnType<typeof payerOf>, companies: CrmCompany[]): Promise<number> {
  const todo = companies.filter((c) => !isComplete(c) && c.website).slice(0, ENRICH_MAX);
  if (todo.length === 0) return 0;
  const held = newRef("groups-company");
  await credits.charge({ ...payer, action: COMPANY_ACTION, units: todo.length, ref: held });
  let found = 0;
  try {
    for (const c of todo) {
      const known = await pdlCompany(d.fetch, config.key, c.website);
      if (!known) continue;
      found += 1;
      const add = missingFacts(c, known);
      Object.assign(c, add);
      if (Object.keys(add).length > 0) {
        try {
          await d.groups?.fillCompany(payer.organizationId, payer.workspaceId, c.id, add);
        } catch {
          // The facts are still used for this run; they are only not kept.
          console.error("[prospect] a looked-up company could not be kept");
        }
      }
    }
  } catch (e) {
    // The source stopped: what was found so far is paid for and used; the rest is as it was.
    console.error("[prospect] looking companies up stopped part-way", e instanceof PdlError ? e.status : "unknown");
  }
  if (found < todo.length) {
    await credits.refund(held);
    if (found > 0) await credits.settle({ ...payer, action: COMPANY_ACTION, units: found, ref: newRef("groups-company") });
  }
  return found;
}

async function lookalike(d: ProspectDeps, h: Helpers, r: RouteRequest): Promise<RouteResult> {
  const organizationId = await groupsOrg(d, h, r, r.body.workspaceId);
  const { config, credits } = await h.readyConfig(d, organizationId);
  if (!d.groups) throw new AppError(GROUPS_OFF_MESSAGE, 503);
  const payer = payerOf(organizationId, r);
  const won = await d.groups.wonCompanies(organizationId, payer.workspaceId);
  if (won.companies.length === 0) throw new AppError(NO_WON_MESSAGE, 400);
  const ai = await thinkerOf(d, r);

  const enriched = r.body.enrich === true ? await enrich(d, config, credits, payer, won.companies) : 0;
  const shared = sharedFacts(won.companies, won.titles);
  const made = await paid(credits, payer, GROUPS_ACTION, "groups-ai", async () => {
    const groups = await groupsFromClients(ai, { workspaceId: payer.workspaceId, feature: "step", userId: r.user.id }, won.companies.map(wonCompanyOf), shared);
    if (groups.length === 0) throw new AppError(GROUPS_NOTHING_MESSAGE, 422);
    return groups;
  });

  // Companies that are in the CRM already are left out of every group: the won ones first, then the others, as many as a filter takes.
  const wonDomains = won.companies.map((c) => c.website).filter(Boolean);
  let others: string[] = [];
  try {
    others = await d.groups.crmDomains(organizationId, payer.workspaceId);
  } catch {
    others = [];
  }
  const leaveOut = [...new Set([...wonDomains, ...others])].slice(0, LIST_MAX);
  const groups: BuyerGroup[] = made.map((g) => ({ ...g, filters: readFilters({ ...g.filters, notDomains: leaveOut }) }));
  const out: LookalikeDraft = { groups, shared, enriched, leftOut: leaveOut.length };
  return { status: 200, json: out };
}

/** The results board follows Find leads itself: the owner and admins. It only reads. */
async function results(d: ProspectDeps, h: Helpers, r: RouteRequest): Promise<RouteResult> {
  const organizationId = await h.adminOrg(d, r, r.query?.workspaceId);
  const none: GroupResults = { groups: [], tracked: true, partial: false };
  if (!d.groups) return { status: 200, json: none };
  return { status: 200, json: boardOf(await d.groups.resultRows(organizationId, workspaceOf(r))) };
}

/** One of the routes above, or null when the path is not one of them. `path` starts with "prospects". */
export async function groupRoute(d: ProspectDeps, h: Helpers, r: RouteRequest, now: Date): Promise<RouteResult | null> {
  const [, a, b] = r.path;
  const at = r.path.length === 3 ? `${r.method} ${a}/${b}` : r.path.length === 2 ? `${r.method} ${a}` : "";
  if (at === "GET groups/start") return start(d, h, r);
  if (at === "POST groups/site") return site(d, h, r);
  if (at === "POST groups/draft") return draft(d, h, r);
  if (at === "POST groups/count") return count(d, h, r, now);
  if (at === "GET lookalike/facts") return facts(d, h, r);
  if (at === "POST lookalike/draft") return lookalike(d, h, r);
  if (at === "GET results") return results(d, h, r);
  return null;
}
