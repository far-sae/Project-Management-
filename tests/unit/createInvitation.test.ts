// createInvitation stores the role in the whole team (org_role, file 260).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  inserted: [] as Array<Record<string, unknown>>,
  results: [] as Array<{ data: unknown; error: unknown }>,
}));

vi.mock('@/services/supabase/config', () => ({
  supabase: {
    from: () => ({
      insert: (values: Record<string, unknown>) => {
        h.inserted.push(values);
        return { select: () => ({ single: async () => h.results.shift() ?? { data: null, error: { message: 'nothing' } } }) };
      },
    }),
  },
}));
vi.mock('@/services/plan', () => ({ teamIsFull: vi.fn() }));
vi.mock('@/services/email/emailService', () => ({ sendInvitationEmail: vi.fn() }));

import { createInvitation, ORG_ADMIN_INVITE_UNAVAILABLE } from '@/services/supabase/invitations';

const saved = (over: Record<string, unknown> = {}) => ({
  data: {
    invitation_id: 'i1', project_id: 'p1', organization_id: 'o1', email: 'priya@x.io', role: 'admin',
    status: 'pending', token: 't', created_at: new Date().toISOString(), expires_at: new Date().toISOString(), ...over,
  },
  error: null,
});
const missingColumn = { data: null, error: { code: 'PGRST204', message: "Could not find the 'org_role' column of 'invitations' in the schema cache" } };
const create = (role: 'admin' | 'member' | 'viewer', orgRole: 'admin' | 'member' | 'viewer') =>
  createInvitation('p1', 'Website', 'me', 'Sam', 'sam@x.io', 'o1', { projectId: 'p1', inviteeEmail: ' Priya@x.io ', role, orgRole });

beforeEach(() => { h.inserted = []; h.results = []; });

describe('createInvitation', () => {
  it('stores the team role with the project role', async () => {
    h.results.push(saved({ org_role: 'admin' }));
    const inv = await create('admin', 'admin');
    expect(h.inserted[0]).toMatchObject({ email: 'priya@x.io', role: 'admin', org_role: 'admin' });
    expect(inv.orgRole).toBe('admin');
  });

  it('asks a member in as before when the database has no team role yet', async () => {
    h.results.push(missingColumn, saved({ role: 'admin' }));
    await create('admin', 'member');
    expect(h.inserted).toHaveLength(2);
    expect(h.inserted[1]).not.toHaveProperty('org_role');
  });

  it('says so in plain words for an org admin when the database has no team role yet', async () => {
    h.results.push(missingColumn);
    await expect(create('admin', 'admin')).rejects.toThrow(ORG_ADMIN_INVITE_UNAVAILABLE);
    expect(h.inserted).toHaveLength(1);
  });
});
