// Time tracking counts hours the same way Attendance and Payroll do (one
// shared count), in the company time zone, and a payroll warning's "Fix it"
// link opens the shift for editing.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => {
  const entries = [
    {
      entryId: 'e1', organizationId: 'org1', userId: 'sam', userName: 'Sam', notes: null,
      // 08:00–10:00 UTC is 13:30–15:30 in Kolkata.
      clockedInAt: new Date('2026-12-01T08:00:00Z'), clockedOutAt: new Date('2026-12-01T10:00:00Z'),
      durationSeconds: 7200, createdAt: new Date('2026-12-01T08:00:00Z'), updatedAt: new Date('2026-12-01T08:00:00Z'),
    },
    {
      // Nobody clocked out: counted up to now, marked open.
      entryId: 'e2', organizationId: 'org1', userId: 'priya', userName: 'Priya Nair', notes: null,
      clockedInAt: new Date(Date.now() - 3 * 3600_000), clockedOutAt: null,
      durationSeconds: null, createdAt: new Date(), updatedAt: new Date(),
    },
  ];
  return {
    leavers: [] as unknown[],
    updateEntry: vi.fn(),
    time: {
      loading: false,
      entries,
      ownEntries: [] as unknown[],
      openEntry: null,
      clockIn: () => {},
      clockOut: () => {},
      updateEntry: (...a: unknown[]) => h.updateEntry(...a),
      fixEntry: (...a: unknown[]) => h.updateEntry(...a),
      entryChanges: async () => [],
      deleteEntry: () => {},
      canViewAll: true,
      isOwner: true,
      canEditEntries: true,
    },
    scope: {
      inScope: () => true, scopedUserIds: null, unassigned: [], assign: () => {}, assignAllUnassignedToSelected: () => {},
      available: false, loading: false, waiting: false, workspaceOf: () => null, canAssign: true, label: null,
      figureNote: null, error: null,
    },
    org: {
      organization: { organizationId: 'org1', members: [], settings: { companyTimeZone: 'Asia/Kolkata' } },
      isOwner: true,
      isAdmin: true,
    },
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useTimeTracking', () => ({ useTimeTracking: () => h.time }));
vi.mock('@/hooks/useHrWorkspacePeople', () => ({ useHrWorkspacePeople: () => h.scope }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'tom', displayName: 'Tom Okafor' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/services/supabase/hrLeavers', () => ({ listHrLeavers: async () => h.leavers }));

import { TimeTracking } from '@/pages/TimeTracking';

const openTab = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name }));

beforeEach(() => {
  h.leavers = [];
  h.time.isOwner = true;
  h.org.isOwner = true;
  h.updateEntry.mockReset().mockResolvedValue(undefined);
  window.history.replaceState(null, '', '/hr?tab=time-tracking');
});
afterEach(cleanup);

describe('Time tracking hours', () => {
  it('counts a shift with no clock-out up to now and marks it open', () => {
    render(<TimeTracking />);
    openTab('Everyone');
    const totals = screen.getByRole('list');
    const priya = within(totals).getAllByRole('listitem').find((li) => within(li).queryByText('Priya Nair'))!;
    // Three hours so far, not nothing.
    expect(within(priya).getByText(/^(2h 59m|3h 0m)$/)).toBeTruthy();
    expect(within(priya).getByText('open')).toBeTruthy();
    const sam = within(totals).getAllByRole('listitem').find((li) => within(li).queryByText('Sam'))!;
    expect(within(sam).getByText('2h 0m')).toBeTruthy();
    expect(within(sam).queryByText('open')).toBeNull();
  });

  it('shows clock times in the company time zone', () => {
    render(<TimeTracking />);
    openTab('Everyone');
    const row = screen.getAllByRole('row').find((r) => within(r).queryByText('Sam'))!;
    expect(within(row).getByText('Dec 1, 1:30 PM')).toBeTruthy();
    expect(within(row).getByText('Dec 1, 3:30 PM')).toBeTruthy();
  });

  it('opens the shift named in the address for fixing, and saves the time in the company zone', async () => {
    window.history.replaceState(null, '', '/hr?tab=time-tracking&fix=e2');
    render(<TimeTracking />);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Fix time')).toBeTruthy();
    expect(within(dialog).getByText(/Asia\/Kolkata/)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Clocked in/), { target: { value: '2026-12-01T10:00' } });
    fireEvent.change(within(dialog).getByLabelText(/Clocked out/), { target: { value: '2026-12-01T18:00' } });
    fireEvent.change(within(dialog).getByLabelText('Reason'), { target: { value: 'Forgot to clock out' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.updateEntry).toHaveBeenCalledTimes(1));
    const [id, payload] = h.updateEntry.mock.calls[0] as [string, { clockedOutAt: Date }];
    expect(id).toBe('e2');
    // 18:00 in Kolkata is 12:30 UTC.
    expect(payload.clockedOutAt.toISOString()).toBe('2026-12-01T12:30:00.000Z');
  });
});

// A long list of time entries: 25 to a page, newest first, with a day to
// choose. The totals still add up every entry, not only the page on screen.
describe('Time tracking: a long list of entries', () => {
  // One hour a day for Sam, 1 to 30 November, 06:00–07:00 UTC (11:30 in Kolkata).
  const month = Array.from({ length: 30 }, (_, i) => {
    const start = new Date(Date.UTC(2026, 10, i + 1, 6, 0));
    return {
      entryId: `m${i + 1}`, organizationId: 'org1', userId: 'sam', userName: 'Sam', notes: null,
      clockedInAt: start, clockedOutAt: new Date(start.getTime() + 3600_000),
      durationSeconds: 3600, createdAt: start, updatedAt: start,
    };
  });
  let before: { entries: unknown; ownEntries: unknown };
  beforeEach(() => {
    before = { entries: h.time.entries, ownEntries: h.time.ownEntries };
    // Given oldest first: the page puts the newest first itself.
    (h.time as { entries: unknown }).entries = month;
  });
  afterEach(() => {
    (h.time as { entries: unknown }).entries = before.entries;
    h.time.ownEntries = before.ownEntries as unknown[];
  });
  const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

  it('"Everyone" shows 25 entries, newest first, and Next shows the rest; the totals count all 30', () => {
    render(<TimeTracking />);
    openTab('Everyone');
    expect(rows()).toHaveLength(25);
    expect(within(rows()[0]).getByText('Nov 30, 11:30 AM')).toBeTruthy();
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    const sam = within(screen.getByRole('list')).getAllByRole('listitem')[0];
    expect(within(sam).getByText('30h 0m')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(rows()).toHaveLength(5);
    expect(within(rows()[4]).getByText('Nov 1, 11:30 AM')).toBeTruthy();
    expect(within(within(screen.getByRole('list')).getAllByRole('listitem')[0]).getByText('30h 0m')).toBeTruthy();
  });

  it('"Show a day" shows only the entries of that day, on the company clock', () => {
    render(<TimeTracking />);
    openTab('Everyone');
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-11-05' } });
    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]).getByText('Nov 5, 11:30 AM')).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Pages of time entries' })).toBeNull();
    // The totals are for the dates picked above, not for the day shown.
    expect(within(within(screen.getByRole('list')).getAllByRole('listitem')[0]).getByText('30h 0m')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-12-05' } });
    expect(screen.getByText('No time entry on 5 Dec 2026.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all days' }));
    expect(rows()).toHaveLength(25);
  });

  it('"My hours" has pages and a day to choose too', () => {
    h.time.ownEntries = month;
    render(<TimeTracking />);
    expect(rows()).toHaveLength(25);
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(rows()).toHaveLength(5);
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-11-20' } });
    expect(rows()).toHaveLength(1);
    expect(within(rows()[0]).getByText('Nov 20, 11:30 AM')).toBeTruthy();
  });
});

// Priya Nair left the company with her shift still open. She is never shown
// as on the clock, and her open shift adds no hours.
describe('Time tracking: somebody who left with a shift still open', () => {
  beforeEach(() => {
    h.leavers = [{ userId: 'priya', displayName: 'Priya Nair', recordedAt: new Date() }];
  });

  it('shows the owner a note and Fix time, never "on the clock"', async () => {
    render(<TimeTracking />);
    openTab('Everyone');
    const row = await waitFor(() => {
      const found = screen.getAllByRole('row').find((r) => within(r).queryByText('Left the company — shift still open'));
      if (!found) throw new Error('not yet');
      return found;
    });
    expect(within(row).getByText('Priya Nair')).toBeTruthy();
    expect(within(row).queryByText('on the clock')).toBeNull();
    expect(within(row).getByRole('button', { name: 'Fix time of Priya Nair' })).toBeTruthy();
    // The open shift adds no hours: Priya is not in the totals with hours up to now.
    expect(screen.queryByText('Currently on the clock')).toBeNull();
    expect(screen.queryByText('open')).toBeNull();
  });

  it('hides the row from everybody but the owner', async () => {
    h.time.isOwner = false;
    h.org.isOwner = false;
    render(<TimeTracking />);
    openTab('Everyone');
    await waitFor(() => expect(screen.queryByText('Priya Nair')).toBeNull());
    expect(screen.getAllByText('Sam').length).toBeGreaterThan(0);
  });
});
