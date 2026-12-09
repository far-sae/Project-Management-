// An Org admin runs every project from the home page: edit, move to another
// workspace and delete a project somebody else made, and set or reset its PIN.
// A project admin can put a PIN on their project, and nothing more.
// "Delete with everything in it" of a workspace stays the owner's. The owner
// can close Delete for one person.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({
  isOwner: false,
  isAdmin: true,
  closed: new Set<string>(),
  editProject: vi.fn(),
  navigate: vi.fn(),
  /** The people on the one project, and whether it has a PIN. */
  members: [] as Array<{ userId: string; role: string }>,
  hasLockPin: false,
}));

vi.mock('react-router-dom', async (orig) => ({
  ...(await orig<typeof import('react-router-dom')>()),
  useNavigate: () => state.navigate,
}));
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), loading: vi.fn(), dismiss: vi.fn() },
}));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'priya', displayName: 'Priya Nair', organizationId: 'org-1' } }),
}));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    organization: { organizationId: 'org-1', ownerId: 'olivia', members: [] },
    isAdmin: state.isAdmin,
    isOwner: state.isOwner,
    partOpen: (key: string) => !state.closed.has(key),
  }),
}));
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ refreshSubscription: vi.fn() }) }));
vi.mock('@/hooks/useProjects', () => ({
  useProjects: () => ({
    projects: [{
      projectId: 'p2', name: 'Client onboarding', description: '', coverColor: '#2563eb', ownerId: 'tom',
      workspaceId: 'ws-a', stats: { totalTasks: 0, completedTasks: 0 },
      members: state.members, hasLockPin: state.hasLockPin, isLocked: state.hasLockPin, lockPinVersion: 0,
    }],
    loading: false,
    addProject: vi.fn(),
    editProject: state.editProject,
    removeProject: vi.fn(),
    error: null,
    limitModal: { open: false, message: '' },
    closeLimitModal: vi.fn(),
  }),
}));
vi.mock('@/hooks/useAllTasks', () => ({
  useAllTasks: () => ({ todayTasks: [], upcomingTasks: [], tasksAssignedToMe: [], overdueTasks: [], tasks: [], loading: false }),
}));
vi.mock('@/hooks/useActivity', () => ({ useActivity: () => ({ events: [], loading: false }) }));
vi.mock('@/hooks/useWorkspaces', () => ({
  useWorkspaces: () => ({
    workspaces: [
      { workspaceId: 'ws-a', name: 'Marketing', isDefault: false, organizationId: 'org-1' },
      { workspaceId: 'ws-b', name: 'Studio', isDefault: false, organizationId: 'org-1' },
    ],
    loading: false,
    addWorkspace: vi.fn(),
    editWorkspace: vi.fn(),
    removeWorkspace: vi.fn(),
    refresh: vi.fn(),
  }),
}));
vi.mock('@/hooks/useSelectedWorkspace', () => ({
  ALL_WORKSPACES_ID: '__ALL_WORKSPACES__',
  UNASSIGNED_WORKSPACE_ID: '__UNASSIGNED_PROJECTS__',
  useSelectedWorkspace: () => ({ selectedId: '__ALL_WORKSPACES__', select: vi.fn() }),
}));
vi.mock('@/components/subscription/TrialBanner', () => ({ TrialBanner: () => null }));
vi.mock('@/components/ui/LimitReachedModal', () => ({ default: () => null }));
vi.mock('@/services/supabase/templates', () => ({ fetchProjectTemplates: vi.fn().mockResolvedValue([]) }));
vi.mock('@/services/supabase/database', () => ({ createTask: vi.fn(), verifyProjectLockPin: vi.fn() }));
vi.mock('@/services/supabase/projectMove', () => ({ moveProjectToWorkspace: vi.fn() }));

import { Dashboard } from '@/pages/kanban/Dashboard';

// The switch of the lock measures itself; the test page has nothing to measure with.
class NoResize { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= NoResize;

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <Dashboard />
    </MemoryRouter>,
  );

/** Opens the menu of the first project card (Radix opens on Enter). */
const openProjectMenu = () => {
  fireEvent.keyDown(screen.getAllByRole('button', { name: 'Project options' })[0], { key: 'Enter' });
  return screen.getByRole('menu');
};
const items = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((i) => i.textContent?.trim());

beforeEach(() => {
  window.localStorage.setItem('onboarding_v1', JSON.stringify({ dismissed: true }));
  state.isOwner = false;
  state.isAdmin = true;
  state.closed = new Set();
  state.members = [];
  state.hasLockPin = false;
  state.editProject.mockReset().mockResolvedValue(true);
});
afterEach(cleanup);

describe('an Org admin on a project somebody else made', () => {
  it('sees Edit, Move to workspace and Delete', () => {
    renderPage();
    expect(items(openProjectMenu())).toEqual(['Open', 'Edit', 'Move to workspace', 'Delete']);
  });

  it('does not see Delete when the owner closed Delete for them', () => {
    state.closed = new Set(['action_delete']);
    renderPage();
    expect(items(openProjectMenu())).toEqual(['Open', 'Edit', 'Move to workspace']);
  });

  it('edits the name and puts a PIN on it', async () => {
    renderPage();
    fireEvent.click(within(openProjectMenu()).getByRole('menuitem', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Edit Project' })).toBeTruthy();
    fireEvent.change(within(dialog).getByDisplayValue('Client onboarding'), { target: { value: 'Client onboarding 2' } });
    fireEvent.click(within(dialog).getByRole('switch'));
    fireEvent.change(within(dialog).getByLabelText(/^PIN/), { target: { value: '4821' } });
    fireEvent.change(within(dialog).getByLabelText('Confirm PIN'), { target: { value: '4821' } });
    fireEvent.submit(within(dialog).getByDisplayValue('Client onboarding 2').closest('form') as HTMLFormElement);
    await vi.waitFor(() => expect(state.editProject).toHaveBeenCalledTimes(1));
    const [id, input] = state.editProject.mock.calls[0];
    expect(id).toBe('p2');
    expect(input.name).toBe('Client onboarding 2');
    expect(input.isLocked).toBe(true);
    expect(typeof input.lockPinHash).toBe('string');
    expect(input.lockPinHash).not.toContain('4821');
  });

  it('resets a PIN somebody else set, without knowing the old one', async () => {
    state.hasLockPin = true;
    renderPage();
    fireEvent.click(within(openProjectMenu()).getByRole('menuitem', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/^PIN/), { target: { value: '7730' } });
    fireEvent.change(within(dialog).getByLabelText('Confirm PIN'), { target: { value: '7730' } });
    fireEvent.submit(within(dialog).getByDisplayValue('Client onboarding').closest('form') as HTMLFormElement);
    await vi.waitFor(() => expect(state.editProject).toHaveBeenCalledTimes(1));
    expect(typeof state.editProject.mock.calls[0][1].lockPinHash).toBe('string');
  });

  it('a plain member sees only Open on it', () => {
    state.isAdmin = false;
    renderPage();
    expect(items(openProjectMenu())).toEqual(['Open']);
    expect(screen.queryByRole('button', { name: /set lock and PIN/i })).toBeNull();
  });
});

describe('a project admin on their project', () => {
  beforeEach(() => {
    state.isAdmin = false;
    state.members = [{ userId: 'priya', role: 'admin' }];
  });

  it('puts a PIN on it, and changes nothing else', async () => {
    renderPage();
    expect(items(openProjectMenu())).toEqual(['Open']);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.click(screen.getAllByRole('button', { name: /set lock and PIN/i })[0]);
    const dialog = screen.getByRole('dialog');
    expect((within(dialog).getByDisplayValue('Client onboarding') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole('switch'));
    fireEvent.change(within(dialog).getByLabelText(/^PIN/), { target: { value: '4821' } });
    fireEvent.change(within(dialog).getByLabelText('Confirm PIN'), { target: { value: '4821' } });
    fireEvent.submit(within(dialog).getByDisplayValue('Client onboarding').closest('form') as HTMLFormElement);
    await vi.waitFor(() => expect(state.editProject).toHaveBeenCalledTimes(1));
    const input = state.editProject.mock.calls[0][1];
    expect(input.isLocked).toBe(true);
    expect(typeof input.lockPinHash).toBe('string');
    expect('name' in input).toBe(false);
    expect('description' in input).toBe(false);
  });

  it('cannot change or take off a PIN that is set', () => {
    state.hasLockPin = true;
    renderPage();
    expect(items(openProjectMenu())).toEqual(['Open']);
    expect(screen.queryByRole('button', { name: /set lock and PIN/i })).toBeNull();
  });
});

describe('All workspaces', () => {
  const openWorkspaceMenu = () => {
    fireEvent.click(screen.getByRole('button', { name: 'View All' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Workspace actions for Marketing' }), { key: 'Enter' });
    return screen.getByRole('menu');
  };

  it('lets an Org admin edit and move everything to another workspace, not delete it with everything in it', () => {
    renderPage();
    expect(items(openWorkspaceMenu())).toEqual(['Edit', 'Move everything to another workspace']);
  });

  it('keeps "Delete with everything in it" for the owner', () => {
    state.isOwner = true;
    renderPage();
    expect(items(openWorkspaceMenu())).toEqual(['Edit', 'Move everything to another workspace', 'Delete with everything in it']);
  });
});
