// The Reports page: it follows the selected workspace, says plainly when a
// read fails (never a row of zeros), shows column titles (not raw ids), has
// only real workspaces, one team list, hours from the clock and from task
// notes, CSV downloads, and the contracts part only for people who may see
// contracts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const s = vi.hoisted(() => {
  const NOW = new Date(2026, 11, 10, 12, 0);
  const cols = [
    { id: 'backlog', title: 'Backlog', order: 0, color: '#999' },
    { id: 'custom_1712', title: 'Completed', order: 1, color: '#0a0' },
  ];
  const projects = [
    { projectId: 'p1', name: 'Northwind Studio', workspaceId: 'w1', ownerId: 'u-sam', members: [{ userId: 'u-sam' }], columns: cols },
    { projectId: 'p2', name: 'Kestrel Gym', workspaceId: 'w2', ownerId: 'u-tom', members: [{ userId: 'u-tom' }], columns: [] },
    { projectId: 'p3', name: 'Loose project', workspaceId: undefined, ownerId: 'u-sam', members: [], columns: [] },
  ];
  const tasks = [
    { taskId: 't1', projectId: 'p1', title: 'Design the logo', status: 'custom_1712', priority: 'high', dueDate: null, assignees: [{ userId: 'u-sam', displayName: 'Sam' }], createdAt: new Date(2026, 11, 2), updatedAt: new Date(2026, 11, 3), completedAt: new Date(2026, 11, 3) },
    { taskId: 't2', projectId: 'p1', title: 'Write the brief', status: 'backlog', priority: 'medium', dueDate: new Date(2026, 11, 1), assignees: [], createdAt: new Date(2026, 11, 2), updatedAt: new Date(2026, 11, 2), completedAt: null },
    { taskId: 't3', projectId: 'p2', title: 'Gym timetable', status: 'todo', priority: 'low', dueDate: null, assignees: [{ userId: 'u-tom', displayName: 'Tom Okafor' }], createdAt: new Date(2026, 11, 2), updatedAt: new Date(2026, 11, 2), completedAt: null },
  ];
  const members = [
    { userId: 'u-sam', displayName: 'Sam', email: 'sam@example.test', role: 'owner' },
    { userId: 'u-dana', displayName: 'Dana', email: 'dana@example.test', role: 'member' },
    { userId: 'u-sam', displayName: 'Sam', email: 'sam@example.test', role: 'owner' },
    { userId: 'u-tom', displayName: 'Tom Okafor', email: 'tom@example.test', role: 'member' },
  ];
  const workspaces = [
    { workspaceId: 'w1', name: 'Northwind', organizationId: 'org-1' },
    { workspaceId: 'w2', name: 'Kestrel', organizationId: 'org-1' },
  ];
  const select = vi.fn();
  const navigate = vi.fn();
  const access = { contracts: true } as Record<string, boolean>;
  const scopeAll = {
    workspaces, selectedId: '__all__', selected: null, select, isAll: true,
    filterProjects: (l: unknown[]) => l,
    filterTasks: (l: unknown[]) => l,
  };
  const scopeW1 = {
    workspaces, selectedId: 'w1', selected: workspaces[0], select, isAll: false,
    filterProjects: (l: Array<{ workspaceId?: string }>) => l.filter((p) => p.workspaceId === 'w1'),
    filterTasks: (l: Array<{ projectId: string }>) => l.filter((t) => t.projectId === 'p1'),
  };
  const org = {
    organization: { organizationId: 'org-1', ownerId: 'u-sam', members },
    refreshOrganization: vi.fn(),
    isAdmin: true,
    isOwner: true,
    canAccessPage: (page: string) => (page === 'contracts' ? access.contracts : true),
    partOpen: () => true,
  };
  const user = { userId: 'u-sam', displayName: 'Sam', organizationId: 'org-1' };
  const sub = { hasFeature: () => true };
  const tasksState = { tasks, loading: false, error: null as string | null };
  return {
    NOW, projects, tasks, members, workspaces, select, navigate, access, scopeAll, scopeW1, org, user, sub, tasksState,
    scope: scopeAll as Record<string, unknown>,
    allTasks: { ...tasksState } as Record<string, unknown>,
    getContracts: vi.fn(),
    getEntries: vi.fn(),
    getComments: vi.fn(),
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
  };
});

vi.mock('react-router-dom', async (orig) => ({
  ...(await orig<typeof import('react-router-dom')>()),
  useNavigate: () => s.navigate,
}));
vi.mock('sonner', () => ({ toast: s.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: s.user }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => s.org }));
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => s.sub }));
vi.mock('@/hooks/useOrgCurrency', () => ({ useOrgCurrency: () => 'GBP' }));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: s.projects }) }));
vi.mock('@/hooks/useAllTasks', () => ({ useAllTasks: () => s.allTasks }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => s.scope }));
vi.mock('@/hooks/useWorkspaces', () => ({ useWorkspaces: () => ({ workspaces: s.workspaces, DEFAULT_WORKSPACE_ID: 'w1' }) }));
vi.mock('@/components/layout/AppHeader', () => ({ AppHeader: () => null }));
vi.mock('@/components/common/SetupHint', () => ({ SetupHint: () => null }));
vi.mock('@/services/supabase/contracts', () => ({ getOrganizationContracts: s.getContracts }));
vi.mock('@/services/supabase/timeEntries', () => ({ getOrganizationTimeEntries: s.getEntries }));
vi.mock('@/services/supabase/database', () => ({ getUserComments: s.getComments }));
vi.mock('@/services/supabase/organizations', () => ({ removeOrganizationMember: vi.fn() }));
vi.mock('@/services/ai', () => ({
  generateReportInsights: vi.fn(),
  answerReportQuestion: vi.fn(),
  isAIEnabled: () => false,
}));

import { Reports } from '@/pages/Reports';

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/reports']}>
      <Reports />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(s.NOW);
  s.scope = s.scopeAll;
  s.allTasks = { ...s.tasksState };
  s.access.contracts = true;
  s.select.mockReset();
  s.navigate.mockReset();
  s.toast.success.mockReset();
  s.getContracts.mockReset().mockResolvedValue([
    { contractId: 'k1', client: 'Harbour Dental', title: 'Care plan', status: 'accepted', currency: 'CHF', value: 1200, organizationId: 'org-1' },
  ]);
  s.getEntries.mockReset().mockResolvedValue([
    { entryId: 'e1', userId: 'u-sam', userName: 'Sam', projectId: 'p1', clockedInAt: new Date(2026, 11, 3, 9), clockedOutAt: new Date(2026, 11, 3, 17) },
    { entryId: 'e2', userId: 'u-tom', userName: 'Tom Okafor', projectId: 'p2', clockedInAt: new Date(2026, 11, 3, 9), clockedOutAt: new Date(2026, 11, 3, 11) },
  ]);
  s.getComments.mockReset().mockResolvedValue([
    { userId: 'u-sam', displayName: 'Sam', projectId: 'p1', taskId: 't1', timeSpentMinutes: 90, createdAt: new Date(2026, 11, 3) },
  ]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Reports', () => {
  it('says plainly when tasks could not be read, instead of zeros', () => {
    s.allTasks = { tasks: [], loading: false, error: 'Tasks could not be loaded. Please try again.' };
    renderPage();
    expect(screen.getByText('Tasks could not be loaded. Please try again.')).toBeTruthy();
    expect(screen.queryByText('Tasks added')).toBeNull();
  });

  it('keeps the figures on screen while the tasks are read again', () => {
    s.allTasks = { ...s.tasksState, loading: true };
    renderPage();
    expect(screen.getByText('Tasks added')).toBeTruthy();
  });

  it('shows column titles, never raw status ids', () => {
    renderPage();
    const recent = screen.getByTestId('recent-tasks');
    expect(within(recent).getByText(/Completed/)).toBeTruthy();
    expect(within(recent).queryByText(/custom_1712/)).toBeNull();
  });

  it('has only real workspaces, and a card selects its workspace before opening it', () => {
    renderPage();
    expect(screen.queryByText('Unassigned projects')).toBeNull();
    expect(screen.queryByText('Default')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Open Kestrel/ }));
    expect(s.select).toHaveBeenCalledWith('w2');
    expect(s.navigate).toHaveBeenCalledWith('/dashboard');
  });

  it('lists the team once', () => {
    renderPage();
    const team = screen.getByTestId('team-list');
    expect(within(team).getAllByText('Sam')).toHaveLength(1);
    expect(screen.queryAllByTestId('team-list')).toHaveLength(1);
  });

  it('follows the selected workspace: nothing of another workspace shows', async () => {
    s.scope = s.scopeW1;
    renderPage();
    expect(screen.queryByText('Gym timetable')).toBeNull();
    expect(screen.queryByText('Kestrel Gym')).toBeNull();
    const team = screen.getByTestId('team-list');
    expect(within(team).queryByText('Tom Okafor')).toBeNull();
    expect(within(team).queryByText('Dana')).toBeNull();
    const hours = screen.getByTestId('hours-by-person');
    await waitFor(() => expect(within(hours).getByText('Sam')).toBeTruthy());
    expect(within(hours).queryByText('Tom Okafor')).toBeNull();
  });

  it('shows clock hours and time noted on tasks apart', async () => {
    renderPage();
    const hours = screen.getByTestId('hours-by-project');
    await waitFor(() => expect(within(hours).getByText('Northwind Studio')).toBeTruthy());
    expect(within(hours).getByText('8h 00m')).toBeTruthy();
    expect(within(hours).getByText('1h 30m')).toBeTruthy();
    expect(s.getEntries).toHaveBeenCalledWith('org-1', { throwOnError: true });
  });

  it('says plainly when hours could not be read', async () => {
    s.getEntries.mockRejectedValue(new Error('permission denied for table time_entries'));
    renderPage();
    await waitFor(() => expect(screen.getByText('Hours could not be loaded')).toBeTruthy());
    expect(screen.queryByText(/permission denied/)).toBeNull();
  });

  it('has an Unassigned row in the workload', () => {
    renderPage();
    const work = screen.getByTestId('workload');
    expect(within(work).getByText('Unassigned')).toBeTruthy();
  });

  it('downloads CSV', async () => {
    const create = vi.fn(() => 'blob:x');
    const revoke = vi.fn();
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke });
    renderPage();
    await waitFor(() => expect(within(screen.getByTestId('hours-by-project')).getByText('Northwind Studio')).toBeTruthy());
    const buttons = screen.getAllByRole('button', { name: /Download CSV/ });
    expect(buttons.length).toBeGreaterThanOrEqual(3);
    buttons.forEach((b) => fireEvent.click(b));
    expect(create).toHaveBeenCalledTimes(buttons.length);
  });

  it('shows contracts only to people who may see contracts, without a toast on every visit', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Business Reports' }));
    await waitFor(() => expect(screen.getAllByText('Harbour Dental').length).toBeGreaterThan(0));
    expect(s.getContracts).toHaveBeenCalledWith('org-1');
    expect(s.toast.success).not.toHaveBeenCalled();
    expect(screen.queryByText(/\$1,200/)).toBeNull();
    cleanup();

    s.access.contracts = false;
    renderPage();
    expect(screen.queryByRole('button', { name: 'Business Reports' })).toBeNull();
  });

  it('says plainly when contracts could not be read', async () => {
    s.getContracts.mockRejectedValue(new Error('permission denied for table contracts'));
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Business Reports' }));
    await waitFor(() => expect(screen.getByText(/could not be loaded/i)).toBeTruthy());
    expect(screen.queryByText(/permission denied for table/)).toBeNull();
    expect(screen.queryByText('No contracts yet')).toBeNull();
  });
});
