// The list of past chats on the AI page: sorted under the day they were last
// used, with a button to start a new one and one to hide the whole list. And
// the list of agents, which must never run off the screen.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ChatList, groupChats } from '@/components/aiChat/ChatList';
import { AgentPicker } from '@/components/aiChat/AgentPicker';

afterEach(cleanup);

const NOW = new Date(2026, 11, 10, 15, 0);
const chat = (id: string, title: string, updatedAt: Date) => ({ id, title, updatedAt });
const CHATS = [
  chat('c1', 'Tasks for the website launch', new Date(2026, 11, 10, 9, 30)),
  chat('c2', 'Payslip for Dana', new Date(2026, 11, 10, 0, 5)),
  chat('c3', 'Leads from the trade fair', new Date(2026, 11, 9, 23, 50)),
  chat('c4', 'Welcome email', new Date(2026, 11, 6, 12, 0)),
  chat('c5', 'Unpaid invoices', new Date(2026, 10, 2, 12, 0)),
];
const noop = () => undefined;
const show = (props: Partial<React.ComponentProps<typeof ChatList>> = {}) =>
  render(<ChatList chats={CHATS} activeId="c2" onPick={noop} onNew={noop} onRename={noop} onDelete={noop} saving now={NOW} {...props} />);

describe('the chats, sorted by when they were last used', () => {
  it('are under Today, Yesterday, Last 7 days and Earlier, and a day with no chat has no heading', () => {
    expect(groupChats(CHATS, NOW).map((g) => [g.label, g.chats.map((c) => c.id)])).toEqual([
      ['Today', ['c1', 'c2']], ['Yesterday', ['c3']], ['Last 7 days', ['c4']], ['Earlier', ['c5']],
    ]);
    expect(groupChats([CHATS[4]], NOW).map((g) => g.label)).toEqual(['Earlier']);
    expect(groupChats([], NOW)).toEqual([]);
  });

  it('are shown under those headings, and the open one is marked', () => {
    show();
    const list = screen.getByRole('navigation', { name: 'Your chats' });
    expect(within(list).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Today', 'Yesterday', 'Last 7 days', 'Earlier']);
    const today = within(list).getByRole('list', { name: 'Today' });
    expect(within(today).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByRole('button', { name: 'Payslip for Dana' }).getAttribute('aria-current')).toBe('page');
    expect(within(list).getByRole('button', { name: 'Tasks for the website launch' }).getAttribute('aria-current')).toBeNull();
  });

  it('start a new chat, and can be hidden when the page gives a way back', () => {
    const onNew = vi.fn();
    const onHide = vi.fn();
    show({ onNew, onHide });
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    expect(onNew).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Hide your chats' }));
    expect(onHide).toHaveBeenCalled();
    cleanup();
    show();
    expect(screen.queryByRole('button', { name: 'Hide your chats' })).toBeNull();
  });

  it('say so plainly when there is none yet', () => {
    show({ chats: [] });
    expect(screen.getByText('No chats yet.')).toBeTruthy();
    expect(screen.getByText(/kept here, only for you/)).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });
});

describe('the list of agents', () => {
  it('is never taller than the room there is on the screen: it scrolls inside itself', () => {
    render(<AgentPicker value="auto" agents={['projects', 'sales', 'email', 'hr', 'money', 'reports']} onChange={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /Agent: Auto/ }));
    const list = screen.getByRole('listbox', { name: 'Agents' });
    expect(within(list).getAllByRole('option')).toHaveLength(7);
    const box = list.closest('[data-agent-list]') as HTMLElement;
    expect(box).toBeTruthy();
    // As tall as the room the browser says there is, and no taller; the rest is reached by scrolling.
    expect(box.className).toContain('max-h-[var(--radix-popover-content-available-height)]');
    expect(box.className).toContain('overflow-y-auto');
  });
});
