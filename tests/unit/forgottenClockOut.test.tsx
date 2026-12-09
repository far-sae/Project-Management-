// Forgot to clock out: the person is asked when they stopped and why, in the
// clock of the top bar, and that is sent to the owner and HR. Nothing ends the
// shift for them, and "Clock out" (at the server's time, now) is not offered
// for a shift that was left open. While the database is older (265 not run)
// the clock works as it did.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  open: null as null | { entryId: string; clockedInAt: Date },
  getOpenEntryForUser: vi.fn(),
  subscribeToOwnShifts: vi.fn(),
  clockIn: vi.fn(),
  clockOut: vi.fn(),
  ready: vi.fn(),
  send: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  organization: {
    organization: { organizationId: 'org1', settings: { companyTimeZone: 'Europe/London' } },
    isAdmin: false, isViewer: false, isOwner: false,
  } as Record<string, unknown>,
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'sam', displayName: 'Sam', email: 'sam@example.com' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.organization }));
vi.mock('@/context/ProjectChromeContext', () => ({ useProjectChrome: () => ({ project: null }) }));
vi.mock('@/hooks/usePartOpen', () => ({ usePartOpen: () => () => true }));
vi.mock('@/services/supabase/timeEntries', () => ({
  getOpenEntryForUser: h.getOpenEntryForUser,
  subscribeToOwnShifts: h.subscribeToOwnShifts,
  clockIn: h.clockIn,
  clockOut: h.clockOut,
}));
vi.mock('@/services/supabase/clockOutRequests', () => ({
  clockOutRequestsReady: h.ready,
  sendClockOutRequest: h.send,
}));

import { useOwnClock } from '@/hooks/useOwnClock';
import { HeaderClock } from '@/components/time/HeaderClock';
import { ForgotClockOutForm } from '@/components/time/ForgotClockOutForm';
import { STOP_NEEDED, WHY_NEEDED } from '@/lib/clockOutRequest';

// Tuesday 8 December 2026, 08:30 in London. Sam clocked in on Monday at 09:00 and went home without clocking out.
const NOW = new Date('2026-12-08T08:30:00Z');
const MONDAY_9 = new Date('2026-12-07T09:00:00Z');
const REASON = 'I left for the bus and did not press the button.';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  h.open = { entryId: 'e1', clockedInAt: MONDAY_9 };
  h.getOpenEntryForUser.mockReset().mockImplementation(async () => h.open);
  h.subscribeToOwnShifts.mockReset().mockReturnValue(() => undefined);
  h.clockIn.mockReset();
  h.clockOut.mockReset().mockResolvedValue({ entryId: 'e1' });
  h.ready.mockReset().mockResolvedValue(true);
  h.send.mockReset().mockResolvedValue({ id: 'r1', status: 'pending' });
  h.toast.success.mockReset();
  h.toast.error.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useOwnClock: a shift that was left open', () => {
  it('says so, and sends the person\'s answer for approval', async () => {
    const { result } = renderHook(() => useOwnClock());
    await waitFor(() => expect(result.current.forgot).toBe(true));
    expect(h.ready).toHaveBeenCalledWith('org1');
    expect(result.current.timeZone).toBe('Europe/London');

    const stopped = new Date('2026-12-07T17:30:00Z');
    await act(async () => {
      await result.current.sendForgotten(stopped, REASON);
    });
    expect(h.send).toHaveBeenCalledWith('e1', stopped, REASON);
    expect(h.clockOut).not.toHaveBeenCalled();
    expect(result.current.openEntry).toBeNull();
    expect(result.current.forgot).toBe(false);
  });

  it('asks nothing for a shift of today', async () => {
    h.open = { entryId: 'e1', clockedInAt: new Date('2026-12-08T07:00:00Z') };
    const { result } = renderHook(() => useOwnClock());
    await waitFor(() => expect(result.current.openEntry).not.toBeNull());
    expect(result.current.forgot).toBe(false);
    expect(h.ready).not.toHaveBeenCalled();
  });

  it('asks nothing while the database is older: the clock works as before', async () => {
    h.ready.mockResolvedValue(false);
    const { result } = renderHook(() => useOwnClock());
    await waitFor(() => expect(h.ready).toHaveBeenCalled());
    expect(result.current.forgot).toBe(false);
  });
});

describe('ForgotClockOutForm', () => {
  const show = (onSend = vi.fn().mockResolvedValue(undefined)) => {
    render(<ForgotClockOutForm entry={{ clockedInAt: MONDAY_9 }} timeZone="Europe/London" onSend={onSend} />);
    return onSend;
  };

  it('says which day, and asks when and why', () => {
    show();
    expect(screen.getByText('You did not clock out on Mon 7 Dec.')).toBeTruthy();
    expect(screen.getByText(/You clocked in at 09:00/)).toBeTruthy();
    expect(screen.getByLabelText('When did you stop working?')).toBeTruthy();
    expect(screen.getByLabelText('Why did you not clock out?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeTruthy();
    // Nothing is filled in for the person.
    expect((screen.getByLabelText('When did you stop working?') as HTMLInputElement).value).toBe('');
  });

  it('does not send without a time or without a reason', () => {
    const onSend = show();
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(screen.getByRole('alert').textContent).toBe(STOP_NEEDED);
    fireEvent.change(screen.getByLabelText('When did you stop working?'), { target: { value: '2026-12-07T17:30' } });
    fireEvent.change(screen.getByLabelText('Why did you not clock out?'), { target: { value: 'forgot' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    expect(screen.getByRole('alert').textContent).toBe(WHY_NEEDED);
    expect(onSend).not.toHaveBeenCalled();
  });

  it('sends the time on the company\'s clock, and the reason', async () => {
    const onSend = show();
    fireEvent.change(screen.getByLabelText('When did you stop working?'), { target: { value: '2026-12-07T17:30' } });
    fireEvent.change(screen.getByLabelText('Why did you not clock out?'), { target: { value: `  ${REASON}  ` } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1));
    const [stopped, reason] = onSend.mock.calls[0];
    expect((stopped as Date).toISOString()).toBe('2026-12-07T17:30:00.000Z');
    expect(reason).toBe(REASON);
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Sent for approval. The owner or HR will look at it.'));
  });

  it('shows the server\'s own sentence when it refuses, and nothing raw', async () => {
    const onSend = show(vi.fn().mockRejectedValue({ code: '22023', message: 'A shift can be 24 hours at most.' }));
    fireEvent.change(screen.getByLabelText('When did you stop working?'), { target: { value: '2026-12-07T17:30' } });
    fireEvent.change(screen.getByLabelText('Why did you not clock out?'), { target: { value: REASON } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('A shift can be 24 hours at most.'));
    expect(onSend).toHaveBeenCalled();
  });

  it('a raw database error is never shown', async () => {
    show(vi.fn().mockRejectedValue({ code: 'PGRST202', message: 'Could not find the function public.hr_request_clock_out in the schema cache' }));
    fireEvent.change(screen.getByLabelText('When did you stop working?'), { target: { value: '2026-12-07T17:30' } });
    fireEvent.change(screen.getByLabelText('Why did you not clock out?'), { target: { value: REASON } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).not.toMatch(/schema cache|hr_request_clock_out/);
  });
});

describe('the clock in the top bar', () => {
  const pill = () => document.querySelector('[data-clock="pill"]') as HTMLElement;

  it('says "Did not clock out" and asks when and why; Clock out is not offered', async () => {
    render(<HeaderClock variant="pill" />);
    const button = await within(pill()).findByRole('button', { name: /You did not clock out/ });
    expect(button.textContent).toContain('Did not clock out');
    fireEvent.click(button);
    expect(await screen.findByText('You did not clock out on Mon 7 Dec.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clock out' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clock in' })).toBeNull();

    fireEvent.change(screen.getByLabelText('When did you stop working?'), { target: { value: '2026-12-07T17:30' } });
    fireEvent.change(screen.getByLabelText('Why did you not clock out?'), { target: { value: REASON } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(h.send).toHaveBeenCalledWith('e1', new Date('2026-12-07T17:30:00Z'), REASON));
    expect(h.clockOut).not.toHaveBeenCalled();
    // The shift is ended: the clock offers Clock in again.
    expect(await within(pill()).findByRole('button', { name: 'Clock in' })).toBeTruthy();
  });

  it('on a phone the icon says the same and opens the same form', async () => {
    render(<HeaderClock variant="icon" />);
    const icon = document.querySelector('[data-clock="icon"]') as HTMLElement;
    const button = await within(icon).findByRole('button', { name: /You did not clock out/ });
    fireEvent.click(button);
    expect(await screen.findByRole('button', { name: 'Send for approval' })).toBeTruthy();
  });

  it('works as before while the database is older', async () => {
    h.ready.mockResolvedValue(false);
    render(<HeaderClock variant="pill" />);
    const button = await within(pill()).findByRole('button', { name: /On the clock/ });
    fireEvent.click(button);
    expect(await screen.findByRole('button', { name: 'Clock out' })).toBeTruthy();
    expect(screen.queryByText(/You did not clock out/)).toBeNull();
  });
});
