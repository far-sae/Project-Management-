import { FREE, type Credits, type EveryTeam } from "../_credits/credits.js";
import { dialable, type CallCountry } from "./shared/numbers.js";

/**
 * The phone provider's settings (Twilio), read from Vercel's environment
 * variables. Nothing here is ever sent to a browser except the short-lived
 * token made from it, and a sentence naming a setting that is missing.
 */

export type VoiceConfig = {
  accountSid: string;
  /** Checks that a request really came from the provider, and reads recordings. */
  authToken: string;
  /** Signs the short-lived token a browser calls with. */
  apiKeySid: string;
  apiKeySecret: string;
  /** The provider's "TwiML app": where it asks what to do with a call from a browser. */
  appSid: string;
  /**
   * The site owner's own numbers (TWILIO_NUMBER_US / TWILIO_NUMBER_UK), by the country they ring.
   * For the site owner's own teams only (see `usesHouseNumbers`): never used by, shown to or
   * routed to another team. Every other team calls from the numbers it bought for itself.
   */
  numbers: Partial<Record<CallCountry, string>>;
  /**
   * The organisations that may place calls before credits are switched on
   * (TWILIO_ALLOWED_ORGS, ids with commas between them). See `callingWallet`.
   */
  allowedOrgs: string[];
  /**
   * The people who run the site (APP_OWNER_USER_IDS, or VITE_APP_OWNER_USER_IDS
   * as the page has it). While no list of organisations is set, only their own
   * organisations may call until credits are switched on.
   */
  appOwners?: string[];
  /**
   * The approved bundle the phone company asks for with a United Kingdom number (TWILIO_UK_BUNDLE_SID,
   * optional). Passed along when a team buys a number there. Null when it is not set.
   */
  ukBundleSid?: string | null;
};

/** The optional setting that limits calling to the organisations it lists. */
export const ALLOWED_ORGS_SETTING = "TWILIO_ALLOWED_ORGS";

/** The settings that name the people who run the site. */
export const APP_OWNER_SETTINGS = ["APP_OWNER_USER_IDS", "VITE_APP_OWNER_USER_IDS"] as const;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The people who run the site, from both settings, as lower-case user ids. Anything that is not an id is left out. */
export function appOwnersOf(env: Record<string, string | undefined> = process.env): string[] {
  return [...new Set(APP_OWNER_SETTINGS.flatMap((name) => (env[name] ?? "").trim().split(","))
    .map((id) => id.trim().toLowerCase())
    .filter((id) => UUID_SHAPE.test(id)))];
}

/** True when this organisation is on the site's list. */
export const orgMayCall = (config: Pick<VoiceConfig, "allowedOrgs">, organizationId: string): boolean =>
  config.allowedOrgs.includes(organizationId.toLowerCase());

/**
 * True for the site owner's own teams: the only ones that may use the site's own numbers
 * (`config.numbers`). The same teams that may call before credits are switched on:
 *   - an organisation on TWILIO_ALLOWED_ORGS;
 *   - with no list set, an organisation owned by one of the people who run the site
 *     (APP_OWNER_USER_IDS / VITE_APP_OWNER_USER_IDS).
 * When it cannot be told, the answer is no.
 */
export async function usesHouseNumbers(
  config: Pick<VoiceConfig, "allowedOrgs" | "appOwners">,
  organizationId: string,
  roleOf?: (userId: string) => Promise<string | null>,
): Promise<boolean> {
  if (orgMayCall(config, organizationId)) return true;
  if (config.allowedOrgs.length > 0 || !roleOf) return false;
  for (const owner of config.appOwners ?? []) {
    try {
      if ((await roleOf(owner)) === "owner") return true;
    } catch {
      /* not known: not the site owner's */
    }
  }
  return false;
}

export type CallingAccess = {
  /** The usual wallet, for an organisation the site lets call (charging nothing when left out). */
  usual?: Credits;
  /** Every team, once credits are switched on, paying from the strict wallet. Nobody else when left out. */
  everyTeam?: EveryTeam;
  /** The role a person has in the organisation: finds the site owner's own organisations. */
  roleOf?: (userId: string) => Promise<string | null>;
};

/**
 * The wallet this organisation calls with, or null when it may not call.
 *
 * The phone account is one for the whole site, so:
 *   - an organisation on TWILIO_ALLOWED_ORGS may call, paying from the usual wallet;
 *   - with no list set, the organisations owned by the people who run the site
 *     may (APP_OWNER_USER_IDS / VITE_APP_OWNER_USER_IDS), and nobody else;
 *   - once credits are switched on (`everyTeam.on()` clearly says yes), every
 *     organisation may, each paying with its own credits from the strict wallet.
 * When it cannot be told, the organisation stays out.
 */
export async function callingWallet(
  config: Pick<VoiceConfig, "allowedOrgs" | "appOwners">,
  organizationId: string,
  a: CallingAccess = {},
): Promise<Credits | null> {
  if (await usesHouseNumbers(config, organizationId, a.roleOf)) return a.usual ?? FREE;
  if (!a.everyTeam) return null;
  try {
    return (await a.everyTeam.on()) === true ? a.everyTeam.credits : null;
  } catch {
    return null;
  }
}

export type ConfigState =
  | { configured: false; config: null; problem: null }
  | { configured: true; config: null; problem: string }
  | { configured: true; config: VoiceConfig; problem: null };

const REQUIRED: Array<[keyof Omit<VoiceConfig, "numbers" | "allowedOrgs" | "appOwners" | "ukBundleSid">, string, RegExp]> = [
  ["accountSid", "TWILIO_ACCOUNT_SID", /^AC[0-9a-fA-F]{32}$/],
  ["authToken", "TWILIO_AUTH_TOKEN", /^\S{16,}$/],
  ["apiKeySid", "TWILIO_API_KEY_SID", /^SK[0-9a-fA-F]{32}$/],
  ["apiKeySecret", "TWILIO_API_KEY_SECRET", /^\S{16,}$/],
  ["appSid", "TWILIO_TWIML_APP_SID", /^AP[0-9a-fA-F]{32}$/],
];

const NUMBERS: Array<[CallCountry, string, string]> = [
  ["US", "TWILIO_NUMBER_US", "a United States number written like +14155550132"],
  ["GB", "TWILIO_NUMBER_UK", "a United Kingdom number written like +442079460958"],
];

export const missingSetting = (name: string): string => `Calling is not set up yet: ${name} is missing in Vercel's environment variables.`;
export const wrongSetting = (name: string, shape: string): string => `Calling is not set up yet: ${name} in Vercel's environment variables must be ${shape}.`;

const SHAPE: Record<string, string> = {
  TWILIO_ACCOUNT_SID: "the Account SID, which starts with AC",
  TWILIO_AUTH_TOKEN: "the account's Auth Token",
  TWILIO_API_KEY_SID: "the API key's SID, which starts with SK",
  TWILIO_API_KEY_SECRET: "the API key's secret",
  TWILIO_TWIML_APP_SID: "the TwiML app's SID, which starts with AP",
};

/** The settings, or the first thing still missing as a sentence that names the setting and never its value. */
export function readConfig(env: Record<string, string | undefined> = process.env): ConfigState {
  const value = (name: string) => (env[name] ?? "").trim();
  const names = [...REQUIRED.map((r) => r[1]), ...NUMBERS.map((n) => n[1])];
  if (!names.some((n) => value(n))) return { configured: false, config: null, problem: null };

  const out: Partial<VoiceConfig> = {};
  for (const [key, name, shape] of REQUIRED) {
    const v = value(name);
    if (!v) return { configured: true, config: null, problem: missingSetting(name) };
    if (!shape.test(v)) return { configured: true, config: null, problem: wrongSetting(name, SHAPE[name]) };
    out[key] = v;
  }
  const numbers: Partial<Record<CallCountry, string>> = {};
  for (const [country, name, shape] of NUMBERS) {
    const v = value(name);
    if (!v) continue;
    const n = v.startsWith("+") ? dialable(v) : null;
    if (!n || !n.ok || n.country !== country) return { configured: true, config: null, problem: wrongSetting(name, shape) };
    numbers[country] = n.e164;
  }
  // No number of the site owner's own is needed: a team calls from the numbers it bought for itself.
  // Only proper ids count; anything else in the list is ignored, never matched by accident.
  const allowedOrgs = value(ALLOWED_ORGS_SETTING)
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id));
  // A list with nothing usable in it is a mistake, and must not quietly open calling to everybody.
  if (value(ALLOWED_ORGS_SETTING) && allowedOrgs.length === 0) {
    return { configured: true, config: null, problem: wrongSetting(ALLOWED_ORGS_SETTING, "one or more organisation ids, with a comma between them") };
  }
  // Optional, and never a reason for calling to stop: a value of the wrong shape is simply left out.
  const bundle = value("TWILIO_UK_BUNDLE_SID");
  const ukBundleSid = /^BU[0-9a-fA-F]{32}$/.test(bundle) ? bundle : null;
  const appOwners = appOwnersOf(env);
  return { configured: true, config: { ...(out as Omit<VoiceConfig, "numbers" | "allowedOrgs" | "appOwners" | "ukBundleSid">), numbers, allowedOrgs, appOwners, ukBundleSid }, problem: null };
}
