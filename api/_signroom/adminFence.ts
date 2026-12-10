import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * An Org admin opens the workspace the owner put them in on the Team page
 * (hr_person_workspaces, one row for each person), every workspace they made
 * and every workspace the owner gave them (org_admin_workspaces). Of every
 * other workspace they see nothing. The database holds this fence for the
 * browser (267 and 272_org_admin_workspaces.sql); this is the same fence for
 * the server, which reads with the service role and so is not held by the row
 * rules.
 *
 * The owner is never fenced and a member is not changed. While the database
 * is older than 272 the rule of 267 holds: the one workspace, and every
 * workspace for an Org admin who was put nowhere.
 */

/**
 * What somebody is held to: null for no fence, else the workspaces they open
 * (which may be none). One workspace id on its own is the fence of before
 * 272 and still means "this workspace only".
 */
export type Fence = readonly string[] | string | null;

type Problem = { code?: string; message?: string } | null;

/** The table of 185 is not there yet: nobody is placed, nobody is fenced. */
const tableMissing = (error: Problem): boolean =>
  error?.code === "42P01" || error?.code === "PGRST205" || /hr_person_workspaces/.test(error?.message ?? "") && /does not exist|could not find/i.test(error?.message ?? "");

/**
 * The workspace this Org admin runs, or null when they have no fence: the
 * owner, a member, a viewer, an Org admin who is not placed yet. It throws
 * when the answer cannot be read, so a failure never opens a fence.
 */
export async function adminHome(sb: SupabaseClient, organizationId: string, userId: string, role: string | null): Promise<string | null> {
  if (role !== "admin" || !organizationId || !userId) return null;
  const { data, error } = await sb.from("hr_person_workspaces").select("workspace_id").eq("organization_id", organizationId).eq("user_id", userId).maybeSingle();
  if (error) {
    if (tableMissing(error)) return null;
    throw new Error("the workspace of this person could not be read");
  }
  const home = (data as { workspace_id?: unknown } | null)?.workspace_id;
  return typeof home === "string" && home ? home : null;
}

/** The table of 272 is not there yet: the rule of 267 holds. */
const grantsMissing = (error: Problem): boolean =>
  error?.code === "42P01" || error?.code === "PGRST205" || /org_admin_workspaces/.test(error?.message ?? "") && /does not exist|could not find/i.test(error?.message ?? "");

/**
 * Every workspace this Org admin opens, or null when they have no fence (the
 * owner, a member, a viewer). An Org admin who was given nothing gets an
 * empty list: fenced, with nothing inside. It throws when the answer cannot
 * be read, so a failure never opens a fence.
 */
export async function adminReach(sb: SupabaseClient, organizationId: string, userId: string, role: string | null): Promise<string[] | null> {
  if (role !== "admin" || !organizationId || !userId) return null;
  const home = await adminHome(sb, organizationId, userId, role);
  const { data, error } = await sb.from("org_admin_workspaces").select("workspace_id").eq("organization_id", organizationId).eq("user_id", userId);
  if (error) {
    // Older than 272: the one workspace, or no fence for an Org admin who was put nowhere.
    if (grantsMissing(error)) return home ? [home] : null;
    throw new Error("the workspaces of this person could not be read");
  }
  const rows = Array.isArray(data) ? (data as Array<{ workspace_id?: unknown }>) : [];
  const given = rows.map((r) => r?.workspace_id).filter((id): id is string => typeof id === "string" && id !== "");
  return [...new Set([...(home ? [home] : []), ...given])];
}

/** True when this workspace is open to somebody with this fence. Something in no workspace is outside a fence. */
export const insideFence = (fence: Fence, workspaceId: string | null | undefined): boolean => {
  if (fence === null || fence === undefined || fence === "") return true;
  if (typeof fence === "string") return workspaceId === fence;
  return typeof workspaceId === "string" && fence.includes(workspaceId);
};

/** True when an Org admin asks about a workspace that is not one of theirs. */
export async function outsideFence(sb: SupabaseClient, organizationId: string, userId: string, role: string | null, workspaceId: string | null | undefined): Promise<boolean> {
  return !insideFence(await adminReach(sb, organizationId, userId, role), workspaceId);
}

/** What a placed Org admin reads when they ask about another workspace: the same as for a workspace that is not there. */
export const OTHER_WORKSPACE_MESSAGE = "Choose a workspace.";

type FenceStore = {
  workspaceOrg(workspaceId: string): Promise<string | null>;
  orgRole(organizationId: string, userId: string): Promise<string | null>;
  /** The workspaces this Org admin opens (the name is from when it was one). */
  adminHome?: (organizationId: string, userId: string) => Promise<Fence>;
};

/**
 * True when the person is a placed Org admin and this workspace is not the
 * one they run. For a request that names its workspace, asked once at the
 * door, before any route reads anything.
 */
export async function workspaceFencedOut(store: FenceStore | null | undefined, workspaceId: string, userId: string): Promise<boolean> {
  if (!store?.adminHome) return false;
  const organizationId = await store.workspaceOrg(workspaceId);
  if (!organizationId) return false;
  return fencedOut(store, await store.orgRole(organizationId, userId), organizationId, userId, workspaceId);
}

/** The same question for a store that knows where its Org admins are placed. A store that does not, fences nobody. */
export async function fencedOut(
  store: { adminHome?: (organizationId: string, userId: string) => Promise<Fence> },
  role: string | null, organizationId: string, userId: string, workspaceId: string | null | undefined,
): Promise<boolean> {
  if (role !== "admin" || !store.adminHome) return false;
  return !insideFence(await store.adminHome(organizationId, userId), workspaceId);
}
