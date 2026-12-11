// The screens of a booking page: the public page a lead books on, the private
// page they move or cancel with, and the set-up page in the CRM.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { setInternalsVisible } from '@/lib/publicError';
import type { Booking, BookingPage as SavedPage } from '@/services/supabase/crmHub/booking';
import type { BookingView, PublicPage } from '../../../api/_booking/shared/types';

const h = vi.hoisted(() => ({
  getMyBookingPage: vi.fn(),
  saveBookingPage: vi.fn(),
  listUpcomingBookings: vi.fn(),
  cancelBookingFromCrm: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }),
  auth: { user: { userId: 'u1', displayName: 'Sam Carter', email: 'sam@harbourdental.example' } },
  org: { organization: { organizationId: 'org-1', members: [{ userId: 'u1', displayName: 'Sam Carter' }, { userId: 'u2', displayName: 'Dana' }] } },
  workspace: { selected: { workspaceId: 'ws-1', name: 'Harbour Dental' } as { workspaceId: string; name: string } },
  mailboxes: null as unknown,
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => h.workspace }));
vi.mock('@/components/crmHub/email/FromMailboxField', () => ({ useCrmMailboxes: () => h.mailboxes }));
vi.mock('@/services/supabase/config', () => ({ supabase: {} }));
vi.mock('@/services/supabase/crmHub/booking', async (original) => ({
  ...(await original<typeof import('@/services/supabase/crmHub/booking')>()),
  getMyBookingPage: h.getMyBookingPage,
  saveBookingPage: h.saveBookingPage,
  listUpcomingBookings: h.listUpcomingBookings,
  cancelBookingFromCrm: h.cancelBookingFromCrm,
}));

import { BookedPage, BookingPage } from '@/pages/BookingPage';
import { CrmBookingPage } from '@/pages/crmHub/Booking';
import { monthGrid, timeLabel, visitorTimeZone } from '@/components/booking/TimePicker';
import { SLOT_TAKEN_MESSAGE } from '../../../api/_booking/shared/types';

// Two days of free times around midday UTC, so they fall on the same day wherever the test runs.
const MON = ['2027-03-15T11:00:00.000Z', '2027-03-15T11:30:00.000Z', '2027-03-15T12:00:00.000Z'];
const TUE = ['2027-03-16T11:00:00.000Z'];
const PAGE: PublicPage = {
  slug: 'sam-harbour', hostName: 'Sam Carter', title: 'Intro call', intro: 'A short first talk.', durationMinutes: 30, timeZone: 'Europe/London',
  location: 'phone', questions: ['What would you like to talk about?'], slots: [...MON, ...TUE],
};
const VIEW: BookingView = {
  status: 'booked', title: 'Intro call', hostName: 'Sam Carter', start: MON[0], durationMinutes: 30, location: 'phone', link: null,
  timeZone: 'Europe/Rome', slug: 'sam-harbour', canChange: true, uid: 'booking-1@taskcalendar.co.uk', sequence: 0,
};
const TOKEN = 'private-link-0123456789-abcdefghij';
const ZONE = visitorTimeZone();
const label = (iso: string, zone = ZONE) => timeLabel(Date.parse(iso), zone);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// jsdom has no ResizeObserver, which the switches use.
class NoResize { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= NoResize;

beforeEach(() => {
  vi.clearAllMocks();
  h.mailboxes = null;
  h.workspace = { selected: { workspaceId: 'ws-1', name: 'Harbour Dental' } };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setInternalsVisible(false);
});

describe('the public booking page', () => {
  const open = (fetchMock: ReturnType<typeof vi.fn>) => {
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter initialEntries={['/book/sam-harbour']}>
        <Routes>
          <Route path="/book/:slug" element={<BookingPage />} />
          <Route path="/booked/:token" element={<p>the private page</p>} />
        </Routes>
      </MemoryRouter>,
    );
  };
  const pick = async (iso = MON[0]) => {
    fireEvent.click(await screen.findByRole('button', { name: label(iso) }));
    fireEvent.click(screen.getByRole('button', { name: 'Next: your details' }));
  };
  const fill = (over: { name?: string; email?: string; phone?: string } = {}) => {
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: over.name ?? 'Elena Rossi' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: over.email ?? 'elena@harbourdental.example' } });
    fireEvent.change(screen.getByLabelText(/^Phone/), { target: { value: over.phone ?? '+44 20 7946 0000' } });
  };

  it('shows whose page it is, what the meeting is, and the free times of the first free day', async () => {
    const fetchMock = vi.fn(async () => json(200, PAGE));
    open(fetchMock);
    expect(await screen.findByRole('heading', { name: 'Intro call' })).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/lead-form?booking=page&slug=sam-harbour');
    expect(screen.getByText('Sam Carter')).toBeTruthy();
    expect(screen.getByText('A short first talk.')).toBeTruthy();
    expect(screen.getByText('30 minutes')).toBeTruthy();
    expect(screen.getByText('Phone call')).toBeTruthy();
    for (const slot of MON) expect(screen.getByRole('button', { name: label(slot) })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'March 2027' })).toBeTruthy();
    // A day with free times can be opened; a day with none cannot.
    expect(screen.getByRole('button', { name: /^Tuesday 16 March 2027, 1 time free$/ }).hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('button', { name: '17, no times free' }).hasAttribute('disabled')).toBe(true);
  });

  it('opens another day', async () => {
    open(vi.fn(async () => json(200, PAGE)));
    fireEvent.click(await screen.findByRole('button', { name: /^Tuesday 16 March 2027/ }));
    expect(screen.getByRole('heading', { name: 'Tuesday 16 March 2027' })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
  });

  it('shows the times in the visitor’s own zone, and in another one when they switch', async () => {
    open(vi.fn(async () => json(200, PAGE)));
    const zone = (await screen.findByLabelText('Times are shown in')) as HTMLSelectElement;
    expect(zone.value).toBe(ZONE);
    expect(within(zone).getByRole('option', { name: `Your time (${ZONE})` })).toBeTruthy();
    fireEvent.change(zone, { target: { value: 'Asia/Tokyo' } });
    // 11:00 UTC is eight in the evening in Tokyo.
    expect(screen.getByRole('button', { name: label(MON[0], 'Asia/Tokyo') })).toBeTruthy();
    expect(label(MON[0], 'Asia/Tokyo')).toMatch(/^(8:00\sPM|20:00)$/);
  });

  it('brings the times in one after another, and its buttons give when pressed', async () => {
    open(vi.fn(async () => json(200, PAGE)));
    await screen.findByRole('button', { name: label(MON[0]) });
    const rows = screen.getAllByRole('listitem');
    expect(rows.every((row) => row.className.includes('ai-rise-sm'))).toBe(true);
    expect(rows.map((row) => row.style.animationDelay)).toEqual(['0ms', '30ms', '60ms']);
    const time = screen.getByRole('button', { name: label(MON[0]) });
    expect(time.className).toContain('active:scale-[0.97]');
    // For somebody who asked for less motion nothing scales.
    expect(time.className).toContain('motion-reduce:active:scale-100');
  });

  it('books: the time, then the details, then a confirmation with the private link', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json(200, { ok: true, token: TOKEN, emailed: true, booking: VIEW }) : json(200, PAGE));
    open(fetchMock);
    await pick();
    fill();
    fireEvent.change(screen.getByLabelText(/^What would you like to talk about/), { target: { value: 'Our website' } });
    fireEvent.click(screen.getByRole('button', { name: 'Book meeting' }));
    expect(await screen.findByRole('heading', { name: 'You are booked' })).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/lead-form?booking=book&slug=sam-harbour');
    expect(JSON.parse(String(init.body))).toEqual({
      start: MON[0], name: 'Elena Rossi', email: 'elena@harbourdental.example', phone: '+44 20 7946 0000', answers: ['Our website'], timeZone: ZONE, website: '',
    });
    // The tick lands, and the page says what happens next.
    expect(document.querySelector('.ai-pop')).toBeTruthy();
    expect(screen.getByText('Intro call with Sam Carter')).toBeTruthy();
    expect(screen.getByText('A confirmation is on its way to elena@harbourdental.example.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add to calendar' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Change or cancel' }).getAttribute('href')).toBe(`/booked/${TOKEN}`);
  });

  it('says nothing about an email when none was sent', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json(200, { ok: true, token: TOKEN, emailed: false, booking: VIEW }) : json(200, PAGE));
    open(fetchMock);
    await pick();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Book meeting' }));
    await screen.findByRole('heading', { name: 'You are booked' });
    expect(screen.queryByText(/confirmation is on its way/)).toBeNull();
  });

  it('needs a name, an email and, for a phone call, a number before it can be sent', async () => {
    open(vi.fn(async () => json(200, PAGE)));
    await pick();
    const send = screen.getByRole('button', { name: 'Book meeting' });
    expect(send.hasAttribute('disabled')).toBe(true);
    fill({ phone: '' });
    expect(send.hasAttribute('disabled')).toBe(true);
    fill();
    expect(send.hasAttribute('disabled')).toBe(false);
  });

  it('keeps a field for robots that people neither see nor reach', async () => {
    open(vi.fn(async () => json(200, PAGE)));
    await pick();
    const trap = document.querySelector('input[name="website"]') as HTMLInputElement;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.closest('[aria-hidden="true"]')).toBeTruthy();
  });

  it('goes back to the times, read again, when the time was just taken', async () => {
    const later = { ...PAGE, slots: [MON[1], MON[2], ...TUE] };
    let reads = 0;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(409, { error: SLOT_TAKEN_MESSAGE });
      reads += 1;
      return json(200, reads === 1 ? PAGE : later);
    });
    open(fetchMock);
    await pick();
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Book meeting' }));
    expect((await screen.findByRole('alert')).textContent).toBe(SLOT_TAKEN_MESSAGE);
    await waitFor(() => expect(screen.queryByRole('button', { name: label(MON[0]) })).toBeNull());
    expect(screen.getByRole('button', { name: label(MON[1]) })).toBeTruthy();
    // What they typed is still there when they pick again.
    fireEvent.click(screen.getByRole('button', { name: label(MON[1]) }));
    fireEvent.click(screen.getByRole('button', { name: 'Next: your details' }));
    expect((screen.getByLabelText('Your name') as HTMLInputElement).value).toBe('Elena Rossi');
  });

  it('shows what the page’s owner wrote as words, never as a page', async () => {
    open(vi.fn(async () => json(200, { ...PAGE, title: '<img src=x onerror=alert(1)> call', questions: ['<b>Bold</b> question?'] })));
    expect(await screen.findByRole('heading', { name: '<img src=x onerror=alert(1)> call' })).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    await pick();
    expect(screen.getByLabelText(/^<b>Bold<\/b> question\?/)).toBeTruthy();
  });

  it('says so when there are no free times, and when the page is not there', async () => {
    open(vi.fn(async () => json(200, { ...PAGE, slots: [] })));
    expect(await screen.findByText('There are no free times right now. Please try again later.')).toBeTruthy();
    cleanup();
    open(vi.fn(async () => json(404, { error: 'This booking page is not available.' })));
    expect((await screen.findByRole('alert')).textContent).toBe('This booking page is not available.');
  });

  it('never shows a visitor a raw error', async () => {
    open(vi.fn(async () => json(500, { error: 'relation "crm_booking_pages" does not exist' })));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toContain('crm_booking_pages');
  });
});

describe('the private page of a booking', () => {
  const open = (fetchMock: ReturnType<typeof vi.fn>) => {
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter initialEntries={[`/booked/${TOKEN}`]}>
        <Routes><Route path="/booked/:token" element={<BookedPage />} /></Routes>
      </MemoryRouter>,
    );
  };

  it('shows the meeting, with a way to move it and to cancel it', async () => {
    const fetchMock = vi.fn(async () => json(200, VIEW));
    open(fetchMock);
    expect(await screen.findByRole('heading', { name: 'Intro call' })).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/lead-form?booking=manage&token=${TOKEN}`);
    expect(screen.getByText('Phone call. Sam Carter will ring you.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pick another time' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel meeting' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add to calendar' })).toBeTruthy();
  });

  it('cancels only after a second yes', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json(200, { ok: true, emailed: false, booking: { ...VIEW, status: 'cancelled', canChange: false } }) : json(200, VIEW));
    open(fetchMock);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Cancel this meeting?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    expect(await screen.findByText('This meeting was cancelled.')).toBeTruthy();
    expect(fetchMock.mock.calls[1][0]).toBe(`/api/lead-form?booking=cancel&token=${TOKEN}`);
    expect(screen.queryByRole('button', { name: 'Cancel meeting' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Book a new time' }).getAttribute('href')).toBe('/book/sam-harbour');
  });

  it('keeps the meeting when they change their mind', async () => {
    const fetchMock = vi.fn(async () => json(200, VIEW));
    open(fetchMock);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.getByRole('button', { name: 'Pick another time' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('moves to another free time', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(200, { ok: true, emailed: true, booking: { ...VIEW, start: MON[2], sequence: 1 } });
      return json(200, url.includes('booking=page') ? PAGE : VIEW);
    });
    open(fetchMock);
    fireEvent.click(await screen.findByRole('button', { name: 'Pick another time' }));
    // The page is read with the private link, so the booking does not block its own time.
    await waitFor(() => expect(fetchMock.mock.calls[1][0]).toBe(`/api/lead-form?booking=page&slug=sam-harbour&token=${TOKEN}`));
    const move = await screen.findByRole('button', { name: 'Move to this time' });
    expect(move.hasAttribute('disabled')).toBe(true);
    // The time they already have is not offered as "another" time.
    expect(screen.queryByRole('button', { name: label(MON[0]) })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: label(MON[2]) }));
    fireEvent.click(move);
    expect(await screen.findByText('Your meeting has a new time. A new confirmation is on its way.')).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(url).toBe(`/api/lead-form?booking=move&token=${TOKEN}`);
    expect(JSON.parse(String(init.body))).toEqual({ start: MON[2], timeZone: ZONE });
  });

  it('offers nothing to change once the meeting has started', async () => {
    open(vi.fn(async () => json(200, { ...VIEW, canChange: false })));
    await screen.findByRole('heading', { name: 'Intro call' });
    expect(screen.queryByRole('button', { name: 'Pick another time' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel meeting' })).toBeNull();
  });

  it('makes the meeting link a link only when it is a plain https address', async () => {
    open(vi.fn(async () => json(200, { ...VIEW, location: 'link', link: 'https://meet.example/sam' })));
    expect((await screen.findByRole('link', { name: 'https://meet.example/sam' })).getAttribute('rel')).toContain('noopener');
    cleanup();
    open(vi.fn(async () => json(200, { ...VIEW, location: 'link', link: 'javascript:alert(1)' })));
    await screen.findByRole('heading', { name: 'Intro call' });
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says so for a link that is not one', async () => {
    open(vi.fn(async () => json(404, { error: 'This booking was not found.' })));
    expect((await screen.findByRole('alert')).textContent).toBe('This booking was not found.');
  });
});

describe('the days of a month', () => {
  it('start on Monday, with gaps before the first day', () => {
    // 1 March 2027 is a Monday; 1 May 2027 is a Saturday.
    expect(monthGrid('2027-03').slice(0, 2)).toEqual(['2027-03-01', '2027-03-02']);
    expect(monthGrid('2027-03')).toHaveLength(31);
    expect(monthGrid('2027-05').slice(0, 6)).toEqual([null, null, null, null, null, '2027-05-01']);
    expect(monthGrid('2028-02').filter(Boolean)).toHaveLength(29);
  });
});

describe('the set-up page in the CRM', () => {
  const saved = (over: Partial<SavedPage> = {}): SavedPage => ({
    id: 'page-1', slug: 'sam-carter', enabled: true, title: 'Intro call', intro: '', durationMinutes: 30, timeZone: 'Europe/London',
    hours: [[], [{ from: '09:00', to: '17:00' }], [{ from: '09:00', to: '17:00' }], [{ from: '09:00', to: '17:00' }], [{ from: '09:00', to: '17:00' }], [{ from: '09:00', to: '17:00' }], []],
    bufferMinutes: 0, noticeMinutes: 240, maxDays: 30, questions: [], locationKind: 'phone', locationDetail: '', confirmEmail: false, notifyEmail: true, ...over,
  });
  const booking = (over: Partial<Booking> = {}): Booking => ({
    id: 'booking-1', contactId: 'lead-1', userId: 'u1', title: 'Intro call', startsAt: new Date('2027-03-15T11:00:00Z'), endsAt: new Date('2027-03-15T11:30:00Z'),
    name: 'Elena Rossi', email: 'elena@harbourdental.example', phone: '+44 20 7946 0000', answers: [], locationKind: 'phone', locationDetail: '', status: 'booked', ...over,
  });
  const show = async () => {
    const view = render(<MemoryRouter><CrmBookingPage /></MemoryRouter>);
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    return view;
  };

  beforeEach(() => {
    h.getMyBookingPage.mockResolvedValue({ page: null, ready: true });
    h.listUpcomingBookings.mockResolvedValue([]);
    h.saveBookingPage.mockImplementation(async (_scope, _id, input) => ({ id: 'page-1', ...input }));
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } });
  });

  it('starts a new page switched off, with no email to people who book, and a link name from the person’s own name', async () => {
    await show();
    expect(h.getMyBookingPage).toHaveBeenCalledWith('ws-1', 'u1');
    expect((screen.getByLabelText('Link name') as HTMLInputElement).value).toBe('sam-carter');
    expect(screen.getByRole('switch', { name: 'Booking page is on' }).getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('switch', { name: 'Send a confirmation email to people who book' }).getAttribute('aria-checked')).toBe('false');
    // Nothing to copy before it is saved.
    expect(screen.queryByRole('button', { name: 'Copy link' })).toBeNull();
  });

  it('saves the person’s own page for the selected workspace', async () => {
    await show();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Intro call' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Booking page is on' }));
    fireEvent.change(screen.getByLabelText('Length'), { target: { value: '45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'What would you like to talk about?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save booking page' }));
    await waitFor(() => expect(h.saveBookingPage).toHaveBeenCalledTimes(1));
    const [scope, pageId, input] = h.saveBookingPage.mock.calls[0];
    expect(scope).toEqual({ organizationId: 'org-1', workspaceId: 'ws-1', userId: 'u1' });
    expect(pageId).toBeNull();
    expect(input).toMatchObject({ slug: 'sam-carter', enabled: true, title: 'Intro call', durationMinutes: 45, questions: ['What would you like to talk about?'], confirmEmail: false, locationKind: 'phone' });
    expect(await screen.findByText('All changes are saved.')).toBeTruthy();
  });

  it('copies the link, and opens the page', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/book/sam-carter`));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open page' }).getAttribute('href')).toBe('/book/sam-carter');
  });

  it('does not save a link name that is not safe, and says why', async () => {
    await show();
    fireEvent.change(screen.getByLabelText('Link name'), { target: { value: 'S' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save booking page' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Use 3 to 40 small letters, numbers or dashes for the link name.');
    expect(h.saveBookingPage).not.toHaveBeenCalled();
    // What is typed is made safe as it is typed.
    fireEvent.change(screen.getByLabelText('Link name'), { target: { value: 'Sam Carter/..' } });
    expect((screen.getByLabelText('Link name') as HTMLInputElement).value).toBe('sam-carter---');
  });

  it('takes only an https address for the person’s own meeting link', async () => {
    await show();
    fireEvent.change(screen.getByLabelText('Where it happens'), { target: { value: 'link' } });
    fireEvent.change(screen.getByLabelText('Meeting link'), { target: { value: 'javascript:alert(1)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save booking page' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Enter your meeting link, starting with https://');
    expect(h.saveBookingPage).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Meeting link'), { target: { value: 'https://meet.example/sam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save booking page' }));
    await waitFor(() => expect(h.saveBookingPage).toHaveBeenCalledTimes(1));
    expect(h.saveBookingPage.mock.calls[0][2]).toMatchObject({ locationKind: 'link', locationDetail: 'https://meet.example/sam' });
  });

  it('says what the confirmation is and which address it goes from, before the yes', async () => {
    h.mailboxes = { mailboxes: [{ id: 'main', kind: 'smtp', email: 'hello@harbourdental.example', ready: true, isDefault: true, reading: 'on' }] };
    await show();
    const box = screen.getByRole('switch', { name: 'Send a confirmation email to people who book' }).parentElement as HTMLElement;
    expect(box.textContent).toContain('the meeting, its time, a calendar file, and a private link to move or cancel it');
    expect(box.textContent).toContain('It goes from hello@harbourdental.example.');
    fireEvent.click(screen.getByRole('switch', { name: 'Send a confirmation email to people who book' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save booking page' }));
    await waitFor(() => expect(h.saveBookingPage.mock.calls[0][2]).toMatchObject({ confirmEmail: true }));
  });

  it('says the app’s own address is used when the workspace has no mailbox', async () => {
    await show();
    expect(screen.getByText(/It goes from TaskCalendar's own address, in your team's name\./)).toBeTruthy();
  });

  it('switches a day off, changes the hours of another, and gives a day a second stretch', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    await show();
    const monday = screen.getByRole('checkbox', { name: 'Monday' });
    expect((monday as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('checkbox', { name: 'Sunday' }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(monday);
    fireEvent.change(screen.getByLabelText('Tuesday until'), { target: { value: '12:00' } });
    // Wednesday: nine to five, and again in the evening.
    const wednesday = screen.getByRole('checkbox', { name: 'Wednesday' }).closest('li') as HTMLElement;
    fireEvent.click(within(wednesday).getByRole('button', { name: 'More hours' }));
    expect(within(wednesday).getAllByLabelText('Wednesday from')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(h.saveBookingPage).toHaveBeenCalledTimes(1));
    const [, pageId, input] = h.saveBookingPage.mock.calls[0];
    expect(pageId).toBe('page-1');
    expect(input.hours[1]).toEqual([]);
    expect(input.hours[2]).toEqual([{ from: '09:00', to: '12:00' }]);
    // The second stretch starts an hour after the first one ends, so the two stay two.
    expect(input.hours[3]).toEqual([{ from: '09:00', to: '17:00' }, { from: '18:00', to: '20:00' }]);
  });

  it('says in plain words when the link name is taken', async () => {
    h.saveBookingPage.mockRejectedValue(new Error('That link name is taken. Please choose another one.'));
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Save booking page' }));
    expect((await screen.findByRole('alert')).textContent).toBe('That link name is taken. Please choose another one.');
  });

  it('lists the booked meetings, and cancels one after a yes', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listUpcomingBookings.mockResolvedValue([booking()]);
    h.cancelBookingFromCrm.mockResolvedValue({ emailed: false });
    await show();
    const row = screen.getByText('Elena Rossi').closest('li') as HTMLElement;
    expect(row.textContent).toContain('Monday 15 March 2027 · 11:00 – 11:30 (Europe/London)');
    expect(within(row).getByRole('link', { name: 'Open lead' }).getAttribute('href')).toBe('/crm/contacts/lead-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(h.cancelBookingFromCrm).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' }));
    await waitFor(() => expect(h.cancelBookingFromCrm).toHaveBeenCalledWith('booking-1'));
    // No email went: the person is told to say so themself.
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Cancelled. No email went to Elena Rossi: please tell them yourself.'));
    await waitFor(() => expect(screen.queryByText('Elena Rossi')).toBeNull());
  });

  it('tells the owner whose meeting it is when it is a colleague’s', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listUpcomingBookings.mockResolvedValue([booking(), booking({ id: 'booking-2', name: 'Harbour Dental', userId: 'u2' })]);
    await show();
    expect((screen.getByText('Elena Rossi').closest('li') as HTMLElement).textContent).not.toContain('with');
    expect((screen.getByText('Harbour Dental', { selector: 'p' }).closest('li') as HTMLElement).textContent).toContain('· with Dana');
  });

  it('follows the selected workspace: another workspace, its own page', async () => {
    const view = await show();
    h.workspace = { selected: { workspaceId: 'ws-2', name: 'Second Studio' } };
    view.rerender(<MemoryRouter><CrmBookingPage /></MemoryRouter>);
    await waitFor(() => expect(h.getMyBookingPage).toHaveBeenLastCalledWith('ws-2', 'u1'));
    expect(h.listUpcomingBookings).toHaveBeenLastCalledWith('ws-2');
    expect(screen.getByText('Second Studio')).toBeTruthy();
  });

  it('before the database has the tables, shows a customer one neutral sentence and the people who run the site what to do', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: null, ready: false });
    await show();
    expect(screen.getByRole('status').textContent).toBe('This is not switched on yet. Please contact support.');
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    cleanup();
    setInternalsVisible(true);
    await show();
    expect(screen.getByRole('status').textContent).toContain('Run supabase/crm_setup.sql');
  });
});
