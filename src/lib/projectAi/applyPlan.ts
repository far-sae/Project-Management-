// Making the changes of an AI plan (the "Ask AI" window), after the person
// said "Yes, do it". Each change goes through the same task services a click
// uses, with the person's own sign-in, so every database rule, trigger,
// notification and activity line applies exactly as when they do it by hand.
// One change at a time; the first one that fails stops the rest.
import { publicMessage } from '@/lib/publicError';
import type {
  addCommentWithGlobalSync,
  createNotificationsForTaskUpdate,
  createTask,
  updateTask,
} from '@/services/supabase/database';
import type { TaskAssignee, UpdateTaskInput } from '@/types';
import type { ProjectAiAction, ProjectAiPerson } from '../../../api/_automation/shared/projectAi';

export type ApplyServices = {
  createTask: typeof createTask;
  updateTask: typeof updateTask;
  addCommentWithGlobalSync: typeof addCommentWithGlobalSync;
  createNotificationsForTaskUpdate: typeof createNotificationsForTaskUpdate;
};

/** The real task services, loaded when the first plan is made (pages that never use the window never load them through it). */
async function realServices(): Promise<ApplyServices> {
  const db = await import('@/services/supabase/database');
  return { createTask: db.createTask, updateTask: db.updateTask, addCommentWithGlobalSync: db.addCommentWithGlobalSync, createNotificationsForTaskUpdate: db.createNotificationsForTaskUpdate };
}

/** Told to the open boards after a change, so they read their tasks again (taskMove.ts's TASKS_CHANGED_EVENT). */
export const TASKS_CHANGED = 'taskcalendar:tasks-changed';

/** Who is making the changes, and in which organisation. */
export type Actor = { userId: string; displayName: string; photoURL: string; organizationId: string };

export type ApplyResult = { done: ProjectAiAction[]; failed: { action: ProjectAiAction; message: string } | null };

/** A plan day (YYYY-MM-DD) as midnight of that day where the person is: what the date picker stores. */
export function localDay(day: string | null | undefined): Date | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const assigneeOf = (p: ProjectAiPerson): TaskAssignee => ({ userId: p.userId, displayName: p.name, email: p.email, photoURL: p.photoURL });

/** The name of the task a change is about, for the screen. */
export const actionTitle = (a: ProjectAiAction): string => (a.kind === 'create_task' ? a.title : a.taskTitle);

async function applyOne(a: ProjectAiAction, actor: Actor, s: ApplyServices): Promise<void> {
  if (a.kind === 'create_task') {
    await s.createTask(actor.userId, {
      projectId: a.projectId,
      title: a.title,
      description: a.description || undefined,
      status: a.status,
      priority: a.priority,
      dueDate: localDay(a.dueDate),
      assignees: a.assignee ? [assigneeOf(a.assignee)] : [],
      projectName: a.projectName,
      createdByDisplayName: actor.displayName,
      createdByPhotoURL: actor.photoURL,
    }, actor.organizationId);
    return;
  }

  if (a.kind === 'add_comment') {
    const visibleTo = [...new Set([actor.userId, ...a.visibleTo])];
    await s.addCommentWithGlobalSync(
      a.taskId, a.projectId, a.projectName, a.taskTitle,
      actor.userId, actor.displayName, actor.photoURL,
      a.text, visibleTo, actor.organizationId,
    );
    return;
  }

  const { changes, before } = a;
  const input: UpdateTaskInput = {};
  if (changes.title !== undefined) input.title = changes.title;
  if (changes.status !== undefined) input.status = changes.status;
  if (changes.priority !== undefined) input.priority = changes.priority;
  if (changes.dueDate !== undefined) input.dueDate = localDay(changes.dueDate);
  if (changes.assignee !== undefined) {
    input.assignees = [assigneeOf(changes.assignee)];
    input.assigneeChangedBy = { userId: actor.userId, displayName: actor.displayName };
  }
  await s.updateTask(a.taskId, input, actor.organizationId);
  // The people on the task hear about it as they do when somebody changes it on the board.
  const labels: Record<string, string> = { [before.status]: before.statusLabel };
  if (changes.status) labels[changes.status] = changes.statusLabel ?? changes.status;
  void s.createNotificationsForTaskUpdate({
    taskId: a.taskId,
    projectId: a.projectId,
    projectName: a.projectName,
    taskTitle: changes.title ?? before.title,
    previousAssignees: before.assignees,
    newAssignees: changes.assignee ? [{ userId: changes.assignee.userId, displayName: changes.assignee.name }] : before.assignees,
    previousStatus: before.status,
    newStatus: changes.status ?? before.status,
    previousDueDate: localDay(before.dueDate),
    newDueDate: changes.dueDate !== undefined ? localDay(changes.dueDate) : localDay(before.dueDate),
    previousPriority: before.priority,
    newPriority: changes.priority ?? before.priority,
    statusLabel: (id: string) => labels[id] ?? id,
    actorUserId: actor.userId,
    actorDisplayName: actor.displayName,
  }).catch(() => undefined);
}

/**
 * Makes the changes one by one. `onProgress(done, total)` is told before the
 * first and after each one. Stops at the first that fails.
 */
export async function applyPlan(
  actions: ProjectAiAction[],
  actor: Actor,
  given?: ApplyServices,
  onProgress?: (done: number, total: number) => void,
): Promise<ApplyResult> {
  const services = given ?? (await realServices());
  const done: ProjectAiAction[] = [];
  onProgress?.(0, actions.length);
  let failed: ApplyResult['failed'] = null;
  for (const action of actions) {
    try {
      await applyOne(action, actor, services);
    } catch (err) {
      failed = { action, message: publicMessage(err, 'It could not be saved.') };
      break;
    }
    done.push(action);
    onProgress?.(done.length, actions.length);
  }
  if (done.length > 0) {
    // The boards that are open read their tasks again.
    try {
      window.dispatchEvent(new CustomEvent(TASKS_CHANGED, { detail: {} }));
    } catch {
      /* not in a browser */
    }
  }
  return { done, failed };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What was done, in short words: "5 tasks made, 2 tasks changed." */
function doneWords(done: ProjectAiAction[]): string {
  const made = done.filter((a) => a.kind === 'create_task').length;
  const changed = done.filter((a) => a.kind === 'update_task').length;
  const comments = done.filter((a) => a.kind === 'add_comment').length;
  const parts = [
    made ? count(made, 'task made', 'tasks made') : '',
    changed ? count(changed, 'task changed', 'tasks changed') : '',
    comments ? count(comments, 'comment added', 'comments added') : '',
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(', ')}.` : 'Nothing was changed.';
}

export function resultSentence(r: ApplyResult): string {
  if (!r.failed) return doneWords(r.done);
  const why = r.failed.message.replace(/[.\s]+$/, '');
  const before = r.done.length > 0 ? `Done before that: ${doneWords(r.done)}` : 'Nothing was changed.';
  return `Stopped at “${actionTitle(r.failed.action)}”: ${why}. ${before}`;
}
