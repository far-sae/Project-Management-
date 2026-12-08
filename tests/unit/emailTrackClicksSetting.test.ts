import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ upserts: [] as Array<Record<string, unknown>>, answers: [] as Array<{ error: unknown }> }));
vi.mock('@/services/supabase/config', () => ({
  supabase: {
    from: () => ({
      upsert: async (row: Record<string, unknown>) => {
        h.upserts.push(row);
        return h.answers.shift() ?? { error: null };
      },
    }),
  },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: () => undefined } }));

import { saveEmailSettings } from '@/services/supabase/email';

const settings = {
  organizationId: 'o1',
  window: { enabled: true, startHour: 8, endHour: 18, days: [1, 2, 3, 4, 5], timezone: 'UTC' },
  jitterMinMs: 8000, jitterMaxMs: 25000, trackOpens: true, trackClicks: true,
};

beforeEach(() => { h.upserts = []; h.answers = []; });

describe('the click tracking switch', () => {
  it('is saved with the rest of the settings', async () => {
    await saveEmailSettings('o1', settings);
    expect(h.upserts[0]).toMatchObject({ track_opens: true, track_clicks: true });
  });

  it('is left out, and the rest saved, on a database that has not had 255', async () => {
    h.answers = [{ error: { code: 'PGRST204', message: "Could not find the 'track_clicks' column" } }, { error: null }];
    await saveEmailSettings('o1', settings);
    expect(h.upserts).toHaveLength(2);
    expect(h.upserts[1]).not.toHaveProperty('track_clicks');
    expect(h.upserts[1]).toMatchObject({ track_opens: true });
  });
});
