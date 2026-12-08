import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  invoke: vi.fn(),
  calls: [] as string[],
}));
vi.mock('@/services/supabase/config', () => ({
  supabase: {
    rpc: (...a: unknown[]) => {
      m.calls.push('add');
      return m.rpc(...a);
    },
    functions: {
      invoke: (...a: unknown[]) => {
        m.calls.push('remove');
        return m.invoke(...a);
      },
    },
  },
}));

import { moveProjectMember, removeProjectMember } from '@/services/supabase/projectMembers';

const input = {
  fromProjectId: 'p-wrong',
  toProjectId: 'p-right',
  organizationId: 'org-1',
  userId: 'u-sam',
  email: 'sam@x.com',
  role: 'member' as const,
  unassignTasks: true,
};

const MISSING = { data: null, error: { code: 'PGRST202', message: 'Could not find the function in the schema cache' } };

describe('moveProjectMember', () => {
  beforeEach(() => {
    m.calls.length = 0;
    m.rpc.mockReset();
    m.invoke.mockReset();
    m.rpc.mockResolvedValue({ data: { ok: true }, error: null });
    m.invoke.mockResolvedValue({ data: { ok: true }, error: null });
  });

  it('moves them in one step through the database (261_admin_powers.sql)', async () => {
    await moveProjectMember(input);
    expect(m.rpc).toHaveBeenCalledTimes(1);
    expect(m.rpc).toHaveBeenCalledWith('move_member_to_project', {
      p_from: 'p-wrong', p_to: 'p-right', p_user: 'u-sam', p_unassign_tasks: true,
    });
    expect(m.invoke).not.toHaveBeenCalled();
  });

  it('passes on what the database says when it refuses', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'You can only move people between projects you manage.' } });
    await expect(moveProjectMember(input)).rejects.toThrow('You can only move people between projects you manage.');
    expect(m.invoke).not.toHaveBeenCalled();
  });

  describe('on a database without 261', () => {
    beforeEach(() => {
      m.rpc.mockReset();
      m.rpc.mockResolvedValueOnce(MISSING).mockResolvedValue({ data: { ok: true }, error: null });
    });

    it('adds them to the right project with the same role, then removes them from the wrong one', async () => {
      await moveProjectMember(input);
      expect(m.calls).toEqual(['add', 'add', 'remove']);
      expect(m.rpc).toHaveBeenLastCalledWith('upsert_project_member', {
        p_project_id: 'p-right',
        p_organization_id: 'org-1',
        p_user_id: 'u-sam',
        p_role: 'member',
      });
      expect(m.invoke).toHaveBeenCalledWith('remove-member', {
        body: {
          projectId: 'p-wrong',
          memberUserId: 'u-sam',
          memberEmail: 'sam@x.com',
          unassignTasks: true,
        },
      });
    });

    it('leaves them where they are if they cannot be added to the new project', async () => {
      m.rpc.mockReset();
      m.rpc.mockResolvedValueOnce(MISSING).mockResolvedValue({ data: { ok: false, error: 'Only the project owner can manage members' }, error: null });
      await expect(moveProjectMember(input)).rejects.toThrow('Only the project owner can manage members');
      expect(m.invoke).not.toHaveBeenCalled();
    });

    it('says they were added but not removed when the removal is refused', async () => {
      m.invoke.mockResolvedValue({
        data: null,
        error: {
          message: 'Edge Function returned a non-2xx status code',
          context: new Response(JSON.stringify({ error: 'Only the project owner or an admin can remove members' }), { status: 403 }),
        },
      });
      await expect(moveProjectMember(input)).rejects.toThrow(
        /added to the new project, but couldn't be removed from the old one: Only the project owner or an admin can remove members/,
      );
    });
  });
});

describe('removeProjectMember', () => {
  const one = { projectId: 'p-1', userId: 'u-dana', email: 'dana@x.com', unassignTasks: false };
  beforeEach(() => {
    m.rpc.mockReset();
    m.invoke.mockReset();
    m.invoke.mockResolvedValue({ data: { ok: true }, error: null });
  });

  it('asks the database, which lets Org admins in', async () => {
    m.rpc.mockResolvedValue({ data: {}, error: null });
    await removeProjectMember(one);
    expect(m.rpc).toHaveBeenCalledWith('remove_member_from_project', { p_project: 'p-1', p_user: 'u-dana', p_unassign_tasks: false });
    expect(m.invoke).not.toHaveBeenCalled();
  });

  it('uses the server function on a database without 261', async () => {
    m.rpc.mockResolvedValue(MISSING);
    await removeProjectMember(one);
    expect(m.invoke).toHaveBeenCalledWith('remove-member', {
      body: { projectId: 'p-1', memberUserId: 'u-dana', memberEmail: 'dana@x.com', unassignTasks: false },
    });
  });

  it('passes on a refusal', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: "The project owner can't be taken out of the project." } });
    await expect(removeProjectMember(one)).rejects.toThrow("The project owner can't be taken out of the project.");
  });
});
