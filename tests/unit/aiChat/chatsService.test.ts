// The AI page's chats: kept per person (the database's rules keep them
// private), titled from the first message, and plainly unavailable when the
// tables are not there yet.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; ops: unknown[][] }>,
  answer: { data: null as unknown, error: null as null | { code?: string; message: string } },
  /** Answers given one after the other, before `answer`. */
  queue: [] as Array<{ data: unknown; error: null | { code?: string; message: string } }>,
}));

vi.mock('@/services/supabase/config', () => ({
  supabase: {
    from(table: string) {
      const call = { table, ops: [] as unknown[][] };
      h.calls.push(call);
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'insert', 'update', 'delete', 'eq', 'or', 'order', 'limit']) {
        b[m] = (...a: unknown[]) => {
          call.ops.push([m, ...a]);
          return b;
        };
      }
      const next = () => (h.queue.length > 0 ? h.queue.shift() : h.answer);
      b.single = () => Promise.resolve(next());
      b.maybeSingle = () => Promise.resolve(next());
      b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(next()).then(res, rej);
      return b;
    },
  },
}));

import { ChatsUnavailable, createChat, keepMessageMedia, listChats, renameChat, titleFrom } from '@/services/aiChat';

beforeEach(() => {
  h.calls = [];
  h.answer = { data: null, error: null };
  h.queue = [];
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

  it('in a workspace, lists the chats of that workspace (and the old ones that have none)', async () => {
    h.answer = { data: [{ id: 'c1', title: 'Launch', updated_at: '2026-12-07T10:00:00Z' }], error: null };
    expect(await listChats('org-1', 'ws-1')).toHaveLength(1);
    expect(h.calls[0].ops).toContainEqual(['eq', 'organization_id', 'org-1']);
    expect(h.calls[0].ops).toContainEqual(['or', 'workspace_id.eq.ws-1,workspace_id.is.null']);
    // All workspaces: every chat of the team.
    await listChats('org-1', null);
    expect(h.calls[1].ops.map((o) => o[0])).not.toContain('or');
  });

  it('a chat is made in the workspace the person is in', async () => {
    h.answer = { data: { id: 'c2', title: 'Hello', updated_at: '2026-12-07T10:00:00Z' }, error: null };
    await createChat('org-1', 'Hello', 'ws-1');
    expect(h.calls[0].ops[0]).toEqual(['insert', { organization_id: 'org-1', title: 'Hello', workspace_id: 'ws-1' }]);
  });

  it('where chats have no workspace yet (the database is not updated), it lists and makes them as before', async () => {
    for (const error of [{ code: '42703', message: 'column ai_chats.workspace_id does not exist' }, { code: 'PGRST204', message: "Could not find the 'workspace_id' column of 'ai_chats' in the schema cache" }]) {
      h.calls = [];
      h.queue = [{ data: null, error }, { data: [{ id: 'c1', title: 'Launch', updated_at: '2026-12-07T10:00:00Z' }], error: null }];
      expect(await listChats('org-1', 'ws-1')).toHaveLength(1);
      expect(h.calls).toHaveLength(2);
      expect(h.calls[1].ops.map((o) => o[0])).not.toContain('or');
      h.calls = [];
      h.queue = [{ data: null, error }, { data: { id: 'c2', title: 'Hello', updated_at: '2026-12-07T10:00:00Z' }, error: null }];
      expect((await createChat('org-1', 'Hello', 'ws-1')).id).toBe('c2');
      expect(h.calls[1].ops[0]).toEqual(['insert', { organization_id: 'org-1', title: 'Hello' }]);
    }
  });

  it('makes and renames a chat', async () => {
    h.answer = { data: { id: 'c2', title: 'Hello', updated_at: '2026-12-07T10:00:00Z' }, error: null };
    expect((await createChat('org-1', 'Hello')).id).toBe('c2');
    expect(h.calls[0].ops[0]).toEqual(['insert', { organization_id: 'org-1', title: 'Hello' }]);
    h.answer = { data: null, error: null };
    await renameChat('c2', '   ');
    expect(h.calls[1].ops[0][1]).toMatchObject({ title: 'New chat' });
  });

  it('keeps how a reel is doing with its message, and leaves the rest of the message as it is', async () => {
    const saved = { picked: 'auto', results: [], media: { a2: { stage: 'done', url: 'https://files.example/picture.jpg' } } };
    h.queue = [{ data: { payload: saved }, error: null }, { data: null, error: null }];
    await keepMessageMedia('m-2', 'a1', { stage: 'making', jobId: 'job-1' });
    expect(h.calls.map((c) => c.table)).toEqual(['ai_chat_messages', 'ai_chat_messages']);
    expect(h.calls[0].ops).toEqual([['select', 'payload'], ['eq', 'id', 'm-2']]);
    expect(h.calls[1].ops[0][0]).toBe('update');
    expect((h.calls[1].ops[0][1] as { payload: unknown }).payload).toEqual({
      picked: 'auto', results: [], media: { a2: saved.media.a2, a1: { stage: 'making', jobId: 'job-1' } },
    });
    expect(h.calls[1].ops).toContainEqual(['eq', 'id', 'm-2']);
  });

  it('two changes to the reels of one message wait for each other, and a message that is gone is left alone', async () => {
    h.queue = [
      { data: { payload: {} }, error: null }, { data: null, error: null },
      { data: { payload: { media: { a1: { stage: 'making' } } } }, error: null }, { data: null, error: null },
    ];
    await Promise.all([keepMessageMedia('m-2', 'a1', { stage: 'making' }), keepMessageMedia('m-2', 'a2', { stage: 'writing' })]);
    // Read, write, read, write: the second read sees what the first wrote.
    expect(h.calls.map((c) => c.ops[0][0])).toEqual(['select', 'update', 'select', 'update']);
    expect((h.calls[3].ops[0][1] as { payload: unknown }).payload).toEqual({ media: { a1: { stage: 'making' }, a2: { stage: 'writing' } } });
    h.calls = [];
    h.answer = { data: null, error: null };
    await keepMessageMedia('m-gone', 'a1', { stage: 'making' });
    expect(h.calls.map((c) => c.ops[0][0])).toEqual(['select']);
  });

  it('tables not there yet: one plain error the page knows', async () => {
    h.answer = { data: null, error: { code: '42P01', message: 'relation "ai_chats" does not exist' } };
    await expect(listChats('org-1')).rejects.toBeInstanceOf(ChatsUnavailable);
  });
});
