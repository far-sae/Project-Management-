// The two roles an invitation carries (database file 260):
//   the role in the whole team (org_role) and the role in the one project.

export type InviteTeamRole = 'admin' | 'member' | 'viewer';
export type InviteProjectRole = 'admin' | 'member' | 'viewer';

export type RoleChoice<T extends string> = { value: T; label: string; hint: string };

const TEAM_ROLES: RoleChoice<InviteTeamRole>[] = [
  {
    value: 'admin',
    label: 'Org admin · all projects',
    hint: 'Sees and manages every project. Not payments, page access or HR of other people.',
  },
  { value: 'member', label: 'Org member', hint: 'Only the projects they are invited to.' },
  { value: 'viewer', label: 'Org viewer', hint: 'Only looks, changes nothing. Good for clients.' },
];

export const PROJECT_ROLES: RoleChoice<InviteProjectRole>[] = [
  { value: 'admin', label: 'Admin', hint: 'Manages this project: its people and settings.' },
  { value: 'member', label: 'Member', hint: 'Makes and changes tasks in this project.' },
  { value: 'viewer', label: 'Viewer', hint: 'Only looks at this project.' },
];

/** The team roles the person inviting may give: only the owner may make an org admin. */
export const teamRoleChoices = (isOwner: boolean): RoleChoice<InviteTeamRole>[] =>
  isOwner ? TEAM_ROLES : TEAM_ROLES.filter((c) => c.value !== 'admin');

/**
 * The project role an invitation really gets. An org admin is Admin of every
 * project, an org viewer only looks: for both the project role is set (locked).
 */
export function projectRoleFor(
  teamRole: InviteTeamRole,
  chosen: InviteProjectRole,
): { role: InviteProjectRole; locked: boolean } {
  if (teamRole === 'admin') return { role: 'admin', locked: true };
  if (teamRole === 'viewer') return { role: 'viewer', locked: true };
  return { role: chosen, locked: false };
}

/** "an org admin" / "a member" — the roles in plain words, for messages. */
export const teamRoleWords = (role: InviteTeamRole): string =>
  role === 'admin' ? 'org admin (all projects)' : role === 'viewer' ? 'org viewer' : 'org member';
