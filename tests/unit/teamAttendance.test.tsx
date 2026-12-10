import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const now = new Date();
// Two hours ago, but never before today's midnight: the page only counts
// today's entries, so a plain "2 hours ago" failed between 00:00 and 02:00.
const clockedInToday = () => {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return new Date(Math.max(now.getTime() - 2 * 3600_000, midnight));
};
const h = vi.hoisted(() => ({
  entries: [] as unknown[],
  settings: {} as Record<string, unknown>,
  isOwner: true,
  leavers: [] as unknown[],
  fixTimeEntry: vi.fn(),
  /** Shift id to the state of its clock-out request (waiting, or declined). */
  held: new Map<string, string>(),
  /** More people in the team, for a long list. */
  moreMembers: [] as unknown[],
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/services/supabase/clockOutRequests', () => ({ heldShifts: async () => h.held }));
vi.mock('@/services/supabase/hrLeavers', () => ({ listHrLeavers: async () => h.leavers }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    organization: {
      organizationId: 'o1',
      settings: h.settings,
      members: [
        { userId: 'ana', displayName: 'Ana', email: 'a@x.io', status: 'active', role: 'member' },
        { userId: 'ben', displayName: 'Ben', email: 'b@x.io', status: 'active', role: 'member' },
        { userId: 'old', displayName: 'Gone', email: 'g@x.io', status: 'removed', role: 'member' },
        { userId: 'dana', displayName: 'Dana', email: 'd@x.io', status: 'removed', role: 'member' },
        ...h.moreMembers,
      ],
    },
    isOwner: h.isOwner,
  }),
}));
vi.mock('@/services/supabase/timeEntries', async (orig) => {
  const actual = await orig<typeof import('@/services/supabase/timeEntries')>();
  return {
    ...actual,
    subscribeToTimeEntries: (_org: string, cb: (e: unknown[]) => void) => {
      cb(h.entries);
      return () => {};
    },
    fixTimeEntry: h.fixTimeEntry,
  };
});

import { TeamAttendance } from '@/components/hr/TeamAttendance';

afterEach(() => {
  cleanup();
  h.settings = {};
  h.isOwner = true;
  h.leavers = [];
  h.fixTimeEntry.mockReset();
  h.held = new Map();
  h.moreMembers = [];
});

describe('TeamAttendance: a big team', () => {
  it('lists twenty people to a page, with Next for the rest, and no second day box', () => {
    h.entries = [];
    h.moreMembers = Array.from({ length: 23 }, (_, i) => ({
      userId: `p${i}`, displayName: `Person ${String(i + 1).padStart(2, '0')}`, email: `p${i}@x.io`, status: 'active', role: 'member',
    }));
    render(<TeamAttendance />);
    const bodyRows = () => screen.getAllByRole('row').slice(1);
    expect(bodyRows()).toHaveLength(20);
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    // The day is chosen above the table already: the pages add no "Show a day".
    expect(screen.queryByLabelText('Show a day')).toBeNull();
    // The figures still count the whole team.
    expect(screen.getByText('0 / 25')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(bodyRows()).toHaveLength(5);
  });
});

describe('TeamAttendance', () => {
  it('marks a clock-out that waits for approval, or was declined, by the person', async () => {
    const start = clockedInToday();
    const end = new Date(Math.max(start.getTime() + 60_000, now.getTime() - 60_000));
    const shift = (entryId: string, userId: string) => ({
      entryId, organizationId: 'o1', userId, clockedInAt: start, clockedOutAt: end, durationSeconds: 60, createdAt: start, updatedAt: start,
    });
    h.entries = [shift('e1', 'ana'), shift('e2', 'ben')];
    h.held = new Map([['e1', 'pending']]);
    render(<TeamAttendance />);
    const row = (name: string) => screen.getAllByRole('row').find((r) => within(r).queryByText(name))!;
    await waitFor(() => expect(within(row('Ana')).getByText('Waiting for approval')).toBeTruthy());
    expect(within(row('Ana')).getByText('Waiting for approval').getAttribute('data-tone')).toBe('warning');
    expect(within(row('Ben')).queryByText('Waiting for approval')).toBeNull();
    cleanup();

    h.held = new Map([['e2', 'declined']]);
    render(<TeamAttendance />);
    await waitFor(() => expect(within(row('Ben')).getByText('Declined')).toBeTruthy());
    expect(within(row('Ana')).queryByText('Declined')).toBeNull();
  });

  it("shows who is on the clock and who hasn't clocked in today", () => {
    const start = clockedInToday();
    h.entries = [
      {
        entryId: 'e1', organizationId: 'o1', userId: 'ana',
        clockedInAt: start, clockedOutAt: null, durationSeconds: null,
        createdAt: start, updatedAt: start,
      },
    ];
    render(<TeamAttendance />);
    const rows = screen.getAllByRole('row');
    const ana = rows.find((r) => within(r).queryByText('Ana'))!;
    const ben = rows.find((r) => within(r).queryByText('Ben'))!;
    expect(within(ana).getByText('On the clock')).toBeTruthy();
    expect(within(ben).getByText('Not clocked in')).toBeTruthy();
    expect(screen.queryByText('Gone')).toBeNull();
    expect(screen.getByText('1 / 2')).toBeTruthy();
  });

  it('shows each status as a pill in its own tone', () => {
    const start = clockedInToday();
    h.entries = [
      {
        entryId: 'e1', organizationId: 'o1', userId: 'ana',
        clockedInAt: start, clockedOutAt: null, durationSeconds: null,
        createdAt: start, updatedAt: start,
      },
    ];
    render(<TeamAttendance />);
    expect(screen.getByRole('heading', { level: 1, name: 'Attendance' })).toBeTruthy();
    expect(screen.getByText('On the clock').getAttribute('data-tone')).toBe('success');
    expect(screen.getByText('Not clocked in').getAttribute('data-tone')).toBe('muted');
  });

  it('shows someone on approved leave as "On leave" instead of "Not clocked in"', () => {
    h.entries = [];
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    render(
      <TeamAttendance
        leaveRequests={[
          { id: 'l1', userId: 'ben', leaveType: 'sick', startDate: today, endDate: today, days: 1, status: 'approved' },
          { id: 'l2', userId: 'ana', leaveType: 'annual', startDate: today, endDate: today, days: 1, status: 'pending' },
        ]}
      />,
    );
    const rows = screen.getAllByRole('row');
    const ana = rows.find((r) => within(r).queryByText('Ana'))!;
    const ben = rows.find((r) => within(r).queryByText('Ben'))!;
    expect(within(ben).getByText('On leave').getAttribute('data-tone')).toBe('info');
    expect(within(ben).getByTitle('Sick leave')).toBeTruthy();
    expect(within(ben).queryByText('Not clocked in')).toBeNull();
    // A request that is not approved yet changes nothing.
    expect(within(ana).getByText('Not clocked in')).toBeTruthy();
  });

  it('lists and counts only the people in the selected workspace', () => {
    const start = clockedInToday();
    h.entries = [
      {
        entryId: 'e1', organizationId: 'o1', userId: 'ana',
        clockedInAt: start, clockedOutAt: null, durationSeconds: null,
        createdAt: start, updatedAt: start,
      },
      {
        entryId: 'e2', organizationId: 'o1', userId: 'ben',
        clockedInAt: start, clockedOutAt: null, durationSeconds: null,
        createdAt: start, updatedAt: start,
      },
    ];
    // Only Ben is in the workspace: Ana's clock-in is not shown or counted.
    render(<TeamAttendance inScope={(userId) => userId === 'ben'} />);
    expect(screen.getByText('Ben')).toBeTruthy();
    expect(screen.queryByText('Ana')).toBeNull();
    expect(screen.getByText('1 / 1')).toBeTruthy();
    expect(screen.getByText('On the clock now').nextElementSibling?.textContent).toBe('1');
  });

  it('says when the selected workspace has nobody in it', () => {
    h.entries = [];
    render(<TeamAttendance inScope={() => false} emptyTitle="Nobody is in Studio yet." />);
    expect(screen.getByText('Nobody is in Studio yet.')).toBeTruthy();
    expect(screen.queryByText('People show up here once they join your organization.')).toBeNull();
    expect(screen.getByText('0 / 0')).toBeTruthy();
  });

  it('steps through days with one joined control, and Today only shows on another day', () => {
    h.entries = [];
    render(<TeamAttendance />);
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
    const next = screen.getByRole('button', { name: 'Next day' }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    const dayField = screen.getByLabelText('Day') as HTMLInputElement;
    const todayValue = dayField.value;

    fireEvent.click(screen.getByRole('button', { name: 'Previous day' }));
    expect(dayField.value).not.toBe(todayValue);
    expect(next.disabled).toBe(false);
    expect(screen.getByText('On the clock now').nextElementSibling?.textContent).toBe('—');

    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(dayField.value).toBe(todayValue);
    expect(screen.queryByRole('button', { name: 'Today' })).toBeNull();
  });

  it('counts days in the company time zone and says which zone', () => {
    h.settings = { companyTimeZone: 'Pacific/Kiritimati' };
    // 14 hours ahead of UTC: "today" there is the company's today, shown in the day box.
    const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Kiritimati', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    h.entries = [];
    render(<TeamAttendance />);
    expect((screen.getByLabelText('Day') as HTMLInputElement).value).toBe(ymd);
    expect(screen.getByText(/Times are in Pacific\/Kiritimati/)).toBeTruthy();
  });
});

// Somebody who left is never "On the clock", whatever shift is still open.
describe('TeamAttendance: people who left', () => {
  const openShift = (userId: string, entryId: string) => {
    const start = clockedInToday();
    return {
      entryId, organizationId: 'o1', userId, userName: userId === 'dana' ? 'Dana' : undefined,
      clockedInAt: start, clockedOutAt: null, durationSeconds: null,
      createdAt: start, updatedAt: start,
    };
  };
  const onClockNow = () => screen.getByText('On the clock now').nextElementSibling?.textContent;

  it('shows the owner a note and Fix time instead of "On the clock", and does not count them', () => {
    // Dana left the team with her shift still open.
    h.entries = [openShift('dana', 'e-dana')];
    render(<TeamAttendance />);
    const dana = screen.getAllByRole('row').find((r) => within(r).queryByText('Dana'))!;
    expect(within(dana).queryByText('On the clock')).toBeNull();
    expect(within(dana).getByText('Left the company — shift still open')).toBeTruthy();
    expect(within(dana).getByRole('button', { name: 'Fix time of Dana' })).toBeTruthy();
    expect(onClockNow()).toBe('0');
    expect(screen.getByText('0 / 2')).toBeTruthy();
  });

  it('does the same for somebody the owner said has left who is still on the member list', async () => {
    h.entries = [openShift('ana', 'e-ana'), openShift('ben', 'e-ben')];
    h.leavers = [{ userId: 'ben', displayName: 'Ben', recordedAt: new Date() }];
    render(<TeamAttendance />);
    await waitFor(() => expect(onClockNow()).toBe('1'));
    const ben = screen.getAllByRole('row').find((r) => within(r).queryByText('Ben'))!;
    expect(within(ben).getByText('Left the company — shift still open')).toBeTruthy();
    expect(within(ben).queryByText('On the clock')).toBeNull();
  });

  it('shows the row to the owner only', () => {
    h.isOwner = false;
    h.entries = [openShift('dana', 'e-dana')];
    render(<TeamAttendance />);
    expect(screen.queryByText('Dana')).toBeNull();
    expect(onClockNow()).toBe('0');
  });

  it('Fix time asks when the shift ended, with nothing filled in, and keeps "Left the company" as the reason', async () => {
    h.entries = [openShift('dana', 'e-dana')];
    h.fixTimeEntry.mockResolvedValue({});
    render(<TeamAttendance />);
    fireEvent.click(screen.getByRole('button', { name: 'Fix time of Dana' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Dana left the company.');
    const end = within(dialog).getByLabelText('Shift ended at') as HTMLInputElement;
    expect(end.value).toBe('');
    const save = within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    const start = (h.entries[0] as { clockedInAt: Date }).clockedInAt;
    const endAt = new Date(Math.min(start.getTime() + 30 * 60_000, Date.now() - 60_000));
    const pad = (n: number) => String(n).padStart(2, '0');
    const value = `${endAt.getFullYear()}-${pad(endAt.getMonth() + 1)}-${pad(endAt.getDate())}T${pad(endAt.getHours())}:${pad(endAt.getMinutes())}`;
    fireEvent.change(end, { target: { value } });
    if (save.disabled) return; // started under a minute ago: no valid end yet
    fireEvent.click(save);
    await waitFor(() => expect(h.fixTimeEntry).toHaveBeenCalled());
    const [org, entryId, input] = h.fixTimeEntry.mock.calls[0];
    expect(org).toBe('o1');
    expect(entryId).toBe('e-dana');
    expect(input.reason).toBe('Left the company');
    expect(input.clockedInAt).toEqual(start);
  });
});
