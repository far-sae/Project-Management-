// Project analytics (/dashboard/projects): what the page shows for the
// selected workspace, with the hooks it reads mocked.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => {
  const s = {
    tasks: [] as Record<string, unknown>[],
    projects: [] as Record<string, unknown>[],
    loading: false,
    projectsLoading: false,
    error: null as string | null,
    refresh: (() => undefined) as () => void,
    selectedId: 'ws-a',
    navigate: (() => undefined) as (to: string) => void,
    workspace: null as unknown,
  };
  // One object for the whole run: hooks that depend on it must not see a new one on each render.
  const filterProjects = <P extends { workspaceId?: string | null }>(list: P[]) =>
    s.selectedId === '__ALL_WORKSPACES__' ? list : list.filter((p) => p.workspaceId === s.selectedId);
  s.workspace = {
    get selectedId() { return s.selectedId; },
    get isAll() { return s.selectedId === '__ALL_WORKSPACES__'; },
    isUnassigned: false,
    filterProjects,
  };
  return s;
});

vi.mock('react-router-dom', async (orig) => ({
  ...(await orig<typeof import('react-router-dom')>()),
  useNavigate: () => state.navigate,
}));
vi.mock('@/hooks/useAllTasks', () => ({
  useAllTasks: () => ({ tasks: state.tasks, loading: state.loading, error: state.error, refresh: state.refresh }),
}));
vi.mock('@/hooks/useProjects', () => ({
  useProjects: () => ({ projects: state.projects, loading: state.projectsLoading }),
}));
vi.mock('@/hooks/useSelectedWorkspace', () => ({
  ALL_WORKSPACES_ID: '__ALL_WORKSPACES__',
  UNASSIGNED_WORKSPACE_ID: '__UNASSIGNED_PROJECTS__',
  useSelectedWorkspace: () => state.workspace,
}));
vi.mock('@/components/layout/AppHeader', () => ({ AppHeader: () => null }));
vi.mock('@/components/time/HeaderClock', () => ({ HeaderClock: () => null }));
// jsdom has no layout: give the charts a size so they draw.
vi.mock('recharts', async (orig) => {
  const real = await orig<typeof import('recharts')>();
  const React = await import('react');
  return {
    ...real,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) =>
      React.createElement('div', null, React.cloneElement(children, { width: 300, height: 120 } as never)),
  };
});

import { ProjectsDashboard } from '@/pages/dashboards/ProjectsDashboard';
import { KpiTile } from '@/components/dashboards/KpiTile';

const NOW = new Date(2026, 11, 10, 15, 0);
const day = (d: number, m = 11) => new Date(2026, m, d, 9);

const STANDARD = [
  { id: 'todo', title: 'To do', color: '', order: 0 },
  { id: 'inprogress', title: 'In progress', color: '', order: 1 },
  { id: 'done', title: 'Done', color: '', order: 2 },
];
const CUSTOM = [
  { id: 'backlog', title: 'Backlog', color: '', order: 0 },
  { id: 'c_fin', title: 'Completed', color: '', order: 1 },
];

let seq = 0;
const task = (over: Record<string, unknown>) => ({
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

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/dashboard/projects']}>
      <ProjectsDashboard />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  seq = 0;
  state.selectedId = 'ws-a';
  state.loading = false;
  state.projectsLoading = false;
  state.error = null;
  state.refresh = vi.fn();
  state.navigate = vi.fn();
  state.projects = [
    { projectId: 'p1', name: 'Northwind Studio', workspaceId: 'ws-a', columns: STANDARD, startDate: day(1), endDate: day(21) },
    { projectId: 'p2', name: 'Kestrel Gym', workspaceId: 'ws-a', columns: CUSTOM },
    { projectId: 'p3', name: 'Hidden Harbour', workspaceId: 'ws-b', columns: STANDARD },
  ];
  state.tasks = [
    task({ title: 'Write homepage copy', status: 'todo', dueDate: day(5), priority: 'high', assignees: [{ userId: 'u-sam', displayName: 'Sam' }, { userId: 'u-dana', displayName: 'Dana' }] }),
    task({ title: 'Pick photos', status: 'inprogress', assignees: [{ userId: 'u-x', displayName: '' }] }),
    task({ title: 'Old brief', status: 'todo', updatedAt: day(1, 9) }),
    task({ projectId: 'p2', title: 'Class timetable', status: 'c_fin', createdAt: day(1), completedAt: day(8), assignees: [{ userId: 'u-sam', displayName: 'Sam' }] }),
    task({ projectId: 'p2', title: 'Member survey', status: 'backlog' }),
    task({ projectId: 'p3', title: 'Secret harbour plan', status: 'todo', updatedAt: day(1, 8), dueDate: day(1) }),
  ];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Project analytics page', () => {
  it('shows column titles, never raw status ids, and groups Done columns as "Done"', () => {
    renderPage();
    const donut = screen.getByTestId('status-legend');
    expect(within(donut).getByText('To do')).toBeTruthy();
    expect(within(donut).getByText('Backlog')).toBeTruthy();
    expect(within(donut).getByText('Done')).toBeTruthy();
    expect(screen.queryByText('c_fin')).toBeNull();
    expect(screen.queryByText('inprogress')).toBeNull();
  });

  it('shows nothing of another workspace', () => {
    renderPage();
    expect(screen.queryByText('Hidden Harbour')).toBeNull();
    expect(screen.queryByText('Secret harbour plan')).toBeNull();
    expect(screen.getByText(/5 tasks across 2 projects/)).toBeTruthy();
  });

  it('says which tiles follow the range', () => {
    renderPage();
    expect(within(screen.getByTestId('kpi-completed')).getByText('Completed')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-completed')).getByText('last 30 days')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-cycle')).getByText('Median time to finish')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-cycle')).getByText('last 30 days')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-active')).getByText('right now')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-overdue')).getByText('right now')).toBeTruthy();
  });

  it('counts the custom Done column as done and shows the median with hours in it', () => {
    renderPage();
    const completed = screen.getByTestId('kpi-completed');
    expect(within(completed).getByText('1')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-cycle')).getByText('7.0 days')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-overdue')).getByText('1')).toBeTruthy();
  });

  it('shows "—" for time to finish when nothing was finished', () => {
    state.tasks = state.tasks.filter((t) => t.status !== 'c_fin');
    renderPage();
    expect(within(screen.getByTestId('kpi-cycle')).getByText('—')).toBeTruthy();
  });

  it('lists at-risk projects with a short reason', () => {
    renderPage();
    const risk = screen.getByTestId('at-risk');
    expect(within(risk).getByText('Northwind Studio')).toBeTruthy();
    expect(within(risk).getByText(/1 task overdue/)).toBeTruthy();
  });

  it('shows workload per person with "No name", an Unassigned row and totals that count a task once', () => {
    renderPage();
    const table = screen.getByTestId('workload');
    expect(within(table).getByText('Sam')).toBeTruthy();
    expect(within(table).getByText('Dana')).toBeTruthy();
    expect(within(table).getByText('No name')).toBeTruthy();
    expect(within(table).getByText('Unassigned')).toBeTruthy();
    const total = within(table).getByText('All open tasks').closest('tr')!;
    expect(within(total).getAllByRole('cell').map((c) => c.textContent)).toEqual(['All open tasks', '4', '1', '1']);
  });

  it('lists stalled tasks with their project and a "Show more" past the first few', () => {
    state.tasks = [
      ...state.tasks,
      ...Array.from({ length: 9 }, (_, i) => task({ title: `Quiet task ${i + 1}`, updatedAt: day(1 + i, 10) })),
    ];
    renderPage();
    const stalled = screen.getByTestId('stalled');
    expect(within(stalled).getAllByRole('listitem')).toHaveLength(8);
    expect(within(stalled).getAllByText('Northwind Studio').length).toBeGreaterThan(0);
    fireEvent.click(within(stalled).getByRole('button', { name: /show more/i }));
    expect(within(stalled).getAllByRole('listitem')).toHaveLength(10);
  });

  it('shows a plain message, not zeros, when the tasks could not be read', () => {
    state.tasks = [];
    state.error = 'Tasks could not be loaded. Please try again.';
    renderPage();
    expect(screen.getByRole('alert').textContent).toContain('Tasks could not be loaded');
    expect(screen.queryByTestId('kpi-completed')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(state.refresh).toHaveBeenCalled();
  });

  it('keeps the numbers on screen while a later read is under way', () => {
    state.loading = true;
    renderPage();
    expect(screen.queryByText(/Loading/)).toBeNull();
    expect(screen.getByTestId('kpi-completed')).toBeTruthy();
  });

  it('shows the loading state only while there is nothing yet', () => {
    state.loading = true;
    state.tasks = [];
    renderPage();
    expect(screen.getByText(/Loading/)).toBeTruthy();
  });
});

describe('KpiTile', () => {
  it('gives each small line its own colour fill', () => {
    const { container } = render(
      <div>
        <KpiTile label="A" value={1} sparkline={[{ value: 1 }, { value: 2 }]} />
        <KpiTile label="B" value={2} sparkline={[{ value: 2 }, { value: 1 }]} />
      </div>,
    );
    const ids = Array.from(container.querySelectorAll('linearGradient')).map((g) => g.getAttribute('id'));
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    const fills = Array.from(container.querySelectorAll('path[fill^="url(#"]')).map((p) => p.getAttribute('fill'));
    expect(fills.length).toBeGreaterThan(0);
    for (const f of fills) expect(ids.map((id) => `url(#${id})`)).toContain(f);
  });
});
