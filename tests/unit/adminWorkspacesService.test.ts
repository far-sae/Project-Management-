// @vitest-environment node
// The workspaces of Org admins, as the browser reads and writes them
// (org_admin_workspaces, 272): the owner gives and takes; only what changed is
// written; while the table is not there nothing is asked of anybody.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = { data?: unknown; error?: { code?: string; message?: string } | null };
const h = vi.hoisted(() => ({ calls: [] as Array<{ table: string; ops: unknown[][] }>, queue: [] as Answer[] }));

vi.mock('@/services/supabase/config', () => ({
  supabase: {
    from(table: string) {
      const call = { table, ops: [] as unknown[][] };
      h.calls.push(call);
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'insert', 'delete', 'eq', 'in']) b[m] = (...a: unknown[]) => { call.ops.push([m, ...a]); return b; };
      b.then = (resolve: (v: unknown) => unknown) => {
        const next = h.queue.shift() ?? {};
        return Promise.resolve({ data: next.data ?? null, error: next.error ?? null }).then(resolve);
      };
      return b;
    },
  },
}));

import { isAdminWorkspacesMissing, listAdminWorkspaces, setAdminWorkspaces } from '@/services/supabase/adminWorkspaces';

const MISSING = { code: 'PGRST205', message: "Could not find the table 'public.org_admin_workspaces' in the schema cache" };

beforeEach(() => {
  h.calls = [];
  h.queue = [];
});

describe('the workspaces of Org admins', () => {
  it('are read for the team: who opens which workspace', async () => {
    h.queue = [{ data: [{ user_id: 'tom', workspace_id: 'ws-b' }, { user_id: 'priya', workspace_id: 'ws-a' }] }];
    expect(await listAdminWorkspaces('org1')).toEqual({ available: true, given: [{ userId: 'tom', workspaceId: 'ws-b' }, { userId: 'priya', workspaceId: 'ws-a' }] });
    expect(h.calls[0].table).toBe('org_admin_workspaces');
    expect(h.calls[0].ops).toContainEqual(['eq', 'organization_id', 'org1']);
  });

  it('are not there on a database older than 272, and a team kept on this device has none', async () => {
    h.queue = [{ error: MISSING }];
    expect(await listAdminWorkspaces('org1')).toEqual({ available: false, given: [] });
    expect(await listAdminWorkspaces('local-1')).toEqual({ available: false, given: [] });
    expect(isAdminWorkspacesMissing({ code: '42P01', message: 'relation "public.org_admin_workspaces" does not exist' })).toBe(true);
    expect(isAdminWorkspacesMissing({ code: '42501', message: 'permission denied' })).toBe(false);
  });

  it('any other failure is thrown, so a fence is never opened by a failure', async () => {
    h.queue = [{ error: { code: '57014', message: 'canceling statement due to statement timeout' } }];
    await expect(listAdminWorkspaces('org1')).rejects.toBeTruthy();
  });

  it('the owner gives and takes: only what changed is written', async () => {
    // Tom has B and C; the owner wants C and D.
    h.queue = [{ data: [{ workspace_id: 'ws-b' }, { workspace_id: 'ws-c' }] }, {}, {}];
    expect(await setAdminWorkspaces('org1', 'tom', ['ws-c', 'ws-d'], 'owner')).toBe(true);
    expect(h.calls).toHaveLength(3);
    expect(h.calls[1].ops).toEqual([['delete'], ['eq', 'organization_id', 'org1'], ['eq', 'user_id', 'tom'], ['in', 'workspace_id', ['ws-b']]]);
    expect(h.calls[2].ops).toEqual([['insert', [{ organization_id: 'org1', user_id: 'tom', workspace_id: 'ws-d', granted_by: 'owner' }]]]);
  });

  it('nothing is written when nothing changed, and nothing at all before 272', async () => {
    h.queue = [{ data: [{ workspace_id: 'ws-b' }] }];
    expect(await setAdminWorkspaces('org1', 'tom', ['ws-b'], 'owner')).toBe(true);
    expect(h.calls).toHaveLength(1);
    h.calls = [];
    h.queue = [{ error: MISSING }];
    expect(await setAdminWorkspaces('org1', 'tom', ['ws-b'], 'owner')).toBe(false);
    expect(h.calls).toHaveLength(1);
  });

  it('a write the database refuses is thrown', async () => {
    h.queue = [{ data: [] }, { error: { code: '42501', message: 'new row violates row-level security policy' } }];
    await expect(setAdminWorkspaces('org1', 'tom', ['ws-b'], 'member')).rejects.toBeTruthy();
  });
});
