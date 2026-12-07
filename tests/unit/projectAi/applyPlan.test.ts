// Making the changes of an AI plan: one by one, through the same task
// services a click uses, with the person's own sign-in. A failure stops the
// rest and says what was done before it.
import { describe, expect, it, vi } from 'vitest';
import { applyPlan, localDay, resultSentence, TASKS_CHANGED, type ApplyServices } from '@/lib/projectAi/applyPlan';
import { TASKS_CHANGED_EVENT } from '@/services/supabase/taskMove';
import type { ProjectAiAction, ProjectAiCreate, ProjectAiUpdate, ProjectAiComment } from '../../../api/_automation/shared/projectAi';

const ORG = 'org-1';
const ACTOR = { userId: 'u-sam', displayName: 'Sam', photoURL: '', organizationId: ORG };
const DANA = { userId: 'u-dana', name: 'Dana', email: 'dana@studio.example', photoURL: '' };

const made = (n: number): ProjectAiCreate => ({
  id: `a${n}`, kind: 'create_task', projectId: 'p-web', projectName: 'Website launch', title: `Task ${n}`, description: '',
  status: 'todo', statusLabel: 'To-do', dueDate: '2026-12-11', assignee: DANA, priority: 'medium',
});
const moved: ProjectAiUpdate = {
  id: 'a9', kind: 'update_task', projectId: 'p-web', projectName: 'Website launch', taskId: 't-logo', taskTitle: 'Logo',
  changes: { status: 'done', statusLabel: 'Done', dueDate: '2026-12-14' },
  before: { title: 'Logo', status: 'inprogress', statusLabel: 'On-Progress', dueDate: '2026-12-03', assignees: [{ userId: 'u-tom', displayName: 'Tom Okafor' }], priority: 'medium' },
};
const comment: ProjectAiComment = {
  id: 'a10', kind: 'add_comment', projectId: 'p-web', projectName: 'Website launch', taskId: 't-logo', taskTitle: 'Logo',
  text: 'Please send the final files.', visibleTo: ['u-sam', 'u-dana', 'u-tom'],
};

function services(fail?: { on: 'create' | 'update' | 'comment'; after?: number }) {
  let creates = 0;
  const s = {
    createTask: vi.fn(async () => {
      creates += 1;
      if (fail?.on === 'create' && creates > (fail.after ?? 0)) throw new Error('Task limit reached for your plan.');
      return { taskId: `new-${creates}` };
    }),
    updateTask: vi.fn(async () => {
      if (fail?.on === 'update') throw new Error('permission denied for table tasks');
    }),
    addCommentWithGlobalSync: vi.fn(async () => {
      if (fail?.on === 'comment') throw new Error('nope');
      return {};
    }),
    createNotificationsForTaskUpdate: vi.fn(async () => undefined),
  };
  return s as typeof s & ApplyServices;
}

describe('applyPlan', () => {
  it('makes each change in order through the task services', async () => {
    const s = services();
    const progress: Array<[number, number]> = [];
    const out = await applyPlan([made(1), moved, comment], ACTOR, s, (done, total) => progress.push([done, total]));
    expect(out.failed).toBeNull();
    expect(out.done.map((a) => a.id)).toEqual(['a1', 'a9', 'a10']);
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);

    expect(s.createTask).toHaveBeenCalledWith('u-sam', expect.objectContaining({
      projectId: 'p-web', title: 'Task 1', status: 'todo', priority: 'medium', projectName: 'Website launch', createdByDisplayName: 'Sam',
      assignees: [{ userId: 'u-dana', displayName: 'Dana', email: 'dana@studio.example', photoURL: '' }],
    }), ORG);
    const created = (s.createTask.mock.calls[0] as unknown[])[1] as { dueDate: Date };
    expect(created.dueDate).toEqual(new Date(2026, 11, 11));

    expect(s.updateTask).toHaveBeenCalledWith('t-logo', { status: 'done', dueDate: new Date(2026, 11, 14) }, ORG);
    expect(s.createNotificationsForTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({
      taskId: 't-logo', previousStatus: 'inprogress', newStatus: 'done', newAssignees: [{ userId: 'u-tom', displayName: 'Tom Okafor' }], actorUserId: 'u-sam',
    }));

    expect(s.addCommentWithGlobalSync).toHaveBeenCalledWith(
      't-logo', 'p-web', 'Website launch', 'Logo', 'u-sam', 'Sam', '', 'Please send the final files.', ['u-sam', 'u-dana', 'u-tom'], ORG,
    );
  });

  it('gives a task to the new person and says who changed it', async () => {
    const s = services();
    const give: ProjectAiAction = { ...moved, changes: { assignee: DANA } };
    await applyPlan([give], ACTOR, s);
    expect(s.updateTask).toHaveBeenCalledWith('t-logo', {
      assignees: [{ userId: 'u-dana', displayName: 'Dana', email: 'dana@studio.example', photoURL: '' }],
      assigneeChangedBy: { userId: 'u-sam', displayName: 'Sam' },
    }, ORG);
  });

  it('stops at the first change that fails, and does nothing after it', async () => {
    const s = services({ on: 'create', after: 2 });
    const out = await applyPlan([made(1), made(2), made(3), moved], ACTOR, s);
    expect(out.done.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(out.failed?.action.id).toBe('a3');
    expect(out.failed?.message).toBe('Task limit reached for your plan.');
    expect(s.updateTask).not.toHaveBeenCalled();
    expect(resultSentence(out)).toBe('Stopped at “Task 3”: Task limit reached for your plan. Done before that: 2 tasks made.');
  });

  it('a database error is not shown as it is', async () => {
    const s = services({ on: 'update' });
    const out = await applyPlan([moved], ACTOR, s);
    expect(out.failed?.message).not.toMatch(/permission denied|table/);
    expect(resultSentence(out)).toMatch(/^Stopped at “Logo”: .+ Nothing was changed\.$/);
  });

  it('says what was done in short words', () => {
    expect(resultSentence({ done: [made(1), made(2), made(3), made(4), made(5), moved, { ...moved, id: 'a11' }], failed: null })).toBe('5 tasks made, 2 tasks changed.');
    expect(resultSentence({ done: [made(1), comment], failed: null })).toBe('1 task made, 1 comment added.');
    expect(resultSentence({ done: [], failed: null })).toBe('Nothing was changed.');
  });

  it('tells the open boards to read their tasks again, with the event they listen to', async () => {
    expect(TASKS_CHANGED).toBe(TASKS_CHANGED_EVENT);
    const heard = vi.fn();
    window.addEventListener(TASKS_CHANGED_EVENT, heard);
    await applyPlan([made(1)], ACTOR, services());
    window.removeEventListener(TASKS_CHANGED_EVENT, heard);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('reads a plan day as midnight of that day where the person is, as the date picker does', () => {
    expect(localDay('2026-12-11')).toEqual(new Date(2026, 11, 11));
    expect(localDay(null)).toBeNull();
  });
});
