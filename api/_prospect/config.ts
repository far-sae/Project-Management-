import { FREE, type Credits } from "../_credits/credits.js";

/**
 * The settings for finding leads, read from Vercel's environment variables.
 * No key is ever sent to a browser or written to a log.
 *
 * People are found with People Data Labs (its licence lets this app show the
 * people it finds). Every email is checked by our own check (ownCheck.ts);
 * MillionVerifier checks the mailbox too when its key is set.
 *
 * The key belongs to one paid account, and its credits are that account's. So
 * while teams do not pay for what they use, it works only for an organisation
 * named in LEADS_ALLOWED_ORGS (the older APOLLO_ALLOWED_ORGS is read too):
 * nobody else on the site can spend it by accident. Once credits are switched
 * on, every team may: each pays with its own credits (see `prospectWallet`).
 */

export const PDL_KEY_SETTING = "PDL_API_KEY";
export const VERIFY_KEY_SETTING = "MILLIONVERIFIER_API_KEY";
/** The organisations that may find leads: ids with commas between them. */
export const ORGS_SETTING = "LEADS_ALLOWED_ORGS";
export const OLD_ORGS_SETTING = "APOLLO_ALLOWED_ORGS";

export type ProspectConfig = {
  key: string;
  allowedOrgs: string[];
  /** MillionVerifier's key, or null: then only our own check is made. */
  verifyKey?: string | null;
};

/** The settings, or null while there is no People Data Labs key. */
export function readProspectConfig(env: Record<string, string | undefined> = process.env): ProspectConfig | null {
  const key = (env[PDL_KEY_SETTING] ?? "").trim();
  if (!key) return null;
  const allowedOrgs = [...new Set(`${env[ORGS_SETTING] ?? ""},${env[OLD_ORGS_SETTING] ?? ""}`
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean))];
  return { key, allowedOrgs, verifyKey: (env[VERIFY_KEY_SETTING] ?? "").trim() || null };
}

export const orgMayProspect = (config: ProspectConfig, organizationId: string): boolean =>
  config.allowedOrgs.includes(organizationId.toLowerCase());

/**
 * Every team may find leads, because credits are switched on: `on` says so, and
 * `credits` is the wallet such a team pays from. It must be the strict one
 * (`creditsOf(sb, { strict: true })`): a team that is let in only because it
 * pays gets nothing while its wallet cannot be asked.
 */
export type EveryTeam = { on: () => Promise<boolean>; credits: Credits };

/**
 * The wallet this team finds leads with, or null when it may not find leads.
 * A named team: the usual wallet (`usual`, charging nothing when left out). Any
 * other team: only while `everyTeam.on()` clearly says yes, and then from
 * `everyTeam.credits`. `on` is not asked for a named team; when it cannot
 * answer, the team stays out.
 */
export async function prospectWallet(
  config: ProspectConfig,
  organizationId: string,
  usual: Credits | undefined,
  everyTeam: EveryTeam | undefined,
): Promise<Credits | null> {
  if (orgMayProspect(config, organizationId)) return usual ?? FREE;
  if (!everyTeam) return null;
  try {
    return (await everyTeam.on()) === true ? everyTeam.credits : null;
  } catch {
    return null;
  }
}
