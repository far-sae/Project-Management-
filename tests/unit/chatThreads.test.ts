// @vitest-environment node
// The list behind the "Messages" button: one line for each person, the people
// somebody has written with first, and how much is unread.
import { describe, expect, it } from 'vitest';
import { chatList, preview, threadsOf, unreadTotal, type ChatPerson, type DmRow } from '@/lib/chatThreads';

const row = (senderId: string, recipientId: string, body: string, createdAt: string, readAt: string | null = null, attachments = 0): DmRow =>
  ({ senderId, recipientId, body, createdAt, readAt, attachments });

const rows = [
  row('elena', 'me', 'Are you free at 3?', '2026-11-28T10:00:00Z'),
  row('me', 'elena', 'Sending the plan now', '2026-11-28T09:00:00Z', '2026-11-28T09:01:00Z'),
  row('elena', 'me', 'Hello', '2026-11-28T08:00:00Z'),
  row('me', 'tom', 'See the invoice', '2026-11-27T12:00:00Z'),
  row('tom', 'me', 'Thanks', '2026-11-27T11:00:00Z', '2026-11-27T11:05:00Z'),
  row('priya', 'me', '', '2026-11-26T12:00:00Z', null, 2),
];

describe('the conversations of one person', () => {
  it('are one for each other person, newest first, with what was said last', () => {
    expect(threadsOf(rows, 'me')).toEqual([
      { userId: 'elena', last: 'Are you free at 3?', lastAt: '2026-11-28T10:00:00Z', lastFromMe: false, unread: 2 },
      { userId: 'tom', last: 'See the invoice', lastAt: '2026-11-27T12:00:00Z', lastFromMe: true, unread: 0 },
      { userId: 'priya', last: '2 files', lastAt: '2026-11-26T12:00:00Z', lastFromMe: false, unread: 1 },
    ]);
  });

  it('count as unread only what was sent to me and not read; never what I sent', () => {
    expect(unreadTotal(threadsOf(rows, 'me'))).toBe(3);
    expect(unreadTotal(threadsOf([row('me', 'tom', 'Hi', '2026-11-27T12:00:00Z')], 'me'))).toBe(0);
  });

  it('do not depend on the order the messages come in, and leave out a message that is not mine', () => {
    const mixed = [rows[2], rows[0], row('tom', 'elena', 'Not mine', '2026-11-28T11:00:00Z'), rows[1]];
    expect(threadsOf(mixed, 'me')).toEqual([{ userId: 'elena', last: 'Are you free at 3?', lastAt: '2026-11-28T10:00:00Z', lastFromMe: false, unread: 2 }]);
  });
});

describe('what a line shows of the last message', () => {
  it('is the words on one line, or what was attached when there are no words', () => {
    expect(preview('Hello\n\n  there ', 0)).toBe('Hello there');
    expect(preview('', 1)).toBe('1 file');
    expect(preview('  ', 3)).toBe('3 files');
    expect(preview('', 0)).toBe('');
  });
});

describe('the list of people to write to', () => {
  const people: ChatPerson[] = [
    { userId: 'me', displayName: 'Sam' }, { userId: 'tom', displayName: 'Tom Okafor', email: 'tom@northwind.example' },
    { userId: 'dana', displayName: 'Dana' }, { userId: 'elena', displayName: 'Elena Rossi' }, { userId: 'adam', displayName: 'adam' },
  ];
  const threads = threadsOf(rows, 'me');

  it('has the people I wrote with first, newest first, then everybody else by name, and never me', () => {
    expect(chatList(people, threads, 'me', '').map((p) => p.userId)).toEqual(['elena', 'tom', 'adam', 'dana']);
  });

  it('carries each conversation with its person', () => {
    const list = chatList(people, threads, 'me', '');
    expect(list[0].thread?.unread).toBe(2);
    expect(list[2].thread).toBeUndefined();
  });

  it('leaves out a conversation with somebody who is gone: removed from the team, or no longer found', () => {
    const list = chatList(people, threads, 'me', '');
    expect(list.some((line) => line.userId === 'priya')).toBe(false);
    expect(list.some((line) => line.displayName === 'Unknown')).toBe(false);
  });

  it('is searched by name or email, whatever the capitals', () => {
    expect(chatList(people, threads, 'me', '  ROSSI ').map((p) => p.userId)).toEqual(['elena']);
    expect(chatList(people, threads, 'me', 'northwind').map((p) => p.userId)).toEqual(['tom']);
    expect(chatList(people, threads, 'me', 'nobody')).toEqual([]);
  });

  it('lists a person once, even when they are given twice', () => {
    expect(chatList([...people, { userId: 'dana', displayName: 'Dana again' }], [], 'me', '').map((p) => p.userId)).toEqual(['adam', 'dana', 'elena', 'tom']);
  });
});
