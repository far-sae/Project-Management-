// HR → Attendance: the clock-outs people sent for approval ("I stopped at ...,
// because ..."). The owner and HR approve, change the time, or decline with a
// note. Nobody decides their own (the owner may).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  list: vi.fn(),
  decide: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  ready: vi.fn(),
  missing: false,
  internals: false,
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/supabase/clockOutRequests', () => ({
  listOpenClockOutRequests: h.list,
  decideClockOutRequest: h.decide,
  clockOutRequestsReady: h.ready,
  clockOutRequestsMissing: () => h.missing,
}));
vi.mock('@/hooks/useInternalsVisible', () => ({ useInternalsVisible: () => h.internals }));

import { ClockOutRequestsBox } from '@/components/hr/ClockOutRequestsBox';

const request = (over: Record<string, unknown> = {}) => ({
  id: 'r1', organizationId: 'org1', userId: 'sam', userName: 'Sam', entryId: 'e1',
  clockedInAt: new Date('2026-12-07T09:00:00Z'), statedOutAt: new Date('2026-12-07T17:30:00Z'),
  reason: 'I left for the bus and did not press the button.', status: 'pending',
  decidedBy: null, decidedByName: null, decidedAt: null, decisionNote: null, finalOutAt: null,
  createdAt: new Date('2026-12-08T08:31:00Z'),
  ...over,
});

const NOW = new Date('2026-12-08T09:00:00Z');

const show = (props: Partial<React.ComponentProps<typeof ClockOutRequestsBox>> = {}) =>
  render(<ClockOutRequestsBox organizationId="org1" timeZone="Europe/London" currentUserId="priya" isOwner={false} canChangeTime {...props} />);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  h.list.mockReset().mockResolvedValue([request()]);
  h.decide.mockReset().mockImplementation(async (_id: string, input: { decision: string; note?: string | null }) =>
    request({ status: input.decision, decisionNote: input.note ?? null, decidedByName: 'Priya Nair' }));
  h.toast.success.mockReset();
  h.toast.error.mockReset();
  h.ready.mockReset().mockResolvedValue(true);
  h.missing = false;
  h.internals = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ClockOutRequestsBox', () => {
  it('shows nothing while there is nothing to decide', async () => {
    h.list.mockResolvedValue([]);
    const { container } = show();
    await waitFor(() => expect(h.list).toHaveBeenCalledWith('org1'));
    expect(container.textContent).toBe('');
  });

  it('shows nothing when the list cannot be read (not this person\'s, or not set up)', async () => {
    h.list.mockRejectedValue(new Error('permission denied for table hr_clock_out_requests'));
    const { container } = show();
    await waitFor(() => expect(h.list).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });

  it('while the database file has not been run: the people who run the site are told, a customer sees nothing', async () => {
    h.list.mockResolvedValue([]);
    h.ready.mockResolvedValue(false);
    h.missing = true;
    const customer = show();
    await waitFor(() => expect(h.ready).toHaveBeenCalledWith('org1'));
    expect(customer.container.textContent).toBe('');
    customer.unmount();

    h.internals = true;
    show();
    expect(await screen.findByText(/Clock-out requests are not set up yet: run supabase\/crm_setup\.sql/)).toBeTruthy();
    expect(screen.getByText('Only you see this')).toBeTruthy();
  });

  it('says who, which day, the time they gave and why', async () => {
    show();
    const box = await screen.findByRole('region', { name: 'Clock-out requests' });
    expect(within(box).getByText('Sam')).toBeTruthy();
    expect(within(box).getByText(/Mon 7 Dec/)).toBeTruthy();
    expect(within(box).getByText(/Clocked in 09:00/)).toBeTruthy();
    expect(within(box).getByText(/stopped at 17:30/)).toBeTruthy();
    expect(within(box).getByText(/8h 30m/)).toBeTruthy();
    expect(within(box).getByText('I left for the bus and did not press the button.')).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Approve the clock-out of Sam' })).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Change the time for Sam' })).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Decline the clock-out of Sam' })).toBeTruthy();
  });

  it('Approve approves the time on the shift, and the request leaves the list', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve the clock-out of Sam' }));
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith('r1', { decision: 'approved' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Clock-out requests' })).toBeNull());
    expect(h.toast.success).toHaveBeenCalledWith('Approved');
  });

  it('Change the time: the right time on the company\'s clock, then it is approved', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Change the time for Sam' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Change the time')).toBeTruthy();
    // It starts with the time the person gave.
    const time = within(dialog).getByLabelText('Shift ended at') as HTMLInputElement;
    expect(time.value).toBe('2026-12-07T17:30');
    fireEvent.change(time, { target: { value: '2026-12-07T15:30' } });
    fireEvent.change(within(dialog).getByLabelText('Note for Sam (optional)'), { target: { value: 'The door log says 15:30.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve with this time' }));
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith('r1', {
      decision: 'approved', finalOutAt: new Date('2026-12-07T15:30:00Z'), note: 'The door log says 15:30.',
    }));
    expect(h.toast.success).toHaveBeenCalledWith('Approved');
  });

  it('Change the time is not offered to somebody without all of HR', async () => {
    show({ canChangeTime: false });
    await screen.findByRole('button', { name: 'Approve the clock-out of Sam' });
    expect(screen.queryByRole('button', { name: 'Change the time for Sam' })).toBeNull();
  });

  it('Decline needs a note; the request stays in the list as declined, with the note', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Decline the clock-out of Sam' }));
    const dialog = await screen.findByRole('dialog');
    const decline = within(dialog).getByRole('button', { name: 'Decline' }) as HTMLButtonElement;
    expect(decline.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Why are you declining?'), { target: { value: 'You were not in that day.' } });
    fireEvent.click(decline);
    await waitFor(() => expect(h.decide).toHaveBeenCalledWith('r1', { decision: 'declined', note: 'You were not in that day.' }));
    const box = await screen.findByRole('region', { name: 'Clock-out requests' });
    await waitFor(() => expect(within(box).getByText('Declined')).toBeTruthy());
    expect(within(box).getByText(/You were not in that day\./)).toBeTruthy();
    // It can still be approved later; it is not declined twice.
    expect(within(box).getByRole('button', { name: 'Approve the clock-out of Sam' })).toBeTruthy();
    expect(within(box).queryByRole('button', { name: 'Decline the clock-out of Sam' })).toBeNull();
  });

  it('nobody decides their own request; the owner may', async () => {
    h.list.mockResolvedValue([request({ userId: 'priya', userName: 'Priya Nair' })]);
    const first = show();
    const box = await screen.findByRole('region', { name: 'Clock-out requests' });
    expect(within(box).getByText('Somebody else must decide your own request.')).toBeTruthy();
    expect(within(box).queryByRole('button', { name: /Approve/ })).toBeNull();
    first.unmount();

    h.list.mockResolvedValue([request({ userId: 'olivia', userName: 'Olivia' })]);
    show({ currentUserId: 'olivia', isOwner: true });
    expect(await screen.findByRole('button', { name: 'Approve the clock-out of Olivia' })).toBeTruthy();
  });

  it('a refusal is said in plain words, and the request stays', async () => {
    h.decide.mockRejectedValue({ code: '42501', message: 'Only the owner and HR can decide this.' });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve the clock-out of Sam' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('Only the owner and HR can decide this.'));
    expect(screen.getByRole('region', { name: 'Clock-out requests' })).toBeTruthy();
  });
});
