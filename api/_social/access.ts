/**
 * Who may do the things on the social media pages that used to be for the
 * owner and admins only: connect and disconnect accounts, keep an account's
 * key, and change and run the autopilot.
 *
 * The owner always may. An admin may, unless the owner closed Social media
 * for them ('off'). A member may when the owner gave them social media at the
 * level "manage" (table org_member_access, see 213_member_access.sql and
 * 242_owner_controls_access.sql). A viewer never may, and neither does somebody
 * who is no longer an active member, whatever rows were left behind.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { outsideFence } from "../_signroom/adminFence.js";

export type OrgRole = "owner" | "admin" | "member" | "viewer";

/** The person's place in the organisation, or null when they have none (or are no longer active). */
export function roleIn(org: { owner_id?: unknown; members?: unknown } | null, userId: string): OrgRole | null {
  if (!org || !userId) return null;
  if (org.owner_id === userId) return "owner";
  const members = Array.isArray(org.members) ? (org.members as Array<Record<string, unknown>>) : [];
  const mine = members.find((m) => String(m?.userId ?? m?.user_id ?? "") === userId);
  if (!mine) return null;
  if (typeof mine.status === "string" && mine.status !== "active") return null;
  const role = String(mine.role);
  return role === "owner" || role === "admin" || role === "member" || role === "viewer" ? role : null;
}

/** Whether a role, with the level of social media the person was given (if any), may manage social media. */
export const managesSocial = (role: OrgRole | null, given: string | null): boolean =>
  role === "owner" || (role === "admin" && given !== "off") || (role === "member" && given === "manage");

/**
 * The same question asked of the database, on the service key. Any failure is
 * a no. With `workspaceId` (the workspace the request is about) an Org admin
 * who runs one workspace is refused for every other one.
 */
export async function mayManageSocial(db: SupabaseClient, organizationId: string, userId: string, workspaceId?: string | null): Promise<boolean> {
  return askSocial(db, organizationId, userId, workspaceId, managesSocial);
}

/**
 * Whether a role, with the level of social media the person was given (if
 * any), may open Social media and write posts there: the owner, an admin
 * unless closed, and a member given "posts only" ('use') or everything.
 */
export const usesSocial = (role: OrgRole | null, given: string | null): boolean =>
  role === "owner" || (role === "admin" && given !== "off") || (role === "member" && (given === "use" || given === "manage"));

/** The same question asked of the database, on the service key. Any failure is a no. */
export async function mayUseSocial(db: SupabaseClient, organizationId: string, userId: string, workspaceId?: string | null): Promise<boolean> {
  try {
    return await askSocial(db, organizationId, userId, workspaceId, usesSocial);
  } catch {
    return false;
  }
}

async function askSocial(
  db: SupabaseClient, organizationId: string, userId: string, workspaceId: string | null | undefined,
  rule: (role: OrgRole | null, given: string | null) => boolean,
): Promise<boolean> {
  if (!organizationId || !userId) return false;
  const { data: org } = await db.from("organizations").select("owner_id, members").eq("organization_id", organizationId).maybeSingle();
  const role = roleIn(org, userId);
  if (workspaceId !== undefined) {
    try {
      if (await outsideFence(db, organizationId, userId, role, workspaceId)) return false;
    } catch {
      return false;
    }
  }
  if (role !== "member" && role !== "admin") return rule(role, null);
  // Before 213_member_access.sql is run the table is not there: nothing was chosen (no for a member, yes for an admin), as before.
  const { data: row, error } = await db.from("org_member_access").select("level")
    .eq("organization_id", organizationId).eq("user_id", userId).eq("area", "social").maybeSingle();
  return rule(role, error || !row ? null : String(row.level));
}
