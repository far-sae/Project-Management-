import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/services/supabase/config', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined } }));

import {
  listSequenceStats, listStepStats, pauseEnrollments, resumeEnrollments, removeEnrollments, mapEnrollmentRow,
} from '@/services/supabase/emailSequences';

beforeEach(() => rpc.mockReset());

describe('sequence numbers', () => {
  it('reads the list numbers in one call, keyed by sequence', async () => {
    rpc.mockResolvedValue({
      data: [{
        sequence_id: 's1', steps: 3, people: 10, active: 4, paused: 1, finished: 2, replied: 1, bounced: 1,
        unsubscribed: 1, stopped: 0, sent: 12, delivered: 11, opened: 5, clicked: 2, replied_messages: 1,
      }],
      error: null,
    });
    const stats = await listSequenceStats('o1', 'w1');
    expect(rpc).toHaveBeenCalledWith('email_sequence_list_stats', { p_org: 'o1', p_workspace: 'w1' });
    expect(stats.s1).toMatchObject({ steps: 3, active: 4, paused: 1, finished: 2, delivered: 11, opened: 5, clicked: 2, repliedMessages: 1 });
  });

  it('gives null when the database has not had 255, so the page can fall back', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    expect(await listSequenceStats('o1', null)).toBeNull();
  });

  it('reads each step by version', async () => {
    rpc.mockResolvedValue({
      data: [
        { step_index: 0, variant: 'a', sent: 4, delivered: 3, opened: 1, opened_auto: 1, clicked: 1, replied: 1, bounced: 1, unsubscribed: 0 },
        { step_index: 0, variant: 'b', sent: 2, delivered: 2, opened: 2, opened_auto: 0, clicked: 0, replied: 0, bounced: 0, unsubscribed: 0 },
      ],
      error: null,
    });
    const steps = await listStepStats('s1');
    expect(steps[0].a?.sent).toBe(4);
    expect(steps[0].b?.opened).toBe(2);
    expect(steps[0].total.sent).toBe(6);
    expect(steps[0].total.openedAuto).toBe(1);
  });

  it('gives no step numbers rather than failing the editor', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'gone' } });
    expect(await listStepStats('s1')).toEqual({});
  });
});

describe('many people at once', () => {
  it('pauses, picks up and removes through the database', async () => {
    rpc.mockResolvedValue({ data: 2, error: null });
    expect(await pauseEnrollments(['e1', 'e2'])).toBe(2);
    expect(rpc).toHaveBeenLastCalledWith('pause_sequence_enrollments', { p_ids: ['e1', 'e2'] });
    await resumeEnrollments(['e1']);
    expect(rpc).toHaveBeenLastCalledWith('resume_sequence_enrollments', { p_ids: ['e1'] });
    await removeEnrollments(['e2']);
    expect(rpc).toHaveBeenLastCalledWith('stop_sequence_enrollments', { p_ids: ['e2'] });
  });

  it('passes a refusal on', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'You cannot change these people.' } });
    await expect(pauseEnrollments(['e1'])).rejects.toBeTruthy();
  });

  it('reads when the first email went out and when a person was paused', () => {
    const e = mapEnrollmentRow({
      id: 'e1', sequence_id: 's1', organization_id: 'o1', contact_id: null, to_email: 'sam@northwind.example', to_name: null,
      merge_data: null, account_id: null, current_step: 1, next_due_at: null, last_message_id: null, status: 'paused',
      stop_reason: null, stopped_at: null, created_at: '2026-01-01T00:00:00Z', pinned_at: '2026-01-02T00:00:00Z', paused_at: '2026-01-03T00:00:00Z',
    });
    expect(e.pinnedAt?.toISOString()).toBe('2026-01-02T00:00:00.000Z');
    expect(e.pausedAt?.toISOString()).toBe('2026-01-03T00:00:00.000Z');
  });
});
