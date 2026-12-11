/**
 * What a person may do in the CRM, for the server routes that read with the
 * service key and so are not held by the database's row rules. The same rules
 * as the page (src/lib/memberAccess.ts) and the database (has_area_access,
 * part_open): the owner always; an admin unless the owner closed it; a member
 * when the owner gave them the CRM; a viewer never.
 *
 * `rows` are the person's rows of org_member_access: a page or part key, and
 * 'off', 'use' or 'manage'.
 */

export type AccessRows = Record<string, string>;

const given = (level: string | undefined): boolean => level === "use" || level === "manage";

/** The CRM page is open for this person. */
export function crmOpen(role: string | null, rows: AccessRows): boolean {
  if (role === "owner") return true;
  if (role === "admin") return rows.crm !== "off";
  if (role === "member") return given(rows.crm);
  return false;
}

/**
 * Switching "Watch for buying signals" on and off, and its limits: the owner,
 * and people who have "Buyer groups and lookalikes (AI)" (crm_buyer_groups),
 * which needs Find leads. That part is on for an admin until it is closed, and
 * off for a member until it is given.
 */
export function mayRunSignals(role: string | null, rows: AccessRows): boolean {
  if (role === "owner") return true;
  if (!crmOpen(role, rows) || rows.crm_find_leads === "off") return false;
  return role === "admin" ? rows.crm_buyer_groups !== "off" : given(rows.crm_buyer_groups);
}

/** Deleting a person everywhere: the CRM with its Leads, and the Delete action (action_delete) not closed. */
export function mayErase(role: string | null, rows: AccessRows): boolean {
  if (role === "owner") return true;
  return crmOpen(role, rows) && rows.crm_leads !== "off" && rows.action_delete !== "off";
}
