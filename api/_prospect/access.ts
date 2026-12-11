/**
 * Who may use buyer groups and lookalikes in Find leads (Team page, "Pages":
 * "Buyer groups and lookalikes (AI)", key crm_buyer_groups).
 *
 * It spends credits, so: the owner always; an admin unless the owner closed
 * it, Find leads or the CRM for them (a row 'off'); a member only once it was
 * given (a row 'use') together with the CRM; a viewer never. The page says
 * the same (src/lib/memberAccess.ts: partOpenFor, OPT_IN_PARTS).
 *
 * Find leads itself is still for the owner and admins (router.ts, adminOrg),
 * so a member who was given the switch is stopped there first.
 */

export const BUYER_GROUPS_PART = "crm_buyer_groups";
export const FIND_LEADS_PART = "crm_find_leads";

export const BUYER_GROUPS_CLOSED_MESSAGE = "Buyer groups are not switched on for you. Ask the owner to switch them on in Team, Pages.";

const given = (level: string | undefined): boolean => level === "use" || level === "manage";

/** `rows`: the person's rows of org_member_access, by page or part key. */
export function buyerGroupsOpen(role: string | null, rows: Record<string, string>): boolean {
  if (role === "owner") return true;
  if (rows[FIND_LEADS_PART] === "off") return false;
  if (role === "admin") return rows.crm !== "off" && rows[BUYER_GROUPS_PART] !== "off";
  if (role === "member") return given(rows.crm) && given(rows[BUYER_GROUPS_PART]);
  return false;
}
