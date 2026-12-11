import { orgRoleOf } from "../_signroom/context.js";
import type { Reach } from "./core.js";

/**
 * Which workspaces a person opens, worked out from rows the store read. The
 * same rule the database keeps for the browser (can_access_workspace, 165 and
 * 272), for a server that reads with the service role and is held by no row
 * rule:
 *
 *   - they are an active member of the organisation the workspace is in;
 *   - the owner opens every workspace; an Org admin every one inside their
 *     fence (the workspaces they were put in, made or were given; no fence
 *     means every one);
 *   - a member or a viewer opens the workspaces where they own a project or
 *     are on one.
 *
 * Pure, so the store on Supabase and the store in memory cannot disagree.
 */

export type ReachRows = {
  /** The organisations that name the person (as owner, or anywhere in their members list). */
  orgs: Array<{ organization_id: string; owner_id?: unknown; members?: unknown }>;
  /** Every workspace of those organisations. */
  workspaces: Array<{ workspace_id: string; organization_id: string; name: string }>;
  /** For an Org admin: the workspaces they open, by organisation. null or absent: no fence. */
  fences: Record<string, string[] | null | undefined>;
  /** The workspaces where the person owns a project or is on one. */
  projectWorkspaces: string[];
  /** The person's rows of org_member_access, by organisation and then by page: what the owner opened or closed for them. */
  access?: Record<string, Record<string, string> | undefined>;
};

export function reachFrom(userId: string, rows: ReachRows): Reach {
  const reach: Reach = { workspaces: [], orgs: [] };
  const onProject = new Set(rows.projectWorkspaces);
  for (const org of rows.orgs) {
    const role = orgRoleOf(org, userId);
    if (!role) continue;
    const fence = role === "admin" ? rows.fences[org.organization_id] ?? null : null;
    reach.orgs.push({ organizationId: org.organization_id, role, fenced: fence !== null, ownerId: typeof org.owner_id === "string" ? org.owner_id : null, access: rows.access?.[org.organization_id] ?? {} });
    for (const w of rows.workspaces) {
      if (w.organization_id !== org.organization_id) continue;
      const open = role === "owner" ? true : role === "admin" ? fence === null || fence.includes(w.workspace_id) : onProject.has(w.workspace_id);
      if (open) reach.workspaces.push({ workspaceId: w.workspace_id, name: w.name, organizationId: w.organization_id, role });
    }
  }
  return reach;
}
