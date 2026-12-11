// The A/B test's extras (migration 280): the share that gets version B, and
// how many of each version's replies were labelled Interested.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { table: string; op: string; payload?: unknown; filters: string[] };
const h = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; payload?: unknown; filters: string[] }>,
  answer: (_call: { table: string; op: string }): { data: unknown; error: unknown } => ({ data: [], error: null }),
  labels: vi.fn(),
}));

vi.mock('@/services/supabase/config', () => {
  const chain = (call: Call) => {
    h.calls.push(call);
    const link: Record<string, unknown> = {
      eq: (c: string, v: unknown) => { call.filters.push(`${c}=${String(v)}`); return link; },
      in: (c: string, v: unknown[]) => { call.filters.push(`${c} in ${v.join(',')}`); return link; },
      not: (c: string, op: string, v: unknown) => { call.filters.push(`${c} not ${op} ${String(v)}`); return link; },
      limit: () => link,
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(h.answer(call)).then(ok, bad),
    };
    return link;
  };
  return {
    supabase: {
      from: (table: string) => ({
        select: () => chain({ table, op: 'select', filters: [] }),
        update: (payload: unknown) => chain({ table, op: 'update', payload, filters: [] }),
      }),
    },
  };
});
vi.mock('@/services/replyLabels', () => ({ listReplyLabels: h.labels }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { interestedByVersion, saveShareB } from '@/services/supabase/emailAbTest';

const label = (l: string) => ({ label: l });

beforeEach(() => {
  h.calls.length = 0;
  h.labels.mockReset();
  h.answer = (call) => {
    if (call.table === 'email_messages') return { data: [{ id: 'm1', campaign_id: 'ca' }, { id: 'm2', campaign_id: 'cb' }, { id: 'm3', campaign_id: 'cb' }], error: null };
    if (call.table === 'email_inbox_events') return { data: [{ id: 'e1', message_id: 'm1' }, { id: 'e2', message_id: 'm2' }, { id: 'e3', message_id: 'm3' }, { id: 'e9', message_id: 'other' }], error: null };
    return { data: null, error: null };
  };
});

describe('the share that gets version B', () => {
  it('is written on the step: a number in a hundred, or nothing for half and half', async () => {
    await saveShareB('st0', 10);
    await saveShareB('st0', null);
    expect(h.calls.map((c) => [c.table, c.op, c.payload, c.filters])).toEqual([
      ['email_sequence_steps', 'update', { ab_share_b: 10 }, ['id=st0']],
      ['email_sequence_steps', 'update', { ab_share_b: null }, ['id=st0']],
    ]);
  });

  it('says so when it could not be saved', async () => {
    h.answer = () => ({ data: null, error: { code: '42703', message: 'column "ab_share_b" does not exist' } });
    await expect(saveShareB('st0', 10)).rejects.toMatchObject({ code: '42703' });
  });
});

describe('the Interested replies of each version', () => {
  it('counts them by the version the answered email was', async () => {
    h.labels.mockResolvedValue(new Map([['e1', label('not_now')], ['e2', label('interested')], ['e3', label('interested')]]));
    expect(await interestedByVersion('ca', 'cb')).toEqual({ a: 0, b: 2 });
    expect(h.calls[0]).toMatchObject({ table: 'email_messages', filters: ['campaign_id in ca,cb', 'replied_at not is null'] });
    expect(h.calls[1]).toMatchObject({ table: 'email_inbox_events', filters: ['kind=reply', 'message_id in m1,m2,m3'] });
    // Only replies to the two versions are asked about.
    expect(h.labels).toHaveBeenCalledWith('campaign', ['e1', 'e2', 'e3']);
  });

  it('cannot tell when no reply of the test has a label: that is not "nobody is interested"', async () => {
    h.labels.mockResolvedValue(new Map());
    expect(await interestedByVersion('ca', 'cb')).toBeNull();
  });

  it('cannot tell when nobody answered, or something could not be read, and never fails', async () => {
    h.answer = () => ({ data: [], error: null });
    expect(await interestedByVersion('ca', 'cb')).toBeNull();
    h.answer = () => ({ data: null, error: { code: '42P01' } });
    expect(await interestedByVersion('ca', 'cb')).toBeNull();
    h.answer = () => { throw new Error('offline'); };
    expect(await interestedByVersion('ca', 'cb')).toBeNull();
    expect(h.labels).not.toHaveBeenCalled();
  });
});
