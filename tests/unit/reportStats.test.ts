// The figures of the Reports page, counted the same way everywhere:
// finished means finished in the chosen time (by the time it was finished),
// done means the board's own Done column, overdue only from the next day,
// one row per person (a task with two people is counted once for each, never
// twice for one), hours from the clock and time noted on tasks kept apart,
// money never added across currencies, and CSV that a spreadsheet cannot run.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aiCounts,
  contractMetrics,
  hoursReport,
  projectRows,
  shiftSeconds,
  statusTitle,
  taskTotals,
  teamInScope,
  toCsv,
  workloadRows,
  workspaceCards,
} from '@/lib/reportStats';
import type { KanbanColumn } from '@/types';

const cols = (...c: Array<[string, string]>): KanbanColumn[] => c.map(([id, title], order) => ({ id, title, order, color: '' }) as KanbanColumn);
const STANDARD = cols(['todo', 'To do'], ['inprogress', 'In progress'], ['done', 'Done']);
const CUSTOM = cols(['backlog', 'Backlog'], ['custom_1712', 'Completed']);
const columns = new Map<string, KanbanColumn[]>([['p1', STANDARD], ['p2', CUSTOM]]);

const NOW = new Date(2026, 11, 10, 12, 0); // 10 Dec 2026, midday
const DEC = { start: new Date(2026, 11, 1), end: new Date(2026, 11, 31, 23, 59, 59) };
const ALL = { start: null, end: null };

type T = Record<string, unknown>;
const task = (id: string, over: T = {}): T & { taskId: string } => ({
  taskId: id,
  projectId: 'p1',
  title: `Task ${id}`,
  status: 'todo',
  priority: 'medium',
  dueDate: null,
  assignees: [],
  createdAt: new Date(2026, 11, 2),
  updatedAt: new Date(2026, 11, 2),
  completedAt: null,
  ...over,
});
const sam = { userId: 'u-sam', displayName: 'Sam' };
const dana = { userId: 'u-dana', displayName: 'Dana' };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('task totals', () => {
  const tasks = [
    // added in November, finished in December: finished in December, not added.
    task('a', { createdAt: new Date(2026, 10, 20), status: 'done', completedAt: new Date(2026, 11, 3) }),
    // added in December, finished in December, on a board with its own Done column.
    task('b', { projectId: 'p2', status: 'custom_1712', completedAt: new Date(2026, 11, 4) }),
    // added in December, open and overdue.
    task('c', { dueDate: new Date(2026, 11, 9) }),
    // added in December, open, due today: not overdue yet.
    task('d', { dueDate: new Date(2026, 11, 10) }),
  ];

  it('counts finished by the time a task was finished, and the rate of tasks added in the time', () => {
    const t = taskTotals(tasks as never, columns, DEC, NOW);
    expect(t.added).toBe(3);
    expect(t.finished).toBe(2);
    expect(t.doneOfAdded).toBe(1);
    expect(t.rate).toBe(33);
    expect(t.overdue).toBe(1);
    expect(t.open).toBe(2);
  });

  it('for all time a done task without a finish time still counts as finished', () => {
    const t = taskTotals([...tasks, task('e', { status: 'done', completedAt: null })] as never, columns, ALL, NOW);
    expect(t.added).toBe(5);
    expect(t.finished).toBe(3);
    expect(t.rate).toBe(60);
  });
});

describe('rows per project', () => {
  it('gives each project its own counts in the time', () => {
    const tasks = [
      task('a', { status: 'done', completedAt: new Date(2026, 11, 3) }),
      task('b', { dueDate: new Date(2026, 11, 1) }),
      task('c', { projectId: 'p2', status: 'custom_1712', completedAt: new Date(2026, 11, 5) }),
    ];
    const rows = projectRows(
      [{ projectId: 'p1', name: 'Northwind Studio' }, { projectId: 'p2', name: 'Kestrel Gym' }],
      tasks as never, columns, DEC, NOW,
    );
    expect(rows).toEqual([
      { projectId: 'p1', name: 'Northwind Studio', added: 2, finished: 1, open: 1, overdue: 1, doneOfAdded: 1, rate: 50 },
      { projectId: 'p2', name: 'Kestrel Gym', added: 1, finished: 1, open: 0, overdue: 0, doneOfAdded: 1, rate: 100 },
    ]);
  });
});

describe('workload per person', () => {
  const tasks = [
    task('a', { assignees: [sam, dana], status: 'done', completedAt: new Date(2026, 11, 3) }),
    task('b', { assignees: [sam, sam], dueDate: new Date(2026, 11, 1) }), // Sam twice by mistake
    task('c', { assignees: [] }),
    task('d', { assignees: [dana] }),
  ];

  it('counts a task once for each person on it and adds an Unassigned row', () => {
    const rows = workloadRows(tasks as never, columns, DEC, NOW);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by.Sam).toMatchObject({ tasks: 2, done: 1, open: 1, overdue: 1, share: 50 });
    expect(by.Dana).toMatchObject({ tasks: 2, done: 1, open: 1, overdue: 0, share: 50 });
    expect(by.Unassigned).toMatchObject({ userId: null, tasks: 1, done: 0, open: 1, share: 25 });
    expect(rows[rows.length - 1].name).toBe('Unassigned');
  });

  it('has no Unassigned row when every task has somebody', () => {
    const rows = workloadRows([tasks[0]] as never, columns, DEC, NOW);
    expect(rows.map((r) => r.name)).toEqual(['Dana', 'Sam']);
  });
});

describe('status titles', () => {
  it('shows the column title of the task’s own board, never the raw id', () => {
    expect(statusTitle({ projectId: 'p2', status: 'custom_1712' }, columns)).toBe('Completed');
    expect(statusTitle({ projectId: 'p1', status: 'inprogress' }, columns)).toBe('In progress');
    expect(statusTitle({ projectId: 'p9', status: 'needreview' }, columns)).toBe('Need review');
    expect(statusTitle({ projectId: 'p9', status: 'custom_99' }, columns)).toBe('Other');
  });
});

describe('the AI summary counts', () => {
  it('counts the last 7 days by created and finished times, over every task in the workspace', () => {
    const tasks = [
      task('a', { createdAt: new Date(2026, 10, 1), updatedAt: new Date(2026, 11, 9), status: 'done', completedAt: new Date(2026, 10, 2) }),
      task('b', { createdAt: new Date(2026, 10, 1), status: 'done', completedAt: new Date(2026, 11, 8) }),
      task('c', { createdAt: new Date(2026, 11, 6), dueDate: new Date(2026, 11, 9) }),
      task('d', { createdAt: new Date(2026, 10, 1), updatedAt: new Date(2026, 10, 1) }),
    ];
    const c = aiCounts(tasks as never, columns, NOW);
    expect(c.recentlyCompleted7d).toBe(1); // b, not a (only edited lately)
    expect(c.recentlyCreated7d).toBe(1);
    expect(c.overdue).toBe(1);
    expect(c.stalled).toBe(1); // d: open, not touched for more than 14 days
  });
});

describe('workspace cards', () => {
  it('has only real workspaces: a project without one is in no card', () => {
    const cards = workspaceCards(
      [{ workspaceId: 'w1', name: 'Northwind Studio' }],
      [{ projectId: 'p1', workspaceId: 'w1' }, { projectId: 'p2', workspaceId: undefined }],
      [task('a', { status: 'done', completedAt: new Date(2026, 11, 3) }), task('b'), task('c', { projectId: 'p2' })] as never,
      columns, DEC,
    );
    expect(cards).toEqual([{ workspaceId: 'w1', name: 'Northwind Studio', projectCount: 1, added: 2, doneOfAdded: 1, rate: 50 }]);
  });
});

describe('hours', () => {
  const entry = (over: T) => ({
    entryId: 'e', userId: sam.userId, userName: 'Sam', projectId: 'p1',
    clockedInAt: new Date(2026, 11, 3, 9), clockedOutAt: new Date(2026, 11, 3, 17), ...over,
  });

  it('a closed shift counts its length; an open shift until now, 24 hours at most', () => {
    expect(shiftSeconds(entry({}) as never, ALL, NOW)).toBe(8 * 3600);
    expect(shiftSeconds(entry({ clockedInAt: new Date(2026, 11, 10, 9), clockedOutAt: null }) as never, ALL, NOW)).toBe(3 * 3600);
    expect(shiftSeconds(entry({ clockedInAt: new Date(2026, 11, 5, 9), clockedOutAt: null }) as never, ALL, NOW)).toBe(24 * 3600);
  });

  it('only the part of a shift inside the time counts', () => {
    const night = entry({ clockedInAt: new Date(2026, 10, 30, 22), clockedOutAt: new Date(2026, 11, 1, 2) });
    expect(shiftSeconds(night as never, DEC, NOW)).toBe(2 * 3600);
  });

  it('adds clock hours and time noted on tasks per project and per person, and keeps them apart', () => {
    const report = hoursReport({
      entries: [
        entry({}),
        entry({ userId: dana.userId, userName: 'Dana', projectId: 'p2', clockedInAt: new Date(2026, 11, 4, 9), clockedOutAt: new Date(2026, 11, 4, 11) }),
        entry({ projectId: 'p-other' }), // a project of another workspace
        entry({ projectId: null }), // a shift on no project
        entry({ clockedInAt: new Date(2026, 10, 3, 9), clockedOutAt: new Date(2026, 10, 3, 17) }), // November
      ] as never,
      comments: [
        { userId: sam.userId, displayName: 'Sam', projectId: 'p1', taskId: 'a', timeSpentMinutes: 30, createdAt: new Date(2026, 11, 3) },
        // task created in November, comment in December: counted (by the comment's date)
        { userId: dana.userId, displayName: 'Dana', projectId: '', taskId: 'old', timeSpentMinutes: 45, createdAt: new Date(2026, 11, 4) },
        { userId: dana.userId, displayName: 'Dana', projectId: 'p1', taskId: 'a', timeSpentMinutes: 60, createdAt: new Date(2026, 10, 4) },
        { userId: dana.userId, displayName: 'Dana', projectId: 'p-other', taskId: 'x', timeSpentMinutes: 99, createdAt: new Date(2026, 11, 4) },
      ] as never,
      projects: [{ projectId: 'p1', name: 'Northwind Studio' }, { projectId: 'p2', name: 'Kestrel Gym' }],
      tasks: [{ taskId: 'a', projectId: 'p1' }, { taskId: 'old', projectId: 'p2' }],
      range: DEC,
      now: NOW,
      includeNoProject: false,
    });
    expect(report.byProject).toEqual([
      { projectId: 'p1', name: 'Northwind Studio', clockSeconds: 8 * 3600, notedMinutes: 30 },
      { projectId: 'p2', name: 'Kestrel Gym', clockSeconds: 2 * 3600, notedMinutes: 45 },
    ]);
    expect(report.byPerson).toEqual([
      { userId: sam.userId, name: 'Sam', clockSeconds: 8 * 3600, notedMinutes: 30 },
      { userId: dana.userId, name: 'Dana', clockSeconds: 2 * 3600, notedMinutes: 45 },
    ]);
    expect(report.totals).toEqual({ clockSeconds: 10 * 3600, notedMinutes: 75 });
  });

  it('a shift on no project counts only when it may (all workspaces)', () => {
    const report = hoursReport({
      entries: [entry({ projectId: null })] as never,
      comments: [],
      projects: [{ projectId: 'p1', name: 'Northwind Studio' }],
      tasks: [],
      range: DEC,
      now: NOW,
      includeNoProject: true,
    });
    expect(report.byProject).toEqual([{ projectId: null, name: 'Not on a project', clockSeconds: 8 * 3600, notedMinutes: 0 }]);
    expect(report.byPerson[0]).toMatchObject({ name: 'Sam', clockSeconds: 8 * 3600 });
  });
});

describe('team in scope', () => {
  const members = [
    { userId: 'u-sam', displayName: 'Sam', email: 's@x.test', role: 'owner' },
    { userId: 'u-dana', displayName: 'Dana', email: 'd@x.test', role: 'member' },
    { userId: 'u-sam', displayName: 'Sam', email: 's@x.test', role: 'owner' },
    { userId: 'u-tom', displayName: 'Tom Okafor', email: 't@x.test', role: 'member' },
  ];
  it('is everybody once for all workspaces', () => {
    expect(teamInScope(members as never, { all: true, projects: [], tasks: [] }).map((m) => m.userId)).toEqual(['u-sam', 'u-dana', 'u-tom']);
  });
  it('is only the people on the workspace’s projects or tasks for one workspace', () => {
    const scoped = teamInScope(members as never, {
      all: false,
      projects: [{ projectId: 'p1', ownerId: 'u-sam', members: [] }],
      tasks: [{ projectId: 'p1', assignees: [{ userId: 'u-dana' }] }],
    } as never);
    expect(scoped.map((m) => m.userId)).toEqual(['u-sam', 'u-dana']);
  });
});

describe('contracts', () => {
  const c = (over: T) => ({ contractId: String(Math.random()), client: 'Harbour Dental', title: 'Care plan', status: 'accepted', currency: 'GBP', value: 100, ...over });
  const list = [
    c({ value: 500 }),
    c({ client: 'Kestrel Gym', currency: 'USD', value: 900 }),
    c({ client: 'Northwind Studio', currency: 'GBP', value: 300, endDate: new Date(2026, 11, 1) }), // ended: not active
    c({ status: 'rejected', value: 50 }),
    c({ status: 'draft', currency: 'CHF', value: 200 }),
  ];

  it('counts rejected, and active means accepted and not past its end', () => {
    const m = contractMetrics(list as never, { currency: 'ALL', now: NOW, companyCurrency: 'GBP' });
    expect(m.byStatus).toEqual({ draft: 1, pending: 0, accepted: 3, rejected: 1, expired: 0 });
    expect(m.active).toBe(2);
  });

  it('ranks top clients inside each currency, never across them', () => {
    const m = contractMetrics(list as never, { currency: 'ALL', now: NOW, companyCurrency: 'GBP' });
    expect(m.topClients.map((g) => g.currency)).toEqual(['GBP', 'CHF', 'USD']);
    expect(m.topClients[0].clients.map((x) => x.name)).toEqual(['Harbour Dental', 'Northwind Studio']);
    // A rejected contract is no money: £500, not £550.
    expect(m.topClients[0].clients[0].valueText).toBe('£500');
    expect(m.totalValueText).toMatch(/^£800 \+ CHF\s200 \+ \$900$/);
  });

  it('writes every currency with its own sign (not "$")', () => {
    const m = contractMetrics(list as never, { currency: 'ALL', now: NOW, companyCurrency: 'GBP' });
    const chf = m.byCurrency.find((x) => x.currency === 'CHF')!;
    expect(chf.valueText).not.toContain('$');
    expect(chf.valueText).toContain('200');
  });
});

describe('CSV', () => {
  it('quotes commas, quotes and new lines, and stops formulas', () => {
    const text = toCsv([
      ['Name', 'Hours'],
      ['Rossi, Elena', 2.5],
      ['Say "hi"', 0],
      ['Line\nbreak', 1],
      ['=SUM(A1)', '+1', '-2', '@cmd', 3],
    ]);
    const lines = text.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toBe('Name,Hours');
    expect(lines[1]).toBe('"Rossi, Elena",2.5');
    expect(lines[2]).toBe('"Say ""hi""",0');
    expect(lines[3]).toBe('"Line\nbreak",1');
    expect(lines[4]).toBe("'=SUM(A1),'+1,'-2,'@cmd,3");
  });
});
