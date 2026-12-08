// Who may run the team: projects, workspaces and people. The owner and every
// Org admin ("Org admin · all projects") may do all of it, with a few things
// the owner keeps (decided by the owner):
//   - making somebody an Org admin, and changing or removing an Org admin;
//   - deleting a workspace with everything in it;
//   - the lock and PIN of a project stay with the person who made the project.
// The database says the same: 042, 166, 170, 173, 204, 205 and 261_admin_powers.sql.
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
}

const ownsProject = (who: TeamRunner, project: ProjectLike): boolean =>
  !!who.userId && !!project.ownerId && project.ownerId === who.userId;

/** Rename a project, change its description and dates: the person who made it, the owner and Org admins. */
export const canEditProject = (who: TeamRunner, project: ProjectLike): boolean => who.isAdmin || ownsProject(who, project);

/** The lock and PIN of a project: only the person who made the project (020_project_lock_owner_only.sql). */
export const canChangeProjectLock = (who: TeamRunner, project: ProjectLike): boolean => ownsProject(who, project);

/** Delete a project: the person who made it, the owner and Org admins, unless the owner closed Delete for them. */
export const canDeleteProject = (who: TeamRunner, project: ProjectLike, deleteOpen: boolean): boolean =>
  deleteOpen && (who.isAdmin || ownsProject(who, project));

/** Move a project to another workspace: the person who made it, the owner and Org admins. */
export const canMoveProject = (who: TeamRunner, project: ProjectLike): boolean => who.isAdmin || ownsProject(who, project);

/** Move a person from this project to another one: the project's owner, the owner and Org admins. */
export const canMovePersonBetweenProjects = (who: TeamRunner, isProjectOwner: boolean): boolean => who.isAdmin || isProjectOwner;

/** Delete a workspace with everything in it: the owner only (205_delete_workspace_with_data.sql). */
export const canDeleteWorkspaceWithData = (who: Pick<TeamRunner, 'isOwner'>): boolean => who.isOwner;

/** Put people in a workspace and move them between workspaces (hr_person_workspaces, 185): the owner and Org admins. */
export const canPlacePeopleInWorkspaces = (who: Pick<TeamRunner, 'isAdmin'>): boolean => who.isAdmin;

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

/** Take somebody out of the whole organisation: the owner and Org admins; an Org admin only by the owner. */
export function canRemoveFromOrganization(who: TeamRunner, person: TeamPerson, organisationOwnerId: string | null | undefined): boolean {
  if (!who.isAdmin) return false;
  if (person.userId === organisationOwnerId || person.userId === who.userId) return false;
  return who.isOwner || !isOrgAdminRole(person.role);
}
