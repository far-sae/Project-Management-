// The numbers on Project analytics (/dashboard/projects), worked out apart from
// the page so each rule can be checked with a fixed "today".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  atRiskProjects,
  cycleByPerson,
  dailySeries,
  formatDays,
  kpis,
  projectRows,
  rangeStartOf,
  stalledTasks,
  statusGroups,
  statusTitle,
  weeklyTrend,
  workload,
  type AnalyticsProject,
  type AnalyticsTask,
} from '@/lib/projectAnalytics';
import { columnsOf } from '@/lib/taskStats';
import type { KanbanColumn } from '@/types';

const NOW = new Date(2026, 11, 10, 15, 0); // Thu 10 Dec 2026, 15:00
const day = (d: number, h = 9, m = 11) => new Date(2026, m, d, h);

const cols = (...c: Array<[string, string]>): KanbanColumn[] =>
  c.map(([id, title], order) => ({ id, title, order, color: '' }));

const STANDARD = cols(['todo', 'To do'], ['inprogress', 'In progress'], ['done', 'Done']);
// A custom board: its Done column has its own id, and "In progress" is spelled differently.
const CUSTOM = cols(['backlog', 'Backlog'], ['c_doing', 'in Progress'], ['c_fin', 'Completed']);

const project = (over: Partial<AnalyticsProject> & { projectId: string }): AnalyticsProject => ({
  name: over.projectId,
  columns: STANDARD,
  ...over,
});

const SAM = { userId: 'u-sam', displayName: 'Sam' };
const DANA = { userId: 'u-dana', displayName: 'Dana' };
const NAMELESS = { userId: 'u-x', displayName: '' };

let seq = 0;
const task = (over: Partial<AnalyticsTask> = {}): AnalyticsTask => ({
  taskId: `t${++seq}`,
  projectId: 'p1',
  title: `Task ${seq}`,
  status: 'todo',
  priority: 'medium',
  dueDate: null,
  assignees: [],
  createdAt: day(1),
  updatedAt: day(9),
  completedAt: null,
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  seq = 0;
});
afterEach(() => vi.useRealTimers());

const PROJECTS = [
  project({ projectId: 'p1', name: 'Northwind Studio' }),
  project({ projectId: 'p2', name: 'Kestrel Gym', columns: CUSTOM }),
];
const COLUMNS = columnsOf(PROJECTS);

describe('range', () => {
  it('"last 7 days" is the last 7 calendar days including today', () => {
    expect(rangeStartOf(NOW, 7)).toEqual(new Date(2026, 11, 4, 0, 0, 0, 0));
    expect(rangeStartOf(NOW, 1)).toEqual(new Date(2026, 11, 10, 0, 0, 0, 0));
  });
});

describe('kpis', () => {
  it('counts done by each board’s own Done column, overdue from the next day, completed in the range', () => {
    const tasks = [
      task({ status: 'todo', dueDate: day(9) }), // overdue
      task({ status: 'todo', dueDate: day(10) }), // due today: not overdue yet
      task({ projectId: 'p2', status: 'c_fin', completedAt: day(8), createdAt: day(6) }), // done on a custom board, 2 days
      task({ projectId: 'p2', status: 'c_doing', dueDate: day(1) }), // overdue on custom board
      task({ status: 'done', completedAt: day(4, 0), createdAt: day(3, 12) }), // first minute of range: 0.5 day
      task({ status: 'done', completedAt: day(3, 23), createdAt: day(1) }), // just before range: previous period
      task({ status: 'done', completedAt: null }), // done, finish time unknown
    ];
    const k = kpis(tasks, COLUMNS, NOW, 7);
    expect(k.active).toBe(3);
    expect(k.overdue).toBe(2);
    expect(k.completed).toBe(2);
    expect(k.completedPrev).toBe(1);
    expect(k.deltaPct).toBe(100);
    expect(k.medianCycle).toBeCloseTo(1.25, 5); // median of 2 and 0.5
  });

  it('has no median and no change when nothing was finished', () => {
    const k = kpis([task()], COLUMNS, NOW, 30);
    expect(k.medianCycle).toBeNull();
    expect(k.deltaPct).toBeNull();
    expect(formatDays(k.medianCycle)).toBe('—');
  });
});

describe('formatDays', () => {
  it('keeps the hours as a fraction', () => {
    expect(formatDays(20 / 24)).toBe('0.8 days');
    expect(formatDays(1)).toBe('1.0 day');
    expect(formatDays(3.26)).toBe('3.3 days');
  });
});

describe('daily series (sparklines)', () => {
  it('counts a task as overdue on a day only when it was due before that day', () => {
    const tasks = [task({ status: 'todo', dueDate: day(9), createdAt: day(1) })];
    const s = dailySeries(tasks, COLUMNS, NOW, 3); // 8, 9, 10 Dec
    expect(s.map((b) => b.overdue)).toEqual([0, 0, 1]);
    expect(s.map((b) => b.active)).toEqual([1, 1, 1]);
  });

  it('does not count a done task with no finish time as open on past days', () => {
    const tasks = [task({ status: 'done', completedAt: null, createdAt: day(1) })];
    expect(dailySeries(tasks, COLUMNS, NOW, 3).map((b) => b.active)).toEqual([0, 0, 0]);
  });

  it('counts created and completed on their own day, and a reopened task as open', () => {
    const tasks = [
      task({ status: 'done', createdAt: day(8, 10), completedAt: day(9, 10) }),
      task({ status: 'todo', createdAt: day(8, 10), completedAt: day(9, 10) }), // reopened
    ];
    const s = dailySeries(tasks, COLUMNS, NOW, 3);
    expect(s.map((b) => b.created)).toEqual([2, 0, 0]);
    expect(s.map((b) => b.completed)).toEqual([0, 1, 0]);
    expect(s.map((b) => b.active)).toEqual([2, 1, 1]);
  });
});

describe('status groups (donut)', () => {
  it('groups by column title across projects, Done columns as "Done", each with its own colour', () => {
    const tasks = [
      task({ status: 'todo' }),
      task({ status: 'inprogress' }),
      task({ projectId: 'p2', status: 'c_doing' }),
      task({ projectId: 'p2', status: 'backlog' }),
      task({ status: 'done' }),
      task({ projectId: 'p2', status: 'c_fin' }),
      task({ status: 'needreview' }), // an old id that is not on this board: goes where the board shows it
    ];
    const g = statusGroups(tasks, PROJECTS);
    const byName = Object.fromEntries(g.map((x) => [x.name, x.value]));
    expect(byName).toEqual({ 'To do': 1, 'In progress': 3, Backlog: 1, Done: 2 });
    expect(g[g.length - 1].name).toBe('Done');
    const colours = g.map((x) => x.color);
    expect(new Set(colours).size).toBe(colours.length);
    // Raw ids never show.
    expect(g.some((x) => /^(todo|inprogress|c_doing|needreview)$/.test(x.name))).toBe(false);
  });

  it('uses the standard titles for a project with no columns of its own', () => {
    const projects = [project({ projectId: 'p3', columns: [] })];
    const g = statusGroups([task({ projectId: 'p3', status: 'inprogress' })], projects);
    expect(g.map((x) => x.name)).toEqual(['On-Progress']);
    expect(statusTitle(task({ projectId: 'p3', status: 'undefined' }), [])).toBe('Undefined task');
  });

  it('folds groups past the colour list into "Other"', () => {
    const many = cols(...Array.from({ length: 9 }, (_, i) => [`s${i}`, `Step ${i}`] as [string, string]));
    const projects = [project({ projectId: 'p9', columns: many })];
    const tasks = many.map((c) => task({ projectId: 'p9', status: c.id }));
    const g = statusGroups(tasks, projects);
    expect(g.find((x) => x.name === 'Other')?.value).toBe(3);
    expect(g).toHaveLength(7);
  });

  it('keeps the colour of a column when another one is added', () => {
    const before = statusGroups([task({ status: 'inprogress' })], PROJECTS);
    const after = statusGroups([task({ status: 'inprogress' }), task({ status: 'todo' })], PROJECTS);
    expect(after.find((x) => x.name === 'In progress')?.color).not.toBeUndefined();
    // Colour goes by board order, so "To do" (first column) takes the first colour either way.
    expect(after.find((x) => x.name === 'To do')?.color).toBe(statusGroups([task({ status: 'todo' })], PROJECTS)[0].color);
    expect(before[0].name).toBe('In progress');
  });
});

describe('weekly trend', () => {
  it('gives created vs completed for the last 12 weeks, Monday to Sunday, completed by finish time', () => {
    const tasks = [
      task({ createdAt: day(7, 10), status: 'done', completedAt: day(9) }), // this week
      task({ createdAt: day(30, 10, 10) }), // Mon 30 Nov week
      task({ createdAt: new Date(2026, 8, 20), status: 'done', completedAt: new Date(2026, 8, 21, 8) }), // created before, finished in week 1
      task({ projectId: 'p2', status: 'c_fin', createdAt: day(1), completedAt: day(2) }),
    ];
    const w = weeklyTrend(tasks, COLUMNS, NOW, 12);
    expect(w).toHaveLength(12);
    expect(w[0].weekStart).toEqual(new Date(2026, 8, 21));
    expect(w[0]).toMatchObject({ created: 0, completed: 1 });
    expect(w[11].weekStart).toEqual(new Date(2026, 11, 7));
    expect(w[11]).toMatchObject({ created: 1, completed: 1 });
    expect(w[10]).toMatchObject({ created: 2, completed: 1 }); // 30 Nov – 6 Dec
  });
});

describe('project rows and at-risk', () => {
  it('works out % done with the board’s Done column and % of time gone from start/end dates', () => {
    const projects = [
      project({ projectId: 'p1', name: 'Northwind Studio', startDate: day(1), endDate: day(21) }),
      project({ projectId: 'p2', name: 'Kestrel Gym', columns: CUSTOM }),
    ];
    const tasks = [
      task({ status: 'done', createdAt: day(1), completedAt: day(3) }),
      task({ status: 'todo' }),
      task({ status: 'todo' }),
      task({ status: 'todo', dueDate: day(5) }),
      task({ projectId: 'p2', status: 'c_fin', createdAt: day(1), completedAt: day(2) }),
    ];
    const rows = projectRows(projects, tasks, columnsOf(projects), NOW);
    const nw = rows.find((r) => r.projectId === 'p1')!;
    expect(nw).toMatchObject({ total: 4, done: 1, open: 3, overdue: 1, pct: 25 });
    expect(nw.timePct).toBe(46); // 9.6 of the 21 days (1 Dec to the end of 21 Dec)
    expect(nw.medianCycle).toBeCloseTo(2, 5);
    const kg = rows.find((r) => r.projectId === 'p2')!;
    expect(kg).toMatchObject({ pct: 100, timePct: null });
    // Most done first.
    expect(rows[0].projectId).toBe('p2');

    const risky = atRiskProjects(rows);
    expect(risky.map((r) => r.projectId)).toEqual(['p1']);
    expect(risky[0].reasons).toEqual(['1 task overdue', '46% of time gone, 25% done']);
  });

  it('flags a project past its end date with open tasks, and leaves on-track ones out', () => {
    const projects = [
      project({ projectId: 'late', name: 'Kestrel Gym', startDate: day(1, 9, 9), endDate: day(1) }),
      project({ projectId: 'fine', name: 'Northwind Studio', startDate: day(1), endDate: day(30) }),
    ];
    const tasks = [
      task({ projectId: 'late', status: 'todo' }),
      task({ projectId: 'late', status: 'todo' }),
      task({ projectId: 'fine', status: 'done', completedAt: day(5) }),
      task({ projectId: 'fine', status: 'todo' }),
    ];
    const risky = atRiskProjects(projectRows(projects, tasks, columnsOf(projects), NOW));
    expect(risky).toHaveLength(1);
    expect(risky[0].reasons).toEqual(['Past end date, 2 tasks open']);
  });

  it('skips the time part when a project has no dates', () => {
    const rows = projectRows([project({ projectId: 'p1' })], [task({ status: 'todo' })], COLUMNS, NOW);
    expect(rows[0].timePct).toBeNull();
    expect(atRiskProjects(rows)).toEqual([]);
  });
});

describe('time to finish by person', () => {
  it('gives each person the median of the tasks they finished', () => {
    const tasks = [
      task({ status: 'done', assignees: [SAM], createdAt: day(1), completedAt: day(2) }),
      task({ status: 'done', assignees: [SAM, DANA], createdAt: day(1), completedAt: day(4) }),
      task({ status: 'done', assignees: [SAM], createdAt: day(1), completedAt: day(8) }),
      task({ status: 'todo', assignees: [DANA] }),
      task({ status: 'done', assignees: [], createdAt: day(1), completedAt: day(9) }),
    ];
    const rows = cycleByPerson(tasks, COLUMNS);
    expect(rows).toEqual([
      { key: 'u-sam', name: 'Sam', median: 3, count: 3 },
      { key: 'u-dana', name: 'Dana', median: 3, count: 1 },
    ]);
  });
});

describe('workload', () => {
  it('counts a shared task once per person, with an Unassigned row and totals that do not double count', () => {
    const tasks = [
      task({ assignees: [SAM, DANA], priority: 'high', dueDate: day(1) }),
      task({ assignees: [SAM] }),
      task({ assignees: [] , priority: 'high' }),
      task({ assignees: [NAMELESS] }),
      task({ assignees: [DANA], status: 'done' }),
      task({ projectId: 'p2', status: 'c_fin', assignees: [SAM] }),
    ];
    const w = workload(tasks, COLUMNS, NOW);
    expect(w.rows).toEqual([
      { key: 'u-sam', name: 'Sam', open: 2, overdue: 1, high: 1 },
      { key: 'u-dana', name: 'Dana', open: 1, overdue: 1, high: 1 },
      { key: 'u-x', name: 'No name', open: 1, overdue: 0, high: 0 },
    ]);
    expect(w.unassigned).toEqual({ key: 'unassigned', name: 'Unassigned', open: 1, overdue: 0, high: 1 });
    expect(w.total).toEqual({ open: 4, overdue: 1, high: 2 });
  });
});

describe('stalled tasks', () => {
  it('lists open tasks not updated for 14 days or more, most recently touched first', () => {
    const tasks = [
      task({ title: 'Old', updatedAt: day(1, 9, 9) }),
      task({ title: 'Just stalled', updatedAt: day(26, 15, 10) }), // exactly 14 days
      task({ title: 'Fresh', updatedAt: day(27, 16, 10) }),
      task({ title: 'Finished long ago', status: 'done', updatedAt: day(1, 9, 9) }),
    ];
    const s = stalledTasks(tasks, COLUMNS, NOW);
    expect(s.map((x) => x.task.title)).toEqual(['Just stalled', 'Old']);
    expect(s[0].days).toBe(14);
  });
});
