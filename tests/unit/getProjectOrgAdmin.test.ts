// Opening one project: the person who made it, the people on it, and the owner
// and Org admins of its team may open it. Anyone else gets nothing.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rows: Record<string, unknown> = {};
vi.mock('@/services/supabase/config', () => {
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = () => q;
    q.maybeSingle = async () => ({ data: rows[table] ?? null, error: null });
    return q;
  };
  return { supabase: { from: (table: string) => query(table) } };
});

import { getProject } from '@/services/supabase/database';

const project = {
  project_id: 'p1', organization_id: 'org1', owner_id: 'mia', name: 'Digital Marketing',
  members: [{ userId: 'sam', role: 'member' }],
};
const org = (members: unknown[]) => ({ owner_id: 'mia', members });

beforeEach(() => {
  rows.projects = project;
  rows.organizations = org([{ userId: 'priya', role: 'admin' }, { userId: 'dana', role: 'member' }]);
});

describe('opening one project', () => {
  it('opens for a person on the project', async () => {
    expect((await getProject('p1', 'org1', 'sam'))?.name).toBe('Digital Marketing');
  });

  it('opens for an Org admin who is not on the project', async () => {
    expect((await getProject('p1', 'org1', 'priya'))?.name).toBe('Digital Marketing');
  });

  it('opens for the owner of the team', async () => {
    rows.projects = { ...project, owner_id: 'tom' };
    expect((await getProject('p1', 'org1', 'mia'))?.name).toBe('Digital Marketing');
  });

  it('does not open for a plain member of the team who is not on the project', async () => {
    expect(await getProject('p1', 'org1', 'dana')).toBeNull();
  });
});
