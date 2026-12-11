// The numbers on Project analytics (/dashboard/projects). No React, no
// database: the page hands in the tasks and projects of the selected
// workspace and draws what comes back. Tested in tests/unit/projectAnalytics.test.ts.
//
// Done, overdue and "took" follow src/lib/taskStats.ts (the same rules as Reports).
import { addDays, endOfDay, format, startOfDay, startOfWeek, subDays, subWeeks } from 'date-fns';
import {
  isCompletedTaskStatus,
  isDoneColumn,
  resolveTaskDisplayColumnId,
} from '@/lib/kanbanTaskColumn';
import { cycleDays, isOverdue, isTaskDone, median, type ColumnsByProject } from '@/lib/taskStats';
import { DEFAULT_COLUMNS, type KanbanColumn, type Project, type Task } from '@/types';

export type AnalyticsTask = Pick<
  Task,
  | 'taskId' | 'projectId' | 'title' | 'status' | 'priority' | 'dueDate'
  | 'assignees' | 'createdAt' | 'updatedAt' | 'completedAt'
>;
export type AnalyticsProject = Pick<Project, 'projectId' | 'name' | 'columns' | 'startDate' | 'endDate'>;

const DAY_MS = 86_400_000;

/** A time in ms, or null when there is none (dates may arrive as text). */
const ms = (d: Date | string | null | undefined): number | null => {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isFinite(t) ? t : null;
};

/** The board a task sits on: the project's own columns, or the standard ones. */
const boardOf = (columns: KanbanColumn[] | undefined): KanbanColumn[] =>
  columns && columns.length > 0 ? columns : DEFAULT_COLUMNS;

/** First moment of "the last N days": N calendar days including today. */
export const rangeStartOf = (now: Date, days: number): Date => startOfDay(subDays(now, days - 1));

/** "—" when there is nothing to show; otherwise days with one decimal ("0.8 days"). */
export function formatDays(value: number | null): string {
  if (value == null) return '—';
  const text = value.toFixed(1);
  return `${text} ${text === '1.0' ? 'day' : 'days'}`;
}

const finishedAt = (t: AnalyticsTask, columns: ColumnsByProject): number | null =>
  isTaskDone(t, columns) ? ms(t.completedAt) : null;

// ── Headline numbers ────────────────────────────────────────────────────────

export interface Kpis {
  /** Not done, right now. */
  active: number;
  /** Due before today and not done, right now. */
  overdue: number;
  /** Finished in the range. */
  completed: number;
  /** Finished in the same number of days just before. */
  completedPrev: number;
  /** Change against the days before, in %; null when there were none before. */
  deltaPct: number | null;
  /** Median days from created to done, of the tasks finished in the range. */
  medianCycle: number | null;
}

export function kpis(tasks: AnalyticsTask[], columns: ColumnsByProject, now: Date, days: number): Kpis {
  const start = rangeStartOf(now, days).getTime();
  const prevStart = subDays(new Date(start), days).getTime();
  let active = 0;
  let overdue = 0;
  let completed = 0;
  let completedPrev = 0;
  const cycles: number[] = [];
  for (const t of tasks) {
    if (!isTaskDone(t, columns)) active += 1;
    if (isOverdue(t, now, columns)) overdue += 1;
    const at = finishedAt(t, columns);
    if (at == null) continue;
    if (at >= start) {
      completed += 1;
      const c = cycleDays(t);
      if (c != null) cycles.push(c);
    } else if (at >= prevStart) {
      completedPrev += 1;
    }
  }
  return {
    active,
    overdue,
    completed,
    completedPrev,
    deltaPct: completedPrev === 0 ? null : ((completed - completedPrev) / completedPrev) * 100,
    medianCycle: median(cycles),
  };
}

// ── Day by day (the small lines in the tiles) ───────────────────────────────

export interface DayBucket {
  date: Date;
  created: number;
  completed: number;
  /** Open at the end of the day. */
  active: number;
  /** Open at the end of the day and due before that day. */
  overdue: number;
}

export function dailySeries(
  tasks: AnalyticsTask[],
  columns: ColumnsByProject,
  now: Date,
  days: number,
): DayBucket[] {
  const today = startOfDay(now);
  const buckets: DayBucket[] = [];
  for (let i = days - 1; i >= 0; i--) {
    buckets.push({ date: subDays(today, i), created: 0, completed: 0, active: 0, overdue: 0 });
  }
  const first = buckets[0].date.getTime();
  const indexOf = (t: number) => {
    if (t < first) return -1;
    let i = buckets.length - 1;
    while (i >= 0 && buckets[i].date.getTime() > t) i--;
    return i;
  };
  for (const t of tasks) {
    const created = ms(t.createdAt);
    const done = isTaskDone(t, columns);
    const finished = done ? ms(t.completedAt) : null;
    if (created != null) {
      const i = indexOf(created);
      if (i >= 0) buckets[i].created += 1;
    }
    if (finished != null) {
      const i = indexOf(finished);
      if (i >= 0) buckets[i].completed += 1;
    }
    const due = ms(t.dueDate);
    for (const b of buckets) {
      const dayStart = b.date.getTime();
      const cutoff = addDays(b.date, 1).getTime();
      if (created == null || created >= cutoff) continue;
      // A done task with no finish time: when it finished is not known, so it is left out of past days.
      const open = !done || (finished != null && finished >= cutoff);
      if (!open) continue;
      b.active += 1;
      if (due != null && due < dayStart) b.overdue += 1;
    }
  }
  return buckets;
}

// ── Status donut ────────────────────────────────────────────────────────────

/**
 * Colours for the groups, in a fixed order (blue, orange, aqua, yellow,
 * magenta, violet), with green kept for Done. Checked with the dataviz
 * palette validator in light and dark: every pair next to each other,
 * Done beside the first one included, stays apart for colour-blind readers.
 */
export const STATUS_COLOURS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#6a4ce2'] as const;
export const DONE_COLOUR = '#008a17';
/** The same hues, stepped for the dark theme. */
export const STATUS_COLOURS_DARK = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#9887ef'] as const;
export const DONE_COLOUR_DARK = '#0aac23';
export const OTHER_COLOUR = '#94a3b8';
export const DONE_TITLE = 'Done';

/** The title of the column a task shows in on its board (never a raw id). */
export function statusTitle(task: Pick<AnalyticsTask, 'status'>, columns: KanbanColumn[] | undefined): string {
  const board = boardOf(columns);
  const id = resolveTaskDisplayColumnId(task.status, board);
  const column = board.find((c) => c.id === id) ?? DEFAULT_COLUMNS.find((c) => c.id === task.status);
  return column?.title.trim() || 'Other';
}

export interface StatusGroup {
  name: string;
  value: number;
  color: string;
  done: boolean;
}

export function statusGroups(
  tasks: AnalyticsTask[],
  projects: AnalyticsProject[],
  mode: 'light' | 'dark' = 'light',
): StatusGroup[] {
  const colours = mode === 'dark' ? STATUS_COLOURS_DARK : STATUS_COLOURS;
  const doneColour = mode === 'dark' ? DONE_COLOUR_DARK : DONE_COLOUR;
  const boards = new Map(projects.map((p) => [p.projectId, boardOf(p.columns)]));

  // Every column title of the boards on screen, in board order: the colour goes
  // with the title, so it stays the same when tasks move or a column empties.
  const place = new Map<string, number>();
  for (const board of boards.values()) {
    for (const c of board) {
      if (isDoneColumn(c)) continue;
      const key = c.title.trim().toLowerCase();
      place.set(key, Math.min(place.get(key) ?? Infinity, c.order));
    }
  }
  const ordered = [...place.entries()]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .map(([key]) => key);
  const slot = new Map(ordered.map((key, i) => [key, i]));

  const counts = new Map<string, number>();
  const spellings = new Map<string, Map<string, number>>();
  let done = 0;
  let other = 0;
  for (const t of tasks) {
    const board = boards.get(t.projectId) ?? DEFAULT_COLUMNS;
    if (isCompletedTaskStatus(t.status, board)) {
      done += 1;
      continue;
    }
    const title = statusTitle(t, board);
    const key = title.toLowerCase();
    const i = slot.get(key);
    if (i == null || i >= STATUS_COLOURS.length) {
      other += 1;
      continue;
    }
    counts.set(key, (counts.get(key) ?? 0) + 1);
    const s = spellings.get(key) ?? new Map<string, number>();
    s.set(title, (s.get(title) ?? 0) + 1);
    spellings.set(key, s);
  }

  const groups: StatusGroup[] = ordered
    .filter((key) => (counts.get(key) ?? 0) > 0)
    .map((key) => {
      // Shown as most of its tasks spell it ("In progress" over "in Progress").
      const name = [...spellings.get(key)!.entries()].sort((a, b) => b[1] - a[1])[0][0];
      return { name, value: counts.get(key)!, color: colours[slot.get(key)!], done: false };
    });
  if (other > 0) groups.push({ name: 'Other', value: other, color: OTHER_COLOUR, done: false });
  if (done > 0) groups.push({ name: DONE_TITLE, value: done, color: doneColour, done: true });
  return groups;
}

// ── Week by week ────────────────────────────────────────────────────────────

export interface WeekBucket {
  /** Monday of the week. */
  weekStart: Date;
  label: string;
  created: number;
  completed: number;
}

export function weeklyTrend(
  tasks: AnalyticsTask[],
  columns: ColumnsByProject,
  now: Date,
  weeks: number,
): WeekBucket[] {
  const thisWeek = startOfWeek(now, { weekStartsOn: 1 });
  const buckets: WeekBucket[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const weekStart = subWeeks(thisWeek, i);
    buckets.push({ weekStart, label: format(weekStart, 'd MMM'), created: 0, completed: 0 });
  }
  const first = buckets[0].weekStart.getTime();
  const end = addDays(thisWeek, 7).getTime();
  const indexOf = (t: number | null) =>
    t == null || t < first || t >= end ? -1 : Math.floor((startOfWeek(new Date(t), { weekStartsOn: 1 }).getTime() - first) / (7 * DAY_MS) + 0.5);
  for (const t of tasks) {
    const c = indexOf(ms(t.createdAt));
    if (c >= 0) buckets[c].created += 1;
    const f = indexOf(finishedAt(t, columns));
    if (f >= 0) buckets[f].completed += 1;
  }
  return buckets;
}

// ── Projects ────────────────────────────────────────────────────────────────

export interface ProjectRow {
  projectId: string;
  name: string;
  total: number;
  done: number;
  open: number;
  overdue: number;
  /** % of tasks done (whole number). */
  pct: number;
  /** % of the time between start and end date gone; null without both dates. */
  timePct: number | null;
  /** True when the end date has passed. */
  pastEnd: boolean;
  /** Median days from created to done; null when nothing finished has times. */
  medianCycle: number | null;
  /** How many finished tasks the median is of. */
  cycleCount: number;
}

/** Every project given, most done first. */
export function projectRows(
  projects: AnalyticsProject[],
  tasks: AnalyticsTask[],
  columns: ColumnsByProject,
  now: Date,
): ProjectRow[] {
  const byProject = new Map<string, AnalyticsTask[]>();
  for (const t of tasks) {
    const list = byProject.get(t.projectId) ?? [];
    list.push(t);
    byProject.set(t.projectId, list);
  }
  const rows = projects.map((p): ProjectRow => {
    const own = byProject.get(p.projectId) ?? [];
    let done = 0;
    let overdue = 0;
    const cycles: number[] = [];
    for (const t of own) {
      if (isTaskDone(t, columns)) {
        done += 1;
        const c = cycleDays(t);
        if (c != null) cycles.push(c);
      } else if (isOverdue(t, now, columns)) {
        overdue += 1;
      }
    }
    const start = ms(p.startDate);
    const endRaw = ms(p.endDate);
    let timePct: number | null = null;
    let pastEnd = false;
    if (start != null && endRaw != null) {
      const from = startOfDay(new Date(start)).getTime();
      const to = endOfDay(new Date(endRaw)).getTime();
      if (to > from) {
        timePct = Math.round(Math.min(1, Math.max(0, (now.getTime() - from) / (to - from))) * 100);
        pastEnd = now.getTime() > to;
      }
    }
    const total = own.length;
    return {
      projectId: p.projectId,
      name: p.name || 'No name',
      total,
      done,
      open: total - done,
      overdue,
      pct: total === 0 ? 0 : Math.round((done / total) * 100),
      timePct,
      pastEnd,
      medianCycle: median(cycles),
      cycleCount: cycles.length,
    };
  });
  return rows.sort((a, b) => b.pct - a.pct || b.total - a.total || a.name.localeCompare(b.name));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Time gone minus work done, in points, from which a project counts as behind. */
export const BEHIND_GAP = 20;

export interface RiskyProject extends ProjectRow {
  reasons: string[];
}

/** Projects with open work that is late or behind its dates, worst first. */
export function atRiskProjects(rows: ProjectRow[], limit = 5): RiskyProject[] {
  const scored = rows
    .filter((r) => r.open > 0)
    .map((r) => {
      const reasons: string[] = [];
      let score = 0;
      if (r.overdue > 0) {
        reasons.push(`${plural(r.overdue, 'task')} overdue`);
        score += r.overdue / r.open + 1;
      }
      if (r.pastEnd) {
        reasons.push(`Past end date, ${plural(r.open, 'task')} open`);
        score += 2;
      } else if (r.timePct != null && r.timePct - r.pct >= BEHIND_GAP) {
        reasons.push(`${r.timePct}% of time gone, ${r.pct}% done`);
        score += (r.timePct - r.pct) / 50;
      }
      return { ...r, reasons, score };
    })
    .filter((r) => r.reasons.length > 0)
    .sort((a, b) => b.score - a.score || b.overdue - a.overdue || a.name.localeCompare(b.name));
  return scored.slice(0, limit).map(({ score: _score, ...r }) => r);
}

// ── People ──────────────────────────────────────────────────────────────────

const personName = (a: { displayName?: string | null; email?: string | null }) =>
  a.displayName?.trim() || a.email?.trim() || 'No name';

export interface PersonCycle {
  key: string;
  name: string;
  median: number;
  count: number;
}

/** Median days to finish per person (a shared task counts for each of them). */
export function cycleByPerson(tasks: AnalyticsTask[], columns: ColumnsByProject): PersonCycle[] {
  const byPerson = new Map<string, { name: string; cycles: number[] }>();
  for (const t of tasks) {
    if (!isTaskDone(t, columns)) continue;
    const c = cycleDays(t);
    if (c == null) continue;
    for (const a of t.assignees ?? []) {
      const row = byPerson.get(a.userId) ?? { name: personName(a), cycles: [] };
      row.cycles.push(c);
      byPerson.set(a.userId, row);
    }
  }
  return [...byPerson.entries()]
    .map(([key, r]) => ({ key, name: r.name, median: median(r.cycles)!, count: r.cycles.length }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export interface WorkRow {
  key: string;
  name: string;
  open: number;
  overdue: number;
  high: number;
}

export interface Workload {
  rows: WorkRow[];
  /** Open tasks with nobody on them; null when there are none. */
  unassigned: WorkRow | null;
  /** Every open task once, however many people share it. */
  total: { open: number; overdue: number; high: number };
}

export function workload(tasks: AnalyticsTask[], columns: ColumnsByProject, now: Date): Workload {
  const byPerson = new Map<string, WorkRow>();
  const unassigned: WorkRow = { key: 'unassigned', name: 'Unassigned', open: 0, overdue: 0, high: 0 };
  const total = { open: 0, overdue: 0, high: 0 };
  const add = (row: WorkRow, late: boolean, high: boolean) => {
    row.open += 1;
    if (late) row.overdue += 1;
    if (high) row.high += 1;
  };
  for (const t of tasks) {
    if (isTaskDone(t, columns)) continue;
    const late = isOverdue(t, now, columns);
    const high = t.priority === 'high';
    total.open += 1;
    if (late) total.overdue += 1;
    if (high) total.high += 1;
    const people = new Map((t.assignees ?? []).map((a) => [a.userId, a]));
    if (people.size === 0) {
      add(unassigned, late, high);
      continue;
    }
    for (const [id, a] of people) {
      const row = byPerson.get(id) ?? { key: id, name: personName(a), open: 0, overdue: 0, high: 0 };
      add(row, late, high);
      byPerson.set(id, row);
    }
  }
  const rows = [...byPerson.values()].sort(
    (a, b) => b.open - a.open || b.overdue - a.overdue || a.name.localeCompare(b.name),
  );
  return { rows, unassigned: unassigned.open > 0 ? unassigned : null, total };
}

// ── Stalled ─────────────────────────────────────────────────────────────────

export const STALLED_DAYS = 14;

export interface StalledTask {
  task: AnalyticsTask;
  /** Whole days since it was last changed. */
  days: number;
}

/** Open tasks nobody has changed for 14 days or more, the most recently changed first. */
export function stalledTasks(
  tasks: AnalyticsTask[],
  columns: ColumnsByProject,
  now: Date,
  minDays = STALLED_DAYS,
): StalledTask[] {
  const limit = minDays * DAY_MS;
  const out: Array<StalledTask & { at: number }> = [];
  for (const t of tasks) {
    if (isTaskDone(t, columns)) continue;
    const at = ms(t.updatedAt) ?? ms(t.createdAt);
    if (at == null) continue;
    const age = now.getTime() - at;
    if (age < limit) continue;
    out.push({ task: t, days: Math.floor(age / DAY_MS), at });
  }
  return out.sort((a, b) => b.at - a.at).map(({ at: _at, ...s }) => s);
}
