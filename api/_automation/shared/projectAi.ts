/**
 * The AI assistant of the project pages: what the page and the server both
 * know. A person writes what they want done; the server answers with a plan
 * (a list of changes) and changes nothing. The page shows the plan, and only
 * after "Yes, do it" makes the ticked changes itself, with the person's own
 * sign-in, through the same task services a click uses.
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

/** POST /api/automation/project-ai/plan */
export type ProjectAiRequest = {
  /** What the person wants done, in their own words. */
  request: string;
  /** The project of the page, or the projects on the dashboard. */
  projectIds: string[];
  /** The person's time zone (IANA), so "next Friday" is their Friday. */
  timeZone: string;
};

export type ProjectAiPlan = {
  /** The organisation the projects are in: the changes are made there. */
  organizationId: string;
  /** One or two plain sentences on what the plan does. */
  summary: string;
  /** Set when the AI could not tell what to do (which project?): nothing is planned then. */
  question: string | null;
  actions: ProjectAiAction[];
  /** What was left out of the plan, in plain words (a person not on the project, a task that is not there). */
  notes: string[];
};

/** Most changes one plan may have. */
export const PROJECT_AI_MAX_ACTIONS = 50;
/** Longest request a person may write. */
export const PROJECT_AI_REQUEST_MAX = 1000;
/** Most projects one request may look at (the dashboard sends the ones it shows). */
export const PROJECT_AI_MAX_PROJECTS = 30;
