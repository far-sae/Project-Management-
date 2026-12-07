// The "Ask AI" window on the project pages: the plan is shown first and
// nothing changes until "Yes, do it"; only the ticked changes are made.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import type { ProjectAiPlan } from '../../../api/_automation/shared/projectAi';

const h = vi.hoisted(() => ({
  closed: new Set<string>(),
  closedPages: new Set<string>(),
  viewer: false,
  plan: vi.fn(),
  createTask: vi.fn(async () => ({ taskId: 'new' })),
  updateTask: vi.fn(async () => undefined),
  addCommentWithGlobalSync: vi.fn(async () => ({})),
  createNotificationsForTaskUpdate: vi.fn(async () => undefined),
}));

vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    partOpen: (key: string) => !h.closed.has(key),
    canAccessPage: (page: string) => !h.closedPages.has(page),
    isViewer: h.viewer,
  }),
}));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'u-sam', displayName: 'Sam', photoURL: '' } }),
}));
vi.mock('@/services/projectAi', () => ({ planProjectChanges: h.plan }));
vi.mock('@/services/supabase/database', () => ({
  createTask: h.createTask,
  updateTask: h.updateTask,
  addCommentWithGlobalSync: h.addCommentWithGlobalSync,
  createNotificationsForTaskUpdate: h.createNotificationsForTaskUpdate,
}));
vi.mock('@/services/supabase/taskMove', () => ({ TASKS_CHANGED_EVENT: 'tasks-changed' }));

import { AskAiButton } from '@/components/projectAi/AskAiButton';
import { setCanTopUp } from '@/lib/outOfCredits';
import { AutomationError } from '@/services/automation/client';

const DANA = { userId: 'u-dana', name: 'Dana', email: 'dana@studio.example', photoURL: '' };

const PLAN: ProjectAiPlan = {
  organizationId: 'org-1',
  summary: 'Two launch tasks for Dana and the logo done.',
  question: null,
  notes: ['Elena Rossi is not on the project Website launch, so “Brief” was not given to them.'],
  actions: [
    { id: 'a1', kind: 'create_task', projectId: 'p-web', projectName: 'Website launch', title: 'Set up the domain', description: '', status: 'todo', statusLabel: 'To-do', dueDate: '2026-12-11', assignee: DANA, priority: 'medium' },
    { id: 'a2', kind: 'create_task', projectId: 'p-web', projectName: 'Website launch', title: 'Write the launch email', description: '', status: 'todo', statusLabel: 'To-do', dueDate: '2026-12-11', assignee: DANA, priority: 'high' },
    {
      id: 'a3', kind: 'update_task', projectId: 'p-web', projectName: 'Website launch', taskId: 't-logo', taskTitle: 'Logo',
      changes: { status: 'done', statusLabel: 'Done' },
      before: { title: 'Logo', status: 'inprogress', statusLabel: 'On-Progress', dueDate: null, assignees: [], priority: 'medium' },
    },
  ],
};

const show = () => render(<AskAiButton projectIds={['p-web']} page="project_management" />);

async function planIt(text = 'create tasks for the launch, due next Friday, give them to Dana') {
  fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
  fireEvent.change(screen.getByLabelText('What should be done?'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Plan it' }));
  await screen.findByText('Two launch tasks for Dana and the logo done.');
}

beforeEach(() => {
  h.plan.mockReset();
  h.plan.mockResolvedValue(PLAN);
});
afterEach(() => {
  cleanup();
  h.closed = new Set();
  h.closedPages = new Set();
  h.viewer = false;
  setCanTopUp(false);
  vi.clearAllMocks();
});

describe('the Ask AI button', () => {
  it('is there for a person who may change tasks', () => {
    show();
    expect(screen.getByRole('button', { name: 'Ask AI' })).toBeTruthy();
  });

  it('is gone when the owner switched the AI assistant off for the person', () => {
    h.closed = new Set(['project_ai']);
    show();
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
  });

  it('is gone when Project Management is closed for the person, and for a viewer', () => {
    h.closedPages = new Set(['project_management']);
    show();
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
    cleanup();
    h.closedPages = new Set();
    h.viewer = true;
    show();
    expect(screen.queryByRole('button', { name: 'Ask AI' })).toBeNull();
  });
});

describe('the Ask AI window', () => {
  it('shows the plan as a list of changes, and changes nothing before "Yes, do it"', async () => {
    show();
    await planIt();
    expect(h.plan).toHaveBeenCalledWith('create tasks for the launch, due next Friday, give them to Dana', ['p-web']);
    const list = screen.getByRole('list', { name: 'The changes' });
    const boxes = within(list).getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    expect(boxes.every((b) => (b as HTMLInputElement).checked)).toBe(true);
    expect(within(list).getByText('New task: “Set up the domain”')).toBeTruthy();
    expect(within(list).getAllByText(/Fri 11 Dec/).length).toBeGreaterThan(0);
    expect(within(list).getAllByText(/Dana/).length).toBeGreaterThan(0);
    expect(within(list).getByText('Change “Logo”')).toBeTruthy();
    expect(within(list).getByText(/On-Progress → Done/)).toBeTruthy();
    expect(screen.getByText(/Elena Rossi is not on the project/)).toBeTruthy();
    expect(h.createTask).not.toHaveBeenCalled();
    expect(h.updateTask).not.toHaveBeenCalled();
    expect(h.addCommentWithGlobalSync).not.toHaveBeenCalled();
  });

  it('makes only the ticked changes, then says what was done', async () => {
    show();
    await planIt();
    const list = screen.getByRole('list', { name: 'The changes' });
    fireEvent.click(within(list).getAllByRole('checkbox')[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, do it' }));
    await screen.findByText('1 task made, 1 task changed.');
    expect(h.createTask).toHaveBeenCalledTimes(1);
    expect(h.createTask).toHaveBeenCalledWith('u-sam', expect.objectContaining({ title: 'Set up the domain' }), 'org-1');
    expect(h.updateTask).toHaveBeenCalledWith('t-logo', { status: 'done' }, 'org-1');
  });

  it('"Yes, do it" waits until at least one change is ticked', async () => {
    show();
    await planIt();
    const list = screen.getByRole('list', { name: 'The changes' });
    for (const box of within(list).getAllByRole('checkbox')) fireEvent.click(box);
    expect((screen.getByRole('button', { name: 'Yes, do it' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('Cancel goes back to the words, and nothing is changed', async () => {
    show();
    await planIt();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect((screen.getByLabelText('What should be done?') as HTMLTextAreaElement).value).toMatch(/give them to Dana/);
    expect(screen.queryByRole('list', { name: 'The changes' })).toBeNull();
    expect(h.createTask).not.toHaveBeenCalled();
    expect(h.updateTask).not.toHaveBeenCalled();
  });

  it('shows the question when the AI could not tell what to do', async () => {
    h.plan.mockResolvedValue({ ...PLAN, question: 'Which project: Website launch or Hiring?', actions: [], notes: [] });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
    fireEvent.change(screen.getByLabelText('What should be done?'), { target: { value: 'add a task' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plan it' }));
    expect(await screen.findByText('Which project: Website launch or Hiring?')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Yes, do it' })).toBeNull();
  });

  it('says when the team is out of credits, with a way to top up for the owner', async () => {
    setCanTopUp(true);
    h.plan.mockRejectedValue(new AutomationError(OUT_OF_CREDITS_MESSAGE, 402));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
    fireEvent.change(screen.getByLabelText('What should be done?'), { target: { value: 'mark the design tasks done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Plan it' }));
    expect(await screen.findByText(OUT_OF_CREDITS_MESSAGE)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Top up' })).toBeTruthy();
  });

  it('stops and says what was done when a change fails', async () => {
    h.createTask.mockResolvedValueOnce({ taskId: 'one' }).mockRejectedValueOnce(new Error('Task limit reached for your plan.'));
    show();
    await planIt();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, do it' }));
    await waitFor(() => expect(screen.getByText(/Stopped at “Write the launch email”/)).toBeTruthy());
    expect(screen.getByText(/Done before that: 1 task made\./)).toBeTruthy();
    expect(h.updateTask).not.toHaveBeenCalled();
  });
});
