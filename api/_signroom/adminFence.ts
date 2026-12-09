import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * An Org admin runs one workspace: the one the owner put them in on the Team
 * page (hr_person_workspaces, one row for each person). Of every other
 * workspace they see nothing. The database holds this fence for the browser
 * (267_org_admin_own_workspace.sql); this is the same fence for the server,
 * which reads with the service role and so is not held by the row rules.
 *
 * The owner is never fenced, a member is not changed, and an Org admin who is
 * not placed yet keeps every workspace until the owner places them.
 */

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

/** True when this workspace is open to somebody with this fence. Something in no workspace is outside a fence. */
export const insideFence = (home: string | null, workspaceId: string | null | undefined): boolean => !home || workspaceId === home;

/** True when a placed Org admin asks about a workspace that is not theirs. */
export async function outsideFence(sb: SupabaseClient, organizationId: string, userId: string, role: string | null, workspaceId: string | null | undefined): Promise<boolean> {
  return !insideFence(await adminHome(sb, organizationId, userId, role), workspaceId);
}

/** What a placed Org admin reads when they ask about another workspace: the same as for a workspace that is not there. */
export const OTHER_WORKSPACE_MESSAGE = "Choose a workspace.";

type FenceStore = {
  workspaceOrg(workspaceId: string): Promise<string | null>;
  orgRole(organizationId: string, userId: string): Promise<string | null>;
  adminHome?: (organizationId: string, userId: string) => Promise<string | null>;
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
  store: { adminHome?: (organizationId: string, userId: string) => Promise<string | null> },
  role: string | null, organizationId: string, userId: string, workspaceId: string | null | undefined,
): Promise<boolean> {
  if (role !== "admin" || !store.adminHome) return false;
  return !insideFence(await store.adminHome(organizationId, userId), workspaceId);
}
