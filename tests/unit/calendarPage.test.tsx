// Calendar page: a month grid of tasks by due date, coloured by urgency, and
// the meetings people booked on a booking page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { Booking } from '@/services/supabase/crmHub/booking';

const today = new Date();
const noon = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).toISOString();
const row = (id: string, title: string, extra: Record<string, unknown>) => ({
  task_id: id,
  project_id: 'p1',
  organization_id: 'org1',
  title,
  status: 'todo',
  due_date: noon(today),
  created_at: noon(today),
  updated_at: noon(today),
  ...extra,
});

// The signed-in user must be the same object on every render, as in the app:
// the page reloads its tasks whenever the user changes.
const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  user: { userId: 'me', displayName: 'Me', organizationId: 'org1' },
  /** Whether booking pages are open for the person (the plan, the CRM, the part on the Team page). */
  bookingOpen: false,
  workspace: undefined as { workspaceId: string; name: string } | undefined,
  link: { known: true, link: null as string | null },
  listCalendarBookings: vi.fn(),
  getBooking: vi.fn(),
  call: { state: { status: 'idle' }, actions: { startMeeting: vi.fn() } },
  toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useBookingOpen', () => ({ useBookingOpen: () => h.bookingOpen }));
vi.mock('@/hooks/useMyBookingLink', () => ({ useMyBookingLinkState: () => h.link }));
vi.mock('@/hooks/useCall', () => ({ useCall: () => h.call }));
vi.mock('@/services/supabase/crmHub/booking', () => ({ listCalendarBookings: h.listCalendarBookings, getBooking: h.getBooking }));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: h.user }),
}));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({ organization: { organizationId: 'org1', members: [{ userId: 'me', displayName: 'Me' }, { userId: 'dana', displayName: 'Dana' }] } }),
}));
vi.mock('@/hooks/useProjects', () => ({
  useProjects: () => ({ projects: [{ projectId: 'p1', name: 'Website' }] }),
}));
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const same = <T,>(x: T) => x;
  const all = [{ workspaceId: 'ws-1', name: 'Harbour Dental' }, { workspaceId: 'ws-2', name: 'Second Studio' }];
  return {
    useSelectedWorkspace: () => ({
      filterProjects: same, filterTasks: same, selected: h.workspace ?? null,
      // No workspace chosen is "All workspaces".
      isAll: !h.workspace, workspaces: all, workspacesKnown: true, preferredWorkspaceId: h.workspace?.workspaceId ?? 'ws-2',
    }),
  };
});
vi.mock('@/services/supabase/database', () => ({
  getOrganizationTasks: async () => [],
  TASKS_SAFE_SELECT: '*',
  taskHasLockPin: () => false,
}));
vi.mock('@/services/supabase', () => ({
  supabase: {
    from: () => ({
      select: () => ({ filter: async () => ({ data: h.rows, error: null }) }),
    }),
  },
}));

import { Calendar } from '@/pages/Calendar';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const monthTitle = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

const renderCalendar = () =>
  render(
    <MemoryRouter>
      <Calendar />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.rows = [
    row('t1', 'Fix the checkout', { urgent: true, priority: 'low' }),
    row('t2', 'Write the brief', { priority: 'medium' }),
  ];
  h.bookingOpen = false;
  h.workspace = undefined;
  h.link = { known: true, link: null };
  h.listCalendarBookings.mockResolvedValue([]);
  h.getBooking.mockResolvedValue(null);
  h.call.state = { status: 'idle' };
});
afterEach(cleanup);

describe('Calendar page', () => {
  it('names the month as the page title and counts this month’s tasks', async () => {
    renderCalendar();
    expect(screen.getByRole('heading', { level: 1, name: monthTitle(today) })).toBeTruthy();
    await screen.findByRole('button', { name: 'Fix the checkout' });
    expect(screen.getByText('Due this month').nextElementSibling?.textContent).toBe('2');
    const urgent = screen.getAllByText('Urgent').find((el) => el.tagName === 'DT');
    expect(urgent?.nextElementSibling?.textContent).toBe('1');
    expect(urgent?.nextElementSibling?.getAttribute('data-tone')).toBe('danger');
  });

  it('colours each task chip by its level and marks today', async () => {
    renderCalendar();
    const urgent = await screen.findByRole('button', { name: 'Fix the checkout' });
    expect(urgent.className).toContain('bg-destructive ');
    expect(screen.getByRole('button', { name: 'Write the brief' }).className).toContain('bg-warning-soft');
    const todayNumber = document.querySelector('[aria-current="date"]');
    expect(todayNumber?.textContent).toBe(String(today.getDate()));
  });

  it('shows a legend for the chip colours', async () => {
    renderCalendar();
    const legend = screen.getByRole('list', { name: 'Task colours' });
    expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Urgent', 'High', 'Medium', 'Low', 'Done',
    ]);
  });

  it('clicking a task opens its details', async () => {
    renderCalendar();
    fireEvent.click(await screen.findByRole('button', { name: 'Fix the checkout' }));
    const dialog = screen.getByRole('alertdialog');
    expect(within(dialog).getByText('Fix the checkout')).toBeTruthy();
    expect(within(dialog).getByText('Website')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'View in Project' })).toBeTruthy();
  });

  it('steps between months and comes back with Today', async () => {
    renderCalendar();
    await screen.findByRole('button', { name: 'Fix the checkout' });
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    const next = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    expect(screen.getByRole('heading', { level: 1, name: monthTitle(next) })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fix the checkout' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    expect(screen.getByRole('heading', { level: 1, name: monthTitle(prev) })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(screen.getByRole('button', { name: 'Fix the checkout' })).toBeTruthy();
  });
});

describe('Calendar page: the meetings people booked', () => {
  /** A time today, so it is on the month the page opens on. */
  const at = (hour: number, minute = 0) => new Date(today.getFullYear(), today.getMonth(), today.getDate(), hour, minute);
  const time = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const booking = (over: Partial<Booking> = {}): Booking => ({
    id: 'b1', contactId: 'lead-1', userId: 'me', title: 'Intro call', startsAt: at(10), endsAt: at(10, 30), name: 'Elena Rossi',
    email: 'elena@harbourdental.example', phone: null, answers: [{ question: 'Company', answer: '<b>Harbour</b> Dental' }],
    locationKind: 'video', locationDetail: '', roomName: 'crm:ws-1:room-1', meetingId: 'meeting-1', joinUrl: 'https://taskcalendar.co.uk/m/abc-defg-hij', status: 'booked', ...over,
  });
  const phoneCall = booking({ id: 'b2', name: 'Harbour Dental', userId: 'dana', contactId: null, startsAt: at(14), endsAt: at(14, 30), locationKind: 'phone', roomName: null, meetingId: null, joinUrl: null, phone: '+44 20 7946 0000', answers: [] });
  const chip = (b: Booking) => `Booking: ${b.name}, ${time(b.startsAt)}`;

  /** Stands for the Booking page: it says which of its tabs was asked for. */
  const BookingPlace = () => <p>the Booking page {useLocation().search}</p>;

  const renderAt = (path = '/calendar') =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/crm/contacts/:id" element={<p>the lead’s page</p>} />
          <Route path="/booking" element={<BookingPlace />} />
        </Routes>
      </MemoryRouter>,
    );

  beforeEach(() => {
    h.bookingOpen = true;
    h.workspace = { workspaceId: 'ws-1', name: 'Harbour Dental' };
    h.listCalendarBookings.mockResolvedValue([booking(), phoneCall]);
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
  });

  it('shows them as events, marked as bookings, with the time and who booked', async () => {
    renderAt();
    const event = await screen.findByRole('button', { name: chip(booking()) });
    expect(event.hasAttribute('data-booking')).toBe(true);
    expect(event.textContent).toBe(`${time(at(10))}Elena Rossi`);
    // Its own colour: never taken for a task.
    expect(event.className).toContain('bg-primary/10');
    expect(screen.getByRole('button', { name: 'Fix the checkout' }).hasAttribute('data-booking')).toBe(false);
    expect(screen.getByRole('button', { name: chip(phoneCall) })).toBeTruthy();
    // The legend says what the colour is, and the count is on top.
    expect(screen.getAllByText('Booked meeting').length).toBeGreaterThan(0);
    expect(screen.getByText('Booked meetings').nextElementSibling?.textContent).toBe('2');
    // The tasks are counted as before.
    expect(screen.getByText('Due this month').nextElementSibling?.textContent).toBe('2');
  });

  it('follows the selected workspace', async () => {
    const view = renderAt();
    await screen.findByRole('button', { name: chip(booking()) });
    expect(h.listCalendarBookings).toHaveBeenCalledTimes(1);
    const [workspace, from, to] = h.listCalendarBookings.mock.calls[0] as [string[], Date, Date];
    expect(workspace).toEqual(['ws-1']);
    // The whole month on screen is asked for.
    expect(from.getTime()).toBeLessThanOrEqual(new Date(today.getFullYear(), today.getMonth(), 1).getTime());
    expect(to.getTime()).toBeGreaterThanOrEqual(new Date(today.getFullYear(), today.getMonth() + 1, 1).getTime());
    h.workspace = { workspaceId: 'ws-2', name: 'Second Studio' };
    h.listCalendarBookings.mockResolvedValue([]);
    view.rerender(
      <MemoryRouter initialEntries={['/calendar']}><Routes><Route path="/calendar" element={<Calendar />} /></Routes></MemoryRouter>,
    );
    await waitFor(() => expect(h.listCalendarBookings).toHaveBeenLastCalledWith(['ws-2'], expect.any(Date), expect.any(Date)));
    await waitFor(() => expect(screen.queryByRole('button', { name: chip(booking()) })).toBeNull());
  });

  it('under "All workspaces" shows the meetings of every workspace the person can open, as it does their tasks', async () => {
    h.workspace = undefined;
    h.link = { known: true, link: 'https://taskcalendar.co.uk/book/me' };
    renderAt();
    await screen.findByRole('button', { name: chip(booking()) });
    expect(h.listCalendarBookings).toHaveBeenLastCalledWith(['ws-1', 'ws-2'], expect.any(Date), expect.any(Date));
    // The booking link is the one of the workspace the person works in.
    expect(screen.getByRole('button', { name: 'Copy booking link' })).toBeTruthy();
  });

  it('reads the month that is on screen', async () => {
    renderAt();
    await screen.findByRole('button', { name: chip(booking()) });
    fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
    await waitFor(() => expect(h.listCalendarBookings).toHaveBeenCalledTimes(2));
    const [, from] = h.listCalendarBookings.mock.calls[1] as [string, Date, Date];
    expect(from.getTime()).toBeGreaterThan(new Date(today.getFullYear(), today.getMonth(), 15).getTime());
  });

  it('shows nothing of the CRM to somebody booking pages are not open for', async () => {
    h.bookingOpen = false;
    h.link = { known: true, link: 'https://taskcalendar.co.uk/book/me' };
    renderAt('/calendar?booking=11111111-1111-4111-8111-111111111111');
    await screen.findByRole('button', { name: 'Fix the checkout' });
    expect(h.listCalendarBookings).not.toHaveBeenCalled();
    expect(h.getBooking).not.toHaveBeenCalled();
    expect(document.querySelector('[data-booking]')).toBeNull();
    expect(screen.queryByText('Booked meeting')).toBeNull();
    expect(screen.queryByText('Booked meetings')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy booking link' })).toBeNull();
    expect(screen.queryByRole('link', { name: /booking/i })).toBeNull();
  });

  it('opens a booking: when, where and what they answered, as words, with a way into the video call', async () => {
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: chip(booking()) }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Intro call with Elena Rossi' })).toBeTruthy();
    expect(within(dialog).getByText('Booked meeting')).toBeTruthy();
    expect(within(dialog).getByText('Video call in TaskCalendar')).toBeTruthy();
    expect(dialog.textContent).toContain('elena@harbourdental.example');
    // A stranger wrote the answer: it is words, never a page.
    expect(within(dialog).getByText('<b>Harbour</b> Dental')).toBeTruthy();
    expect(dialog.querySelector('b')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Join' }));
    expect(h.call.actions.startMeeting).toHaveBeenCalledWith({ type: 'meeting', targetId: 'meeting-1', label: 'Intro call: Elena Rossi', roomName: 'crm:ws-1:room-1' }, 'video');
  });

  it('does not start a second call on top of one that is running', async () => {
    h.call.state = { status: 'active' };
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: chip(booking()) }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Join' }));
    expect(h.call.actions.startMeeting).not.toHaveBeenCalled();
    expect(h.toast.message).toHaveBeenCalledWith('You are already in a call. End it first to join this meeting.');
  });

  it('goes from a booking to its lead', async () => {
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: chip(booking()) }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Open lead' }));
    expect(await screen.findByText('the lead’s page')).toBeTruthy();
  });

  it('for the owner, says whose meeting a colleague’s booking is; a phone call has nothing to join, and no lead goes to the booking page', async () => {
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: chip(phoneCall) }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('With').nextElementSibling?.textContent).toBe('Dana');
    expect(within(dialog).getByText('Phone call: +44 20 7946 0000')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Join' })).toBeNull();
    expect(within(dialog).queryByRole('button', { name: 'Open lead' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open booked meetings' }));
    // The Booking page is a page of its own now, and the list of meetings is one of its tabs.
    expect(await screen.findByText('the Booking page ?tab=meetings')).toBeTruthy();
  });

  it('has a button that copies the person’s own booking link, with the way to the set-up page next to it', async () => {
    h.link = { known: true, link: 'https://taskcalendar.co.uk/book/me' };
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy booking link' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('https://taskcalendar.co.uk/book/me'));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Set up booking page' }).getAttribute('href')).toBe('/booking');
  });

  it('leads to the set-up page when the person has no booking link yet, and shows nothing while that is not known', async () => {
    renderAt();
    const setUp = await screen.findByRole('link', { name: 'Set up booking link' });
    expect(setUp.getAttribute('href')).toBe('/booking');
    expect(screen.queryByRole('button', { name: 'Copy booking link' })).toBeNull();
    cleanup();
    h.link = { known: false, link: null };
    renderAt();
    await screen.findByRole('button', { name: 'Fix the checkout' });
    expect(screen.queryByRole('link', { name: 'Set up booking link' })).toBeNull();
  });

  it('opens one booking from its own address, on the month it is in', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const later = new Date(today.getFullYear(), today.getMonth() + 2, 15, 10);
    h.getBooking.mockResolvedValue({ ...booking({ id, startsAt: later, endsAt: new Date(later.getTime() + 30 * 60_000) }), workspaceId: 'ws-1' });
    renderAt(`/calendar?booking=${id}`);
    const dialog = await screen.findByRole('dialog');
    expect(h.getBooking).toHaveBeenCalledWith(id);
    expect(within(dialog).getByRole('heading', { name: 'Intro call with Elena Rossi' })).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Join' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: monthTitle(later), hidden: true })).toBeTruthy();
    // Asked once: the request is taken out of the address.
    expect(h.getBooking).toHaveBeenCalledTimes(1);
  });

  it('says so when the booking of an address is not there any more', async () => {
    renderAt('/calendar?booking=11111111-1111-4111-8111-111111111111');
    await waitFor(() => expect(h.toast.message).toHaveBeenCalledWith('That booking is not there any more. It may have been cancelled.'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
