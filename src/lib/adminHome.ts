// The workspaces of an Org admin. An Org admin opens the workspace the owner
// put them in on the Team page, every workspace they made themself, and every
// workspace the owner gave them. A workspace the owner makes is not theirs
// until the owner gives it. There they do everything; of every other
// workspace they see nothing. The owner is never fenced, and a member sees
// their own projects as before.
//
// The database holds the same fence (267 and 272_org_admin_workspaces.sql);
// this is what the screens go by, so nothing is offered that the database
// would refuse. On a database older than 272 the rule of before holds: the
// one workspace, and every workspace for an Org admin who was put nowhere.

export interface Fenced {
  userId: string | null | undefined;
  isOwner: boolean;
  /** The owner or an Org admin. */
  isAdmin: boolean;
}

/**
 * What somebody is held to: null (or nothing) for no fence, else the
 * workspaces they open, which may be none. One workspace id on its own still
 * means "this workspace only".
 */
export type Fence = readonly string[] | string | null | undefined;

/**
 * The workspace the owner put this Org admin in, or null. `placed` is who is
 * in which workspace (hr_person_workspaces); null while it is not known.
 */
export function adminHomeOf(who: Fenced, placed: Array<{ userId: string; workspaceId: string }> | null): string | null {
  if (!who.userId || who.isOwner || !who.isAdmin || !placed) return null;
  return placed.find((p) => p.userId === who.userId)?.workspaceId ?? null;
}

/**
 * Every workspace this Org admin opens, or null when they have no fence.
 * `given` is what Org admins made or were given (org_admin_workspaces); null
 * when that list is not there (a database older than 272): then the rule of
 * before holds.
 */
export function adminReachOf(
  who: Fenced,
  placed: Array<{ userId: string; workspaceId: string }> | null,
  given: Array<{ userId: string; workspaceId: string }> | null,
): string[] | null {
  if (!who.userId || who.isOwner || !who.isAdmin) return null;
  const home = adminHomeOf(who, placed);
  if (!given) return home ? [home] : null;
  const mine = given.filter((g) => g.userId === who.userId).map((g) => g.workspaceId);
  return [...new Set([...(home ? [home] : []), ...mine])];
}

const noFence = (fence: Fence): fence is null | undefined | '' => fence === null || fence === undefined || fence === '';

/** True when this workspace is open to somebody with this fence. Something in no workspace is outside a fence. */
export const insideFence = (fence: Fence, workspaceId: string | null | undefined): boolean => {
  if (noFence(fence)) return true;
  if (typeof fence === 'string') return workspaceId === fence;
  return typeof workspaceId === 'string' && fence.includes(workspaceId);
};

/** A list (of workspaces, of projects) as somebody with this fence sees it. */
export function withinFence<T extends { workspaceId?: string | null }>(list: T[], fence: Fence): T[] {
  return noFence(fence) ? list : list.filter((item) => insideFence(fence, item.workspaceId));
}

/**
 * Whether a person is one of this Org admin's: put in one of their
 * workspaces, or put in no workspace yet (anybody's to place).
 */
export const reachesPlaced = (fence: Fence, placedIn: string | null | undefined): boolean =>
  noFence(fence) || !placedIn || insideFence(fence, placedIn);

/**
 * The fence as the screens read it from the organisation: the list of 272
 * when it is there, else the one workspace of before.
 */
export const fenceOf = (org: { adminWorkspaceIds?: readonly string[] | null; homeWorkspaceId?: string | null }): readonly string[] | null =>
  org.adminWorkspaceIds ?? (org.homeWorkspaceId ? [org.homeWorkspaceId] : null);
