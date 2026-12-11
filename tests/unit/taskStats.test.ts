// The rules both Project analytics and Reports count by: when a task is done
// (also on a board with its own Done column), when it is overdue (due before
// today, not done), and how long it took (in days, with the hours in it).
import { describe, expect, it } from 'vitest';
import { cycleDays, isOverdue, isTaskDone, median, doneTest } from '@/lib/taskStats';
import type { KanbanColumn } from '@/types';

const cols = (...c: Array<[string, string]>): KanbanColumn[] => c.map(([id, title], order) => ({ id, title, order, color: '' }) as KanbanColumn);
const STANDARD = cols(['todo', 'To do'], ['inprogress', 'In progress'], ['done', 'Done']);
const CUSTOM = cols(['backlog', 'Backlog'], ['custom_1712', 'Completed']);
const byProject = new Map<string, KanbanColumn[]>([['p1', STANDARD], ['p2', CUSTOM]]);
const task = (over: Record<string, unknown> = {}) => ({ projectId: 'p1', status: 'todo', dueDate: null as Date | null, createdAt: new Date(2026, 11, 1, 9), completedAt: null as Date | null, ...over });

describe('done', () => {
  it('is the built-in done, or the Done / Completed column of the task’s own board', () => {
    const done = doneTest(byProject);
    expect(done(task({ status: 'done' }))).toBe(true);
    expect(done(task({ projectId: 'p2', status: 'custom_1712' }))).toBe(true);
    expect(done(task({ projectId: 'p2', status: 'backlog' }))).toBe(false);
    // A column id that is "Completed" on another board does not count here.
    expect(done(task({ projectId: 'p1', status: 'custom_1712' }))).toBe(false);
    expect(isTaskDone(task({ projectId: 'unknown', status: 'done' }), byProject)).toBe(true);
  });
});

describe('overdue', () => {
  const now = new Date(2026, 11, 10, 15, 0);
  it('is due before today and not done; a task due today is not overdue yet', () => {
    expect(isOverdue(task({ dueDate: new Date(2026, 11, 10) }), now, byProject)).toBe(false);
    expect(isOverdue(task({ dueDate: new Date(2026, 11, 9) }), now, byProject)).toBe(true);
    expect(isOverdue(task({ dueDate: new Date(2026, 11, 9), status: 'done' }), now, byProject)).toBe(false);
    expect(isOverdue(task({ projectId: 'p2', status: 'custom_1712', dueDate: new Date(2026, 11, 1) }), now, byProject)).toBe(false);
    expect(isOverdue(task({ dueDate: null }), now, byProject)).toBe(false);
  });
});

describe('how long a task took', () => {
  it('counts the hours too: 20 hours is 0.8 of a day, not 0', () => {
    expect(cycleDays(task({ completedAt: new Date(2026, 11, 2, 5) }))).toBeCloseTo(20 / 24, 5);
    expect(cycleDays(task({ completedAt: null }))).toBeNull();
    // Finished "before" it was made (clock trouble) is not a time at all.
    expect(cycleDays(task({ completedAt: new Date(2026, 10, 30) }))).toBeNull();
  });

  it('the median is the middle value, null for none', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
