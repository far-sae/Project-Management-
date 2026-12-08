// The invite window asks two things: the role in the whole team and the role
// in this project. Only the owner can ask somebody in as an org admin.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { InviteRolePicker } from '@/components/team/InviteRolePicker';
import { projectRoleFor, teamRoleChoices, type InviteProjectRole, type InviteTeamRole } from '@/lib/inviteRoles';

afterEach(cleanup);

describe('the roles an invitation can carry', () => {
  it('offers org admin to the owner only', () => {
    expect(teamRoleChoices(true).map((c) => c.value)).toEqual(['admin', 'member', 'viewer']);
    expect(teamRoleChoices(false).map((c) => c.value)).toEqual(['member', 'viewer']);
  });

  it('sets the project role from the team role', () => {
    expect(projectRoleFor('admin', 'viewer')).toEqual({ role: 'admin', locked: true });
    expect(projectRoleFor('viewer', 'admin')).toEqual({ role: 'viewer', locked: true });
    expect(projectRoleFor('member', 'admin')).toEqual({ role: 'admin', locked: false });
  });
});

function Harness({ isOwner, onChange }: { isOwner: boolean; onChange?: (t: InviteTeamRole, p: InviteProjectRole) => void }) {
  const [teamRole, setTeamRole] = useState<InviteTeamRole>('member');
  const [projectRole, setProjectRole] = useState<InviteProjectRole>('member');
  return (
    <InviteRolePicker
      isOwner={isOwner}
      teamRole={teamRole}
      projectRole={projectRole}
      onTeamRoleChange={(t) => { setTeamRole(t); onChange?.(t, projectRole); }}
      onProjectRoleChange={(p) => { setProjectRole(p); onChange?.(teamRole, p); }}
    />
  );
}

describe('InviteRolePicker', () => {
  it('asks both roles, with a hint under each, Org member chosen to start with', () => {
    render(<Harness isOwner />);
    expect(screen.getByRole('radiogroup', { name: 'Role in the whole team' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Role in this project' })).toBeTruthy();
    expect((screen.getByRole('radio', { name: /Org member/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Sees and manages every project/)).toBeTruthy();
    expect(screen.getByText(/Only the projects they are invited to/)).toBeTruthy();
    expect(screen.getByText(/Only looks, changes nothing/)).toBeTruthy();
  });

  it('hides Org admin from an admin who invites', () => {
    render(<Harness isOwner={false} />);
    expect(screen.queryByRole('radio', { name: /Org admin/ })).toBeNull();
    expect(screen.getByRole('radio', { name: /Org viewer/ })).toBeTruthy();
  });

  it('makes an org admin a project Admin and locks the project role, with a note', () => {
    render(<Harness isOwner />);
    fireEvent.click(screen.getByRole('radio', { name: /Org admin/ }));
    const admin = screen.getByRole('radio', { name: /^Admin/ }) as HTMLInputElement;
    expect(admin.checked).toBe(true);
    expect(admin.disabled).toBe(true);
    expect((screen.getByRole('radio', { name: /^Member/ }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText('An org admin manages every project.')).toBeTruthy();
  });

  it('makes an org viewer a project Viewer', () => {
    render(<Harness isOwner />);
    fireEvent.click(screen.getByRole('radio', { name: /^Admin/ }));
    fireEvent.click(screen.getByRole('radio', { name: /Org viewer/ }));
    const viewer = screen.getByRole('radio', { name: /^Viewer/ }) as HTMLInputElement;
    expect(viewer.checked).toBe(true);
    expect(viewer.disabled).toBe(true);
  });

  it('lets an org member be Admin, Member or Viewer in the project', () => {
    const onChange = vi.fn();
    render(<Harness isOwner onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: /^Admin/ }));
    expect((screen.getByRole('radio', { name: /^Admin/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByText('An org admin manages every project.')).toBeNull();
  });
});
