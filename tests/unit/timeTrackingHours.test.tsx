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

import { TimeTracking } from '@/pages/TimeTracking';

const openTab = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name }));

beforeEach(() => {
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
