// The browser's side of "forgot to clock out": the two database functions of
// 265, and the lists the person, the owner and HR read. While 265 has not been
// run nothing is asked of anybody and no error is shown.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));

vi.mock('@/services/supabase/config', () => ({ supabase: { rpc: h.rpc, from: h.from } }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import {
  clockOutRequestsMissing, clockOutRequestsReady, decideClockOutRequest, forgetClockOutRequestsReady, heldShifts, isClockOutRequestsMissing,
  listDecidedClockOutRequests, listMyClockOutRequests, listOpenClockOutRequests, sendClockOutRequest,
} from '@/services/supabase/clockOutRequests';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1', organization_id: 'org1', user_id: 'sam', user_name: 'Sam', entry_id: 'e1',
  clocked_in_at: '2026-12-07T09:00:00Z', stated_out_at: '2026-12-07T17:30:00Z',
  reason: 'I left for the bus and did not press the button.', status: 'pending',
  decided_by: null, decided_by_name: null, decided_at: null, decision_note: null, final_out_at: null,
  created_at: '2026-12-08T08:31:00Z',
  ...over,
});

/** A query that answers with `result` whatever is chained on it; the calls are kept. */
function query(result: { data?: unknown; error?: unknown; count?: number | null }) {
  const calls: Array<[string, unknown[]]> = [];
  const q: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'in', 'order', 'limit', 'range']) {
    q[name] = (...args: unknown[]) => {
      calls.push([name, args]);
      return q;
    };
  }
  q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null, ...result }).then(resolve);
  return { q, calls };
}

const MISSING_TABLE = { code: 'PGRST205', message: "Could not find the table 'public.hr_clock_out_requests' in the schema cache" };
const MISSING_FUNCTION = { code: 'PGRST202', message: 'Could not find the function public.hr_request_clock_out(p_entry, p_reason, p_stopped_at) in the schema cache' };

beforeEach(() => {
  h.rpc.mockReset();
  h.from.mockReset();
  forgetClockOutRequestsReady();
});

describe('isClockOutRequestsMissing', () => {
  it('knows the table and the functions that 265 makes', () => {
    expect(isClockOutRequestsMissing(MISSING_TABLE)).toBe(true);
    expect(isClockOutRequestsMissing(MISSING_FUNCTION)).toBe(true);
    expect(isClockOutRequestsMissing({ code: '42P01', message: 'relation "public.hr_clock_out_requests" does not exist' })).toBe(true);
    expect(isClockOutRequestsMissing({ code: '42883', message: 'function public.hr_decide_clock_out(uuid, text) does not exist' })).toBe(true);
  });

  it('does not take another failure for it', () => {
    expect(isClockOutRequestsMissing(null)).toBe(false);
    expect(isClockOutRequestsMissing({ code: '42501', message: 'Only the owner and HR can decide this.' })).toBe(false);
    expect(isClockOutRequestsMissing({ code: 'PGRST205', message: "Could not find the table 'public.something_else' in the schema cache" })).toBe(false);
  });
});

describe('clockOutRequestsReady', () => {
  it('is true once the table answers, and asks only once', async () => {
    const { q } = query({ data: [], error: null });
    h.from.mockReturnValue(q);
    expect(await clockOutRequestsReady('org1')).toBe(true);
    expect(await clockOutRequestsReady('org1')).toBe(true);
    expect(h.from).toHaveBeenCalledTimes(1);
    expect(h.from).toHaveBeenCalledWith('hr_clock_out_requests');
  });

  it('is false while 265 has not been run', async () => {
    h.from.mockReturnValue(query({ error: MISSING_TABLE }).q);
    expect(await clockOutRequestsReady('org1')).toBe(false);
    expect(clockOutRequestsMissing()).toBe(true);
  });

  it('is false on this device only (no team, no HR to ask)', async () => {
    expect(await clockOutRequestsReady('local-sam')).toBe(false);
    expect(h.from).not.toHaveBeenCalled();
  });

  it('asks again after a failure that says nothing about the table', async () => {
    h.from.mockReturnValueOnce(query({ error: { message: 'Failed to fetch' } }).q).mockReturnValueOnce(query({ data: [] }).q);
    expect(await clockOutRequestsReady('org1')).toBe(false);
    // Not known is not "missing": nobody is told to run a file because the network failed.
    expect(clockOutRequestsMissing()).toBe(false);
    expect(await clockOutRequestsReady('org1')).toBe(true);
    expect(clockOutRequestsMissing()).toBe(false);
  });
});

describe('sendClockOutRequest', () => {
  it('sends the shift, the time the person gave and the reason to the database', async () => {
    h.rpc.mockResolvedValue({ data: { entry: {}, request: row() }, error: null });
    const request = await sendClockOutRequest('e1', new Date('2026-12-07T17:30:00Z'), '  I left for the bus and did not press the button.  ');
    expect(h.rpc).toHaveBeenCalledWith('hr_request_clock_out', {
      p_entry: 'e1', p_stopped_at: '2026-12-07T17:30:00.000Z', p_reason: 'I left for the bus and did not press the button.',
    });
    expect(request).toMatchObject({ id: 'r1', entryId: 'e1', status: 'pending', userName: 'Sam' });
    expect(request.statedOutAt.toISOString()).toBe('2026-12-07T17:30:00.000Z');
  });

  it('passes a refusal on, with the database\'s own sentence', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'A shift cannot end in the future.' } });
    await expect(sendClockOutRequest('e1', new Date(), 'A long enough reason.')).rejects.toMatchObject({ message: 'A shift cannot end in the future.' });
  });
});

describe('the lists', () => {
  it('the person reads their own, newest first', async () => {
    const { q, calls } = query({ data: [row(), row({ id: 'r0', status: 'declined', decision_note: 'You were not in.', decided_by_name: 'Priya Nair' })] });
    h.from.mockReturnValue(q);
    const mine = await listMyClockOutRequests('org1', 'sam');
    expect(mine.map((r) => r.id)).toEqual(['r1', 'r0']);
    expect(mine[1]).toMatchObject({ status: 'declined', decisionNote: 'You were not in.', decidedByName: 'Priya Nair' });
    expect(calls).toContainEqual(['eq', ['organization_id', 'org1']]);
    expect(calls).toContainEqual(['eq', ['user_id', 'sam']]);
  });

  it('the owner and HR read the ones still to decide: waiting and declined, oldest first', async () => {
    const { q, calls } = query({ data: [row()] });
    h.from.mockReturnValue(q);
    const open = await listOpenClockOutRequests('org1');
    expect(open).toHaveLength(1);
    expect(calls).toContainEqual(['in', ['status', ['pending', 'declined']]]);
    expect(calls).toContainEqual(['order', ['created_at', { ascending: true }]]);
  });

  it('the owner and HR read the ones that were decided: approved and declined, the newest decision first', async () => {
    const { q, calls } = query({ data: [row({ status: 'approved', decided_by: 'priya', decided_by_name: 'Priya Nair', decided_at: '2026-12-08T09:05:00Z', final_out_at: '2026-12-07T17:30:00Z' })] });
    h.from.mockReturnValue(q);
    const decided = await listDecidedClockOutRequests('org1');
    expect(decided).toHaveLength(1);
    expect(decided[0]).toMatchObject({ status: 'approved', decidedByName: 'Priya Nair', decidedAt: new Date('2026-12-08T09:05:00Z') });
    expect(calls).toContainEqual(['eq', ['organization_id', 'org1']]);
    expect(calls).toContainEqual(['in', ['status', ['approved', 'declined']]]);
    expect(calls).toContainEqual(['order', ['decided_at', { ascending: false }]]);
    // A team that lives on this device only has none.
    expect(await listDecidedClockOutRequests('local-1')).toEqual([]);
  });

  it('are empty, without an error, while 265 has not been run', async () => {
    h.from.mockReturnValue(query({ error: MISSING_TABLE }).q);
    expect(await listMyClockOutRequests('org1', 'sam')).toEqual([]);
    expect(await listOpenClockOutRequests('org1')).toEqual([]);
    expect(await listDecidedClockOutRequests('org1')).toEqual([]);
    expect((await heldShifts('org1')).size).toBe(0);
  });

  it('heldShifts: the shifts whose hours wait (not approved yet, or declined)', async () => {
    h.from.mockReturnValue(query({ data: [{ entry_id: 'e1', status: 'pending' }, { entry_id: 'e2', status: 'declined' }] }).q);
    const held = await heldShifts('org1');
    expect([...held.entries()]).toEqual([['e1', 'pending'], ['e2', 'declined']]);
  });

  it('heldShifts throws on a real failure: pay is never worked out as if nothing waited', async () => {
    h.from.mockReturnValue(query({ error: { code: '500', message: 'boom' } }).q);
    await expect(heldShifts('org1')).rejects.toBeTruthy();
  });
});

describe('decideClockOutRequest', () => {
  it('approves the time that is on the shift', async () => {
    h.rpc.mockResolvedValue({ data: row({ status: 'approved', final_out_at: '2026-12-07T17:30:00Z', decided_by_name: 'Priya Nair' }), error: null });
    const done = await decideClockOutRequest('r1', { decision: 'approved' });
    expect(h.rpc).toHaveBeenCalledWith('hr_decide_clock_out', { p_request: 'r1', p_decision: 'approved', p_final_out: null, p_note: null });
    expect(done.status).toBe('approved');
    expect(done.finalOutAt?.toISOString()).toBe('2026-12-07T17:30:00.000Z');
  });

  it('approves with another time, and declines with a note', async () => {
    h.rpc.mockResolvedValue({ data: row({ status: 'approved' }), error: null });
    await decideClockOutRequest('r1', { decision: 'approved', finalOutAt: new Date('2026-12-07T15:30:00Z'), note: ' The door log says 15:30. ' });
    expect(h.rpc).toHaveBeenLastCalledWith('hr_decide_clock_out', {
      p_request: 'r1', p_decision: 'approved', p_final_out: '2026-12-07T15:30:00.000Z', p_note: 'The door log says 15:30.',
    });
    h.rpc.mockResolvedValue({ data: row({ status: 'declined' }), error: null });
    await decideClockOutRequest('r1', { decision: 'declined', note: 'You were not in that day.' });
    expect(h.rpc).toHaveBeenLastCalledWith('hr_decide_clock_out', {
      p_request: 'r1', p_decision: 'declined', p_final_out: null, p_note: 'You were not in that day.',
    });
  });
});
