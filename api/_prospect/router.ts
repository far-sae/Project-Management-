import { billOf, newRef, type Credits } from "../_credits/credits.js";
import { AppError } from "../_signroom/errors.js";
import { hasFilters, readFilters } from "./filters.js";
import { ASSIST_TEXT_MAX, ASSIST_TOO_SHORT_MESSAGE, draftFilters, type AssistClaude } from "./assist.js";
import { AI_OFF_MESSAGE } from "../_automation/messages.js";
import { ORGS_SETTING, PDL_KEY_SETTING, VERIFY_KEY_SETTING, prospectWallet, type EveryTeam, type ProspectConfig } from "./config.js";
import { systemResolver, type MxResolver } from "./ownCheck.js";
import { PdlError, pdlSearch } from "./pdl.js";
import { VerifyError, checkEmails } from "./verify.js";
import { LookupRefused, checkPhones } from "./phoneLookup.js";
import type { PhoneCheckStore } from "./phoneStore.js";
import type { CheckRecord, RecordCheckStore, RecordPatch } from "./recordStore.js";
import { currentEmailCheck, isFreshEmailCheck } from "./shared/emailCheck.js";
import { PHONE_CHECK_MAX, PHONE_RECHECK_DAYS, currentPhoneCheck, isFreshCheck, type CheckedPhone } from "./shared/phone.js";
import type { ProviderAccount } from "../_voice/numbersProvider.js";
import type { CheckedEmail, ProspectAssist, ProspectPhoneCheck, ProspectRecordCheck, ProspectSearch, ProspectSetup, ProspectVerify, RecordCheck } from "./shared/types.js";
import type { AiDeps } from "../_automation/ai.js";
import { groupRoute } from "./groupRoutes.js";
import type { GroupsStore } from "./groupsStore.js";

/**
 * Finding leads with People Data Labs, reached as /api/voice/prospects/<path>
 * (the calling function has the sign-in, the role check and room for it;
 * Vercel's plan allows no more functions).
 *
 *   GET  prospects/setup?workspaceId=   can leads be found from this workspace
 *   POST prospects/search               people who match, with their details (1 People Data Labs credit each)
 *   POST prospects/assist               filters filled in from a description in plain words (AI; nothing is searched)
 *   POST prospects/verify               check emails: our own check, then MillionVerifier when it is set up
 *   POST prospects/phone-check          check phone numbers with the phone company's look-up (1 credit each):
 *                                       `phones` (Find leads), or `contactId` (a lead's page: the result is kept on the lead)
 *   POST prospects/check                check the email and the phone of leads and companies that are in the CRM
 *                                       (`contactIds`, `companyIds`), and keep what was found on each of them
 *   prospects/groups/..., prospects/lookalike/..., prospects/results
 *                                       buyer groups from the person's website, groups like the clients that
 *                                       were won, and what became of the people each saved search found
 *                                       (groupRoutes.ts)
 *
 * Only the owner and admins of the workspace's organisation, and only an
 * organisation named in LEADS_ALLOWED_ORGS. The server never writes a lead:
 * it hands the people back, and the page adds them under the person's own
 * permissions, as an import does. The one thing open to everybody on the
 * team is our own free email check of prospects/check: it costs nothing and
 * keeps only what the check found.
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
  /** The site's phone account, for checking phone numbers. Null (or left out) while calling is not set up. */
  phoneAccount?: () => ProviderAccount | null;
  /** The named teams (LEADS_ALLOWED_ORGS), read also when the lead search has no key: for checking phone numbers. */
  leadOrgs?: () => string[];
  /** Where phone checks are kept on the leads. Nothing is reused or kept when left out. */
  phoneStore?: PhoneCheckStore;
  /** The leads and companies of prospects/check, and where their checks are kept. Nothing is checked when left out. */
  recordStore?: RecordCheckStore;
  /** The AI of buyer groups: it reads the person's website and makes the groups. The routes say the AI is off when left out. */
  thinker?: AiDeps;
  /** A person's rows of org_member_access (what the owner opened or closed for them). Only the owner gets into buyer groups when left out. */
  access?: (organizationId: string, userId: string) => Promise<Record<string, string>>;
  /** The CRM as buyer groups, lookalikes and the results board read it. */
  groups?: GroupsStore;
  /** Which of these emails (lowercase) are on the organisation's do-not-contact list: people who asked to be deleted (migration 279). */
  doNotContact?: (organizationId: string, emails: string[]) => Promise<Set<string>>;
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
/** Owner-only words (a customer reads a neutral sentence instead): which settings checking phone numbers needs. */
export const PHONE_NOT_SET_UP_MESSAGE = "Checking phone numbers is not set up yet: it uses the calling settings (TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN) in Vercel's environment variables.";
export const phoneOrgNotAllowedMessage = (organizationId: string): string =>
  `Checking phone numbers is not switched on for this organisation: add ${organizationId} to ${ORGS_SETTING} in Vercel's environment variables.`;
export const PHONE_KEY_REFUSED_MESSAGE = "Twilio did not accept the account settings. Check TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in Vercel's environment variables.";
export const PHONE_UNREACHABLE_MESSAGE = "The phone numbers could not be checked just now. Please try again.";
export const PHONE_COUNT_MESSAGE = `Check between 1 and ${PHONE_CHECK_MAX} phone numbers at a time.`;
export const LEAD_NOT_FOUND_MESSAGE = "This lead could not be found.";
export const NO_PHONE_MESSAGE = "This lead has no phone number to check.";
export const TEAM_ONLY_MESSAGE = "Only people of this team can check leads and companies.";
/** The most leads and companies one request may check. */
export const RECORD_CHECK_MAX = 50;
export const RECORD_COUNT_MESSAGE = `Check between 1 and ${RECORD_CHECK_MAX} leads and companies at a time.`;
/** How many people one search may return (each costs a credit). */
export const PDL_SIZES = [10, 25, 50, 100] as const;
/** How many lead emails a search may leave out. */
const EXCLUDE_MAX = 1000;

const UUID = /^[0-9a-fA-F-]{36}$/;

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

/**
 * The phone account and the wallet this organisation checks phone numbers
 * with. The same teams as finding leads: the named ones (LEADS_ALLOWED_ORGS)
 * before credits are switched on, every team after. It does not need the
 * lead search's own key.
 */
async function phoneWallet(d: ProspectDeps, organizationId: string): Promise<{ account: ProviderAccount; credits: Credits } | { problem: string; status: number }> {
  const account = d.phoneAccount?.() ?? null;
  if (!account) return { problem: PHONE_NOT_SET_UP_MESSAGE, status: 503 };
  const credits = await prospectWallet({ key: "", allowedOrgs: d.config()?.allowedOrgs ?? d.leadOrgs?.() ?? [] }, organizationId, d.credits, d.everyTeam);
  if (!credits) return { problem: phoneOrgNotAllowedMessage(organizationId), status: 403 };
  return { account, credits };
}

async function setup(d: ProspectDeps, r: RouteRequest): Promise<RouteResult> {
  const organizationId = await adminOrg(d, r, r.query?.workspaceId);
  const config = d.config();
  const phone = await phoneWallet(d, organizationId);
  const phones = "account" in phone ? { phoneCheck: true, phoneProblem: null } : { phoneCheck: false, phoneProblem: phone.problem };
  const leads: ProspectSetup = !config
    ? { configured: false, ready: false, problem: NOT_SET_UP_MESSAGE }
    : (await prospectWallet(config, organizationId, d.credits, d.everyTeam))
      ? { configured: true, ready: true, problem: null, source: "pdl", verify: true, deepVerify: Boolean(config.verifyKey) }
      : { configured: true, ready: false, problem: orgNotAllowedMessage(organizationId) };
  const out: ProspectSetup = { ...leads, ...phones };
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
  // A search made from a saved search carries its id, so the results board can say what that search has cost.
  const from = typeof r.body.searchId === "string" && UUID.test(r.body.searchId) ? r.body.searchId.toLowerCase() : null;
  const refOf = () => newRef(from ? `leads-search:${from}` : "leads");
  const held = refOf();
  await credits.charge({ ...payer, action: "lead_found", units: size, ref: held });
  let result: Awaited<ReturnType<typeof pdlSearch>>;
  try {
    result = await pdlSearch(d.fetch, config.key, filters, size, token, now, exclude);
  } catch (e) {
    await credits.refund(held);
    throw e;
  }
  // Somebody who asked to be deleted is not handed back, and not charged for (the do-not-contact list).
  const gone = d.doNotContact && result.people.length > 0 ? await d.doNotContact(organizationId, result.people.map((p) => p.email)) : null;
  const people = gone && gone.size > 0 ? result.people.filter((p) => !gone.has(p.email.toLowerCase())) : result.people;
  // The plan at People Data Labs hides the addresses ("true" where an email would be): nobody here can be
  // written to, so nothing is charged and the page says so.
  if (result.contactHidden) {
    await credits.refund(held);
    const hiddenOut: ProspectSearch = {
      source: "pdl", total: result.total, page: 1, perPage: size, people: [], found: people, nextToken: null, credits: 0, contactHidden: true,
    };
    return { status: 200, json: hiddenOut };
  }
  // A whole page: what was taken is the payment. Fewer: it is given back, and the people who came are charged.
  if (people.length < size) {
    await credits.refund(held);
    if (people.length > 0) await credits.settle({ ...payer, action: "lead_found", units: people.length, ref: refOf() });
  }
  const out: ProspectSearch = {
    source: "pdl", total: result.total, page: 1, perPage: size, people: [], found: people, nextToken: result.nextToken, credits: result.credits,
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

/**
 * The phone company's look-up of these numbers, paid for by the team: charged
 * for the numbers that are sent, before the first is; given back for the ones
 * it could not check. A number checked in the workspace in the last 30 days
 * (or `own`, a lead's own fresh check) is used again, for free.
 */
async function lookUp(
  d: ProspectDeps, ready: { account: ProviderAccount; credits: Credits }, payer: ReturnType<typeof payerOf> & { workspaceId: string | null },
  numbers: string[], own: CheckedPhone | null, now: Date,
): Promise<Awaited<ReturnType<typeof checkPhones>>> {
  const { account, credits } = ready;
  const since = new Date(now.getTime() - PHONE_RECHECK_DAYS * 86_400_000).toISOString();
  const known = async (e164s: string[]): Promise<Map<string, CheckedPhone>> => {
    const out = new Map<string, CheckedPhone>();
    if (own?.e164) out.set(own.e164, own);
    if (d.phoneStore && payer.workspaceId) {
      try {
        for (const c of await d.phoneStore.recent(payer.organizationId, payer.workspaceId, e164s.filter((e) => !out.has(e)), since)) if (c.e164 && !out.has(c.e164)) out.set(c.e164, c);
      } catch {
        /* not knowing only means checking again */
      }
    }
    return out;
  };
  const bill = billOf(credits, "phone-check");
  let run: Awaited<ReturnType<typeof checkPhones>>;
  try {
    run = await checkPhones(account, numbers, { now, known, pay: (count) => bill.take({ ...payer, action: "phone_check", units: count }) });
  } catch (e) {
    await bill.undo();
    if (e instanceof LookupRefused) {
      console.error("[prospect] the phone number check was refused", e.status);
      throw new AppError(PHONE_KEY_REFUSED_MESSAGE, 502);
    }
    throw e;
  }
  if (run.answered < run.asked) {
    await bill.undo();
    if (run.answered > 0) await credits.settle({ ...payer, action: "phone_check", units: run.answered, ref: newRef("phone-check") });
    else throw new AppError(PHONE_UNREACHABLE_MESSAGE, 502);
  }
  return run;
}

/**
 * Whether phone numbers are real, and what kind of line each is (1 credit for
 * each different number sent to the phone company). A number checked in the
 * workspace in the last 30 days is used again, for free. With `contactId`
 * (a lead's page) the lead's own number is checked and the result is kept on
 * the lead; with `phones` (Find leads) nothing is written.
 */
async function phones(d: ProspectDeps, r: RouteRequest, now: Date): Promise<RouteResult> {
  const organizationId = await adminOrg(d, r, r.body.workspaceId);
  const workspaceId = String(r.body.workspaceId);
  const ready = await phoneWallet(d, organizationId);
  if (!("account" in ready)) throw new AppError(ready.problem, ready.status);
  const { account, credits } = ready;

  const contactId = typeof r.body.contactId === "string" && UUID.test(r.body.contactId) ? r.body.contactId : null;
  let numbers: string[];
  let own: CheckedPhone | null = null;
  if (r.body.contactId !== undefined) {
    const lead = contactId && d.phoneStore ? await d.phoneStore.lead(contactId) : null;
    // A lead of another workspace is no different from no lead at all.
    if (!lead || lead.organizationId !== organizationId || lead.workspaceId !== workspaceId) throw new AppError(LEAD_NOT_FOUND_MESSAGE, 404);
    if (!lead.phone?.trim()) throw new AppError(NO_PHONE_MESSAGE, 400);
    numbers = [lead.phone];
    const stored = currentPhoneCheck(lead.phone, lead.check);
    if (stored?.status && stored.e164 && stored.checkedAt && isFreshCheck(stored.checkedAt, now)) {
      own = { number: lead.phone, e164: stored.e164, status: stored.status, lineType: stored.lineType ?? "unknown", carrier: stored.carrier, country: null, checkedAt: stored.checkedAt };
    }
  } else {
    const raw = Array.isArray(r.body.phones) ? r.body.phones : [];
    if (raw.length === 0 || raw.length > PHONE_CHECK_MAX || !raw.every((p) => typeof p === "string" && p.length <= 40)) throw new AppError(PHONE_COUNT_MESSAGE, 400);
    numbers = raw as string[];
  }

  const run = await lookUp(d, { account, credits }, payerOf(organizationId, r), numbers, own, now);
  const out: ProspectPhoneCheck = { results: run.results };
  if (contactId) {
    const result = run.results[0];
    // A check the lead had already is not written again.
    out.saved = own ? true : result?.checkedAt && d.phoneStore ? await d.phoneStore.save(contactId, result) : false;
  }
  return { status: 200, json: out };
}

/** Ids as a list with each one once; null when it is not a list of ids. Left out: an empty list. */
const idList = (v: unknown): string[] | null => {
  if (v === undefined) return [];
  return Array.isArray(v) && v.every((x) => typeof x === "string" && UUID.test(x)) ? [...new Set(v as string[])] : null;
};

/**
 * The email and the phone of leads and companies that are in the CRM, checked
 * and kept on each of them (when one is added or imported, and from its page).
 *
 *   - Our own email check (written right, the domain takes mail, not a
 *     throw-away address) is free and runs for everybody on the team.
 *   - With `paid`, for the owner and admins: the mailbox itself is asked
 *     (1 credit an address) and the phone company is asked what kind of line
 *     the number is (1 credit a number).
 *
 * `only` ("email" or "phone") does one of the two and leaves the other alone.
 *
 * What was checked in the last 30 days for the same address or number is not
 * checked again. When the paid part cannot be done (no credits), the free
 * part still is, and `problem` says why. A lead of another workspace is left
 * out as if it were not there.
 */
async function records(d: ProspectDeps, r: RouteRequest, now: Date): Promise<RouteResult> {
  const workspaceId = typeof r.body.workspaceId === "string" && UUID.test(r.body.workspaceId) ? r.body.workspaceId : "";
  const organizationId = workspaceId ? await d.store.workspaceOrg(workspaceId) : null;
  const role = organizationId ? await d.store.orgRole(organizationId, r.user.id) : null;
  if (!organizationId || !role) throw new AppError(TEAM_ONLY_MESSAGE, 403);
  const leadIds = idList(r.body.contactIds);
  const companyIds = idList(r.body.companyIds);
  const count = (leadIds?.length ?? 0) + (companyIds?.length ?? 0);
  if (!leadIds || !companyIds || count === 0 || count > RECORD_CHECK_MAX) throw new AppError(RECORD_COUNT_MESSAGE, 400);
  const store = d.recordStore;
  const none: ProspectRecordCheck = { results: [], saved: false, deepEmail: false, phones: false, problem: null };
  if (!store) return { status: 200, json: none };

  const mine = (rec: CheckRecord) => rec.organizationId === organizationId && rec.workspaceId === workspaceId;
  const read = [...(await store.records("lead", leadIds)), ...(await store.records("company", companyIds))].filter(mine);
  // In the order they were asked for.
  const byKey = new Map(read.map((rec) => [`${rec.kind}:${rec.id}`, rec]));
  const found = [...leadIds.map((id) => byKey.get(`lead:${id}`)), ...companyIds.map((id) => byKey.get(`company:${id}`))].filter((rec): rec is CheckRecord => Boolean(rec));

  const paid = r.body.paid === true && (role === "owner" || role === "admin");
  // `only`: one of the two checks (the "Check email" and "Check number" buttons), so a press never pays for the other one.
  const only = r.body.only === "email" || r.body.only === "phone" ? r.body.only : null;
  const payer = payerOf(organizationId, r);
  let problem: string | null = null;

  // ── emails ──
  const config = d.config();
  const emailWallet = paid && config?.verifyKey ? await prospectWallet(config, organizationId, d.credits, d.everyTeam) : null;
  let deepKey = emailWallet ? config?.verifyKey ?? null : null;
  const address = (rec: CheckRecord) => (rec.email ?? "").trim().toLowerCase();
  const toCheck = new Set(found.filter((rec) => {
    if (only === "phone" || !address(rec)) return false;
    const current = currentEmailCheck(rec.email, rec.emailCheck);
    // A free answer is asked again once the mailbox itself can be asked.
    return !(current && isFreshEmailCheck(current.checkedAt, now) && (current.status !== "domain_ok" || !deepKey));
  }));
  const checkedEmails = new Map<string, CheckedEmail>();
  if (toCheck.size > 0) {
    const addresses = [...toCheck].map((rec) => rec.email as string);
    const dns = d.dns ?? systemResolver;
    let results: CheckedEmail[];
    if (deepKey && emailWallet) {
      const bill = billOf(emailWallet, "check");
      try {
        results = await checkEmails(d.fetch, dns, deepKey, addresses, (n) => bill.take({ ...payer, action: "email_check", units: n }));
      } catch (e) {
        // The mailbox could not be asked (no credits, or the checker is down): nobody pays, and the free check still runs.
        await bill.undo();
        if (e instanceof AppError) problem = e.message;
        else if (e instanceof VerifyError) console.error("[prospect] the deep email check could not be made", e.kind);
        else throw e;
        deepKey = null;
        results = await checkEmails(d.fetch, dns, null, addresses);
      }
    } else {
      results = await checkEmails(d.fetch, dns, null, addresses);
    }
    for (const c of results) checkedEmails.set(c.email.trim().toLowerCase(), c);
  }

  // ── phone numbers ──
  const checkedPhones = new Map<CheckRecord, CheckedPhone>();
  let phonesRan = false;
  if (paid && only !== "email") {
    const ready = await phoneWallet(d, organizationId);
    if ("account" in ready) {
      const todo = found.filter((rec) => {
        if (!rec.phone?.trim()) return false;
        const stored = currentPhoneCheck(rec.phone, rec.phoneCheck);
        return !(stored?.status && stored.e164 && stored.checkedAt && isFreshCheck(stored.checkedAt, now));
      });
      try {
        if (todo.length > 0) {
          const run = await lookUp(d, ready, payer, todo.map((rec) => rec.phone as string), null, now);
          todo.forEach((rec, i) => {
            const result = run.results[i];
            if (result?.checkedAt) checkedPhones.set(rec, result);
          });
        }
        phonesRan = true;
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        // Out of credits is for the person to know; a set-up problem of ours is not theirs to read.
        if (e.status === 402) problem = e.message;
      }
    }
  }

  // ── keep, and answer ──
  const at = now.toISOString();
  let saved = true;
  const results: RecordCheck[] = [];
  for (const rec of found) {
    const patch: RecordPatch = {};
    const e = toCheck.has(rec) ? checkedEmails.get(address(rec)) : undefined;
    if (e) patch.email = { ...e, checkedAt: at };
    const p = checkedPhones.get(rec);
    if (p) patch.phone = p;
    if (patch.email || patch.phone) saved = (await store.save(rec.kind, rec.id, patch)) && saved;
    results.push({
      kind: rec.kind,
      id: rec.id,
      email: e ? { status: e.status, checkedAt: at, address: address(rec) } : currentEmailCheck(rec.email, rec.emailCheck),
      phone: p ? { status: p.status, lineType: p.lineType, carrier: p.carrier, checkedAt: p.checkedAt, e164: p.e164 } : currentPhoneCheck(rec.phone, rec.phoneCheck),
    });
  }
  const out: ProspectRecordCheck = { results, saved, deepEmail: deepKey !== null, phones: phonesRan, problem };
  return { status: 200, json: out };
}

/** One request in, one result out. `path` starts with "prospects". */
export async function route(d: ProspectDeps, r: RouteRequest, now: Date = new Date()): Promise<RouteResult> {
  try {
    const [, a] = r.path;
    if (r.path.length === 2 && a === "setup" && r.method === "GET") return await setup(d, r);
    if (r.path.length === 2 && a === "search" && r.method === "POST") return await search(d, r, now);
    if (r.path.length === 2 && a === "assist" && r.method === "POST") return await assist(d, r);
    if (r.path.length === 2 && a === "verify" && r.method === "POST") return await verify(d, r);
    if (r.path.length === 2 && a === "phone-check" && r.method === "POST") return await phones(d, r, now);
    if (r.path.length === 2 && a === "check" && r.method === "POST") return await records(d, r, now);
    const group = await groupRoute(d, { adminOrg, readyConfig }, r, now);
    if (group) return group;
    return { status: 404, json: { error: "not found" } };
  } catch (e) {
    if (e instanceof PdlError) e = pdlProblem(e);
    if (e instanceof AppError) return { status: e.status, json: { error: e.message } };
    throw e;
  }
}
