// The invite window asks one thing, "Role", with four options. Each stands for
// a role in the whole team and a role in this project. Only the owner can
// invite an admin of the whole team.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { InviteRolePicker } from '@/components/team/InviteRolePicker';
import { DEFAULT_INVITE_CHOICE, inviteChoices, rolesFor, type InviteChoice } from '@/lib/inviteRoles';

afterEach(cleanup);

describe('the roles an invitation can carry', () => {
  it('offers admin of the whole team to the owner only', () => {
    expect(inviteChoices(true).map((c) => c.value)).toEqual(['team_admin', 'project_admin', 'member', 'viewer']);
    expect(inviteChoices(false).map((c) => c.value)).toEqual(['project_admin', 'member', 'viewer']);
    expect(DEFAULT_INVITE_CHOICE).toBe('member');
  });

  it('turns each choice into a team role and a project role', () => {
    expect(rolesFor('team_admin', true)).toEqual({ teamRole: 'admin', projectRole: 'admin' });
    expect(rolesFor('project_admin', true)).toEqual({ teamRole: 'member', projectRole: 'admin' });
    expect(rolesFor('member', true)).toEqual({ teamRole: 'member', projectRole: 'member' });
    expect(rolesFor('viewer', false)).toEqual({ teamRole: 'viewer', projectRole: 'viewer' });
  });

  it('never gives somebody who is not the owner an admin of the whole team', () => {
    expect(rolesFor('team_admin', false)).toEqual({ teamRole: 'member', projectRole: 'member' });
  });
});

function Harness({ isOwner }: { isOwner: boolean }) {
  const [value, setValue] = useState<InviteChoice>(DEFAULT_INVITE_CHOICE);
  return <InviteRolePicker isOwner={isOwner} value={value} onChange={setValue} />;
}

describe('InviteRolePicker', () => {
  it('shows one "Role" choice with a hint under each option, Member chosen to start with', () => {
    render(<Harness isOwner />);
    expect(screen.getByRole('radiogroup', { name: 'Role' })).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(4);
    expect((screen.getByRole('radio', { name: /^Member/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText('Sees and manages every project')).toBeTruthy();
    expect(screen.getByText('Manages only this project')).toBeTruthy();
    expect(screen.getByText('Works on tasks in this project')).toBeTruthy();
    expect(screen.getByText("Only looks; can't change anything")).toBeTruthy();
  });

  it('hides Admin of the whole team from an admin who invites', () => {
    render(<Harness isOwner={false} />);
    expect(screen.queryByRole('radio', { name: /Admin of the whole team/ })).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });

  it('picks another option', () => {
    render(<Harness isOwner />);
    fireEvent.click(screen.getByRole('radio', { name: /Project admin/ }));
    expect((screen.getByRole('radio', { name: /Project admin/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: /^Member/ }) as HTMLInputElement).checked).toBe(false);
  });
});
