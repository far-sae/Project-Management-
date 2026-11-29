/**
 * The settings for finding leads, read from Vercel's environment variables.
 * No key is ever sent to a browser or written to a log.
 *
 * People are found with People Data Labs (its licence lets this app show the
 * people it finds). Every email is checked by our own check (ownCheck.ts);
 * MillionVerifier checks the mailbox too when its key is set.
 *
 * The key belongs to one paid account, and its credits are that account's. So
 * it works for no organisation until one is named in LEADS_ALLOWED_ORGS (the
 * older APOLLO_ALLOWED_ORGS is read too): nobody else on the site can spend it
 * by accident.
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
