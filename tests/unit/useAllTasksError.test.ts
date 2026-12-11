// Project analytics and Reports read every task through useAllTasks. When the
// read fails they must say so, not show a page of zeros.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ fail: false }));

const who = vi.hoisted(() => ({
  auth: { user: { userId: 'u1', organizationId: 'org1' } },
  org: { organization: { organizationId: 'org1' } },
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => who.auth }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => who.org }));
vi.mock('@/services/supabase/taskMove', () => ({ TASKS_CHANGED_EVENT: 'tasks-changed' }));

const task = (id: string) => ({ taskId: id, projectId: 'p1', title: id, status: 'todo', assignees: [], dueDate: null });

vi.mock('@/services/supabase/database', () => ({
  fetchOrganizationTasks: async () => {
    if (h.fail) throw new Error('permission denied for table tasks');
    return [task('a'), task('b')];
  },
  getTasksAssignedToUser: async () => [task('b'), task('c')],
}));

import { useAllTasks } from '@/hooks/useAllTasks';

beforeEach(() => { h.fail = false; });

describe('useAllTasks', () => {
  it('gives each task once and no error', async () => {
    const { result } = renderHook(() => useAllTasks());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tasks.map((t) => t.taskId)).toEqual(['a', 'b', 'c']);
    expect(result.current.error).toBeNull();
  });

  it('says the tasks could not be read, in plain words', async () => {
    h.fail = true;
    const { result } = renderHook(() => useAllTasks());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeTruthy();
    expect(result.current.error).not.toMatch(/permission denied|table/i);
  });
});
