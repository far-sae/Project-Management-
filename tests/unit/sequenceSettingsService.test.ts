import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ updates: [] as Array<{ table: string; row: Record<string, unknown>; id?: unknown }> }));
vi.mock('@/services/supabase/config', () => ({
  supabase: {
    from: (table: string) => ({
      update: (row: Record<string, unknown>) => ({
        eq: async (_col: string, id: unknown) => { h.updates.push({ table, row, id }); return { error: null }; },
      }),
    }),
  },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined } }));

import { pickWinner, updateSequence } from '@/services/supabase/emailSequences';

beforeEach(() => { h.updates = []; });

describe('sequence settings', () => {
  it('saves the sending days and hours, each day once and in order', async () => {
    await updateSequence('s1', {
      schedule: { scheduleEnabled: true, sendDays: [5, 1, 1, 3], sendStartHour: 9, sendEndHour: 17, timeZone: 'Europe/London', usePersonTimeZone: true },
    });
    expect(h.updates[0].row).toMatchObject({
      schedule_enabled: true, send_days: [1, 3, 5], send_start_hour: 9, send_end_hour: 17, time_zone: 'Europe/London', use_person_time_zone: true,
    });
  });

  it('saves the stop rules', async () => {
    await updateSequence('s1', { stopRules: { onMeeting: true, onLeadStatuses: ['unqualified', 'connected'] } });
    expect(h.updates[0].row).toMatchObject({ stop_on_meeting: true, stop_on_lead_statuses: ['unqualified', 'connected'] });
  });

  it('picks an A/B winner, and can go back to half and half', async () => {
    await pickWinner('st1', 'b');
    await pickWinner('st1', null);
    expect(h.updates.map((u) => [u.table, u.row.ab_winner, u.id])).toEqual([
      ['email_sequence_steps', 'b', 'st1'], ['email_sequence_steps', null, 'st1'],
    ]);
  });
});
