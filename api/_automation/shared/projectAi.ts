/**
 * The task changes an AI plan can hold (the Projects agent of the AI page):
 * what the page and the server both know. The server changes nothing; the
 * page makes the ticked changes after "Yes, do it", with the person's own
 * sign-in, through the same task services a click uses. ("Ask AI inside
 * projects", which used these first, is gone.)
 */

export type ProjectAiPriority = "low" | "medium" | "high";

/** Somebody a task can be given to: a member of that project. */
export type ProjectAiPerson = { userId: string; name: string; email: string; photoURL: string };

type Base = {
  /** a1, a2…: the action's place in the plan, for the screen. */
  id: string;
  projectId: string;
  projectName: string;
};

/** A new task. `status` is a column of its project; `dueDate` is a day (YYYY-MM-DD) in the person's time zone. */
export type ProjectAiCreate = Base & {
  kind: "create_task";
  title: string;
  description: string;
  status: string;
  statusLabel: string;
  dueDate: string | null;
  assignee: ProjectAiPerson | null;
  priority: ProjectAiPriority;
};

/** What changes on one task. Only what really changes is there. */
export type ProjectAiChanges = {
  title?: string;
  status?: string;
  statusLabel?: string;
  dueDate?: string;
  assignee?: ProjectAiPerson;
  priority?: ProjectAiPriority;
};

/** The task as it was when the plan was made: the screen shows "from → to", and the notifications compare with it. */
export type ProjectAiBefore = {
  title: string;
  status: string;
  statusLabel: string;
  dueDate: string | null;
  assignees: Array<{ userId: string; displayName: string }>;
  priority: ProjectAiPriority;
};

export type ProjectAiUpdate = Base & { kind: "update_task"; taskId: string; taskTitle: string; changes: ProjectAiChanges; before: ProjectAiBefore };

/** A comment on a task. `visibleTo`: the people of the project, as a comment made by hand is shown to. */
export type ProjectAiComment = Base & { kind: "add_comment"; taskId: string; taskTitle: string; text: string; visibleTo: string[] };

export type ProjectAiAction = ProjectAiCreate | ProjectAiUpdate | ProjectAiComment;
