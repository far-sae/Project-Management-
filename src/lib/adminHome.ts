// An Org admin runs one workspace: the one the owner put them in on the Team
// page (decided by the owner on 2026-12-10). There they do everything; of
// every other workspace they see nothing. The owner is never fenced, a member
// sees their own projects as before, and an Org admin the owner has not placed
// yet keeps every workspace until they are placed.
//
// The database holds the same fence (267_org_admin_own_workspace.sql); this is
// what the screens go by, so nothing is offered that the database would refuse.

export interface Fenced {
  userId: string | null | undefined;
  isOwner: boolean;
  /** The owner or an Org admin. */
  isAdmin: boolean;
}

/**
 * The workspace this person is fenced into, or null when they have no fence.
 * `placed` is who is in which workspace (hr_person_workspaces); null while it
 * is not known.
 */
export function adminHomeOf(who: Fenced, placed: Array<{ userId: string; workspaceId: string }> | null): string | null {
  if (!who.userId || who.isOwner || !who.isAdmin || !placed) return null;
  return placed.find((p) => p.userId === who.userId)?.workspaceId ?? null;
}

/** True when this workspace is open to somebody with this fence. Something in no workspace is outside a fence. */
export const insideFence = (home: string | null | undefined, workspaceId: string | null | undefined): boolean =>
  !home || workspaceId === home;

/** The things that are inside the fence. The same list when there is no fence. */
export function withinFence<T extends { workspaceId?: string | null }>(list: T[], home: string | null | undefined): T[] {
  return home ? list.filter((item) => item.workspaceId === home) : list;
}
