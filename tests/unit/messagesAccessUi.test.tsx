// The Messages button and one-to-one chats follow what the owner chose on
// Team -> Pages: Messages off takes the button, the chats and the alerts
// away; "Only people in their projects" lists only those people, and a
// conversation with anybody else can still be read, not written in.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { DmRow } from '@/lib/chatThreads';

const h = vi.hoisted(() => ({
  closed: new Set<string>(),
  isOwner: false,
  fetchMyDmRows: vi.fn(),
  fetchMyProjectPeople: vi.fn(),
  fetchMessageClosedPeople: vi.fn(),
  insert: vi.fn(),
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'sam', displayName: 'Sam', organizationId: 'org1' } }) }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    isOwner: h.isOwner,
    partOpen: (key: string) => !h.closed.has(key),
    organization: {
      organizationId: 'org1',
      members: [
        { userId: 'olivia', displayName: 'Olivia', role: 'owner', status: 'active' },
        { userId: 'sam', displayName: 'Sam', role: 'member', status: 'active' },
        { userId: 'dana', displayName: 'Dana', role: 'member', status: 'active' },
        { userId: 'priya', displayName: 'Priya Nair', role: 'member', status: 'active' },
        { userId: 'tom', displayName: 'Tom Okafor', role: 'member', status: 'active' },
      ],
    },
  }),
}));
vi.mock('@/hooks/useProjects', () => ({ useProjects: () => ({ projects: [], loading: false }) }));
vi.mock('@/services/supabase/dmThreads', () => ({
  fetchMyDmRows: h.fetchMyDmRows,
  fetchChatPeople: async () => [],
  subscribeToMyDms: () => () => undefined,
}));
vi.mock('@/services/supabase/messageAccess', () => ({ fetchMyProjectPeople: h.fetchMyProjectPeople, fetchMessageClosedPeople: h.fetchMessageClosedPeople }));
vi.mock('@/components/messaging/DirectMessageWindow', () => ({
  DirectMessageWindow: (props: { recipient: { displayName: string } }) => <div data-testid="dm-window">{props.recipient.displayName}</div>,
}));

import { ChatDockProvider, useChatDock } from '@/components/messaging/ChatDock';
import { ChatLauncher } from '@/components/messaging/ChatLauncher';

const row = (senderId: string, recipientId: string, body: string, createdAt: string): DmRow =>
  ({ senderId, recipientId, body, createdAt, readAt: null, attachments: 0 });

const OpenTom: React.FC = () => {
  const { openChat } = useChatDock();
  return <button type="button" onClick={() => openChat({ userId: 'tom', displayName: 'Tom Okafor', organizationId: 'org1' })}>Write to Tom</button>;
};
const show = () =>
  render(<MemoryRouter initialEntries={['/crm/contacts']}><ChatDockProvider><ChatLauncher /><OpenTom /></ChatDockProvider></MemoryRouter>);
const openList = async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: /^Messages/ }));
  const panel = await screen.findByRole('region', { name: 'Messages' });
  return () => within(within(panel).getByRole('list', { name: 'People' })).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
};

beforeEach(() => {
  h.closed = new Set();
  h.isOwner = false;
  h.fetchMyDmRows.mockReset().mockResolvedValue([row('tom', 'sam', 'About the brochure', '2026-12-01T10:00:00Z')]);
  h.fetchMyProjectPeople.mockReset().mockResolvedValue([{ ownerId: 'dana', members: [{ userId: 'sam' }] }]);
  h.fetchMessageClosedPeople.mockReset().mockResolvedValue([]);
  h.toast.info.mockReset();
  localStorage.clear();
});
afterEach(cleanup);

describe('Messages switched on, to everyone (what a member has)', () => {
  it('lists everybody in the team, and reads no projects', async () => {
    const people = await openList();
    await waitFor(() => expect(people()).toEqual(['Chat with Tom Okafor, 1 unread', 'Chat with Dana', 'Chat with Olivia', 'Chat with Priya Nair']));
    expect(h.fetchMyProjectPeople).not.toHaveBeenCalled();
  });
});

describe('somebody whose Messages is off', () => {
  it('is not in the list at all, also with an older conversation', async () => {
    h.fetchMessageClosedPeople.mockResolvedValue(['tom', 'priya']);
    const people = await openList();
    await waitFor(() => expect(people()).toEqual(['Chat with Dana', 'Chat with Olivia']));
    expect(h.fetchMessageClosedPeople).toHaveBeenCalledWith('org1');
  });
});

describe('"Only people in their projects"', () => {
  beforeEach(() => { h.closed = new Set(['messages_anyone']); });

  it('lists only the people of their projects, and keeps an older conversation to read', async () => {
    const people = await openList();
    await waitFor(() => expect(people()).toEqual(['Chat with Tom Okafor, 1 unread (read only)', 'Chat with Dana']));
    expect(h.fetchMyProjectPeople).toHaveBeenCalledWith('org1');
  });

  it('the owner is never limited', async () => {
    h.isOwner = true;
    const people = await openList();
    await waitFor(() => expect(people()).toHaveLength(4));
  });
});

describe('Messages switched off', () => {
  beforeEach(() => { h.closed = new Set(['messages']); });

  it('there is no Messages button, and nothing is read', async () => {
    show();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: /^Messages/ })).toBeNull();
    expect(h.fetchMyDmRows).not.toHaveBeenCalled();
  });

  it('no chat opens from anywhere else, and the person is told why', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Write to Tom' }));
    expect(screen.queryByTestId('dm-window')).toBeNull();
    expect(h.toast.info).toHaveBeenCalledWith('Messages are switched off for you. Ask the owner of your team.');
  });
});

describe('the chat button on the Team page', () => {
  it('is there only for people the person may write to', async () => {
    vi.doMock('@/hooks/useCall', () => ({ useCall: () => ({ actions: { startCall: vi.fn() }, state: { status: 'idle' } }) }));
    vi.doMock('@/services/webrtc/mediaUtils', () => ({ isMediaSupported: () => false }));
    const { MemberContactActions } = await import('@/components/team/MemberContactActions');
    h.closed = new Set(['messages_anyone']);
    const row = (userId: string, displayName: string) => render(
      <ChatDockProvider><MemberContactActions member={{ userId, displayName }} currentUserId="sam" organizationId="org1" /></ChatDockProvider>,
    );
    row('dana', 'Dana');
    expect(await screen.findByRole('button', { name: 'Open chat with Dana' })).toBeTruthy();
    cleanup();
    row('priya', 'Priya Nair');
    await waitFor(() => expect(h.fetchMyProjectPeople).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: 'Open chat with Priya Nair' })).toBeNull();
    cleanup();
    h.closed = new Set(['messages']);
    row('dana', 'Dana');
    expect(screen.queryByRole('button', { name: 'Open chat with Dana' })).toBeNull();
  });
});
