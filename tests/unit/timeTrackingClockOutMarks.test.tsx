// Time tracking: a shift whose end the person gave themselves ("forgot to
// clock out") carries a mark while it waits for approval or after it was
// declined. And the person's own card asks when and why for a shift they left
// open, in place of Clock out.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => {
  const shift = (entryId: string, userId: string, userName: string) => ({
    entryId, organizationId: 'org1', userId, userName, notes: null,
    clockedInAt: new Date('2026-12-07T09:00:00Z'), clockedOutAt: new Date('2026-12-07T17:30:00Z'),
    durationSeconds: 30600, createdAt: new Date('2026-12-07T09:00:00Z'), updatedAt: new Date('2026-12-07T09:00:00Z'),
  });
  return {
    held: new Map<string, string>(),
    send: vi.fn(),
    time: {
      loading: false,
      entries: [shift('e1', 'sam', 'Sam'), shift('e2', 'dana', 'Dana'), shift('e3', 'priya', 'Priya Nair')],
      ownEntries: [] as unknown[],
      openEntry: null as null | { entryId: string; clockedInAt: Date },
      clockIn: vi.fn(),
      clockOut: vi.fn(),
      forgot: false,
      sendForgotten: (...a: unknown[]) => h.send(...a),
      fixEntry: vi.fn(),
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
      organization: { organizationId: 'org1', members: [], settings: { companyTimeZone: 'Europe/London' } },
      isOwner: true,
      isAdmin: true,
    },
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/hooks/useTimeTracking', () => ({ useTimeTracking: () => h.time }));
vi.mock('@/hooks/useHrWorkspacePeople', () => ({ useHrWorkspacePeople: () => h.scope }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'tom', displayName: 'Tom Okafor' } }) }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/services/supabase/hrLeavers', () => ({ listHrLeavers: async () => [] }));
vi.mock('@/services/supabase/clockOutRequests', () => ({ heldShifts: async () => h.held }));

import { TimeTracking } from '@/pages/TimeTracking';

const openTab = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name }));
const row = (name: string) => screen.getAllByRole('row').find((r) => within(r).queryByText(name))!;

beforeEach(() => {
  h.held = new Map();
  h.time.openEntry = null;
  h.time.forgot = false;
  h.send.mockReset().mockResolvedValue({ id: 'r1' });
  h.time.clockOut.mockReset();
  window.history.replaceState(null, '', '/hr?tab=time-tracking');
});
afterEach(cleanup);

describe('Time tracking: a clock-out sent for approval', () => {
  it('marks the shift while it waits and after it was declined; other shifts have no mark', async () => {
    h.held = new Map([['e1', 'pending'], ['e2', 'declined']]);
    render(<TimeTracking embedded />);
    openTab('Everyone');
    await waitFor(() => expect(within(row('Sam')).getByText('Waiting for approval')).toBeTruthy());
    expect(within(row('Sam')).getByText('Waiting for approval').getAttribute('data-tone')).toBe('warning');
    expect(within(row('Dana')).getByText('Declined').getAttribute('data-tone')).toBe('danger');
    expect(within(row('Priya Nair')).queryByText('Waiting for approval')).toBeNull();
    expect(within(row('Priya Nair')).queryByText('Declined')).toBeNull();
  });
});

describe('Time tracking: the person left a shift open', () => {
  it('asks when they stopped and why, and does not offer Clock out', async () => {
    h.time.openEntry = { entryId: 'e9', clockedInAt: new Date('2026-12-07T09:00:00Z') };
    h.time.forgot = true;
    render(<TimeTracking embedded />);
    expect(screen.getByText('Did not clock out')).toBeTruthy();
    expect(screen.getByText('You did not clock out on Mon 7 Dec.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clock out' })).toBeNull();

    fireEvent.change(screen.getByLabelText('When did you stop working?'), { target: { value: '2026-12-07T17:30' } });
    fireEvent.change(screen.getByLabelText('Why did you not clock out?'), { target: { value: 'I left for the bus and did not press the button.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(h.send).toHaveBeenCalledWith(new Date('2026-12-07T17:30:00Z'), 'I left for the bus and did not press the button.'));
    expect(h.time.clockOut).not.toHaveBeenCalled();
  });

  it('a shift of today still ends with Clock out', () => {
    h.time.openEntry = { entryId: 'e9', clockedInAt: new Date(Date.now() - 3600_000) };
    render(<TimeTracking embedded />);
    expect(screen.getByRole('button', { name: 'Clock out' })).toBeTruthy();
    expect(screen.queryByText(/You did not clock out/)).toBeNull();
  });
});
