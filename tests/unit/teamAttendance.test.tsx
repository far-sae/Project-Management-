import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const now = new Date();
// Two hours ago, but never before today's midnight: the page only counts
// today's entries, so a plain "2 hours ago" failed between 00:00 and 02:00.
const clockedInToday = () => {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return new Date(Math.max(now.getTime() - 2 * 3600_000, midnight));
};
const h = vi.hoisted(() => ({ entries: [] as unknown[], settings: {} as Record<string, unknown> }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    organization: {
      organizationId: 'o1',
      settings: h.settings,
      members: [
        { userId: 'ana', displayName: 'Ana', email: 'a@x.io', status: 'active', role: 'member' },
        { userId: 'ben', displayName: 'Ben', email: 'b@x.io', status: 'active', role: 'member' },
        { userId: 'old', displayName: 'Gone', email: 'g@x.io', status: 'removed', role: 'member' },
      ],
    },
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
  };
});

import { TeamAttendance } from '@/components/hr/TeamAttendance';

afterEach(() => {
  cleanup();
  h.settings = {};
});

describe('TeamAttendance', () => {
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
