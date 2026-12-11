// Two things Project analytics and Reports stand on:
//  - a task moved into its board's own Done column keeps the time it was
//    finished (it was set only for the built-in "done", and wiped otherwise);
//  - every task of an organisation is read, past the database's 1,000 rows a
//    reply, and a read that fails says so instead of giving an empty list.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  updates: [] as Array<Record<string, unknown>>,
  taskRow: { project_id: 'p2' } as Record<string, unknown> | null,
  projectRow: { columns: [{ id: 'backlog', title: 'Backlog', order: 0 }, { id: 'custom_1712', title: 'Completed', order: 1 }] } as Record<string, unknown> | null,
  allTasks: [] as Array<Record<string, unknown>>,
  ranges: [] as Array<[number, number]>,
  failRead: false,
}));

vi.mock('@/services/supabase/config', () => {
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    let range: [number, number] | null = null;
    q.select = () => q;
    q.eq = () => q;
    q.order = () => q;
    q.update = (row: Record<string, unknown>) => { h.updates.push(row); return q; };
    q.range = (from: number, to: number) => { range = [from, to]; h.ranges.push([from, to]); return q; };
    q.maybeSingle = async () => ({ data: table === 'tasks' ? h.taskRow : table === 'projects' ? h.projectRow : null, error: null });
    q.then = (resolve: (v: unknown) => unknown) => {
      if (table === 'tasks' && range) {
        if (h.failRead) return Promise.resolve({ data: null, error: { message: 'permission denied' } }).then(resolve);
        return Promise.resolve({ data: h.allTasks.slice(range[0], range[1] + 1), error: null }).then(resolve);
      }
      return Promise.resolve({ data: null, error: null }).then(resolve);
    };
    return q;
  };
  return { supabase: { from: (table: string) => query(table) } };
});

import { fetchOrganizationTasks, getOrganizationTasks, updateTask } from '@/services/supabase/database';

const row = (i: number) => ({ task_id: `t${i}`, project_id: 'p1', organization_id: 'org1', title: `Task ${i}`, status: 'todo', created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z' });

beforeEach(() => {
  h.updates = [];
  h.ranges = [];
  h.failRead = false;
  h.taskRow = { project_id: 'p2' };
});

describe('the time a task was finished', () => {
  it('is kept when it goes into the board’s own Completed column', async () => {
    await updateTask('t1', { status: 'custom_1712' }, 'org1');
    expect(typeof h.updates[0].completed_at).toBe('string');
  });

  it('is set for the built-in done, and cleared for a column that is not done', async () => {
    await updateTask('t1', { status: 'done' }, 'org1');
    expect(typeof h.updates[0].completed_at).toBe('string');
    await updateTask('t1', { status: 'backlog' }, 'org1');
    expect(h.updates[1].completed_at).toBeNull();
  });

  it('is cleared when the board cannot be read (as before)', async () => {
    h.taskRow = null;
    await updateTask('t1', { status: 'custom_1712' }, 'org1');
    expect(h.updates[0].completed_at).toBeNull();
  });
});

describe('every task of an organisation', () => {
  it('is read page by page past 1,000', async () => {
    h.allTasks = Array.from({ length: 2345 }, (_, i) => row(i));
    const tasks = await fetchOrganizationTasks('org1');
    expect(tasks).toHaveLength(2345);
    expect(h.ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]]);
    expect(tasks[2344].taskId).toBe('t2344');
  });

  it('a read that fails is said, not an empty list; the older call still gives an empty list', async () => {
    h.failRead = true;
    await expect(fetchOrganizationTasks('org1')).rejects.toBeTruthy();
    expect(await getOrganizationTasks('org1')).toEqual([]);
  });
});
