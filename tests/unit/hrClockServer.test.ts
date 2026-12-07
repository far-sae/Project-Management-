// Clock in, clock out and fixing a shift go to the database's own functions
// (249_hr_clock_safe.sql), which take the time from the server. The device's
// clock is never sent: a person cannot make hours by setting their PC clock.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/services/supabase/config', () => ({ supabase: { rpc: h.rpc, from: h.from } }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));

import {
  clockIn,
  clockOut,
  fixTimeEntry,
  getTimeEntryChanges,
} from '@/services/supabase/timeEntries';

const row = (over: Record<string, unknown> = {}) => ({
  entry_id: 'e1',
  organization_id: 'org1',
  user_id: 'sam',
  user_name: 'Sam',
  project_id: null,
  project_name: null,
  notes: null,
  clocked_in_at: '2031-12-07T09:00:00Z',
  clocked_out_at: null,
  duration_seconds: null,
  edited_by: null,
  edited_at: null,
  created_at: '2031-12-07T09:00:00Z',
  updated_at: '2031-12-07T09:00:00Z',
  auto_closed: false,
  ...over,
});

/** Every value sent to the database, flattened, to look for a time from the device. */
const sentValues = () => h.rpc.mock.calls.flatMap(([, args]) => Object.values(args ?? {}));
const looksLikeATime = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);

beforeEach(() => {
  h.rpc.mockReset();
  h.from.mockReset();
});

describe('clock in', () => {
  it('asks the database to start the shift and sends no time of its own', async () => {
    h.rpc.mockResolvedValue({ data: { entry: row(), already_open: false }, error: null });
    const result = await clockIn('org1', 'sam', 'Sam', { projectId: 'p1', projectName: 'Studio', notes: null });
    expect(h.rpc).toHaveBeenCalledWith('hr_clock_in', expect.objectContaining({ p_org: 'org1', p_project_id: 'p1', p_project_name: 'Studio' }));
    expect(sentValues().some(looksLikeATime)).toBe(false);
    expect(h.from).not.toHaveBeenCalled();
    expect(result.alreadyOpen).toBe(false);
    expect(result.entry.entryId).toBe('e1');
    expect(result.entry.clockedInAt.toISOString()).toBe('2031-12-07T09:00:00.000Z');
  });

  it('hands back the shift that is already open, and says so', async () => {
    h.rpc.mockResolvedValue({ data: { entry: row({ entry_id: 'open1' }), already_open: true }, error: null });
    const result = await clockIn('org1', 'sam', 'Sam');
    expect(result.alreadyOpen).toBe(true);
    expect(result.entry.entryId).toBe('open1');
  });

  it('passes a refusal on', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'You are not a member of this team.' } });
    await expect(clockIn('org1', 'sam', 'Sam')).rejects.toBeTruthy();
  });
});

describe('clock out', () => {
  it('asks the database to end the shift and sends no time of its own', async () => {
    h.rpc.mockResolvedValue({ data: { entry: row({ clocked_out_at: '2031-12-07T17:00:00Z', duration_seconds: 28800 }) }, error: null });
    const done = await clockOut('org1', 'e1', 'Wrapped up');
    expect(h.rpc).toHaveBeenCalledWith('hr_clock_out', expect.objectContaining({ p_org: 'org1', p_entry: 'e1', p_notes: 'Wrapped up' }));
    expect(sentValues().some(looksLikeATime)).toBe(false);
    expect(h.from).not.toHaveBeenCalled();
    expect(done?.clockedOutAt?.toISOString()).toBe('2031-12-07T17:00:00.000Z');
  });

  it('gives nothing back when the shift was already ended', async () => {
    h.rpc.mockResolvedValue({ data: { entry: null }, error: null });
    expect(await clockOut('org1', 'e1')).toBeNull();
  });
});

describe('fixing a shift', () => {
  const fix = {
    clockedInAt: new Date('2031-12-07T09:00:00Z'),
    clockedOutAt: new Date('2031-12-07T18:30:00Z'),
    notes: 'Late finish',
    reason: 'forgot to clock out',
  };

  it('goes through the database function, with the reason', async () => {
    h.rpc.mockResolvedValue({ data: row({ clocked_out_at: '2031-12-07T18:30:00Z' }), error: null });
    const fixed = await fixTimeEntry('org1', 'e1', fix);
    expect(h.rpc).toHaveBeenCalledWith('hr_fix_time_entry', {
      p_entry: 'e1',
      p_clocked_in_at: '2031-12-07T09:00:00.000Z',
      p_clocked_out_at: '2031-12-07T18:30:00.000Z',
      p_notes: 'Late finish',
      p_reason: 'forgot to clock out',
    });
    expect(h.from).not.toHaveBeenCalled();
    expect(fixed.clockedOutAt?.toISOString()).toBe('2031-12-07T18:30:00.000Z');
  });

  it('is refused without a reason, before anything is sent', async () => {
    await expect(fixTimeEntry('org1', 'e1', { ...fix, reason: '  ' })).rejects.toThrow('Please say why you are changing the time.');
    expect(h.rpc).not.toHaveBeenCalled();
  });
});

describe('the changes of a shift', () => {
  it('reads them newest first', async () => {
    const order = vi.fn().mockResolvedValue({
      data: [{
        change_id: 'c1',
        entry_id: 'e1',
        organization_id: 'org1',
        user_id: 'sam',
        changed_by: 'dana',
        changed_by_name: 'Dana',
        changed_at: '2031-12-07T21:00:00Z',
        old_clocked_in_at: '2031-12-07T09:00:00Z',
        new_clocked_in_at: '2031-12-07T09:00:00Z',
        old_clocked_out_at: '2031-12-07T17:00:00Z',
        new_clocked_out_at: '2031-12-07T18:30:00Z',
        reason: 'forgot to clock out',
      }],
      error: null,
    });
    const eq2 = vi.fn(() => ({ order }));
    const eq1 = vi.fn(() => ({ eq: eq2 }));
    h.from.mockReturnValue({ select: vi.fn(() => ({ eq: eq1 })) });

    const changes = await getTimeEntryChanges('org1', 'e1');
    expect(h.from).toHaveBeenCalledWith('time_entry_changes');
    expect(order).toHaveBeenCalledWith('changed_at', { ascending: false });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ changedByName: 'Dana', reason: 'forgot to clock out' });
    expect(changes[0].oldClockedOutAt?.toISOString()).toBe('2031-12-07T17:00:00.000Z');
    expect(changes[0].newClockedOutAt?.toISOString()).toBe('2031-12-07T18:30:00.000Z');
  });

  it('shows nothing rather than an error when the history cannot be read', async () => {
    const order = vi.fn().mockResolvedValue({ data: null, error: { message: 'relation "time_entry_changes" does not exist' } });
    h.from.mockReturnValue({ select: () => ({ eq: () => ({ eq: () => ({ order }) }) }) });
    expect(await getTimeEntryChanges('org1', 'e1')).toEqual([]);
  });
});
