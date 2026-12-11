// The figures of the Reports page, worked out in one place so the screen only
// shows them. The rules:
//   added     a task created in the chosen time;
//   finished  a task finished in the chosen time (by the time it was finished;
//             for "All time" a done task without a finish time counts too);
//   done rate of the tasks added in the time, how many are done now;
//   open / overdue  how things stand today (overdue from the day after it was due);
//   hours     from the clock (shifts), and the time people noted on tasks with
//             a comment, always kept apart.
// Done is the board's own Done column (taskStats.ts).
import { startOfDay } from 'date-fns';
import { isOverdue, isTaskDone, type ColumnsByProject } from '@/lib/taskStats';
import { currencyDef, formatCurrency, formatMoneyGroups, sumByCurrency } from '@/lib/crmCurrency';
import { DEFAULT_COLUMNS, type KanbanColumn } from '@/types';
import type { Contract, ContractStatus } from '@/services/supabase/contracts';

/** A time to count in. Both null: all time. Both ends are counted in. */
export interface Window {
  start: Date | null;
  end: Date | null;
}

const within = (date: Date | string | null | undefined, w: Window): boolean => {
  if (!w.start || !w.end) return true;
  if (!date) return false;
  const t = new Date(date).getTime();
  return t >= w.start.getTime() && t <= w.end.getTime();
};
const isAllTime = (w: Window) => !w.start || !w.end;

export interface ReportTask {
  taskId: string;
  projectId: string;
  title?: string;
  status: string;
  priority?: string;
  dueDate: Date | null;
  createdAt: Date;
  updatedAt?: Date;
  completedAt?: Date | null;
  assignees?: Array<{ userId: string; displayName?: string }>;
}

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** Added in the time. */
export const addedIn = (t: ReportTask, w: Window) => within(t.createdAt, w);

/** Finished in the time: by its finish time; for all time any done task. */
export const finishedIn = (t: ReportTask, w: Window, columns: ColumnsByProject): boolean => {
  if (!isTaskDone(t, columns)) return false;
  if (isAllTime(w)) return true;
  return Boolean(t.completedAt) && within(t.completedAt, w);
};

export interface TaskTotals {
  added: number;
  finished: number;
  /** Of the tasks added in the time, how many are done now. */
  doneOfAdded: number;
  /** doneOfAdded of added, in whole per cent. */
  rate: number;
  /** Not done today (of every task, whenever added). */
  open: number;
  overdue: number;
}

export function taskTotals(tasks: ReportTask[], columns: ColumnsByProject, w: Window, now: Date): TaskTotals {
  let added = 0, finished = 0, doneOfAdded = 0, open = 0, overdue = 0;
  for (const t of tasks) {
    const done = isTaskDone(t, columns);
    if (addedIn(t, w)) {
      added += 1;
      if (done) doneOfAdded += 1;
    }
    if (finishedIn(t, w, columns)) finished += 1;
    if (!done) open += 1;
    if (isOverdue(t, now, columns)) overdue += 1;
  }
  return { added, finished, doneOfAdded, rate: pct(doneOfAdded, added), open, overdue };
}

export interface ProjectRow {
  projectId: string;
  name: string;
  added: number;
  finished: number;
  open: number;
  overdue: number;
  /** Of the tasks added in the time, how many are done now. */
  doneOfAdded: number;
  rate: number;
}

export function projectRows(
  projects: Array<{ projectId: string; name: string }>,
  tasks: ReportTask[],
  columns: ColumnsByProject,
  w: Window,
  now: Date,
): ProjectRow[] {
  const byProject = new Map<string, ReportTask[]>();
  for (const t of tasks) {
    const list = byProject.get(t.projectId) ?? [];
    list.push(t);
    byProject.set(t.projectId, list);
  }
  return projects.map((p) => {
    const t = taskTotals(byProject.get(p.projectId) ?? [], columns, w, now);
    return { projectId: p.projectId, name: p.name, added: t.added, finished: t.finished, open: t.open, overdue: t.overdue, doneOfAdded: t.doneOfAdded, rate: t.rate };
  });
}

export interface WorkloadRow {
  /** The user id, or 'unassigned'. */
  key: string;
  userId: string | null;
  name: string;
  /** Tasks added in the time that this person is on. */
  tasks: number;
  done: number;
  open: number;
  overdue: number;
  /** On this share of the tasks added in the time (a task with two people counts for both). */
  share: number;
}

export const UNASSIGNED_LABEL = 'Unassigned';

export function workloadRows(tasks: ReportTask[], columns: ColumnsByProject, w: Window, now: Date): WorkloadRow[] {
  const inTime = tasks.filter((t) => addedIn(t, w));
  const rows = new Map<string, WorkloadRow>();
  const add = (key: string, userId: string | null, name: string, t: ReportTask) => {
    const row = rows.get(key) ?? { key, userId, name, tasks: 0, done: 0, open: 0, overdue: 0, share: 0 };
    row.tasks += 1;
    if (isTaskDone(t, columns)) row.done += 1;
    else row.open += 1;
    if (isOverdue(t, now, columns)) row.overdue += 1;
    rows.set(key, row);
  };
  let unassigned: WorkloadRow | null = null;
  for (const t of inTime) {
    const people = new Map<string, string>();
    for (const a of t.assignees ?? []) if (a?.userId && !people.has(a.userId)) people.set(a.userId, a.displayName || 'Unknown');
    if (people.size === 0) {
      unassigned = unassigned ?? { key: 'unassigned', userId: null, name: UNASSIGNED_LABEL, tasks: 0, done: 0, open: 0, overdue: 0, share: 0 };
      unassigned.tasks += 1;
      if (isTaskDone(t, columns)) unassigned.done += 1;
      else unassigned.open += 1;
      if (isOverdue(t, now, columns)) unassigned.overdue += 1;
      continue;
    }
    for (const [userId, name] of people) add(userId, userId, name, t);
  }
  const list = [...rows.values()].sort((a, b) => b.tasks - a.tasks || a.name.localeCompare(b.name));
  if (unassigned) list.push(unassigned);
  for (const row of list) row.share = pct(row.tasks, inTime.length);
  return list;
}

/** The title of the column a task is in, on its own board; never the raw id. */
export function statusTitle(task: { projectId: string; status: string }, columns: ColumnsByProject): string {
  const own: KanbanColumn[] = columns.get(task.projectId) ?? [];
  const found = own.find((c) => c.id === task.status) ?? DEFAULT_COLUMNS.find((c) => c.id === task.status);
  if (found) return found.title;
  return 'Other';
}

/** The colour of the column a task is in, for the small dot beside it. */
export function statusColor(task: { projectId: string; status: string }, columns: ColumnsByProject): string {
  const own: KanbanColumn[] = columns.get(task.projectId) ?? [];
  return (own.find((c) => c.id === task.status) ?? DEFAULT_COLUMNS.find((c) => c.id === task.status))?.color || '#9E9E9E';
}

const DAY = 86_400_000;

/** The counts the AI summary gets: the last 7 days by created and finished times, over every task in the workspace. */
export function aiCounts(tasks: ReportTask[], columns: ColumnsByProject, now: Date) {
  const n = now.getTime();
  let overdue = 0, stalled = 0, recentlyCompleted7d = 0, recentlyCreated7d = 0;
  for (const t of tasks) {
    const done = isTaskDone(t, columns);
    if (isOverdue(t, now, columns)) overdue += 1;
    if (!done && t.updatedAt && n - new Date(t.updatedAt).getTime() > 14 * DAY) stalled += 1;
    if (done && t.completedAt && n - new Date(t.completedAt).getTime() <= 7 * DAY) recentlyCompleted7d += 1;
    if (n - new Date(t.createdAt).getTime() <= 7 * DAY) recentlyCreated7d += 1;
  }
  return { overdue, stalled, recentlyCompleted7d, recentlyCreated7d };
}

export interface WorkspaceCard {
  workspaceId: string;
  name: string;
  projectCount: number;
  added: number;
  doneOfAdded: number;
  rate: number;
}

/** One card for each real workspace. A project without a workspace is in no card. */
export function workspaceCards(
  workspaces: Array<{ workspaceId: string; name: string }>,
  projects: Array<{ projectId: string; workspaceId?: string | null }>,
  tasks: ReportTask[],
  columns: ColumnsByProject,
  w: Window,
): WorkspaceCard[] {
  return workspaces.map((ws) => {
    const ids = new Set(projects.filter((p) => p.workspaceId === ws.workspaceId).map((p) => p.projectId));
    let added = 0, doneOfAdded = 0;
    for (const t of tasks) {
      if (!ids.has(t.projectId) || !addedIn(t, w)) continue;
      added += 1;
      if (isTaskDone(t, columns)) doneOfAdded += 1;
    }
    return { workspaceId: ws.workspaceId, name: ws.name, projectCount: ids.size, added, doneOfAdded, rate: pct(doneOfAdded, added) };
  });
}

// ── hours ─────────────────────────────────────────────────────────────────

/** An open shift counts until now, but never more than this (the clock runs 24 hours at most). */
export const OPEN_SHIFT_CAP_SECONDS = 24 * 3600;

export interface ReportShift {
  userId: string;
  userName?: string;
  projectId?: string | null;
  clockedInAt: Date;
  clockedOutAt: Date | null;
}

/** Seconds of a shift inside the time. An open shift runs until now, 24 hours at most. */
export function shiftSeconds(entry: ReportShift, w: Window, now: Date): number {
  const start = new Date(entry.clockedInAt).getTime();
  if (!Number.isFinite(start)) return 0;
  const end = entry.clockedOutAt
    ? new Date(entry.clockedOutAt).getTime()
    : Math.min(now.getTime(), start + OPEN_SHIFT_CAP_SECONDS * 1000);
  const from = w.start ? Math.max(start, w.start.getTime()) : start;
  const to = w.end ? Math.min(end, w.end.getTime() + 1) : end;
  return to > from ? Math.floor((to - from) / 1000) : 0;
}

export interface ReportComment {
  userId: string;
  displayName?: string;
  projectId?: string | null;
  taskId?: string | null;
  timeSpentMinutes?: number | null;
  createdAt: Date;
}

export interface HoursRow {
  clockSeconds: number;
  notedMinutes: number;
}
export interface ProjectHoursRow extends HoursRow { projectId: string | null; name: string }
export interface PersonHoursRow extends HoursRow { userId: string; name: string }

export const NO_PROJECT_LABEL = 'Not on a project';

/**
 * Hours per project and per person in the time. Only the projects given (the
 * workspace's) count; a shift on no project only when `includeNoProject`. Time
 * noted with a comment counts by the day the comment was written.
 */
export function hoursReport(input: {
  entries: ReportShift[];
  comments: ReportComment[];
  projects: Array<{ projectId: string; name: string }>;
  tasks: Array<{ taskId: string; projectId: string }>;
  range: Window;
  now: Date;
  includeNoProject: boolean;
  nameOf?: (userId: string) => string | undefined;
}): { byProject: ProjectHoursRow[]; byPerson: PersonHoursRow[]; totals: HoursRow } {
  const { entries, comments, projects, tasks, range, now, includeNoProject, nameOf } = input;
  const projectName = new Map(projects.map((p) => [p.projectId, p.name]));
  const projectOfTask = new Map(tasks.map((t) => [t.taskId, t.projectId]));
  const byProject = new Map<string, ProjectHoursRow>();
  const byPerson = new Map<string, PersonHoursRow>();
  const NONE = '\u0000none';

  const projectRow = (projectId: string | null) => {
    const key = projectId ?? NONE;
    let row = byProject.get(key);
    if (!row) {
      row = { projectId, name: projectId ? projectName.get(projectId) ?? '' : NO_PROJECT_LABEL, clockSeconds: 0, notedMinutes: 0 };
      byProject.set(key, row);
    }
    return row;
  };
  const personRow = (userId: string, fallback?: string) => {
    let row = byPerson.get(userId);
    if (!row) {
      row = { userId, name: nameOf?.(userId) || fallback || 'Unknown', clockSeconds: 0, notedMinutes: 0 };
      byPerson.set(userId, row);
    }
    return row;
  };

  for (const e of entries) {
    const projectId = e.projectId || null;
    if (projectId ? !projectName.has(projectId) : !includeNoProject) continue;
    const seconds = shiftSeconds(e, range, now);
    if (seconds <= 0) continue;
    projectRow(projectId).clockSeconds += seconds;
    personRow(e.userId, e.userName).clockSeconds += seconds;
  }
  for (const c of comments) {
    const minutes = Number(c.timeSpentMinutes ?? 0);
    if (!Number.isFinite(minutes) || minutes <= 0) continue;
    if (!within(c.createdAt, range)) continue;
    const projectId = c.projectId || (c.taskId ? projectOfTask.get(c.taskId) : undefined) || null;
    if (!projectId || !projectName.has(projectId)) continue;
    projectRow(projectId).notedMinutes += minutes;
    personRow(c.userId, c.displayName).notedMinutes += minutes;
  }

  const order = (a: HoursRow, b: HoursRow) => b.clockSeconds - a.clockSeconds || b.notedMinutes - a.notedMinutes;
  const projectList = [...byProject.values()].sort((a, b) => {
    // "Not on a project" last, the rest by hours.
    if (!a.projectId !== !b.projectId) return a.projectId ? -1 : 1;
    return order(a, b) || a.name.localeCompare(b.name);
  });
  const personList = [...byPerson.values()].sort((a, b) => order(a, b) || a.name.localeCompare(b.name));
  const totals = personList.reduce(
    (sum, r) => ({ clockSeconds: sum.clockSeconds + r.clockSeconds, notedMinutes: sum.notedMinutes + r.notedMinutes }),
    { clockSeconds: 0, notedMinutes: 0 },
  );
  return { byProject: projectList, byPerson: personList, totals };
}

/** "3h 05m" from seconds. */
export const formatSeconds = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds / 60));
  return `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, '0')}m`;
};
/** Hours with two decimals, for a spreadsheet. */
export const decimalHours = (seconds: number): number => Math.round((seconds / 3600) * 100) / 100;

// ── team ──────────────────────────────────────────────────────────────────

/**
 * The people to list: everybody once for all workspaces; for one workspace
 * only the people on its projects (owner or member) or on its tasks.
 */
export function teamInScope<M extends { userId: string }>(
  members: M[],
  scope: {
    all: boolean;
    projects: Array<{ ownerId?: string; members?: Array<{ userId: string }> }>;
    tasks: Array<{ assignees?: Array<{ userId: string }> }>;
  },
): M[] {
  const seen = new Set<string>();
  const unique = members.filter((m) => (m?.userId && !seen.has(m.userId) ? (seen.add(m.userId), true) : false));
  if (scope.all) return unique;
  const inScope = new Set<string>();
  for (const p of scope.projects) {
    if (p.ownerId) inScope.add(p.ownerId);
    for (const m of p.members ?? []) inScope.add(m.userId);
  }
  for (const t of scope.tasks) for (const a of t.assignees ?? []) inScope.add(a.userId);
  return unique.filter((m) => inScope.has(m.userId));
}

// ── contracts ─────────────────────────────────────────────────────────────

export const CONTRACT_STATUSES: ContractStatus[] = ['draft', 'pending', 'accepted', 'rejected', 'expired'];

type ReportContract = Pick<Contract, 'contractId' | 'client' | 'title' | 'status' | 'currency' | 'value' | 'endDate'>;

const codeOf = (c: { currency?: string }, company: string) => (c.currency || company || 'USD').trim().toUpperCase();

/**
 * The figures of the contracts. Money is never added across currencies; a
 * rejected contract counts in its status only, not as money. Active: accepted
 * and not past its end date.
 */
export function contractMetrics(
  contracts: ReportContract[],
  opts: { currency: string; now: Date; companyCurrency: string },
) {
  const company = (opts.companyCurrency || 'USD').toUpperCase();
  const code = (c: ReportContract) => codeOf(c, company);
  const currencies = [...new Set(contracts.map(code))].sort((a, b) => (a === company ? -1 : b === company ? 1 : a.localeCompare(b)));
  const shown = opts.currency === 'ALL' ? contracts : contracts.filter((c) => code(c) === opts.currency);
  const money = shown.filter((c) => c.status !== 'rejected');
  const parts = (list: ReportContract[]) => list.map((c) => ({ amount: c.value || 0, currency: code(c) }));

  const byStatus = Object.fromEntries(CONTRACT_STATUSES.map((s) => [s, 0])) as Record<ContractStatus, number>;
  for (const c of shown) if (c.status in byStatus) byStatus[c.status] += 1;

  const today = startOfDay(opts.now).getTime();
  const isActive = (c: ReportContract) => c.status === 'accepted' && (!c.endDate || new Date(c.endDate).getTime() >= today);
  const active = shown.filter(isActive).length;

  const totalValueText = formatMoneyGroups(parts(money), company);
  const avgValueText = formatMoneyGroups(
    sumByCurrency(parts(money), company).map((g) => ({
      currency: g.currency,
      amount: g.amount / money.filter((c) => code(c) === g.currency).length,
    })),
    company,
  );

  const byCurrency = currencies
    .map((cur) => {
      const list = contracts.filter((c) => code(c) === cur);
      const value = list.filter((c) => c.status !== 'rejected').reduce((s, c) => s + (c.value || 0), 0);
      const def = currencyDef(cur);
      return { currency: cur, symbol: def.symbol, label: def.label, count: list.length, valueText: formatCurrency(value, cur) };
    });

  // Top clients, ranked inside each currency.
  const topClients = currencies
    .filter((cur) => opts.currency === 'ALL' || cur === opts.currency)
    .map((cur) => {
      const clients = new Map<string, { name: string; count: number; value: number }>();
      for (const c of money) {
        if (code(c) !== cur) continue;
        const row = clients.get(c.client) ?? { name: c.client, count: 0, value: 0 };
        row.count += 1;
        row.value += c.value || 0;
        clients.set(c.client, row);
      }
      return {
        currency: cur,
        clients: [...clients.values()]
          .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name))
          .slice(0, 5)
          .map((r) => ({ ...r, valueText: formatCurrency(r.value, cur) })),
      };
    })
    .filter((g) => g.clients.length > 0);

  const in30 = today + 31 * DAY;
  const expiringSoon = shown
    .filter((c) => c.status === 'accepted' && c.endDate && new Date(c.endDate).getTime() >= today && new Date(c.endDate).getTime() < in30)
    .map((c) => ({ ...c, valueText: c.value ? formatCurrency(c.value, code(c)) : null }));

  return { total: shown.length, totalValueText, avgValueText, byStatus, active, byCurrency, topClients, expiringSoon, currencies };
}

// ── CSV ───────────────────────────────────────────────────────────────────

export type CsvCell = string | number | null | undefined;

const csvCell = (value: CsvCell): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  // A spreadsheet runs a cell that starts with = + - @ (or a tab / return) as a formula.
  let text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
};

/** Rows as CSV that opens cleanly in a spreadsheet (byte order mark, CRLF line ends). */
export const toCsv = (rows: CsvCell[][]): string => '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
