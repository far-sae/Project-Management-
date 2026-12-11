import { AppError } from "../_signroom/errors.js";
import type { Credits } from "../_credits/credits.js";
import { prospectWallet, type EveryTeam, type ProspectConfig } from "./config.js";
import { crmOpen, mayRunSignals, type AccessRows } from "./crmAccess.js";
import { SIGNAL_DEFAULTS, readSignalSettings, type SignalSetup } from "./shared/signals.js";
import type { RouteRequest, RouteResult } from "./router.js";
import type { SignalSettingsStore } from "./signalStore.js";

/**
 * The switch "Watch for buying signals" of one workspace, reached as
 * /api/voice/signals/<path>:
 *
 *   GET  signals/settings?workspaceId=   the switch, the limits, what was found (spent), the last run
 *   POST signals/settings                { workspaceId, enabled, jobChanges, hiring, hiringTitles, autoTasks, dailyCap, monthlyCap }
 *
 * Reading: everybody of the team who has the CRM. Changing: the owner, and
 * people who were given "Buyer groups and lookalikes (AI)" (crm_buyer_groups).
 * The signals themselves are read by the page with the person's own sign-in
 * (row rules of crm_signals); the daily look is signalWatch.ts.
 */

export type SignalRouteStore = {
  workspaceOrg(workspaceId: string): Promise<string | null>;
  orgRole(organizationId: string, userId: string): Promise<string | null>;
  access(organizationId: string, userId: string): Promise<AccessRows>;
};

export type SignalRouteDeps = {
  store: SignalRouteStore;
  settings: SignalSettingsStore;
  config: () => ProspectConfig | null;
  credits?: Credits;
  everyTeam?: EveryTeam;
  now?: () => Date;
};

export const SIGNALS_TEAM_ONLY_MESSAGE = "Only people of this team with the CRM can see buying signals.";
export const SIGNALS_CHANGE_MESSAGE = "Only the owner, and people the owner gave buyer groups to, can change this.";
export const SIGNALS_NOT_READY_MESSAGE = "Buying signals are not available for your team yet.";
/** Owner-only words: a customer reads a neutral sentence instead (publicMessage on the page). */
export const SIGNALS_NOT_SET_UP_MESSAGE = "Buying signals are not set up yet: run supabase/crm_setup.sql in the Supabase SQL editor.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function who(d: SignalRouteDeps, r: RouteRequest, workspaceId: unknown): Promise<{ organizationId: string; workspaceId: string; mayChange: boolean }> {
  const id = typeof workspaceId === "string" && UUID.test(workspaceId) ? workspaceId : "";
  const organizationId = id ? await d.store.workspaceOrg(id) : null;
  const role = organizationId ? await d.store.orgRole(organizationId, r.user.id) : null;
  const rows = organizationId && role ? await d.store.access(organizationId, r.user.id) : {};
  if (!organizationId || !crmOpen(role, rows)) throw new AppError(SIGNALS_TEAM_ONLY_MESSAGE, 403);
  return { organizationId, workspaceId: id, mayChange: mayRunSignals(role, rows) };
}

/** The lead search is set up, and this team may use it (a named team, or every team once credits are on). */
async function ready(d: SignalRouteDeps, organizationId: string): Promise<boolean> {
  const config = d.config();
  return Boolean(config) && (await prospectWallet(config as ProspectConfig, organizationId, d.credits, d.everyTeam)) !== null;
}

async function setup(d: SignalRouteDeps, organizationId: string, workspaceId: string, mayChange: boolean): Promise<SignalSetup> {
  const row = await d.settings.read(workspaceId);
  const isReady = await ready(d, organizationId);
  if (!row) return { setUp: false, ready: isReady, mayChange, settings: SIGNAL_DEFAULTS, spent: { today: 0, month: 0 }, lastRunAt: null, lastRunNote: null, hiringAccess: null };
  const today = (d.now?.() ?? new Date()).toISOString().slice(0, 10);
  return {
    setUp: true, ready: isReady, mayChange, settings: row.settings,
    spent: { today: await d.settings.foundSince(workspaceId, today), month: await d.settings.foundSince(workspaceId, `${today.slice(0, 8)}01`) },
    lastRunAt: row.lastRunAt, lastRunNote: row.lastRunNote,
    hiringAccess: row.hiringAccess === "unknown" ? null : row.hiringAccess === "yes",
  };
}

async function read(d: SignalRouteDeps, r: RouteRequest): Promise<RouteResult> {
  const me = await who(d, r, r.query?.workspaceId);
  return { status: 200, json: await setup(d, me.organizationId, me.workspaceId, me.mayChange) };
}

async function save(d: SignalRouteDeps, r: RouteRequest): Promise<RouteResult> {
  const me = await who(d, r, r.body.workspaceId);
  if (!me.mayChange) throw new AppError(SIGNALS_CHANGE_MESSAGE, 403);
  const settings = readSignalSettings(r.body);
  if (!(await d.settings.read(me.workspaceId))) throw new AppError(SIGNALS_NOT_SET_UP_MESSAGE, 503);
  // It can always be switched off; on only where a look can be made and paid for.
  if (settings.enabled && !(await ready(d, me.organizationId))) throw new AppError(SIGNALS_NOT_READY_MESSAGE, 409);
  await d.settings.save(me.organizationId, me.workspaceId, settings, r.user.id);
  return { status: 200, json: await setup(d, me.organizationId, me.workspaceId, true) };
}

/** One request in, one result out. `path` starts with "signals". */
export async function route(d: SignalRouteDeps, r: RouteRequest): Promise<RouteResult> {
  try {
    const [, a] = r.path;
    if (r.path.length === 2 && a === "settings" && r.method === "GET") return await read(d, r);
    if (r.path.length === 2 && a === "settings" && r.method === "POST") return await save(d, r);
    return { status: 404, json: { error: "not found" } };
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, json: { error: e.message } };
    throw e;
  }
}
