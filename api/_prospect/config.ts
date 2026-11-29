/**
 * The settings for finding leads, read from Vercel's environment variables.
 * No key is ever sent to a browser or written to a log.
 *
 * People are found with People Data Labs when its key is set (its licence lets
 * this app show the people it finds), else with Apollo. Emails are checked
 * with MillionVerifier when its key is set.
 *
 * A key belongs to one paid account, and its credits are that account's. So it
 * works for no organisation until one is named in LEADS_ALLOWED_ORGS (the
 * older APOLLO_ALLOWED_ORGS is read too): nobody else on the site can spend it
 * by accident.
 */

import type { LeadSource } from "./shared/types.js";

export const KEY_SETTING = "APOLLO_API_KEY";
export const PDL_KEY_SETTING = "PDL_API_KEY";
export const VERIFY_KEY_SETTING = "MILLIONVERIFIER_API_KEY";
/** The organisations that may find leads: ids with commas between them. */
export const ORGS_SETTING = "LEADS_ALLOWED_ORGS";
export const OLD_ORGS_SETTING = "APOLLO_ALLOWED_ORGS";

export type ProspectConfig = {
  key: string;
  allowedOrgs: string[];
  /** Left out: Apollo, as before People Data Labs was added. */
  source?: LeadSource;
  /** MillionVerifier's key, or null while emails cannot be checked. */
  verifyKey?: string | null;
};

/** The settings, or null while there is no key to find people with. */
export function readProspectConfig(env: Record<string, string | undefined> = process.env): ProspectConfig | null {
  const pdl = (env[PDL_KEY_SETTING] ?? "").trim();
  const apollo = (env[KEY_SETTING] ?? "").trim();
  if (!pdl && !apollo) return null;
  const allowedOrgs = [...new Set(`${env[ORGS_SETTING] ?? ""},${env[OLD_ORGS_SETTING] ?? ""}`
    .split(",")
    .map((id) => id.trim().toLowerCase())
    .filter(Boolean))];
  return { key: pdl || apollo, allowedOrgs, source: pdl ? "pdl" : "apollo", verifyKey: (env[VERIFY_KEY_SETTING] ?? "").trim() || null };
}

export const orgMayProspect = (config: ProspectConfig, organizationId: string): boolean =>
  config.allowedOrgs.includes(organizationId.toLowerCase());
