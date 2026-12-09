// HR → Me → hours: the person sees what became of the clock-outs they sent
// for approval (waiting, approved, or declined with the note), and the shift
// itself carries a small mark while its hours wait.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  shifts: vi.fn(),
  asks: vi.fn(),
  requests: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/services/supabase/myHr', () => ({
  listMyShifts: h.shifts,
  listMyTimeFixRequests: h.asks,
  askToFixTime: vi.fn(),
}));
vi.mock('@/services/supabase/clockOutRequests', () => ({ listMyClockOutRequests: h.requests }));

import { MyHoursTab } from '@/components/myHr/MyHoursTab';

// Local times, as the page shows them: Monday 7 December 2026, 09:00 to 17:30.
const IN = new Date(2026, 11, 7, 9, 0, 0);
const OUT = new Date(2026, 11, 7, 17, 30, 0);
const NOW = new Date(2026, 11, 8, 10, 0, 0);

const shift = (over: Record<string, unknown> = {}) => ({
  entryId: 'e1', projectName: null, notes: null, clockedInAt: IN, clockedOutAt: OUT, durationSeconds: 30600, editedAt: null, ...over,
});
const request = (over: Record<string, unknown> = {}) => ({
  id: 'r1', organizationId: 'org1', userId: 'sam', userName: 'Sam', entryId: 'e1',
  clockedInAt: IN, statedOutAt: OUT, reason: 'I left for the bus and did not press the button.', status: 'pending',
  decidedBy: null, decidedByName: null, decidedAt: null, decisionNote: null, finalOutAt: null, createdAt: NOW,
  ...over,
});

const show = () => render(<MyHoursTab organizationId="org1" userId="sam" />);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  h.shifts.mockReset().mockResolvedValue([shift()]);
  h.asks.mockReset().mockResolvedValue([]);
  h.requests.mockReset().mockResolvedValue([request()]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('My hours: clock-outs sent for approval', () => {
  it('lists the request with the time the person gave, the reason and "Waiting for approval"', async () => {
    show();
    const list = await screen.findByRole('region', { name: 'Your clock-out requests' });
    expect(h.requests).toHaveBeenCalledWith('org1', 'sam');
    expect(within(list).getByText(/Mon 7 Dec/)).toBeTruthy();
    expect(within(list).getByText(/You said you stopped at 17:30/)).toBeTruthy();
    expect(within(list).getByText('I left for the bus and did not press the button.')).toBeTruthy();
    expect(within(list).getByText('Waiting for approval')).toBeTruthy();
  });

  it('marks the shift itself while its hours wait', async () => {
    show();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Waiting for approval')).toBeTruthy();
  });

  it('a declined request says so, with the note and who wrote it', async () => {
    h.requests.mockResolvedValue([request({ status: 'declined', decisionNote: 'You were not in that day.', decidedByName: 'Priya Nair' })]);
    show();
    const list = await screen.findByRole('region', { name: 'Your clock-out requests' });
    expect(within(list).getByText('Declined')).toBeTruthy();
    expect(within(list).getByText(/Priya Nair: You were not in that day\./)).toBeTruthy();
    expect(within(await screen.findByRole('table')).getByText('Declined')).toBeTruthy();
  });

  it('an approved request says so, and the time when it was changed; the shift has no mark', async () => {
    h.shifts.mockResolvedValue([shift({ clockedOutAt: new Date(2026, 11, 7, 15, 30, 0) })]);
    h.requests.mockResolvedValue([request({
      status: 'approved', finalOutAt: new Date(2026, 11, 7, 15, 30, 0), decidedByName: 'Dana', decisionNote: 'The door log says 15:30.',
    })]);
    show();
    const list = await screen.findByRole('region', { name: 'Your clock-out requests' });
    expect(within(list).getByText('Approved')).toBeTruthy();
    expect(within(list).getByText(/Approved with 15:30/)).toBeTruthy();
    expect(within(list).getByText(/Dana: The door log says 15:30\./)).toBeTruthy();
    const table = await screen.findByRole('table');
    expect(within(table).queryByText('Approved')).toBeNull();
    expect(within(table).queryByText('Waiting for approval')).toBeNull();
  });

  it('the hours still show when the requests cannot be read, and there is no empty list', async () => {
    h.requests.mockRejectedValue(new Error('relation "hr_clock_out_requests" does not exist'));
    show();
    expect(await screen.findByRole('table')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Your clock-out requests' })).toBeNull();
    expect(screen.queryByText(/does not exist/)).toBeNull();
  });
});
