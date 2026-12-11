// The rules Project analytics and Reports count tasks by, in one place:
//   done      the built-in "done", or a Done / Completed column of the task's
//             own board (custom boards keep finished work under their own id);
//   overdue   due before today (a task due today is not late yet) and not done;
//   took      created to completed, in days with the hours in them.
import { startOfDay } from 'date-fns';
import { isCompletedTaskStatus } from '@/lib/kanbanTaskColumn';
import type { KanbanColumn } from '@/types';

type Stated = { projectId: string; status: string };
type Dated = Stated & { dueDate: Date | null };
type Timed = { createdAt: Date; completedAt: Date | null };

/** The columns of each project, by project id. */
export type ColumnsByProject = Map<string, KanbanColumn[]>;

export function isTaskDone(task: Stated, columns: ColumnsByProject): boolean {
  return isCompletedTaskStatus(task.status, columns.get(task.projectId) ?? []);
}

/** A test to filter with: `tasks.filter(doneTest(columns))`. */
export const doneTest = (columns: ColumnsByProject) => (task: Stated): boolean => isTaskDone(task, columns);

export function isOverdue(task: Dated, now: Date, columns: ColumnsByProject): boolean {
  if (!task.dueDate) return false;
  return new Date(task.dueDate).getTime() < startOfDay(now).getTime() && !isTaskDone(task, columns);
}

/** Days from created to completed (20 hours is 0.83), or null when it is not finished (or the times are wrong). */
export function cycleDays(task: Timed): number | null {
  if (!task.completedAt) return null;
  const ms = new Date(task.completedAt).getTime() - new Date(task.createdAt).getTime();
  return Number.isFinite(ms) && ms >= 0 ? ms / 86_400_000 : null;
}

/** The middle value (the mean of the two middle ones for an even count); null for none. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The columns of the projects given, for the tests above. */
export const columnsOf = (projects: Array<{ projectId: string; columns?: KanbanColumn[] }>): ColumnsByProject =>
  new Map(projects.map((p) => [p.projectId, p.columns ?? []]));
