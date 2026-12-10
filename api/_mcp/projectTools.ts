import { insideFence, type Fence } from "../_signroom/adminFence.js";
import type { OrgRole } from "../_signroom/context.js";
import { AppError } from "../_signroom/errors.js";
import { isUuid } from "../_signroom/validate.js";

/**
 * What a connected app (Claude or ChatGPT) can do in Project Management, for
 * the person who connected it, with exactly the rights that person has in the
 * app (supabase/migrations/166_workspace_accounts_and_project_access.sql):
 *
 *   - the owner and admins see every project; anybody else only the projects
 *     they own or are a member of;
 *   - a project with a PIN is not opened here for anybody but its owner, the
 *     organisation's owner and admins (the app asks those others for the PIN);
 *   - a locked task is seen only by its maker, its people, the project's owner
 *     and the organisation's owner and admins;
 *   - a viewer (of the organisation or of the project) reads and changes nothing;
 *   - when the owner closed Project Management for the person on the Team page
 *     (org_member_access, area "dashboard"), every tool here refuses. The owner
 *     is never limited.
 *
 * Every change is written to mcp_actions, as the email tools do.
 */

export type PmMember = { userId: string; displayName: string; email: string; role: string };
export type PmColumn = { id: string; title: string };
export type PmProject = {
  id: string;
  organizationId: string;
  name: string;
  workspaceId: string | null;
  ownerId: string;
  members: PmMember[];
  columns: PmColumn[];
  archived: boolean;
  /** True when the project has a PIN. */
  locked: boolean;
};
export type PmAssignee = { userId: string; displayName: string; email?: string };
export type PmTask = {
  id: string;
  projectId: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
  assignees: PmAssignee[];
  locked: boolean;
  createdBy: string;
};
export type TaskPatch = Partial<Pick<PmTask, "status" | "dueDate" | "assignees">>;

export interface ProjectStore {
  orgRole(organizationId: string, userId: string): Promise<OrgRole | null>;
  /** The one workspace an Org admin runs (the Team page), or null when they are not placed. Asked for an Org admin only. */
  adminHome?(organizationId: string, userId: string): Promise<Fence>;
  /** What the owner chose for this person on the Team page for one page or part, or null when nothing was chosen. */
  pageGiven(organizationId: string, userId: string, area: string): Promise<string | null>;
  projects(organizationId: string): Promise<PmProject[]>;
  tasks(organizationId: string, f: { projectIds: string[]; assigneeId?: string; limit: number }): Promise<PmTask[]>;
  task(organizationId: string, id: string): Promise<PmTask | null>;
  createTask(t: { organizationId: string; projectId: string; title: string; description: string; status: string; priority: string; dueDate: string | null; assignees: PmAssignee[]; createdBy: string }): Promise<string>;
  updateTask(organizationId: string, id: string, patch: TaskPatch): Promise<boolean>;
  addComment(c: { organizationId: string; project: PmProject; task: PmTask; userId: string; displayName: string; text: string }): Promise<string>;
  /** The person's name as the organisation knows it. */
  personName(organizationId: string, userId: string): Promise<string>;
  /** In-app notices for the people of a task. Best effort. */
  notify(rows: Array<{ userId: string; type: string; title: string; message: string; taskId: string; projectId: string; actorId: string; actorName: string }>): Promise<void>;
  logAction(a: { connectionId: string; organizationId: string; userId: string; tool: string; targetId: string | null; summary: string }): Promise<void>;
  countActions(organizationId: string, tool: string, since: string): Promise<number>;
}

export type PmDeps = { projects?: ProjectStore; site: string; now?: () => Date };
export type PmPerson = { organizationId: string; userId: string; connectionId: string };

export const PM_CLOSED_MESSAGE = "This account cannot use Project Management in TaskCalendar. Ask the owner to switch it on for you on the Team page.";
export const PM_NOT_READY_MESSAGE = "Project Management cannot be reached right now. Try again in a minute.";
export const PROJECT_NOT_FOUND_MESSAGE = "This project was not found. Use list_projects to see the projects this person is on.";
export const TASK_NOT_FOUND_MESSAGE = "This task was not found. Use list_tasks to see the tasks this person can see.";
export const VIEW_ONLY_MESSAGE = "This person can only view this project, so nothing was changed.";
export const PM_TOO_OFTEN_MESSAGE = "That is a lot of changes in one hour. Wait a little, then try again.";
export const TASK_WRITES_PER_HOUR = 120;
export const TITLE_MAX = 200;
export const COMMENT_MAX = 4000;

/** The columns a project has when it never chose its own (src/types/task.ts DEFAULT_COLUMNS). */
export const DEFAULT_COLUMNS: PmColumn[] = [
  { id: "undefined", title: "Undefined task" },
  { id: "todo", title: "To-do" },
  { id: "inprogress", title: "On-Progress" },
  { id: "done", title: "Done" },
  { id: "needreview", title: "Need review" },
];
const PRIORITIES = ["high", "medium", "low"] as const;

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
// eslint-disable-next-line no-control-regex
const plain = (v: unknown, max: number): string => str(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, max).trim();
const nowOf = (d: PmDeps): Date => (d.now ? d.now() : new Date());

// ── Who may do what ────────────────────────────────────────────────────────

/** `home`: the workspaces an Org admin opens (once it was one). Projects of every other workspace are not theirs to see. */
export type PmReach = { role: OrgRole; all: boolean; home?: Fence };

/** What a person may use of Project Management today, or null. */
export async function projectReach(store: Pick<ProjectStore, "orgRole" | "pageGiven" | "adminHome">, organizationId: string, userId: string): Promise<PmReach | null> {
  const role = await store.orgRole(organizationId, userId);
  if (!role) return null;
  if (role !== "owner" && (await store.pageGiven(organizationId, userId, "dashboard")) === "off") return null;
  const home = role === "admin" && store.adminHome ? await store.adminHome(organizationId, userId) : null;
  return { role, all: role === "owner" || role === "admin", home };
}

type Ctx = { d: PmDeps; store: ProjectStore; who: PmPerson; reach: PmReach };

const memberOf = (p: PmProject, userId: string): PmMember | undefined => p.members.find((m) => m.userId === userId);

/** False for a project outside the workspaces an Org admin opens. */
const inReach = (c: Ctx, p: PmProject): boolean => insideFence(c.reach.home ?? null, p.workspaceId);

function canSee(c: Ctx, p: PmProject): boolean {
  if (p.archived || !inReach(c, p)) return false;
  if (c.reach.all || p.ownerId === c.who.userId) return true;
  return !p.locked && memberOf(p, c.who.userId) !== undefined;
}

function canChange(c: Ctx, p: PmProject): boolean {
  if (c.reach.role === "viewer" || !inReach(c, p)) return false;
  if (c.reach.all || p.ownerId === c.who.userId) return true;
  return memberOf(p, c.who.userId)?.role !== "viewer";
}

function taskVisible(c: Ctx, p: PmProject, t: PmTask): boolean {
  if (!t.locked) return true;
  return c.reach.all || p.ownerId === c.who.userId || t.createdBy === c.who.userId || t.assignees.some((a) => a.userId === c.who.userId);
}

async function visibleProjects(c: Ctx): Promise<PmProject[]> {
  return (await c.store.projects(c.who.organizationId)).filter((p) => canSee(c, p));
}

async function projectOf(c: Ctx, raw: unknown): Promise<PmProject> {
  const id = str(raw);
  const found = isUuid(id) ? (await visibleProjects(c)).find((p) => p.id === id) : undefined;
  if (!found) throw new AppError(PROJECT_NOT_FOUND_MESSAGE, 404);
  return found;
}

async function taskOf(c: Ctx, raw: unknown): Promise<{ task: PmTask; project: PmProject }> {
  const id = str(raw);
  const task = isUuid(id) ? await c.store.task(c.who.organizationId, id) : null;
  const project = task ? (await visibleProjects(c)).find((p) => p.id === task.projectId) : undefined;
  if (!task || !project || !taskVisible(c, project, task)) throw new AppError(TASK_NOT_FOUND_MESSAGE, 404);
  return { task, project };
}

async function notTooOften(c: Ctx, tool: string): Promise<void> {
  const since = new Date(nowOf(c.d).getTime() - 60 * 60_000).toISOString();
  if ((await c.store.countActions(c.who.organizationId, tool, since)) >= TASK_WRITES_PER_HOUR) throw new AppError(PM_TOO_OFTEN_MESSAGE, 429);
}

/** The line for something that already happened: a failure to write it is logged, never told as a failure of the change. */
async function logAfter(c: Ctx, tool: string, targetId: string, summary: string): Promise<void> {
  try {
    await c.store.logAction({ connectionId: c.who.connectionId, organizationId: c.who.organizationId, userId: c.who.userId, tool, targetId, summary: summary.slice(0, 300) });
  } catch (e) {
    console.error("[mcp] the record of an action could not be written", tool, e instanceof Error ? e.name : "unknown");
  }
}

// ── Small readers ──────────────────────────────────────────────────────────

const columnsOf = (p: PmProject): PmColumn[] => (p.columns.length > 0 ? p.columns : DEFAULT_COLUMNS);

function statusOf(p: PmProject, raw: unknown): string {
  const asked = str(raw).toLowerCase();
  const cols = columnsOf(p);
  const found = cols.find((col) => col.id.toLowerCase() === asked || col.title.toLowerCase() === asked);
  if (!found) throw new AppError(`This project has no status "${str(raw).slice(0, 40)}". Use one of: ${cols.map((col) => col.title).join(", ")}.`);
  return found.id;
}

const statusName = (p: PmProject, id: string): string => columnsOf(p).find((col) => col.id === id)?.title ?? id;

/** The people a task of this project can be given to: its owner and its members. */
function peopleOf(p: PmProject): PmMember[] {
  const out = [...p.members];
  if (!out.some((m) => m.userId === p.ownerId)) out.push({ userId: p.ownerId, displayName: "", email: "", role: "owner" });
  return out;
}

async function assigneeOf(c: Ctx, p: PmProject, raw: unknown): Promise<PmAssignee> {
  const asked = str(raw).toLowerCase();
  if (!asked) throw new AppError("Say who the task is for: a name or an email address of somebody on the project.");
  const people = peopleOf(p);
  const exact = people.filter((m) => m.userId.toLowerCase() === asked || m.email.toLowerCase() === asked || m.displayName.toLowerCase() === asked);
  const loose = exact.length > 0 ? exact : people.filter((m) => m.displayName.toLowerCase().split(/\s+/).includes(asked) || (m.email && m.email.toLowerCase().split("@")[0] === asked));
  if (loose.length > 1) throw new AppError(`More than one person on this project matches "${str(raw).slice(0, 60)}": ${loose.map((m) => m.displayName || m.email).join(", ")}. Use the email address.`);
  if (loose.length === 0) throw new AppError(`"${str(raw).slice(0, 60)}" is not on this project, so the task cannot be given to them.`);
  const m = loose[0];
  const displayName = m.displayName || (await c.store.personName(c.who.organizationId, m.userId));
  return { userId: m.userId, displayName, ...(m.email ? { email: m.email } : {}) };
}

/** A due date: "2026-12-20" (kept at midday, so it stays that day everywhere) or a full time; null to take it away. */
function dueOf(raw: unknown): string | null {
  if (raw === null) return null;
  const given = str(raw);
  if (!given) return null;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(given) ? new Date(`${given}T12:00:00.000Z`) : new Date(given);
  if (Number.isNaN(at.getTime())) throw new AppError('due_date is not a date this server can read. Use the form "2026-12-20".');
  return at.toISOString();
}

function priorityOf(raw: unknown): string {
  const asked = str(raw).toLowerCase();
  if (!asked) return "medium";
  if (!(PRIORITIES as readonly string[]).includes(asked)) throw new AppError("priority is high, medium or low.");
  return asked;
}

function taskView(p: PmProject, t: PmTask) {
  return {
    id: t.id,
    title: t.title,
    project: p.name,
    project_id: p.id,
    status: statusName(p, t.status),
    priority: t.priority,
    due_date: t.dueDate ? t.dueDate.slice(0, 10) : null,
    people: t.assignees.map((a) => a.displayName || a.email || "someone"),
  };
}

const linkOf = (c: Ctx, p: PmProject): string => `${c.d.site}/project/${p.id}`;

// ── The tools ──────────────────────────────────────────────────────────────

type PmHandler = (c: Ctx, a: Record<string, unknown>) => Promise<unknown>;

const listProjects: PmHandler = async (c) => {
  const projects = await visibleProjects(c);
  return {
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      my_role: c.reach.all || p.ownerId === c.who.userId ? "manager" : memberOf(p, c.who.userId)?.role === "viewer" ? "viewer" : "member",
      statuses: columnsOf(p).map((col) => col.title),
      people: peopleOf(p).map((m) => m.displayName || m.email).filter(Boolean),
      open_in_app: linkOf(c, p),
    })),
  };
};

const listTasks: PmHandler = async (c, a) => {
  const limit = Math.min(100, Math.max(1, Math.floor(Number(a.limit) || 50)));
  if (str(a.project_id)) {
    const p = await projectOf(c, a.project_id);
    const tasks = (await c.store.tasks(c.who.organizationId, { projectIds: [p.id], limit: 500 })).filter((t) => taskVisible(c, p, t));
    return { tasks: tasks.slice(0, limit).map((t) => taskView(p, t)) };
  }
  const projects = await visibleProjects(c);
  const byId = new Map(projects.map((p) => [p.id, p]));
  if (byId.size === 0) return { tasks: [] };
  const tasks = await c.store.tasks(c.who.organizationId, { projectIds: [...byId.keys()], assigneeId: c.who.userId, limit: 500 });
  return { tasks: tasks.filter((t) => byId.has(t.projectId)).slice(0, limit).map((t) => taskView(byId.get(t.projectId) as PmProject, t)) };
};

const createTask: PmHandler = async (c, a) => {
  const p = await projectOf(c, a.project_id);
  if (!canChange(c, p)) throw new AppError(VIEW_ONLY_MESSAGE, 403);
  const title = plain(a.title, TITLE_MAX);
  if (!title) throw new AppError("The task needs a title.");
  const status = str(a.status) ? statusOf(p, a.status) : columnsOf(p)[0].id;
  const priority = priorityOf(a.priority);
  const dueDate = dueOf(a.due_date);
  const assignees = str(a.assignee) ? [await assigneeOf(c, p, a.assignee)] : [];
  await notTooOften(c, "create_task");
  const id = await c.store.createTask({ organizationId: c.who.organizationId, projectId: p.id, title, description: plain(a.description, 4000), status, priority, dueDate, assignees, createdBy: c.who.userId });
  await logAfter(c, "create_task", id, `Made the task "${title}" in ${p.name}`);
  await tell(c, p, id, title, assignees, "task_assigned", "New task for you");
  return { task_id: id, title, project: p.name, status: statusName(p, status), priority, due_date: dueDate ? dueDate.slice(0, 10) : null, assignee: assignees[0]?.displayName ?? null, open_in_app: linkOf(c, p) };
};

const updateTask: PmHandler = async (c, a) => {
  const { task, project: p } = await taskOf(c, a.task_id);
  if (!canChange(c, p)) throw new AppError(VIEW_ONLY_MESSAGE, 403);
  const patch: TaskPatch = {};
  const said: string[] = [];
  if (str(a.status)) {
    patch.status = statusOf(p, a.status);
    said.push(`status ${statusName(p, patch.status)}`);
  }
  if (a.due_date !== undefined) {
    patch.dueDate = dueOf(a.due_date);
    said.push(patch.dueDate ? `due ${patch.dueDate.slice(0, 10)}` : "no due date");
  }
  let added: PmAssignee[] = [];
  if (str(a.assignee)) {
    const person = await assigneeOf(c, p, a.assignee);
    patch.assignees = [person];
    added = task.assignees.some((x) => x.userId === person.userId) ? [] : [person];
    said.push(`for ${person.displayName || "someone"}`);
  }
  if (said.length === 0) throw new AppError("Say what to change: status, due_date or assignee.");
  await notTooOften(c, "update_task");
  if (!(await c.store.updateTask(c.who.organizationId, task.id, patch))) throw new AppError(TASK_NOT_FOUND_MESSAGE, 404);
  await logAfter(c, "update_task", task.id, `Changed "${task.title}": ${said.join(", ")}`);
  await tell(c, p, task.id, task.title, added, "task_assigned", "A task was given to you");
  return { task_id: task.id, changed: said, open_in_app: linkOf(c, p) };
};

const addComment: PmHandler = async (c, a) => {
  const { task, project: p } = await taskOf(c, a.task_id);
  if (!canChange(c, p)) throw new AppError(VIEW_ONLY_MESSAGE, 403);
  const text = plain(a.text, COMMENT_MAX);
  if (!text) throw new AppError("The comment needs some text.");
  await notTooOften(c, "add_comment");
  const displayName = await c.store.personName(c.who.organizationId, c.who.userId);
  const id = await c.store.addComment({ organizationId: c.who.organizationId, project: p, task, userId: c.who.userId, displayName, text });
  await logAfter(c, "add_comment", task.id, `Commented on "${task.title}"`);
  await tell(c, p, task.id, task.title, task.assignees, "comment_added", "New comment");
  return { comment_id: id, task: task.title, open_in_app: linkOf(c, p) };
};

/** The app's own notices for the people of a task (never the person themself). A failure stops nothing. */
async function tell(c: Ctx, p: PmProject, taskId: string, title: string, people: PmAssignee[], type: string, heading: string): Promise<void> {
  const others = people.filter((x) => x.userId !== c.who.userId);
  if (others.length === 0) return;
  try {
    const actorName = await c.store.personName(c.who.organizationId, c.who.userId);
    await c.store.notify(others.map((x) => ({ userId: x.userId, type, title: heading, message: `${actorName}: "${title}" in ${p.name}`, taskId, projectId: p.id, actorId: c.who.userId, actorName })));
  } catch (e) {
    console.error("[mcp] a notice could not be made", e instanceof Error ? e.name : "unknown");
  }
}

// ── What the app is told about each tool ───────────────────────────────────

const only = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
const PROJECT = { type: "string", description: "The project's id, from list_projects." };
const TASK = { type: "string", description: "The task's id, from list_tasks or create_task." };
const DUE = { type: ["string", "null"], description: 'The due date, for example "2026-12-20". null takes the due date away.' };
const ASSIGNEE = { type: "string", description: "Who does it: the name or email address of somebody on the project (see list_projects)." };
const STATUS = { type: "string", description: "One of the project's statuses, as list_projects shows them (for example To-do, On-Progress, Done)." };
const READ = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

export type PmToolDef = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; annotations: Record<string, boolean>; area: "projects"; run: PmHandler };

export const PROJECT_TOOLS: PmToolDef[] = [
  { name: "list_projects", title: "List projects", description: "The projects this person is on, with their statuses (columns) and the people on each. Start here for project work: the other project tools need a project or task id.", inputSchema: only({}, []), annotations: READ, area: "projects", run: listProjects },
  {
    name: "list_tasks",
    title: "List tasks",
    description: "Without project_id: the tasks given to this person, in every project they are on. With project_id: every task of that project the person can see. Each with status, priority, due date and people.",
    inputSchema: only({ project_id: { type: "string", description: "Only this project (id from list_projects). Leave out for the person's own tasks." }, limit: { type: "integer", description: "How many: 1 to 100, 50 when left out." } }, []),
    annotations: READ,
    area: "projects",
    run: listTasks,
  },
  {
    name: "create_task",
    title: "Create a task",
    description: "Makes a task in a project the person is on. The person gets the same rights as in the app: a project they only view cannot get tasks.",
    inputSchema: only({ project_id: PROJECT, title: { type: "string", description: `What has to be done, at most ${TITLE_MAX} characters.` }, description: { type: "string", description: "More words about it (optional)." }, due_date: DUE, assignee: ASSIGNEE, priority: { type: "string", enum: ["high", "medium", "low"], description: "medium when left out." }, status: STATUS }, ["project_id", "title"]),
    annotations: WRITE,
    area: "projects",
    run: createTask,
  },
  {
    name: "update_task",
    title: "Update a task",
    description: "Changes a task's status, due date or the person it is for. Give only what changes.",
    inputSchema: only({ task_id: TASK, status: STATUS, due_date: DUE, assignee: { ...ASSIGNEE, description: "Give the task to this person instead (name or email of somebody on the project)." } }, ["task_id"]),
    annotations: { ...WRITE, idempotentHint: true },
    area: "projects",
    run: updateTask,
  },
  {
    name: "add_comment",
    title: "Comment on a task",
    description: "Adds a comment to a task, in the person's name. The people of the task are told in the app.",
    inputSchema: only({ task_id: TASK, text: { type: "string", description: `The comment, at most ${COMMENT_MAX} characters.` } }, ["task_id", "text"]),
    annotations: WRITE,
    area: "projects",
    run: addComment,
  },
];

export type PmResult = { ok: true; data: unknown } | { ok: false; message: string };

/** Runs one project tool for a person. A refusal comes back as a sentence; anything else is thrown. */
export async function callProjectTool(d: PmDeps, who: PmPerson, tool: PmToolDef, args: Record<string, unknown>): Promise<PmResult> {
  try {
    if (!d.projects) throw new AppError(PM_NOT_READY_MESSAGE, 503);
    const reach = await projectReach(d.projects, who.organizationId, who.userId);
    if (!reach) throw new AppError(PM_CLOSED_MESSAGE, 403);
    return { ok: true, data: await tool.run({ d, store: d.projects, who, reach }, args) };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, message: e.message };
    throw e;
  }
}
