// Fixing a shift (the owner, or a member with all of HR): a reason is needed,
// times in the future or before the start are refused on the spot, and every
// earlier fix of the shift is listed: "Changed by Sam on 7 Dec: 17:00 → 18:30
// (forgot to clock out)".
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => {
  const noop = () => undefined;
  const day = (d: number, hour: number, minute = 0) => new Date(2031, 11, d, hour, minute, 0);
  const entry = {
    entryId: 'e1',
    organizationId: 'org1',
    userId: 'tom',
    userName: 'Tom Okafor',
    notes: null,
    clockedInAt: day(7, 9),
    clockedOutAt: day(7, 18, 30),
    durationSeconds: 9.5 * 3600,
    createdAt: day(7, 9),
    updatedAt: day(7, 21),
  };
  return {
    day,
    entry,
    toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
    time: {
      loading: false,
      entries: [entry],
      ownEntries: [entry],
      openEntry: null,
      clockIn: noop,
      clockOut: noop,
      fixEntry: vi.fn(),
      entryChanges: vi.fn(),
      deleteEntry: noop,
      canViewAll: true,
      isOwner: true,
      canEditEntries: true,
    },
    scope: {
      inScope: () => true, scopedUserIds: null, unassigned: [], assign: noop, assignAllUnassignedToSelected: noop,
      available: true, loading: false, waiting: false, workspaceOf: () => null, canAssign: true,
      label: null, figureNote: null, error: null,
    },
  };
});

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useTimeTracking', () => ({ useTimeTracking: () => h.time }));
vi.mock('@/hooks/useHrWorkspacePeople', () => ({ useHrWorkspacePeople: () => h.scope }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'tom', displayName: 'Tom Okafor' } }) }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({ organization: { organizationId: 'org1', members: [] }, isOwner: true, isAdmin: true }),
}));

import { TimeTracking } from '@/pages/TimeTracking';

const NOW = new Date(2031, 11, 7, 22, 0, 0);

const openFix = async () => {
  render(<MemoryRouter><TimeTracking embedded /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Fix time' }));
  return screen.findByRole('dialog');
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  h.toast.success.mockReset();
  h.toast.error.mockReset();
  h.time.fixEntry.mockReset().mockResolvedValue(h.entry);
  h.time.entryChanges.mockReset().mockResolvedValue([
    {
      changeId: 'c1',
      entryId: 'e1',
      changedByName: 'Sam',
      changedAt: h.day(7, 21),
      oldClockedInAt: h.day(7, 9),
      newClockedInAt: h.day(7, 9),
      oldClockedOutAt: h.day(7, 17),
      newClockedOutAt: h.day(7, 18, 30),
      reason: 'forgot to clock out',
    },
  ]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the fix-time dialog', () => {
  it('lists every earlier change of the shift', async () => {
    const dialog = await openFix();
    expect(h.time.entryChanges).toHaveBeenCalledWith('e1');
    expect(await within(dialog).findByText('Changed by Sam on 7 Dec: 17:00 → 18:30 (forgot to clock out)')).toBeTruthy();
  });

  it('needs a reason before it saves', async () => {
    const dialog = await openFix();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Please say why you are changing the time.')).toBeTruthy();
    expect(h.time.fixEntry).not.toHaveBeenCalled();
  });

  it('refuses an end in the future on the spot', async () => {
    const dialog = await openFix();
    fireEvent.change(within(dialog).getByLabelText('Clocked out'), { target: { value: '2031-12-07T23:30' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'forgot to clock out' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('A shift cannot end in the future.')).toBeTruthy();
    expect(h.time.fixEntry).not.toHaveBeenCalled();
  });

  it('saves the new times with the reason', async () => {
    const dialog = await openFix();
    fireEvent.change(within(dialog).getByLabelText('Clocked out'), { target: { value: '2031-12-07T19:00' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'stayed for the delivery' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.time.fixEntry).toHaveBeenCalledTimes(1));
    const [entryId, input] = h.time.fixEntry.mock.calls[0];
    expect(entryId).toBe('e1');
    expect(input.reason).toBe('stayed for the delivery');
    expect((input.clockedInAt as Date).getTime()).toBe(h.day(7, 9).getTime());
    expect((input.clockedOutAt as Date).getTime()).toBe(h.day(7, 19).getTime());
    await waitFor(() => expect(h.toast.success).toHaveBeenCalled());
  });
});
