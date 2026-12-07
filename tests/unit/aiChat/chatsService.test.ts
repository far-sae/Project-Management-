// The AI page's chats: kept per person (the database's rules keep them
// private), titled from the first message, and plainly unavailable when the
// tables are not there yet.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; ops: unknown[][] }>,
  answer: { data: null as unknown, error: null as null | { code?: string; message: string } },
}));

vi.mock('@/services/supabase/config', () => ({
  supabase: {
    from(table: string) {
      const call = { table, ops: [] as unknown[][] };
      h.calls.push(call);
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'insert', 'update', 'delete', 'eq', 'order', 'limit']) {
        b[m] = (...a: unknown[]) => {
          call.ops.push([m, ...a]);
          return b;
        };
      }
      b.single = () => Promise.resolve(h.answer);
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(h.answer).then(res, rej);
      return b;
    },
  },
}));

import { ChatsUnavailable, createChat, listChats, renameChat, titleFrom } from '@/services/aiChat';

beforeEach(() => {
  h.calls = [];
  h.answer = { data: null, error: null };
});

describe('the chats', () => {
  it('a title is the first words of the first message', () => {
    expect(titleFrom('  Create a project for Northwind Studio  ')).toBe('Create a project for Northwind Studio');
    expect(titleFrom('word '.repeat(40)).length).toBeLessThanOrEqual(60);
    expect(titleFrom('word '.repeat(40)).endsWith('…')).toBe(true);
    expect(titleFrom('   ')).toBe('New chat');
  });

  it('lists the chats of the team, the newest first', async () => {
    h.answer = { data: [{ id: 'c1', title: 'Launch', updated_at: '2026-12-07T10:00:00Z' }], error: null };
    const chats = await listChats('org-1');
    expect(chats).toEqual([{ id: 'c1', title: 'Launch', updatedAt: new Date('2026-12-07T10:00:00Z') }]);
    expect(h.calls[0].ops).toContainEqual(['eq', 'organization_id', 'org-1']);
    expect(h.calls[0].ops).toContainEqual(['order', 'updated_at', { ascending: false }]);
  });

  it('makes and renames a chat', async () => {
    h.answer = { data: { id: 'c2', title: 'Hello', updated_at: '2026-12-07T10:00:00Z' }, error: null };
    expect((await createChat('org-1', 'Hello')).id).toBe('c2');
    expect(h.calls[0].ops[0]).toEqual(['insert', { organization_id: 'org-1', title: 'Hello' }]);
    h.answer = { data: null, error: null };
    await renameChat('c2', '   ');
    expect(h.calls[1].ops[0][1]).toMatchObject({ title: 'New chat' });
  });

  it('tables not there yet: one plain error the page knows', async () => {
    h.answer = { data: null, error: { code: '42P01', message: 'relation "ai_chats" does not exist' } };
    await expect(listChats('org-1')).rejects.toBeInstanceOf(ChatsUnavailable);
  });
});
