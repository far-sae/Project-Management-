import { beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { table: string; ops: Array<[string, unknown[]]> };
const h = vi.hoisted(() => ({ calls: [] as Call[], results: {} as Record<string, { data: unknown; error: unknown }>, rpc: vi.fn() }));

vi.mock('@/services/supabase/config', () => {
  const from = (table: string) => {
    const call: Call = { table, ops: [] };
    h.calls.push(call);
    const b: Record<string, unknown> = {};
    for (const op of ['select', 'eq', 'in', 'gt', 'lte', 'order', 'limit', 'not']) {
      b[op] = (...a: unknown[]) => { call.ops.push([op, a]); return b; };
    }
    b.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
      Promise.resolve(h.results[table] ?? { data: [], error: null }).then(ok, bad);
    return b;
  };
  return { supabase: { from, rpc: (...a: unknown[]) => h.rpc(...a) } };
});
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined } }));

import { completeTask, listOpenTasks, taskBuckets, draftFor, linkedinLink } from '@/services/supabase/sequenceTasks';

beforeEach(() => { h.calls = []; h.results = {}; h.rpc.mockReset(); });

const row = (over: Record<string, unknown> = {}) => ({
  id: 't1', organization_id: 'o1', sequence_id: 's1', enrollment_id: 'e1', step_index: 1, kind: 'call',
  status: 'open', assigned_to: 'u1', due_at: '2026-12-08T09:00:00Z', outcome_note: null,
  sequence: { id: 's1', name: 'Autumn outreach', workspace_id: 'w1' },
  enrollment: { id: 'e1', to_email: 'sam@northwind.example', to_name: 'Sam', merge_data: { first_name: 'Sam', phone: '+44 20 7946 0000' }, contact_id: 'c1', status: 'active' },
  step: { id: 'st1', step_index: 1, kind: 'call', subject: '', body_html: '', note: 'Ask about the launch' },
  ...over,
});

describe('reading tasks', () => {
  it('reads the open tasks of the workspace, with the person and the lead\'s phone', async () => {
    h.results.email_sequence_tasks = { data: [row(), row({ id: 't2', sequence: { id: 's2', name: 'Other', workspace_id: 'w2' } })], error: null };
    h.results.crm_contacts = { data: [{ id: 'c1', first_name: 'Sam', last_name: 'Lee', phone: '+44 20 7946 1111', custom_fields: { LinkedIn: 'https://www.linkedin.com/in/sam' } }], error: null };
    const tasks = await listOpenTasks({ orgId: 'o1', workspaceId: 'w1', userId: 'u1', everyone: false });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ id: 't1', kind: 'call', personName: 'Sam', phone: '+44 20 7946 1111', contactId: 'c1', note: 'Ask about the launch', sequenceName: 'Autumn outreach' });
    expect(tasks[0].linkedinUrl).toBe('https://www.linkedin.com/in/sam');
    const taskCall = h.calls.find((c) => c.table === 'email_sequence_tasks')!;
    expect(taskCall.ops).toContainEqual(['eq', ['status', 'open']]);
    expect(taskCall.ops).toContainEqual(['eq', ['assigned_to', 'u1']]);
  });

  it('reads everybody\'s when asked', async () => {
    await listOpenTasks({ orgId: 'o1', workspaceId: 'w1', userId: 'u1', everyone: true });
    const taskCall = h.calls.find((c) => c.table === 'email_sequence_tasks')!;
    expect(taskCall.ops.some(([op, a]) => op === 'eq' && (a as unknown[])[0] === 'assigned_to')).toBe(false);
  });

  it('sorts tasks into overdue, today and later', () => {
    const now = new Date('2026-12-08T12:00:00');
    const mk = (d: string) => ({ dueAt: new Date(d) }) as never;
    const b = taskBuckets([mk('2026-12-07T09:00:00'), mk('2026-12-08T08:00:00'), mk('2026-12-09T08:00:00')], now);
    expect(b.overdue).toHaveLength(1);
    expect(b.today).toHaveLength(1);
    expect(b.upcoming).toHaveLength(1);
  });
});

describe('a manual email draft', () => {
  it('fills in the person and replies to the first step\'s subject when its own is blank', () => {
    const d = draftFor({ stepIndex: 1, subject: '', bodyHtml: '<p>Hi {{first_name}}</p>' }, 'Hello from Northwind', { first_name: 'Sam' });
    expect(d.subject).toBe('Re: Hello from Northwind');
    expect(d.bodyHtml).toBe('<p>Hi Sam</p>');
  });

  it('links to a LinkedIn search when no profile is known, never anything automatic', () => {
    expect(linkedinLink('https://www.linkedin.com/in/sam', 'Sam')).toBe('https://www.linkedin.com/in/sam');
    expect(linkedinLink('javascript:alert(1)', 'Priya Nair')).toBe('https://www.linkedin.com/search/results/people/?keywords=Priya%20Nair');
    expect(linkedinLink(null, 'Priya Nair')).toBe('https://www.linkedin.com/search/results/people/?keywords=Priya%20Nair');
  });
});

describe('doing a task', () => {
  it('goes through the database, with the words of a manual email', async () => {
    h.rpc.mockResolvedValue({ data: 'sent', error: null });
    expect(await completeTask('t1', 'sent', { subject: 'Re: Hello', bodyHtml: '<p>Hi</p>', note: '' })).toBe('sent');
    expect(h.rpc).toHaveBeenCalledWith('complete_sequence_task', { p_task: 't1', p_outcome: 'sent', p_subject: 'Re: Hello', p_body: '<p>Hi</p>', p_note: null });
  });

  it('passes a refusal on', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'This task is already done.' } });
    await expect(completeTask('t1', 'done')).rejects.toBeTruthy();
  });
});
