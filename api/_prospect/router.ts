import { billOf, newRef, type Credits } from "../_credits/credits.js";
import { AppError } from "../_signroom/errors.js";
import { hasFilters, readFilters } from "./filters.js";
import { ASSIST_TEXT_MAX, ASSIST_TOO_SHORT_MESSAGE, draftFilters, type AssistClaude } from "./assist.js";
import { AI_OFF_MESSAGE } from "../_automation/messages.js";
import { ORGS_SETTING, PDL_KEY_SETTING, VERIFY_KEY_SETTING, prospectWallet, type EveryTeam, type ProspectConfig } from "./config.js";
import { systemResolver, type MxResolver } from "./ownCheck.js";
import { PdlError, pdlSearch } from "./pdl.js";
import { VerifyError, checkEmails } from "./verify.js";
import type { ProspectAssist, ProspectSearch, ProspectSetup, ProspectVerify } from "./shared/types.js";

/**
 * Finding leads with People Data Labs, reached as /api/voice/prospects/<path>
 * (the calling function has the sign-in, the role check and room for it;
 * Vercel's plan allows no more functions).
 *
 *   GET  prospects/setup?workspaceId=   can leads be found from this workspace
 *   POST prospects/search               people who match, with their details (1 People Data Labs credit each)
 *   POST prospects/assist               filters filled in from a description in plain words (AI; nothing is searched)
 *   POST prospects/verify               check emails: our own check, then MillionVerifier when it is set up
 *
 * Only the owner and admins of the workspace's organisation, and only an
 * organisation named in LEADS_ALLOWED_ORGS. The server never writes a lead:
 * it hands the people back, and the page adds them under the person's own
 * permissions, as an import does.
 */

export type ProspectStore = {
  workspaceOrg(workspaceId: string): Promise<string | null>;
  /** The person's role in the organisation ("owner", "admin", ...), or null when they are not an active member. */
  orgRole(organizationId: string, userId: string): Promise<string | null>;
};

export type ProspectDeps = {
  store: ProspectStore;
  config: () => ProspectConfig | null;
  fetch: typeof fetch;
  /** Looks up a domain's mail servers, for our own email check. The system's when left out. */
  dns?: MxResolver;
  /**
   * The AI help. `spend` counts one use against the person's hourly limit and
   * throws when they are over it. Left out on a server that has none.
   */
  ai?: { claude: AssistClaude | null; spend: (userId: string) => Promise<void> };
  /** The team's credits: each lead that comes back, each address sent to the outside checker and the AI help are charged to them. Nothing is charged when left out. */
  credits?: Credits;
  /** Every team may find leads once credits are switched on, paying from this wallet. Only the named teams when left out. */
  everyTeam?: EveryTeam;
};

/** Who pays for a request: the workspace's organisation, with the person who asked. */
const payerOf = (organizationId: string, r: RouteRequest) => ({
  organizationId,
  workspaceId: typeof r.body.workspaceId === "string" ? r.body.workspaceId : null,
  userId: r.user.id,
});

export type RouteRequest = { method: string; path: string[]; body: Record<string, unknown>; query?: Record<string, string>; user: { id: string } };
export type RouteResult = { status: number; json?: unknown };

export const ADMINS_ONLY_MESSAGE = "Only the owner and admins can find leads.";
export const NOT_SET_UP_MESSAGE = `Finding leads is not set up yet: ${PDL_KEY_SETTING} (People Data Labs) is missing in Vercel's environment variables.`;
export const orgNotAllowedMessage = (organizationId: string): string =>
  `Finding leads is not switched on for this organisation: add ${organizationId} to ${ORGS_SETTING} in Vercel's environment variables.`;
export const NO_FILTER_MESSAGE = "Add at least one thing to search by: a job title, a place, a company or a keyword.";
export const PDL_KEY_REFUSED_MESSAGE = `People Data Labs did not accept the key. Check ${PDL_KEY_SETTING} in Vercel's environment variables.`;
export const PDL_CREDITS_MESSAGE = "Your People Data Labs credits are used up. Add more on your People Data Labs plan, then search again.";
export const PDL_LIMIT_MESSAGE = "People Data Labs allows a few searches a minute. Wait a minute and try again.";
export const PDL_SEARCH_REFUSED_MESSAGE = "People Data Labs could not read that search. Change what you search by and try again.";
export const PDL_UNREACHABLE_MESSAGE = "People Data Labs could not be reached. Please try again.";
export const VERIFY_KEY_REFUSED_MESSAGE = `MillionVerifier did not accept the key. Check ${VERIFY_KEY_SETTING} in Vercel's environment variables.`;
export const VERIFY_CREDITS_MESSAGE = "Your MillionVerifier credits are used up. Add more on MillionVerifier, then check again.";
/** The most emails one request may check. */
export const VERIFY_MAX = 100;
export const VERIFY_COUNT_MESSAGE = `Check between 1 and ${VERIFY_MAX} emails at a time.`;
/** How many people one search may return (each costs a credit). */
export const PDL_SIZES = [10, 25, 50, 100] as const;
/** How many lead emails a search may leave out. */
const EXCLUDE_MAX = 1000;

/** People Data Labs' answer as our own sentence. Nothing it wrote is passed on. */
function pdlProblem(e: PdlError): AppError {
  if (e.status === 401 || e.status === 403) return new AppError(PDL_KEY_REFUSED_MESSAGE, 502);
  if (e.status === 402) return new AppError(PDL_CREDITS_MESSAGE, 402);
  if (e.status === 429) return new AppError(PDL_LIMIT_MESSAGE, 429);
  if (e.status === 400) return new AppError(PDL_SEARCH_REFUSED_MESSAGE, 400);
  return new AppError(PDL_UNREACHABLE_MESSAGE, 502);
}

/** The organisation of the workspace, once the caller is its owner or an admin. Anybody else learns nothing. */
async function adminOrg(d: ProspectDeps, r: RouteRequest, workspaceId: unknown): Promise<string> {
  const id = typeof workspaceId === "string" && /^[0-9a-fA-F-]{36}$/.test(workspaceId) ? workspaceId : "";
  const organizationId = id ? await d.store.workspaceOrg(id) : null;
  const role = organizationId ? await d.store.orgRole(organizationId, r.user.id) : null;
  if (!organizationId || (role !== "owner" && role !== "admin")) throw new AppError(ADMINS_ONLY_MESSAGE, 403);
  return organizationId;
}

/** The settings and the wallet this organisation pays from, once the key is set and the organisation may use it. */
async function readyConfig(d: ProspectDeps, organizationId: string): Promise<{ config: ProspectConfig; credits: Credits }> {
  const config = d.config();
  if (!config) throw new AppError(NOT_SET_UP_MESSAGE, 503);
  const credits = await prospectWallet(config, organizationId, d.credits, d.everyTeam);
  if (!credits) throw new AppError(orgNotAllowedMessage(organizationId), 403);
  return { config, credits };
}

async function setup(d: ProspectDeps, r: RouteRequest): Promise<RouteResult> {
  const organizationId = await adminOrg(d, r, r.query?.workspaceId);
  const config = d.config();
  const out: ProspectSetup = !config
    ? { configured: false, ready: false, problem: NOT_SET_UP_MESSAGE }
    : (await prospectWallet(config, organizationId, d.credits, d.everyTeam))
      ? { configured: true, ready: true, problem: null, source: "pdl", verify: true, deepVerify: Boolean(config.verifyKey) }
      : { configured: true, ready: false, problem: orgNotAllowedMessage(organizationId) };
  return { status: 200, json: out };
}

async function search(d: ProspectDeps, r: RouteRequest, now: Date): Promise<RouteResult> {
  const organizationId = await adminOrg(d, r, r.body.workspaceId);
  const { config, credits } = await readyConfig(d, organizationId);
  const payer = payerOf(organizationId, r);
  const filters = readFilters(r.body.filters);
  if (!hasFilters(filters)) throw new AppError(NO_FILTER_MESSAGE, 400);
  const asked = Number(r.body.perPage);
  const size = (PDL_SIZES as readonly number[]).includes(asked) ? asked : 25;
  const token = typeof r.body.nextToken === "string" && r.body.nextToken.length <= 2000 ? r.body.nextToken : null;
  // Leads the workspace has already: left out, so they are not paid for again.
  const exclude = Array.isArray(r.body.excludeEmails)
    ? r.body.excludeEmails.filter((e): e is string => typeof e === "string" && e.length <= 254).slice(0, EXCLUDE_MAX)
    : [];
  // Every lead that comes back is paid for at the provider, saved or not. So the whole page is taken before the
  // provider is asked: searches sent at the same moment cannot all be let through on the same credits.
  const held = newRef("leads");
  await credits.charge({ ...payer, action: "lead_found", units: size, ref: held });
  let result: Awaited<ReturnType<typeof pdlSearch>>;
  try {
    result = await pdlSearch(d.fetch, config.key, filters, size, token, now, exclude);
  } catch (e) {
    await credits.refund(held);
    throw e;
  }
  // A whole page: what was taken is the payment. Fewer: it is given back, and the people who came are charged.
  if (result.people.length < size) {
    await credits.refund(held);
    if (result.people.length > 0) await credits.settle({ ...payer, action: "lead_found", units: result.people.length, ref: newRef("leads") });
  }
  const out: ProspectSearch = {
    source: "pdl", total: result.total, page: 1, perPage: size, people: [], found: result.people, nextToken: result.nextToken, credits: result.credits,
  };
  return { status: 200, json: out };
}

/** The filters for a description in plain words. It reads and writes nothing, and searches nobody. */
async function assist(d: ProspectDeps, r: RouteRequest): Promise<RouteResult> {
  // The same people, and the same organisations, as the search itself.
  const organizationId = await adminOrg(d, r, r.body.workspaceId);
  const { credits } = await readyConfig(d, organizationId);
  if (!d.ai) throw new AppError(AI_OFF_MESSAGE, 503);
  const text = typeof r.body.text === "string" ? r.body.text.replace(/\s+/g, " ").trim().slice(0, ASSIST_TEXT_MAX) : "";
  if (text.length < 4) throw new AppError(ASSIST_TOO_SHORT_MESSAGE, 400);
  await d.ai.spend(r.user.id);
  // Short AI writing: charged before the AI is asked, given back when it gave nothing.
  const bill = billOf(credits, "leads-ai");
  await bill.take({ ...payerOf(organizationId, r), action: "ai_short" });
  try {
    const out: ProspectAssist = await draftFilters(d.ai.claude, text);
    return { status: 200, json: out };
  } catch (e) {
    await bill.undo();
    throw e;
  }
}

/** Whether emails are real: our own check, then MillionVerifier when set up. At most VERIFY_MAX a request. Nothing is written. */
async function verify(d: ProspectDeps, r: RouteRequest): Promise<RouteResult> {
  const organizationId = await adminOrg(d, r, r.body.workspaceId);
  const { config, credits } = await readyConfig(d, organizationId);
  // Charged for the addresses that go to the outside checker; given back when it could not check them.
  const bill = billOf(credits, "check");
  const pay = (addresses: number) => bill.take({ ...payerOf(organizationId, r), action: "email_check", units: addresses });
  const raw = Array.isArray(r.body.emails) ? r.body.emails : [];
  if (raw.length === 0 || raw.length > VERIFY_MAX || !raw.every((e) => typeof e === "string" && e.length <= 254)) throw new AppError(VERIFY_COUNT_MESSAGE, 400);
  try {
    const out: ProspectVerify = { results: await checkEmails(d.fetch, d.dns ?? systemResolver, config.verifyKey ?? null, raw as string[], pay) };
    return { status: 200, json: out };
  } catch (e) {
    // Nobody got an answer: nobody pays. (A team that could not pay never got this far: nothing to give back then.)
    await bill.undo();
    if (e instanceof VerifyError) throw e.kind === "credits" ? new AppError(VERIFY_CREDITS_MESSAGE, 402) : new AppError(VERIFY_KEY_REFUSED_MESSAGE, 502);
    throw e;
  }
}

/** One request in, one result out. `path` starts with "prospects". */
export async function route(d: ProspectDeps, r: RouteRequest, now: Date = new Date()): Promise<RouteResult> {
  try {
    const [, a] = r.path;
    if (r.path.length === 2 && a === "setup" && r.method === "GET") return await setup(d, r);
    if (r.path.length === 2 && a === "search" && r.method === "POST") return await search(d, r, now);
    if (r.path.length === 2 && a === "assist" && r.method === "POST") return await assist(d, r);
    if (r.path.length === 2 && a === "verify" && r.method === "POST") return await verify(d, r);
    return { status: 404, json: { error: "not found" } };
  } catch (e) {
    if (e instanceof PdlError) e = pdlProblem(e);
    if (e instanceof AppError) return { status: e.status, json: { error: e.message } };
    throw e;
  }
}
