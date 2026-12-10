// The slash command of the TaskCalendar app in Slack:
//   /taskcalendar add <task> in <project>   makes a task
//   /taskcalendar mine                      lists the person's own open tasks
//   /taskcalendar help                      says how
//
// The Slack workspace must be connected to an organisation (Settings →
// Connectors). The person is found by the email address of their Slack
// account among the people of that organisation, and gets exactly the rights
// they have in the app: only projects they are on (the owner and admins: all),
// not a project with a PIN, not as a viewer, and nothing when the owner closed
// Project Management for them on the Team page.
//
// Plain web-standard TypeScript with no imports, so it runs in Deno (index.ts)
// and is tested under Node (tests/unit/slackCommand.test.ts).

export type CmdRole = 'owner' | 'admin' | 'member' | 'viewer';
export type CmdProject = {
  id: string;
  name: string;
  ownerId: string;
  members: Array<{ userId: string; role: string }>;
  archived: boolean;
  /** True when the project has a PIN. */
  locked: boolean;
  columns: Array<{ id: string; title: string }>;
  /** The workspace the project is in, when the store reads it. */
  workspaceId?: string | null;
};

export interface CommandStore {
  /** The organisation this Slack workspace is connected to, with the bot token; null when none. */
  orgForTeam(teamId: string): Promise<{ organizationId: string; token: string | null } | null>;
  /** The email address of a Slack user (users:read.email). */
  slackEmail(token: string, slackUserId: string): Promise<string | null>;
  /** The TaskCalendar account in this organisation with this email address. */
  memberByEmail(organizationId: string, email: string): Promise<string | null>;
  orgRole(organizationId: string, userId: string): Promise<CmdRole | null>;
  /** The one workspace an Org admin runs (the Team page), or null when they are not placed. Asked for an Org admin only. */
  /** The workspaces an Org admin opens: null for no fence, a list (which may be empty), or one workspace as before 272. */
  adminHome?(organizationId: string, userId: string): Promise<readonly string[] | string | null>;
  pageGiven(organizationId: string, userId: string, area: string): Promise<string | null>;
  projects(organizationId: string): Promise<CmdProject[]>;
  createTask(t: { organizationId: string; projectId: string; title: string; status: string; createdBy: string }): Promise<string>;
  myTasks(organizationId: string, userId: string, projectIds: string[]): Promise<Array<{ title: string; projectId: string; status: string; due: string | null }>>;
}

export type Command = { kind: 'help' } | { kind: 'mine' } | { kind: 'add'; title: string; project: string };

export const COMMAND = '/taskcalendar';
export const HELP_TEXT =
  `Make a task: \`${COMMAND} add <task> in <project>\`, for example \`${COMMAND} add Call the printer in Website\`.\n` +
  `See your own tasks: \`${COMMAND} mine\`.`;
const TITLE_MAX = 200;
const DEFAULT_FIRST_COLUMN = 'undefined';

export function parseCommand(raw: string): Command {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  const m = /^add\s+(.+)$/i.exec(text);
  if (m) {
    const rest = m[1].trim();
    const at = rest.toLowerCase().lastIndexOf(' in ');
    if (at <= 0) return { kind: 'add', title: rest.slice(0, TITLE_MAX), project: '' };
    return { kind: 'add', title: rest.slice(0, at).trim().slice(0, TITLE_MAX), project: rest.slice(at + 4).trim() };
  }
  if (/^(mine|my tasks|tasks)$/i.test(text)) return { kind: 'mine' };
  return { kind: 'help' };
}

/** Slack's own escaping: these three characters only. */
const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function visible(p: CmdProject, userId: string, all: boolean): boolean {
  if (p.archived) return false;
  if (all || p.ownerId === userId) return true;
  return !p.locked && p.members.some((m) => m.userId === userId);
}

function mayChange(p: CmdProject, userId: string, role: CmdRole, all: boolean): boolean {
  if (role === 'viewer') return false;
  if (all || p.ownerId === userId) return true;
  return p.members.find((m) => m.userId === userId)?.role !== 'viewer';
}

/** What the person reads back in Slack (only they see it). */
export async function runCommand(store: CommandStore, input: { teamId: string; slackUserId: string; text: string }, site: string): Promise<string> {
  const command = parseCommand(input.text);
  if (command.kind === 'help') return HELP_TEXT;

  const org = await store.orgForTeam(input.teamId);
  if (!org || !org.token) return 'This Slack is not connected to TaskCalendar. The owner can connect it in TaskCalendar, Settings, Connectors.';
  const email = (await store.slackEmail(org.token, input.slackUserId))?.trim().toLowerCase() ?? '';
  const userId = email ? await store.memberByEmail(org.organizationId, email) : null;
  if (!userId) return 'TaskCalendar could not find you. Your Slack email address must be the same as the one you sign in to TaskCalendar with.';
  const role = await store.orgRole(org.organizationId, userId);
  if (!role) return 'TaskCalendar could not find you in this organisation.';
  if (role !== 'owner' && (await store.pageGiven(org.organizationId, userId, 'dashboard')) === 'off') return 'Project Management is not open for you in TaskCalendar. Ask the owner.';
  const all = role === 'owner' || role === 'admin';
  // An Org admin opens their own workspace, the ones they made and the ones the owner gave them:
  // only the projects of those are theirs here too (267, 272).
  const home = role === 'admin' && store.adminHome ? await store.adminHome(org.organizationId, userId) : null;
  const inside = (workspaceId: string | null | undefined): boolean =>
    home === null || home === '' ? true : typeof home === 'string' ? workspaceId === home : typeof workspaceId === 'string' && home.includes(workspaceId);
  const projects = (await store.projects(org.organizationId)).filter((p) => inside(p.workspaceId) && visible(p, userId, all));

  if (command.kind === 'mine') {
    const byId = new Map(projects.map((p) => [p.id, p]));
    const tasks = byId.size ? (await store.myTasks(org.organizationId, userId, [...byId.keys()])).filter((t) => byId.has(t.projectId)).slice(0, 10) : [];
    if (tasks.length === 0) return 'You have no open tasks.';
    return ['Your tasks:', ...tasks.map((t) => {
      const p = byId.get(t.projectId) as CmdProject;
      const status = p.columns.find((c) => c.id === t.status)?.title ?? t.status;
      return `• ${esc(t.title)} (${esc(p.name)}, ${esc(status)})${t.due ? `, due ${t.due.slice(0, 10)}` : ''}`;
    })].join('\n');
  }

  if (!command.title) return HELP_TEXT;
  if (!command.project) return `Say which project: \`${COMMAND} add <task> in <project>\`.`;
  const asked = command.project.toLowerCase();
  const matches = projects.filter((p) => p.name.trim().toLowerCase() === asked);
  if (matches.length === 0) return `No project called "${esc(command.project)}" that you are on. Check the name and try again.`;
  if (matches.length > 1) return `More than one project is called "${esc(command.project)}". Add the task in TaskCalendar instead.`;
  const p = matches[0];
  if (!mayChange(p, userId, role, all)) return `You can only view ${esc(p.name)}, so no task was added.`;
  const status = p.columns[0]?.id ?? DEFAULT_FIRST_COLUMN;
  await store.createTask({ organizationId: org.organizationId, projectId: p.id, title: command.title, status, createdBy: userId });
  return `Added "${esc(command.title)}" to ${esc(p.name)}. <${site}/project/${p.id}|Open in TaskCalendar>`;
}
