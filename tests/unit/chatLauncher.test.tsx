// The "Messages" button that is on every page: who wrote, how much is unread,
// and a chat with anybody in the organisation in one press.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { DmRow } from '@/lib/chatThreads';

const h = vi.hoisted(() => ({
  rows: [] as unknown[], fetchMyDmRows: vi.fn(), fetchChatPeople: vi.fn(), changed: null as null | (() => void), stopped: 0,
  projects: [{ projectId: 'p1', name: 'Harbour Dental website' }, { projectId: 'p2', name: 'Fieldway app' }],
}));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'me', displayName: 'Sam', organizationId: 'org1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    organization: {
      organizationId: 'org1',
      members: [
        { userId: 'me', displayName: 'Sam', email: 'sam@northwind.example', role: 'owner', status: 'active' },
        { userId: 'elena', displayName: 'Elena Rossi', email: 'elena@northwind.example', role: 'member', status: 'active' },
        { userId: 'tom', displayName: 'Tom Okafor', email: 'tom@northwind.example', role: 'member', status: 'active' },
        { userId: 'dana', displayName: 'Dana', email: 'dana@northwind.example', role: 'viewer', status: 'active' },
        { userId: 'gone', displayName: 'Gone Person', email: 'gone@northwind.example', role: 'member', status: 'removed' },
        { userId: 'soon', displayName: 'Soon Person', email: 'soon@northwind.example', role: 'member', status: 'invited' },
      ],
    },
  }),
}));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: h.projects, loading: false }) }));
vi.mock('@/services/supabase/dmThreads', () => ({
  fetchMyDmRows: h.fetchMyDmRows, fetchChatPeople: h.fetchChatPeople,
  subscribeToMyDms: (_me: string, onChange: () => void) => { h.changed = onChange; return () => { h.stopped += 1; }; },
}));
// The chat windows have their own tests; here only who the dock is asked to open.
vi.mock('@/components/messaging/DirectMessageWindow', () => ({
  DirectMessageWindow: (props: { recipient: { displayName: string }; minimized: boolean }) => <div data-testid="dm-window">{props.recipient.displayName}{props.minimized ? ' (bar)' : ''}</div>,
}));

import { ChatDockProvider } from '@/components/messaging/ChatDock';
import { ChatLauncher, hasOwnChat } from '@/components/messaging/ChatLauncher';
import { OPEN_PROJECT_CHAT_EVENT } from '@/components/messaging/chatEvents';
import { OrgPresenceContext } from '@/context/OrgPresenceContext';

const row = (senderId: string, recipientId: string, body: string, createdAt: string, readAt: string | null = null): DmRow =>
  ({ senderId, recipientId, body, createdAt, readAt, attachments: 0 });
const Where: React.FC = () => <div data-testid="where">{useLocation().pathname}</div>;
const show = async () => {
  render(<MemoryRouter initialEntries={['/tasks']}><ChatDockProvider><ChatLauncher /><Where /></ChatDockProvider></MemoryRouter>);
  await waitFor(() => expect(h.fetchMyDmRows).toHaveBeenCalled());
  return screen.findByRole('button', { name: /^Messages/ });
};
const open = async () => {
  fireEvent.click(await show());
  return screen.findByRole('region', { name: 'Messages' });
};
const people = (panel: HTMLElement) => within(within(panel).getByRole('list', { name: 'People' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'));

beforeEach(() => {
  h.fetchMyDmRows.mockReset();
  h.fetchChatPeople.mockReset();
  h.changed = null;
  h.stopped = 0;
  h.rows = [
    row('elena', 'me', 'Are you free at 3?', '2026-11-28T10:00:00Z'),
    row('elena', 'me', 'Hello', '2026-11-28T08:00:00Z'),
    row('me', 'tom', 'See the invoice', '2026-11-27T12:00:00Z'),
  ];
  h.fetchMyDmRows.mockImplementation(async () => h.rows);
  h.fetchChatPeople.mockResolvedValue([]);
  localStorage.clear();
});
afterEach(cleanup);

describe('the Messages button', () => {
  it('is there with nothing open, and says how much is unread', async () => {
    const button = await show();
    await waitFor(() => expect(button.getAttribute('aria-label')).toBe('Messages, 2 unread'));
    expect(h.fetchMyDmRows).toHaveBeenCalledWith('me');
    expect(screen.queryByRole('region', { name: 'Messages' })).toBeNull();
  });

  it('is a small round button in the brand colour, with the count as a red badge', async () => {
    const button = await show();
    await waitFor(() => expect(button.getAttribute('aria-label')).toBe('Messages, 2 unread'));
    expect(button.className).toContain('rounded-full');
    expect(button.className).toContain('bg-primary ');
    expect(button.textContent).toBe('2');
    expect((button.querySelector('[data-badge]') as HTMLElement).className).toContain('bg-destructive');
  });

  it('can be dragged without opening, and remembers its place for this person', async () => {
    const button = await show();
    fireEvent.pointerDown(button, { pointerId: 1, button: 0, clientX: 500, clientY: 500 });
    fireEvent.pointerMove(button, { pointerId: 1, clientX: 500, clientY: 460 });
    fireEvent.pointerUp(button, { pointerId: 1, clientX: 500, clientY: 460 });
    fireEvent.click(button);
    expect(screen.queryByRole('region', { name: 'Messages' })).toBeNull();
    expect(localStorage.getItem('taskcalendar:bubble:messages:me')).toBeTruthy();
    // A press without a drag still opens it.
    fireEvent.click(button);
    expect(await screen.findByRole('region', { name: 'Messages' })).toBeTruthy();
  });

  it('says nothing about unread when everything is read', async () => {
    h.rows = [row('me', 'tom', 'See the invoice', '2026-11-27T12:00:00Z')];
    const button = await show();
    await waitFor(() => expect(h.fetchMyDmRows).toHaveBeenCalled());
    expect(button.getAttribute('aria-label')).toBe('Messages');
  });

  it('lists the people written with first, then everybody else who is in the organisation now', async () => {
    const panel = await open();
    await waitFor(() => expect(people(panel)).toEqual(['Chat with Elena Rossi, 2 unread', 'Chat with Tom Okafor', 'Chat with Dana']));
    // What was said last, and who said it.
    expect(within(panel).getByText('Are you free at 3?')).toBeTruthy();
    expect(within(panel).getByText('You: See the invoice')).toBeTruthy();
    // Nobody who has left or has not joined yet.
    expect(within(panel).queryByText('Gone Person')).toBeNull();
    expect(within(panel).queryByText('Soon Person')).toBeNull();
  });

  it('opens the chat with a person in the dock, and closes the list', async () => {
    const panel = await open();
    fireEvent.click(await within(panel).findByRole('button', { name: 'Chat with Tom Okafor' }));
    expect(screen.getByTestId('dm-window').textContent).toBe('Tom Okafor');
    expect(screen.queryByRole('region', { name: 'Messages' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Messages/ })).toBeTruthy();
  });

  it('finds a person by name', async () => {
    const panel = await open();
    fireEvent.change(within(panel).getByLabelText('Search people'), { target: { value: 'dan' } });
    expect(people(panel)).toEqual(['Chat with Dana']);
    fireEvent.change(within(panel).getByLabelText('Search people'), { target: { value: 'zzz' } });
    expect(within(panel).getByText('Nobody by that name.')).toBeTruthy();
  });

  it('names somebody who wrote and is not in the organisation’s list', async () => {
    h.rows = [row('priya', 'me', 'Hi from outside', '2026-11-28T11:00:00Z')];
    h.fetchChatPeople.mockResolvedValue([{ userId: 'priya', displayName: 'Priya Nair' }]);
    const panel = await open();
    await waitFor(() => expect(people(panel)[0]).toBe('Chat with Priya Nair, 1 unread'));
    expect(h.fetchChatPeople).toHaveBeenCalledWith(['priya']);
  });

  it('counts again when a message arrives or is read', async () => {
    const button = await show();
    await waitFor(() => expect(button.getAttribute('aria-label')).toBe('Messages, 2 unread'));
    h.rows = [...h.rows, row('tom', 'me', 'Thanks', '2026-11-28T12:00:00Z')];
    await act(async () => { h.changed?.(); });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Messages/ }).getAttribute('aria-label')).toBe('Messages, 3 unread'));
  });

  it('leads to a project’s chat, and asks the project page to open it', async () => {
    const heard = vi.fn();
    window.addEventListener(OPEN_PROJECT_CHAT_EVENT, heard);
    const panel = await open();
    fireEvent.click(within(panel).getByRole('button', { name: 'Project chats' }));
    fireEvent.click(await within(panel).findByRole('button', { name: 'Open the chat of Fieldway app' }));
    expect(screen.getByTestId('where').textContent).toBe('/project/p2');
    expect(localStorage.getItem('project_right_rail_open')).toBe('1');
    expect(heard).toHaveBeenCalledTimes(1);
    expect((heard.mock.calls[0][0] as CustomEvent<{ projectId: string }>).detail).toEqual({ projectId: 'p2' });
    expect(screen.queryByRole('region', { name: 'Messages' })).toBeNull();
    window.removeEventListener(OPEN_PROJECT_CHAT_EVENT, heard);
  });

  it('still opens, and still lists the people, when the messages cannot be read', async () => {
    h.fetchMyDmRows.mockRejectedValue(new Error('permission denied for table direct_messages'));
    const panel = await open();
    expect(people(panel)).toEqual(['Chat with Dana', 'Chat with Elena Rossi', 'Chat with Tom Okafor']);
    expect(document.body.textContent).not.toMatch(/permission denied|direct_messages/);
  });

  it('stops listening when the page it is on goes away', async () => {
    await show();
    cleanup();
    expect(h.stopped).toBe(1);
  });
});

describe('the Messages button on a project page', () => {
  it('is not there: the project has its own chat in that corner', async () => {
    render(<MemoryRouter initialEntries={['/project/p1']}><ChatDockProvider><ChatLauncher /><Where /></ChatDockProvider></MemoryRouter>);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: /^Messages/ })).toBeNull();
    expect(screen.queryByLabelText('Chats')).toBeNull();
    // Nothing is read for a button that is not shown.
    expect(h.fetchMyDmRows).not.toHaveBeenCalled();
  });

  it('knows a project page by its address, and no other page', () => {
    expect(hasOwnChat('/project/p1')).toBe(true);
    expect(hasOwnChat('/project/p1/board')).toBe(true);
    for (const other of ['/tasks', '/dashboard/projects', '/projects', '/project', '/crm', '/']) expect(hasOwnChat(other), other).toBe(false);
  });
});

describe('the dock without the button', () => {
  it('shows nothing at all on a page that does not ask for it', () => {
    render(<ChatDockProvider><div>public page</div></ChatDockProvider>);
    expect(screen.queryByRole('button', { name: /^Messages/ })).toBeNull();
    expect(screen.queryByLabelText('Chats')).toBeNull();
  });
});

describe('who is online in the Messages list', () => {
  it('puts a status dot on people who are in the app now, on any page', async () => {
    const value = {
      peers: new Map([
        ['tom', { userId: 'tom', displayName: 'Tom Okafor', availability: 'online', joinedAt: 1 } as never],
        ['dana', { userId: 'dana', displayName: 'Dana', availability: 'dnd', joinedAt: 2 } as never],
      ]),
      connected: true,
    };
    render(
      <MemoryRouter initialEntries={['/tasks']}>
        <OrgPresenceContext.Provider value={value}>
          <ChatDockProvider><ChatLauncher /></ChatDockProvider>
        </OrgPresenceContext.Provider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Messages/ }));
    const panel = await screen.findByRole('region', { name: 'Messages' });
    const tom = await within(panel).findByRole('button', { name: 'Chat with Tom Okafor' });
    expect(within(tom).getByRole('img', { name: 'Online' })).toBeTruthy();
    const dana = within(panel).getByRole('button', { name: 'Chat with Dana' });
    expect(within(dana).getByRole('img', { name: 'Do not disturb' })).toBeTruthy();
    const elena = within(panel).getByRole('button', { name: /Chat with Elena Rossi/ });
    expect(within(elena).queryByRole('img')).toBeNull();
  });
});
