// The one "Role" choice of an invitation, and the two roles it stands for
// (database file 260): the role in the whole team (org_role) and the role in
// the one project.

export type InviteTeamRole = 'admin' | 'member' | 'viewer';
export type InviteProjectRole = 'admin' | 'member' | 'viewer';
export type InviteChoice = 'team_admin' | 'project_admin' | 'member' | 'viewer';

export type InviteChoiceInfo = {
  value: InviteChoice;
  label: string;
  hint: string;
  teamRole: InviteTeamRole;
  projectRole: InviteProjectRole;
};

const CHOICES: InviteChoiceInfo[] = [
  { value: 'team_admin', label: 'Admin of the whole team', hint: 'Sees and manages every project', teamRole: 'admin', projectRole: 'admin' },
  { value: 'project_admin', label: 'Project admin', hint: 'Manages only this project', teamRole: 'member', projectRole: 'admin' },
  { value: 'member', label: 'Member', hint: 'Works on tasks in this project', teamRole: 'member', projectRole: 'member' },
  { value: 'viewer', label: 'Viewer / client', hint: "Only looks; can't change anything", teamRole: 'viewer', projectRole: 'viewer' },
];

export const DEFAULT_INVITE_CHOICE: InviteChoice = 'member';

/** The choices the person inviting may give: only the owner may make an admin of the whole team. */
export const inviteChoices = (isOwner: boolean): InviteChoiceInfo[] =>
  isOwner ? CHOICES : CHOICES.filter((c) => c.value !== 'team_admin');

/**
 * The two roles a choice stands for. Somebody who is not the owner never gets
 * an admin of the whole team (the database refuses it too): that falls back to Member.
 */
export function rolesFor(choice: InviteChoice, isOwner: boolean): { teamRole: InviteTeamRole; projectRole: InviteProjectRole } {
  const found = inviteChoices(isOwner).find((c) => c.value === choice)
    ?? CHOICES.find((c) => c.value === DEFAULT_INVITE_CHOICE)!;
  return { teamRole: found.teamRole, projectRole: found.projectRole };
}

/** The name of the role in the whole team, for the invitation page. */
export const teamRoleLabel = (role: InviteTeamRole): string =>
  role === 'admin' ? 'Admin of the whole team' : role === 'viewer' ? 'Viewer / client' : 'Member of the team';
