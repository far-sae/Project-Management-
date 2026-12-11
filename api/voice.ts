import { creditsEnforced, creditsOf } from "./_credits/credits.js";
import { createHash, timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { validateRequest } from "twilio/lib/webhooks/webhooks";
import { adminClient, siteOrigin } from "./_signroom/host/admin.js";
import { refuseSignedOut } from "./_signroom/host/auth.js";
import { refuseOversize } from "./_signroom/host/bodySize.js";
import { refuseForeign } from "./_signroom/host/origin.js";
import { accountChecker } from "./_voice/check.js";
import { appOwnersOf, callingWallet, orgMayCall, readConfig, type VoiceConfig } from "./_voice/config.js";
import { sendPlatformMail } from "./_connectors/store.js";
import { supportTo } from "./_connectors/support.js";
import { claudeClient } from "./_automation/ai.js";
import { AppError } from "./_signroom/errors.js";
import { refuseVerdict, spend, userLimitKey } from "./_signroom/host/rateLimit.js";
import { ASSIST_PER_HOUR, assistLimitMessage } from "./_prospect/assist.js";
import { runAutoSearches } from "./_prospect/auto.js";
import { supabaseAutoStore } from "./_prospect/autoStore.js";
import { readLeadOrgs, readProspectConfig, type EveryTeam } from "./_prospect/config.js";
import { supabasePhoneCheckStore } from "./_prospect/phoneStore.js";
import { OTHER_WORKSPACE_MESSAGE, workspaceFencedOut } from "./_signroom/adminFence.js";
import { supabaseRecordCheckStore } from "./_prospect/recordStore.js";
import { supabaseGroupsStore } from "./_prospect/groupsStore.js";
import { supabaseAiChatStore } from "./_automation/aiChatStore.js";
import { route as prospectRoute } from "./_prospect/router.js";
import { supabaseAiChatStore } from "./_automation/aiChatStore.js";
import { recordingDeleter, route as privacyRoute, supabaseEraseStore } from "./_prospect/erase.js";
import { route as signalRoute } from "./_prospect/signalRouter.js";
import { supabaseSignalSettingsStore, supabaseWatchStore } from "./_prospect/signalStore.js";
import { runSignalWatch } from "./_prospect/signalWatch.js";
import { doNotContactEmails } from "./_prospect/doNotContact.js";
import { route as realRoute, webhook as realWebhook, WEBHOOKS, type RouteRequest, type RouteResult, type VoiceDeps, type Webhook, type WebhookRequest } from "./_voice/router.js";
import { supabaseStore } from "./_voice/store.js";
import { numbersRoute, settleNumbers, supabaseNumbersStore, type NumbersDeps } from "./_voice/numbers.js";
import { buyNumber, findNumber, releaseNumber, saveAddress, searchNumbers } from "./_voice/numbersProvider.js";
import { answerToken, callToken } from "./_voice/token.js";

/**
 * Calling from the CRM: one Vercel function.
 *
 * The page reaches it as /api/voice/<path> (vercel.json rewrites that to
 * ?path=<path>): our own pages only, a small body, the signed-in account, then
 * the router (paths and rules: _voice/router.ts).
 *
 * The phone provider (Twilio) reaches it as /api/voice?path=twiml and the
 * three addresses that answer gives it. Those requests carry no sign-in and no
 * Origin; each is checked by the provider's signature over the exact address
 * and fields it sent, made with the account's Auth Token.
 *
 * Calls and searches answer in seconds. The long limit is for buyer groups in
 * Find leads, where the AI reads a business's own website (up to 150 seconds)
 * before it answers (_prospect/groupRoutes.ts).
 */
export const config = { maxDuration: 300 };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MAX_BODY_BYTES = 20_000;
export const BODY_TOO_LARGE_MESSAGE = "That is too much text. Shorten the note and try again.";
export const FAILED_MESSAGE = "Something went wrong. Please try again.";
export const UNAVAILABLE_MESSAGE = "Calling is temporarily unavailable. Please try again in a minute.";

export type VoiceHandlerDeps = {
  signedIn: (req: VercelRequest, res: VercelResponse) => Promise<{ id: string } | null>;
  route: (deps: VoiceDeps, r: RouteRequest) => Promise<RouteResult>;
  webhook: (deps: VoiceDeps, r: WebhookRequest) => Promise<string>;
  /** The route deps for one request, or null when the database is not configured. */
  build: () => VoiceDeps | null;
  /** The provider's Auth Token, or null while calling is not set up. */
  authToken: () => string | null;
  /**
   * Finding leads (paths under "prospects"). It lives in this function because it needs the same
   * sign-in and the same "owner or admin" check, and the plan allows no more functions.
   */
  prospects?: (deps: VoiceDeps, r: RouteRequest) => Promise<RouteResult>;
  /**
   * Finding leads by itself (prospects/ops/run): Vercel's cron call. It has no
   * sign-in and no Origin, and is checked by "Authorization: Bearer
   * <CRON_SECRET>" instead. Null when the database is not configured.
   */
  prospectsCron?: () => Promise<{ ran: number; added: number } | null>;
  /** Buying signals (paths under "signals") and "delete this person everywhere" (paths under "privacy"). Here for the same reason. */
  crmExtras?: (deps: VoiceDeps, r: RouteRequest) => Promise<RouteResult>;
  /** The daily look for buying signals (signals/ops/run), for the scheduler only. Null when the database is not configured. */
  signalsCron?: () => Promise<{ ran: number; found: number } | null>;
  /** A team's own phone numbers (the Calls page). Share this function too, for the same reason. */
  numbers?: (deps: VoiceDeps, r: RouteRequest) => Promise<RouteResult>;
  /** The daily run that settles the month of every number that is due. Null when the server is not set up. */
  numbersCron?: () => Promise<{ charged: number; unpaid: number; released: number } | null>;
  /** CRON_SECRET when omitted (tests pass their own). */
  cronSecret?: () => string | undefined;
};

/**
 * "Authorization: Bearer <secret>" against the cron secret, in constant time
 * over their sha256 (so any length compares, and nothing about the secret
 * leaks through timing).
 */
function cronSecretMatches(req: VercelRequest, secret: string): boolean {
  const h = req.headers.authorization;
  const m = /^Bearer (\S+)$/.exec((Array.isArray(h) ? h[0] : h) ?? "");
  if (!m) return false;
  const digest = (text: string) => createHash("sha256").update(text, "utf8").digest();
  return timingSafeEqual(digest(m[1]), digest(secret));
}

/** A scheduled run, for the scheduler only (by its secret). Nothing of it is answered but its counts. */
async function cronRun(d: VoiceHandlerDeps, req: VercelRequest, res: VercelResponse, what: string, run: (() => Promise<Record<string, number> | null>) | undefined): Promise<void> {
  const secret = d.cronSecret ? d.cronSecret() : process.env.CRON_SECRET;
  res.setHeader("Cache-Control", "private, no-store");
  if (!secret || !cronSecretMatches(req, secret)) {
    res.status(401).json({ error: "Not allowed." });
    return;
  }
  try {
    const out = run ? await run() : null;
    if (!out) {
      res.status(503).json({ error: UNAVAILABLE_MESSAGE });
      return;
    }
    res.status(200).json(out);
  } catch (e) {
    console.error(`[${what}] scheduled run failed`, e instanceof Error ? e.name : "unknown");
    res.status(500).json({ error: FAILED_MESSAGE });
  }
}

/** The scheduled run of the saved searches that find leads by themselves. Nothing of it is answered but two numbers. */
async function prospectsCronRun(d: VoiceHandlerDeps, req: VercelRequest, res: VercelResponse): Promise<void> {
  const secret = d.cronSecret ? d.cronSecret() : process.env.CRON_SECRET;
  res.setHeader("Cache-Control", "private, no-store");
  // No secret set: nobody can be the scheduler, so nobody is.
  if (!secret || !cronSecretMatches(req, secret)) {
    res.status(401).json({ error: "Not allowed." });
    return;
  }
  try {
    const out = d.prospectsCron ? await d.prospectsCron() : null;
    if (!out) {
      res.status(503).json({ error: UNAVAILABLE_MESSAGE });
      return;
    }
    res.status(200).json(out);
  } catch (e) {
    console.error("[prospect] scheduled run failed", e instanceof Error ? e.name : "unknown");
    res.status(500).json({ error: FAILED_MESSAGE });
  }
}

export function splitPath(raw: string | string[] | undefined): string[] {
  const parts = Array.isArray(raw) ? raw : [raw ?? ""];
  return parts.flatMap((p) => String(p).split("/")).filter(Boolean);
}

const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] : v) ?? "";

function bodyOf(raw: unknown): Record<string, unknown> {
  let v = raw;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v || "{}");
    } catch {
      return {};
    }
  }
  return v && typeof v === "object" && !Array.isArray(v) && !Buffer.isBuffer(v) ? (v as Record<string, unknown>) : {};
}

/** The form fields of a provider request, as text. */
function fieldsOf(raw: unknown): Record<string, string> {
  let v: unknown = raw;
  if (typeof v === "string") v = Object.fromEntries(new URLSearchParams(v));
  const out: Record<string, string> = {};
  if (v && typeof v === "object" && !Array.isArray(v) && !Buffer.isBuffer(v)) {
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = String(Array.isArray(val) ? val[0] : val ?? "");
  }
  return out;
}

/**
 * The origins the provider may have reached us at: the host it named, and the
 * site's own. The signature covers the whole address, so trying each one gives
 * nothing to a request that was not signed with the Auth Token.
 */
function originsOf(req: VercelRequest): string[] {
  const hosts = [first(req.headers["x-forwarded-host"]), first(req.headers.host)].map((h) => h.trim().toLowerCase()).filter((h) => /^[a-z0-9.-]+(:\d+)?$/.test(h));
  const origins = hosts.map((h) => `https://${h}`);
  const site = siteOrigin();
  if (site) origins.push(site);
  return [...new Set(origins)];
}

/** The origin whose address matches the provider's signature, or null when none does. */
export function signedOrigin(req: VercelRequest, authToken: string, fields: Record<string, string>): string | null {
  const signature = first(req.headers["x-twilio-signature"]);
  const path = String(req.url ?? "");
  if (!signature || !path.startsWith("/")) return null;
  for (const origin of originsOf(req)) {
    try {
      if (validateRequest(authToken, signature, origin + path, fields)) return origin;
    } catch {
      /* an address the validator cannot read is simply not a match */
    }
  }
  return null;
}

const TWIML = "text/xml; charset=utf-8";

async function fromProvider(d: VoiceHandlerDeps, req: VercelRequest, res: VercelResponse, what: Webhook): Promise<void> {
  const authToken = d.authToken();
  if (!authToken) {
    res.status(503).json({ error: UNAVAILABLE_MESSAGE });
    return;
  }
  const fields = fieldsOf(req.body);
  const base = signedOrigin(req, authToken, fields);
  if (!base) {
    res.status(403).json({ error: "forbidden" });
    return;
  }
  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.query ?? {})) if (k !== "path") query[k] = first(v);
  let out: string;
  try {
    const deps = d.build();
    if (!deps) {
      res.status(503).json({ error: UNAVAILABLE_MESSAGE });
      return;
    }
    out = await d.webhook(deps, { what, base, query, params: fields });
  } catch (e) {
    console.error("[voice] provider request failed", what, e instanceof Error ? e.name : "unknown");
    res.status(500).json({ error: FAILED_MESSAGE });
    return;
  }
  res.setHeader("Content-Type", TWIML);
  res.setHeader("Cache-Control", "private, no-store");
  res.status(200).send(out);
}

export function voiceHandler(d: VoiceHandlerDeps) {
  return async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
    const path = splitPath((req.query ?? {}).path);
    if (req.method === "POST" && path.length === 1 && (WEBHOOKS as readonly string[]).includes(path[0])) return fromProvider(d, req, res, path[0] as Webhook);

    // Vercel's cron sends no Origin and no sign-in: the scheduled run is checked by its secret instead.
    if ((req.method === "GET" || req.method === "POST") && path.length === 3 && path[0] === "prospects" && path[1] === "ops" && path[2] === "run") return prospectsCronRun(d, req, res);
    if ((req.method === "GET" || req.method === "POST") && path.length === 3 && path[0] === "numbers" && path[1] === "ops" && path[2] === "run") return cronRun(d, req, res, "numbers", d.numbersCron);

    if ((req.method === "GET" || req.method === "POST") && path.length === 3 && path[0] === "signals" && path[1] === "ops" && path[2] === "run") return cronRun(d, req, res, "signals", d.signalsCron);

    if (refuseForeign(req, res)) return;
    if (refuseOversize(req, res, MAX_BODY_BYTES, BODY_TOO_LARGE_MESSAGE)) return;
    const who = await d.signedIn(req, res);
    if (!who) return;

    let out: RouteResult;
    try {
      const deps = d.build();
      if (!deps) {
        res.status(503).json({ error: UNAVAILABLE_MESSAGE });
        return;
      }
      const query: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.query ?? {})) if (k !== "path") query[k] = first(v);
      const request: RouteRequest = { method: String(req.method), path, body: bodyOf(req.body), query, user: { id: who.id } };
      // An Org admin runs one workspace. A request that names another one is refused here, before any route reads anything.
      for (const named of [query.workspaceId, request.body.workspaceId]) {
        if (typeof named === "string" && UUID.test(named) && (await workspaceFencedOut(deps.store, named, who.id))) {
          res.status(403).json({ error: OTHER_WORKSPACE_MESSAGE });
          return;
        }
      }
      out = path[0] === "prospects" && d.prospects ? await d.prospects(deps, request)
        : path[0] === "numbers" && d.numbers ? await d.numbers(deps, request)
        : (path[0] === "signals" || path[0] === "privacy") && d.crmExtras ? await d.crmExtras(deps, request)
        : await d.route(deps, request);
    } catch (e) {
      console.error("[voice] failed", e instanceof Error ? e.name : "unknown");
      res.status(500).json({ error: FAILED_MESSAGE });
      return;
    }
    res.setHeader("Cache-Control", "private, no-store");
    if (out.media) {
      // A recording is sent as it arrives: a long call is larger than a function may send in one piece.
      res.setHeader("Content-Type", out.media.type);
      if (out.media.length) res.setHeader("Content-Length", out.media.length);
      res.status(200);
      Readable.fromWeb(out.media.body as never).pipe(res as never);
      return;
    }
    res.status(out.status).json(out.json ?? {});
  };
}

async function realSignedIn(req: VercelRequest, res: VercelResponse): Promise<{ id: string } | null> {
  const who = await refuseSignedOut(req, res);
  return who ? { id: who.userId } : null;
}

/** Kept for the life of the warm function, so the provider is asked about the settings only now and then. */
const check = accountChecker(fetch, siteOrigin);

function buildDeps(): VoiceDeps | null {
  const sb = adminClient();
  return sb ? { store: supabaseStore(sb), config: () => readConfig(), token: callToken, answerToken, fetch, check, site: siteOrigin, credits: creditsOf(sb), everyTeam: everyTeamPays(sb) } : null;
}

/**
 * The AI help of Find leads: the model (null without ANTHROPIC_API_KEY, and
 * the route then says it is not set up), and each person's limit for an hour.
 * A use is counted before the model is asked, so the limit holds also when
 * the model fails.
 */
function prospectAi() {
  return {
    claude: claudeClient(process.env.ANTHROPIC_API_KEY),
    spend: async (userId: string): Promise<void> => {
      const sb = adminClient();
      if (!sb) throw new AppError(UNAVAILABLE_MESSAGE, 503);
      refuseVerdict(await spend(sb, "prospect_assist", userLimitKey(userId), ASSIST_PER_HOUR, 60), assistLimitMessage);
    },
  };
}

/**
 * Finding leads for every team, not only the named ones: once credits are
 * switched on, and then from the strict wallet, so that a team let in because
 * it pays gets nothing while its wallet cannot be asked.
 */
export function everyTeamPays(sb: ReturnType<typeof adminClient> = adminClient()): EveryTeam | undefined {
  return sb ? { on: () => creditsEnforced(sb), credits: creditsOf(sb, { strict: true }) } : undefined;
}

/**
 * The site's phone account for checking lead phone numbers (the phone
 * company's look-up): the same account and sign-in calls use. Null while
 * calling is not set up; the page then shows no phone check to a customer.
 */
export function phoneLookupAccount(): { fetch: typeof fetch; accountSid: string; authToken: string } | null {
  const config = readConfig().config;
  return config ? { fetch, accountSid: config.accountSid, authToken: config.authToken } : null;
}

export const NUMBER_TRIES_AN_HOUR = { buy: 10, search: 60, address: 5 } as const;
export const numbersLimitMessage = (minutes: number): string => `Too many tries. Please try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;

/** What a team's own numbers need: the database and the phone company on the site's account. */
function numbersDeps(): NumbersDeps | null {
  const sb = adminClient();
  if (!sb) return null;
  const config = readConfig().config;
  const account = config ? { fetch, accountSid: config.accountSid, authToken: config.authToken } : null;
  const store = supabaseNumbersStore(sb);
  return {
    store,
    provider: account
      ? {
          search: (q) => searchNumbers(account, q),
          buy: (n) => buyNumber(account, n),
          find: (number) => findNumber(account, number),
          release: (sid) => releaseNumber(account, sid),
          saveAddress: (x) => saveAddress(account, x),
        }
      : null,
    now: () => new Date(),
    site: siteOrigin,
    ukBundleSid: config?.ukBundleSid ?? null,
    allowedOrgs: config?.allowedOrgs ?? [],
    // The teams that may call may have numbers: the same rule, also once credits are switched on.
    mayCall: async (organizationId) => Boolean(config) && (await callingWallet(config as VoiceConfig, organizationId, {
      usual: creditsOf(sb), everyTeam: everyTeamPays(sb), roleOf: (userId) => store.orgRole(organizationId, userId),
    })) !== null,
    // Each of these asks the phone company something on the site's account: so many an hour for one person.
    limit: async (userId, what) => {
      refuseVerdict(await spend(sb, `numbers_${what}`, userLimitKey(userId), NUMBER_TRIES_AN_HOUR[what], 60), numbersLimitMessage);
    },
    approval: numbersApproval(sb, config, store),
  };
}

/**
 * The people who run the site check every number before a team gets it (by their user ids,
 * APP_OWNER_USER_IDS / VITE_APP_OWNER_USER_IDS). Their own teams buy at once: the teams on
 * TWILIO_ALLOWED_ORGS, and the organisations one of them owns.
 */
function numbersApproval(sb: NonNullable<ReturnType<typeof adminClient>>, config: VoiceConfig | null, store: ReturnType<typeof supabaseNumbersStore>): NonNullable<NumbersDeps["approval"]> {
  const appOwners = appOwnersOf();
  const emailOf = async (userId: string): Promise<string | null> => {
    const { data, error } = await sb.auth.admin.getUserById(userId);
    return error ? null : data?.user?.email ?? null;
  };
  return {
    appOwners,
    house: async (organizationId) => {
      if (config && orgMayCall(config, organizationId)) return true;
      for (const owner of appOwners) if ((await store.orgRole(organizationId, owner)) === "owner") return true;
      return false;
    },
    // From the platform's own address, as the support form's mail: to the people who run the site, else the support address.
    mail: async (subject, text) => {
      let to = await supportTo({ supportEmail: undefined, ownerIds: appOwners, emailOf });
      if (to.length === 0) to = await supportTo({ supportEmail: process.env.SUPPORT_EMAIL, ownerIds: [], emailOf });
      if (!(await sendPlatformMail({ to, subject, text }))) throw new Error("not sent");
    },
  };
}

export default voiceHandler({
  signedIn: realSignedIn,
  route: realRoute,
  webhook: realWebhook,
  build: buildDeps,
  authToken: () => readConfig().config?.authToken ?? null,
  prospects: (deps, r) => {
    const sb = adminClient();
    return prospectRoute({
      store: deps.store, fetch: deps.fetch, config: () => readProspectConfig(), ai: prospectAi(), credits: deps.credits, everyTeam: everyTeamPays(),
      leadOrgs: () => readLeadOrgs(), phoneAccount: phoneLookupAccount, phoneStore: sb ? supabasePhoneCheckStore(sb) : undefined,
      recordStore: sb ? supabaseRecordCheckStore(sb) : undefined,
      // Buyer groups and lookalikes: the AI that reads the website and makes the groups (its use is charged in
      // credits, so no usage row is kept), what the owner opened or closed for the person, and the CRM they read.
      thinker: { claude: claudeClient(process.env.ANTHROPIC_API_KEY), store: { insertUsage: async () => undefined } },
      access: sb ? supabaseAiChatStore(sb).access : undefined,
      groups: sb ? supabaseGroupsStore(sb) : undefined,
      doNotContact: sb ? (organizationId, emails) => doNotContactEmails(sb, organizationId, emails) : undefined,
    }, r);
  },
  numbers: async (_deps, r) => {
    const d = numbersDeps();
    return d ? numbersRoute(d, r) : { status: 503, json: { error: UNAVAILABLE_MESSAGE } };
  },
  numbersCron: async () => {
    const d = numbersDeps();
    return d ? settleNumbers(d) : null;
  },
  prospectsCron: async () => {
    const sb = adminClient();
    return sb ? runAutoSearches({ store: supabaseAutoStore(sb), config: () => readProspectConfig(), fetch, now: () => new Date(), credits: creditsOf(sb), everyTeam: everyTeamPays(), phoneAccount: phoneLookupAccount }) : null;
  },
  crmExtras: async (deps, r) => {
    const sb = adminClient();
    if (!sb) return { status: 503, json: { error: UNAVAILABLE_MESSAGE } };
    // Who is in which organisation (the calling store), and what the owner gave each person (org_member_access).
    const people = { workspaceOrg: (id: string) => deps.store.workspaceOrg(id), orgRole: (org: string, user: string) => deps.store.orgRole(org, user), access: (org: string, user: string) => supabaseAiChatStore(sb).access(org, user) };
    if (r.path[0] === "privacy") return privacyRoute({ store: supabaseEraseStore(sb, people), deleteRecording: recordingDeleter(fetch, () => readConfig().config) }, r);
    return signalRoute({ store: people, settings: supabaseSignalSettingsStore(sb), config: () => readProspectConfig(), credits: deps.credits, everyTeam: everyTeamPays(sb) }, r);
  },
  signalsCron: async () => {
    const sb = adminClient();
    return sb ? runSignalWatch({ store: supabaseWatchStore(sb), config: () => readProspectConfig(), fetch, now: () => new Date(), credits: creditsOf(sb), everyTeam: everyTeamPays(sb) }) : null;
  },
});
