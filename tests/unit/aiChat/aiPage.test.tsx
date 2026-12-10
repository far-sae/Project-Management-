// The AI page: a chat. On Auto the right agent takes the message and says so;
// its card shows what it is doing; pressing it shows every step; the plan is
// shown and nothing changes until "Yes, do it".
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { AiTurnReply, AiTurnRequest } from '../../../api/_automation/shared/aiChat';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { ORG, SAM, WS } from './fixtures';

const h = vi.hoisted(() => ({
  closed: false,
  agents: ['projects', 'sales', 'email', 'hr', 'money', 'reports'] as string[],
  ask: vi.fn(),
  apply: vi.fn(),
  saved: [] as Array<{ role: string; content: string }>,
  release: null as null | (() => void),
  /** The workspace chosen in the switcher; null is "All workspaces". */
  only: 'ws-studio' as string | null,
}));

vi.mock('@/components/aiChat/useAiSetup', () => ({
  useAiSetup: () => ({
    ready: true,
    closed: h.closed,
    agents: h.agents,
    organizationId: 'org-north',
    workspaceId: h.only ?? 'ws-studio',
    onlyWorkspaceId: h.only,
    env: (focusProjectId: string | null) => ({
      organizationId: 'org-north', organizationName: 'Northwind Studio', workspaceId: 'ws-studio',
      me: { userId: 'u-sam', name: 'Sam', email: 'sam@northwind.example', photoURL: '' }, timeZone: 'Europe/London', now: new Date('2026-12-07T10:00:00Z'),
      rights: { viewer: false, canDelete: true, owner: true, seesTeamTime: true }, admin: true, focusProjectId,
      open: { projects: true, crm: true, email: true, invoices: true }, people: [], currency: 'GBP',
    }),
    actor: { userId: 'u-sam', displayName: 'Sam', email: 'sam@northwind.example', photoURL: '', organizationId: 'org-north', hr: true },
  }),
}));
vi.mock('@/components/layout/AppHeader', () => ({ AppHeader: ({ left, right }: { left: React.ReactNode; right?: React.ReactNode }) => <header>{left}{right}</header> }));
vi.mock('@/components/credits/PageCredits', () => ({ PageCredits: () => <span>Credits: 480 left</span> }));
const creditSpy = vi.hoisted(() => vi.fn());
vi.mock('@/services/creditsSignal', () => ({ creditsChanged: creditSpy, onCreditsChanged: () => () => {} }));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: [{ projectId: 'p-web', name: 'Website launch' }] }) }));
vi.mock('@/services/aiChat', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/services/aiChat')>();
  return {
    ...real,
    listChats: vi.fn(async () => [{ id: 'chat-old', title: 'Old plan', updatedAt: new Date('2026-12-01') }]),
    createChat: vi.fn(async (_org: string, title: string) => ({ id: 'chat-new', title, updatedAt: new Date() })),
    listMessages: vi.fn(async () => []),
    addMessage: vi.fn(async (_chat: string, role: string, content: string) => {
      h.saved.push({ role, content });
      return { id: `m-${h.saved.length}`, role, content, payload: {}, createdAt: new Date() };
    }),
    updateMessage: vi.fn(async () => undefined),
    renameChat: vi.fn(async () => undefined),
    deleteChat: vi.fn(async () => undefined),
    askAgent: (req: AiTurnRequest) => h.ask(req),
  };
});
vi.mock('@/lib/aiChat/read', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/aiChat/read')>();
  const none = async () => [];
  return {
    ...real,
    realReaders: async () => ({
      workspaces: async () => [{ workspaceId: 'ws-studio', name: 'Studio' }],
      projects: async () => [{ projectId: 'p-web', name: 'Website launch', workspaceId: 'ws-studio', ownerId: 'u-sam', members: [{ userId: 'u-sam', displayName: 'Sam', role: 'owner' }], columns: [], settings: { isArchived: false } }],
      tasks: none, plan: async () => null, leads: none, companies: none, stages: none, deals: none, followUps: none, templates: none, campaigns: none, leave: none, hours: none, invoices: none,
    }),
  };
});
vi.mock('@/lib/aiChat/apply', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/aiChat/apply')>();
  return { ...real, applyItems: (...args: unknown[]) => h.apply(...args) };
});

import { AiPage } from '@/pages/AiPage';

const PLAN: AiTurnReply = {
  reply: 'I will make two tasks in Website launch.',
  question: null,
  actions: [
    { type: 'create_task', project: 'P1', title: 'Set up the domain', description: null, status: null, due_date: '2026-12-11', assignee: null, priority: null },
    { type: 'create_task', project: 'P1', title: 'Write the launch email', description: null, status: null, due_date: null, assignee: null, priority: 'high' },
  ],
  dropped: 0,
};

const open = (path = '/ai') => render(<MemoryRouter initialEntries={[path]}><AiPage /></MemoryRouter>);
const say = (text: string) => {
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
};

beforeEach(() => {
  h.ask.mockReset();
  h.apply.mockReset();
  h.saved = [];
  h.ask.mockResolvedValue(PLAN);
});
afterEach(() => {
  cleanup();
  h.closed = false;
  h.agents = ['projects', 'sales', 'email', 'hr', 'money', 'reports'];
  h.only = 'ws-studio';
});

describe('the AI page', () => {
  it('shows the team credits, and reads them again after the agents answered', async () => {
    creditSpy.mockClear();
    open();
    expect(screen.getByText('Credits: 480 left')).toBeTruthy();
    say('Make two tasks for the website launch');
    expect(await screen.findByText('I will make two tasks in Website launch.')).toBeTruthy();
    await waitFor(() => expect(creditSpy).toHaveBeenCalled());
  });

  it('starts with the agents, Auto, and the person\'s past chats', async () => {
    open();
    expect(screen.getByRole('heading', { name: 'What can I do for you?' })).toBeTruthy();
    expect(within(screen.getByRole('list', { name: 'The agents' })).getAllByRole('listitem')).toHaveLength(6);
    expect(screen.getByRole('button', { name: /Agent: Auto/ })).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Old plan' })).toBeTruthy();
  });

  it('the message box is in the middle of a new chat with the agent choice inside it, and at the bottom once the chat has begun', async () => {
    open();
    const box = screen.getByLabelText('Message');
    const form = box.closest('form') as HTMLElement;
    expect(within(form).getByRole('button', { name: /Agent: Auto/ })).toBeTruthy();
    expect(within(form).getByRole('button', { name: 'Send' })).toBeTruthy();
    expect(form.closest('[data-place]')?.getAttribute('data-place')).toBe('start');
    say('Make two tasks for the website launch');
    expect(await screen.findByText('I will make two tasks in Website launch.')).toBeTruthy();
    const docked = screen.getByLabelText('Message').closest('form') as HTMLElement;
    expect(docked.closest('[data-place]')?.getAttribute('data-place')).toBe('chat');
    expect(within(docked).getByRole('button', { name: /Agent: Auto/ })).toBeTruthy();
    // The greeting is gone: the chat has the page.
    expect(screen.queryByRole('heading', { name: 'What can I do for you?' })).toBeNull();
  });

  it('on Auto the Projects agent takes a request about tasks, shows it is on it, then the plan; nothing changes before "Yes, do it"', async () => {
    let release!: () => void;
    h.ask.mockImplementation(() => new Promise((res) => { release = () => res(PLAN); }));
    open();
    say('Make two tasks for the website launch');
    expect(await screen.findByText('Projects agent is on it')).toBeTruthy();
    expect(await screen.findByText('Writing the plan…')).toBeTruthy();
    const [req] = h.ask.mock.calls[0] as [AiTurnRequest];
    expect(req).toMatchObject({ organizationId: 'org-north', workspaceId: 'ws-studio', agent: 'projects', message: 'Make two tasks for the website launch' });
    release();
    expect(await screen.findByText('I will make two tasks in Website launch.')).toBeTruthy();
    expect(screen.getByText('Projects agent')).toBeTruthy();
    const changes = screen.getByRole('list', { name: 'The changes' });
    expect(within(changes).getByText('New task: “Set up the domain”')).toBeTruthy();
    expect(h.apply).not.toHaveBeenCalled();

    h.apply.mockResolvedValue([
      { id: 'a1', ok: true, message: 'Made.', link: { to: '/project/p-web', label: 'Open the project' } },
    ]);
    fireEvent.click(within(changes).getAllByRole('checkbox')[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, do it' }));
    expect(await screen.findByText('Done: 1 change made.')).toBeTruthy();
    const [items] = h.apply.mock.calls[0] as [Array<{ title: string }>];
    expect(items.map((i) => i.title)).toEqual(['Set up the domain']);
    expect(screen.getByRole('link', { name: 'Open the project' }).getAttribute('href')).toBe('/project/p-web');
    // The chat was made from the first message and both sides were kept.
    await waitFor(() => expect(h.saved.map((m) => m.role)).toEqual(['user', 'assistant']));
    expect(await screen.findByRole('button', { name: 'Make two tasks for the website launch' })).toBeTruthy();
  });

  it('an answer to an agent\'s question goes back to that agent, not to Projects', async () => {
    h.ask.mockResolvedValueOnce({ reply: 'There are two people called Dana.', question: 'Which Dana do you mean? Give me the email.', actions: [], dropped: 0 });
    open();
    say('make a payslip for Dana for November');
    expect(await screen.findByText('Which Dana do you mean? Give me the email.')).toBeTruthy();
    expect((h.ask.mock.calls[0] as [AiTurnRequest])[0].agent).toBe('hr');

    h.ask.mockResolvedValueOnce({ reply: 'Here is the pay run for Dana.', question: null, actions: [], dropped: 0 });
    say('this email dana@northwind.example');
    expect(await screen.findByText('Here is the pay run for Dana.')).toBeTruthy();
    const [second] = h.ask.mock.calls[1] as [AiTurnRequest];
    expect(second.agent).toBe('hr');
    // The agent reads what was said before, so it knows what the email is for.
    expect(second.history.map((m) => m.text).join(' ')).toContain('make a payslip for Dana for November');
    expect(h.ask).toHaveBeenCalledTimes(2);
  });

  it('pressing an agent shows what it did, step by step', async () => {
    open();
    say('Make two tasks for the website launch');
    const card = await screen.findByRole('button', { name: /Projects agent: Planned 2 changes/ });
    fireEvent.click(card);
    const panel = screen.getByRole('dialog', { name: 'What the Projects agent did' });
    expect(within(panel).getByText('Reading your projects…')).toBeTruthy();
    expect(within(panel).getByText('Read 1 project')).toBeTruthy();
    expect(within(panel).getByText('New task: “Write the launch email”')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opened from a project: the Projects agent is chosen and the chat is about that project', async () => {
    open('/ai?agent=projects&project=p-web');
    expect(await screen.findByRole('button', { name: /Agent: Projects/ })).toBeTruthy();
    expect(screen.getByText('About: Website launch')).toBeTruthy();
    say('add a task: check the forms');
    await screen.findByText('I will make two tasks in Website launch.');
    const data = (h.ask.mock.calls[0][0] as AiTurnRequest).data;
    expect(data.find((d) => d.name === 'looking_at')?.lines).toEqual(['The person opened this from the project P1 Website launch.']);
  });

  it('out of credits: the plain sentence on the agent, and no plan', async () => {
    const { AutomationError } = await import('@/services/automation/client');
    h.ask.mockRejectedValue(new AutomationError(OUT_OF_CREDITS_MESSAGE, 402));
    open();
    say('how many tasks are overdue?');
    expect((await screen.findAllByText(OUT_OF_CREDITS_MESSAGE)).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Yes, do it' })).toBeNull();
  });

  it('a past chat opens as it was left, and can be renamed and deleted', async () => {
    const chats = await import('@/services/aiChat');
    vi.mocked(chats.listMessages).mockResolvedValueOnce([
      { id: 'm-1', role: 'user', content: 'Make a project', payload: {}, createdAt: new Date() },
      {
        id: 'm-2', role: 'assistant', content: 'Done.', createdAt: new Date(),
        payload: {
          picked: 'auto',
          runs: [{ agent: 'projects', status: 'done', steps: [{ text: 'Planned 1 change', state: 'done' }], reply: 'I will make the project Website.', question: null, notes: [], error: null,
            items: [{ id: 'a1', agent: 'projects', kind: 'create_project', danger: false, head: 'New project: “Website”', details: [], needs: null, name: 'Website', description: '', workspaceId: 'ws-studio', workspaceItem: null, workspaceName: 'Studio' }] }],
          results: [{ id: 'a1', ok: true, message: 'Made.', link: { to: '/project/p-new', label: 'Open the project' } }],
        },
      },
    ]);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Old plan' }));
    expect(await screen.findByText('I will make the project Website.')).toBeTruthy();
    expect(screen.getByText('Done: 1 change made.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Yes, do it' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Rename “Old plan”' }));
    fireEvent.change(screen.getByLabelText('Chat name'), { target: { value: 'Website launch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('button', { name: 'Website launch' })).toBeTruthy();
    expect(chats.renameChat).toHaveBeenCalledWith('chat-old', 'Website launch');

    fireEvent.click(screen.getByRole('button', { name: 'Delete “Website launch”' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(chats.deleteChat).toHaveBeenCalledWith('chat-old'));
    expect(await screen.findByRole('heading', { name: 'What can I do for you?' })).toBeTruthy();
  });

  it('the chats follow the workspace: another workspace shows its own chats, and a chat of the first one does not stay open', async () => {
    const chats = await import('@/services/aiChat');
    vi.mocked(chats.listChats).mockClear();
    vi.mocked(chats.listMessages).mockResolvedValueOnce([{ id: 'm-1', role: 'user', content: 'Plan the Studio launch', payload: {}, createdAt: new Date() }]);
    const page = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Old plan' }));
    expect(await screen.findByText('Plan the Studio launch')).toBeTruthy();
    expect(chats.listChats).toHaveBeenLastCalledWith('org-north', 'ws-studio');

    // The person picks another workspace in the switcher.
    vi.mocked(chats.listChats).mockResolvedValueOnce([{ id: 'chat-shop', title: 'Shop opening', updatedAt: new Date('2026-12-02') }]);
    h.only = 'ws-shop';
    page.rerender(<MemoryRouter initialEntries={['/ai']}><AiPage /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Shop opening' })).toBeTruthy();
    expect(chats.listChats).toHaveBeenLastCalledWith('org-north', 'ws-shop');
    expect(screen.queryByRole('button', { name: 'Old plan' })).toBeNull();
    // The Studio chat is closed: the page is ready for a new one.
    expect(screen.queryByText('Plan the Studio launch')).toBeNull();
    expect(screen.getByRole('heading', { name: 'What can I do for you?' })).toBeTruthy();

    // A new chat is filed under the workspace the person is in now.
    say('Create a task to order shelves');
    await waitFor(() => expect(chats.createChat).toHaveBeenLastCalledWith('org-north', 'Create a task to order shelves', 'ws-shop'));
  });

  it('under All workspaces every chat is listed', async () => {
    const chats = await import('@/services/aiChat');
    vi.mocked(chats.listChats).mockClear();
    h.only = null;
    open();
    expect(await screen.findByRole('button', { name: 'Old plan' })).toBeTruthy();
    expect(chats.listChats).toHaveBeenLastCalledWith('org-north', null);
  });

  it('the list of chats can be hidden and shown again, and the choice is remembered', async () => {
    window.localStorage.removeItem('pm_ai_chats_hidden');
    const page = open();
    expect(await screen.findByRole('button', { name: 'Old plan' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide your chats' }));
    expect(screen.queryByRole('navigation', { name: 'Your chats' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Old plan' })).toBeNull();
    expect(window.localStorage.getItem('pm_ai_chats_hidden')).toBe('1');
    // Without the list a new chat can still be started, and the list brought back.
    expect(screen.getByRole('button', { name: 'Start a new chat' })).toBeTruthy();
    // It stays hidden the next time the page is opened.
    page.unmount();
    open();
    expect(screen.queryByRole('navigation', { name: 'Your chats' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show your chats' }));
    expect(await screen.findByRole('button', { name: 'Old plan' })).toBeTruthy();
    expect(window.localStorage.getItem('pm_ai_chats_hidden')).toBe('0');
    expect(screen.queryByRole('button', { name: 'Start a new chat' })).toBeNull();
  });

  it('closed by the owner: says so plainly', () => {
    h.closed = true;
    open();
    expect(screen.getByText('The AI page is not open for you. Ask the owner of your team.')).toBeTruthy();
    expect(screen.queryByLabelText('Message')).toBeNull();
  });

  it('with only one agent (Email & marketing) shows only that agent: its tile, the picker and its examples, no Auto', async () => {
    h.agents = ['email'];
    open();
    const tiles = within(screen.getByRole('list', { name: 'The agents' })).getAllByRole('listitem');
    expect(tiles).toHaveLength(1);
    expect(tiles[0].textContent).toMatch(/Email/);
    expect(screen.queryByRole('button', { name: /Agent: Auto/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Agent: Email/ }));
    const options = within(await screen.findByRole('listbox', { name: 'Agents' })).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([expect.stringMatching(/^Email/)]);
    expect(screen.getByText('Draft an email to welcome new clients')).toBeTruthy();
    expect(screen.queryByText('Which tasks are overdue, and who has them?')).toBeNull();
    expect(screen.queryByText(/Projects|Sales|Money|Reports/)).toBeNull();
    // A message goes to that one agent.
    h.ask.mockResolvedValue({ reply: 'Here is a draft.', question: null, actions: [], dropped: 0 });
    say('Which tasks are overdue?');
    await screen.findByText('Here is a draft.');
    expect(h.ask.mock.calls.map(([req]) => (req as AiTurnRequest).agent)).toEqual(['email']);
  });

  it('with two agents keeps Auto, and Auto only picks among them', async () => {
    h.agents = ['email', 'reports'];
    open();
    expect(within(screen.getByRole('list', { name: 'The agents' })).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /Agent: Auto/ }));
    const options = within(await screen.findByRole('listbox', { name: 'Agents' })).getAllByRole('option');
    expect(options).toHaveLength(3);
    fireEvent.click(options[0]);
    h.ask.mockResolvedValue({ reply: 'Done.', question: null, actions: [], dropped: 0 });
    say('Make two tasks for the website launch');
    await screen.findByText('Done.');
    for (const [req] of h.ask.mock.calls) expect(['email', 'reports']).toContain((req as AiTurnRequest).agent);
  });

  it('with the AI page on but no agent: a plain sentence instead of the chat box', () => {
    h.agents = [];
    open();
    expect(screen.getByText('No AI agents are switched on for you. Ask the owner of your team.')).toBeTruthy();
    expect(screen.queryByLabelText('Message')).toBeNull();
    expect(screen.queryByRole('list', { name: 'The agents' })).toBeNull();
  });

  it('an admin with every agent sees all six and Auto', () => {
    open();
    expect(within(screen.getByRole('list', { name: 'The agents' })).getAllByRole('listitem')).toHaveLength(6);
    expect(screen.getByRole('button', { name: /Agent: Auto/ })).toBeTruthy();
  });

  it('never shows a raw error from the server', async () => {
    h.ask.mockRejectedValue(new Error('PGRST204 column "x" does not exist'));
    open();
    say('make a task');
    expect((await screen.findAllByText('The request could not be completed. Please try again.')).length).toBeGreaterThan(0);
    expect(screen.queryByText(/PGRST|column/)).toBeNull();
    expect([ORG, SAM.userId, WS].length).toBe(3);
  });
});
