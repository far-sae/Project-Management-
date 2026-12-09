// Who may run the team: projects, workspaces and people. The owner and every
// Org admin ("Org admin · all projects") may do all of it, with a few things
// the owner keeps (decided by the owner):
//   - making somebody an Org admin, and changing or removing an Org admin;
//   - deleting a workspace with everything in it.
// The lock and PIN of a project: a project admin can put one on; changing or
// taking off a PIN that is set (also a forgotten one) is for the person who
// made the project, the owner and Org admins.
// The database says the same: 042, 166, 170, 173, 204, 205, 261_admin_powers.sql
// and 266_project_lock_admins.sql.
// "isAdmin" here is true for the owner too, as in OrganizationContext.

export type OrgRole = 'owner' | 'admin' | 'member' | 'viewer';

export interface TeamRunner {
  userId: string | null | undefined;
  /** The organisation's owner. */
  isOwner: boolean;
  /** The owner or an Org admin. */
  isAdmin: boolean;
}

interface ProjectLike {
  ownerId?: string | null;
  /** The people on the project with their project role. */
  members?: Array<{ userId?: string | null; role?: string | null }> | null;
  /** True when a PIN is set on the project. */
  hasLockPin?: boolean;
}

const ownsProject = (who: TeamRunner, project: ProjectLike): boolean =>
  !!who.userId && !!project.ownerId && project.ownerId === who.userId;

/** Rename a project, change its description and dates: the person who made it, the owner and Org admins. */
export const canEditProject = (who: TeamRunner, project: ProjectLike): boolean => who.isAdmin || ownsProject(who, project);

/** An admin of this one project (their project role), who is not an Org admin. */
const isProjectAdmin = (who: TeamRunner, project: ProjectLike): boolean =>
  !!who.userId && (project.members ?? []).some((m) => m.userId === who.userId && m.role === 'admin');

/**
 * Change or take off a PIN that is set, also when it was forgotten: the
 * person who made the project, the owner and Org admins. The old PIN is not
 * asked for.
 */
export const canResetProjectLock = (who: TeamRunner, project: ProjectLike): boolean => who.isAdmin || ownsProject(who, project);

/** Put a PIN on a project that has none: the same people, and the project's own admins. */
export const canAddProjectLock = (who: TeamRunner, project: ProjectLike): boolean =>
  canResetProjectLock(who, project) || isProjectAdmin(who, project);

/** The lock controls of a project as it is now (266_project_lock_admins.sql says the same). */
export const canChangeProjectLock = (who: TeamRunner, project: ProjectLike): boolean =>
  (project.hasLockPin ? canResetProjectLock(who, project) : canAddProjectLock(who, project));

/** Delete a project: the person who made it, the owner and Org admins, unless the owner closed Delete for them. */
export const canDeleteProject = (who: TeamRunner, project: ProjectLike, deleteOpen: boolean): boolean =>
  deleteOpen && (who.isAdmin || ownsProject(who, project));

/** Move a project to another workspace: the person who made it, the owner and Org admins. */
export const canMoveProject = (who: TeamRunner, project: ProjectLike): boolean => who.isAdmin || ownsProject(who, project);

/** Move a person from this project to another one: the project's owner, the owner and Org admins. */
export const canMovePersonBetweenProjects = (who: TeamRunner, isProjectOwner: boolean): boolean => who.isAdmin || isProjectOwner;

/** Delete a workspace with everything in it: the owner only (205_delete_workspace_with_data.sql). */
export const canDeleteWorkspaceWithData = (who: Pick<TeamRunner, 'isOwner'>): boolean => who.isOwner;

/**
 * The Subscription page in Settings (the plan, seats, buying credits, the
 * usage list): the owner alone, as the owner decided on 2026-12-09. An Org
 * admin runs the team, the owner pays for it. The server says the same
 * (supabase/functions/create-checkout-session).
 */
export const canOpenPlan = (who: Pick<TeamRunner, 'isOwner'>): boolean => who.isOwner;

/** Put people in a workspace and move them between workspaces (hr_person_workspaces, 185): the owner and Org admins. */
export const canPlacePeopleInWorkspaces = (who: Pick<TeamRunner, 'isAdmin'>): boolean => who.isAdmin;

/**
 * Where the credits went (read only): the owner for the whole team, an Org
 * admin for the workspace they run (the database cuts the list down, 267).
 */
export const canSeeCreditUse = (who: Pick<TeamRunner, 'isAdmin'>): boolean => who.isAdmin;

interface TeamPerson {
  userId: string;
  /** Their organisation role. */
  role: OrgRole | string | undefined;
}

const isOrgAdminRole = (role: string | undefined): boolean => role === 'admin' || role === 'owner';

/**
 * The organisation roles this person may give somebody, or null when they may
 * not change that person's role at all (then the role is only shown).
 */
export function orgRoleChoices(who: TeamRunner, person: TeamPerson, organisationOwnerId: string | null | undefined): OrgRole[] | null {
  if (!who.isAdmin) return null;
  if (person.userId === organisationOwnerId || person.userId === who.userId) return null;
  if (who.isOwner) return ['admin', 'member', 'viewer'];
  if (isOrgAdminRole(person.role)) return null;
  return ['member', 'viewer'];
}

/**
 * Put this one person in a workspace. The owner places anybody. An Org admin
 * places everybody but an Org admin (themself too): an Org admin runs the one
 * workspace the owner put them in, so only the owner chooses it (267).
 */
export function canPlacePerson(who: TeamRunner, person: TeamPerson): boolean {
  if (who.isOwner) return true;
  return who.isAdmin && !isOrgAdminRole(person.role);
}

/** Take somebody out of the whole organisation: the owner and Org admins; an Org admin only by the owner. */
export function canRemoveFromOrganization(who: TeamRunner, person: TeamPerson, organisationOwnerId: string | null | undefined): boolean {
  if (!who.isAdmin) return false;
  if (person.userId === organisationOwnerId || person.userId === who.userId) return false;
  return who.isOwner || !isOrgAdminRole(person.role);
}
