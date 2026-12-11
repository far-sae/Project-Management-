// The screens of a booking page: the public page a lead books on, the private
// page they move or cancel with, and the Booking page in the app (its set-up,
// the booked meetings and what happened).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { setInternalsVisible } from '@/lib/publicError';
import type { Booking, BookingActivity as ActivityLine, BookingPage as SavedPage } from '@/services/supabase/crmHub/booking';
import { DEFAULT_FORM, type BookingForm, type BookingView, type PublicPage } from '../../../api/_booking/shared/types';

const h = vi.hoisted(() => ({
  bookingOptions: vi.fn(),
  call: { state: { status: 'idle' }, actions: { startMeeting: vi.fn() } },
  getMyBookingPage: vi.fn(),
  saveBookingPage: vi.fn(),
  listBookings: vi.fn(),
  listBookingActivity: vi.fn(),
  cancelBookingFromCrm: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }),
  auth: { user: { userId: 'u1', displayName: 'Sam Carter', email: 'sam@harbourdental.example' } },
  org: { organization: { organizationId: 'org-1', members: [{ userId: 'u1', displayName: 'Sam Carter' }, { userId: 'u2', displayName: 'Dana' }] } },
  workspace: { selected: { workspaceId: 'ws-1', name: 'Harbour Dental' } as { workspaceId: string; name: string } },
  mailboxes: null as unknown,
  shareSender: vi.fn(),
  listContacts: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => h.workspace }));
vi.mock('@/components/crmHub/email/FromMailboxField', () => ({ useCrmMailboxes: () => h.mailboxes, FromMailboxField: () => null }));
// "Email this link": what the server says about the sender. The window itself has its own tests (emailLink.test.tsx).
vi.mock('@/services/bookingShare', async (original) => ({ ...(await original<typeof import('@/services/bookingShare')>()), bookingShareSender: h.shareSender }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: null }) }));
vi.mock('@/services/supabase/crmHub/contacts', () => ({ listContacts: h.listContacts }));
vi.mock('@/services/supabase/crmHub/companies', () => ({ listCompanies: async () => [] }));
vi.mock('@/services/supabase/config', () => ({ supabase: {} }));
// The app's calls: only "Join" on a video booking reaches for them.
vi.mock('@/hooks/useCall', () => ({ useCall: () => h.call }));
// The clock of the page's top row has its own tests (clockEverywhere.test.tsx).
vi.mock('@/components/time/HeaderClock', () => ({ HeaderClock: () => null }));
vi.mock('@/services/supabase/crmHub/booking', async (original) => ({
  ...(await original<typeof import('@/services/supabase/crmHub/booking')>()),
  bookingOptions: h.bookingOptions,
  getMyBookingPage: h.getMyBookingPage,
  saveBookingPage: h.saveBookingPage,
  listBookings: h.listBookings,
  listBookingActivity: h.listBookingActivity,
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
  location: 'phone', form: { ...DEFAULT_FORM, questions: [{ id: 'talk', label: 'What would you like to talk about?', kind: 'long', required: false, options: [] }] },
  slots: [...MON, ...TUE],
};
const VIEW: BookingView = {
  status: 'booked', title: 'Intro call', hostName: 'Sam Carter', start: MON[0], durationMinutes: 30, location: 'phone', link: null,
  timeZone: 'Europe/Rome', slug: 'sam-harbour', canChange: true, uid: 'booking-1@taskcalendar.co.uk', sequence: 0,
};
const TOKEN = 'private-link-0123456789-abcdefghij';
const ZONE = visitorTimeZone();
const label = (iso: string, zone = ZONE) => timeLabel(Date.parse(iso), zone);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// The set-up page is a long form: a test that fills in several parts of it takes a few seconds when the machine is busy.
vi.setConfig({ testTimeout: 20_000 });

// jsdom has no ResizeObserver, which the switches use.
class NoResize { observe() {} unobserve() {} disconnect() {} }
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= NoResize;

beforeEach(() => {
  vi.clearAllMocks();
  h.bookingOptions.mockResolvedValue({ video: false });
  h.call.state = { status: 'idle' };
  h.mailboxes = null;
  h.shareSender.mockResolvedValue(null);
  h.listContacts.mockResolvedValue([]);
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
    fireEvent.change(screen.getByLabelText(/^Your name/), { target: { value: over.name ?? 'Elena Rossi' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: over.email ?? 'elena@harbourdental.example' } });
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
      start: MON[0], name: 'Elena Rossi', email: 'elena@harbourdental.example', phone: '+44 20 7946 0000', answers: { talk: 'Our website' }, timeZone: ZONE, website: '',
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
    expect((screen.getByLabelText(/^Your name/) as HTMLInputElement).value).toBe('Elena Rossi');
  });

  it('shows what the page’s owner wrote as words, never as a page', async () => {
    const form: BookingForm = { ...DEFAULT_FORM, questions: [
      { id: 'q1', label: '<b>Bold</b> question?', kind: 'short', required: false, options: [] },
      { id: 'q2', label: 'Pick <i>one</i>', kind: 'choice', required: false, options: ['<script>alert(1)</script>', 'Plain'] },
    ] };
    open(vi.fn(async () => json(200, { ...PAGE, title: '<img src=x onerror=alert(1)> call', form })));
    expect(await screen.findByRole('heading', { name: '<img src=x onerror=alert(1)> call' })).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    await pick();
    expect(screen.getByLabelText(/^<b>Bold<\/b> question\?/)).toBeTruthy();
    expect(screen.getByRole('radio', { name: '<script>alert(1)</script>' })).toBeTruthy();
    expect(document.querySelector('b, i, script')).toBeNull();
  });

  // A page whose owner chose the fields: no phone, the company needed, and three questions of their own.
  const FULL: BookingForm = {
    phone: 'hidden', company: 'required', about: 'optional',
    questions: [
      { id: 'budget', label: 'Your budget?', kind: 'choice', required: true, options: ['Under 1,000', '1,000 to 5,000'] },
      { id: 'first', label: 'Is this your first visit?', kind: 'yesno', required: false, options: [] },
      { id: 'heard', label: 'How did you hear about us?', kind: 'short', required: false, options: [] },
    ],
  };
  const VIDEO_PAGE: PublicPage = { ...PAGE, location: 'video', form: FULL };
  const JOIN = 'https://taskcalendar.co.uk/m/abc-defg-hij';
  const nameAndEmail = () => {
    fireEvent.change(screen.getByLabelText(/^Your name/), { target: { value: 'Elena Rossi' } });
    fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: 'elena@harbourdental.example' } });
  };
  const labelOf = (field: HTMLElement) => field.closest('div')?.querySelector('label')?.textContent;

  it('asks for the fields the person chose: needed ones are marked, the others say optional, hidden ones are not there', async () => {
    open(vi.fn(async () => json(200, VIDEO_PAGE)));
    await pick();
    // The name and the email are always needed.
    expect(screen.getByLabelText(/^Your name/).getAttribute('aria-required')).toBe('true');
    expect(labelOf(screen.getByLabelText(/^Email/))).toBe('Email * (needed)');
    expect(screen.queryByLabelText(/^Phone/)).toBeNull();
    const company = screen.getByLabelText(/^Company/);
    expect(company.getAttribute('aria-required')).toBe('true');
    expect(labelOf(company)).toBe('Company * (needed)');
    expect(labelOf(screen.getByLabelText(/^What is this meeting about\?/))).toBe('What is this meeting about? (optional)');
    // One choice: a group named by the question, with the choices the person wrote.
    const budget = screen.getByRole('group', { name: /^Your budget\?/ });
    expect(budget.querySelector('legend')?.textContent).toBe('Your budget? * (needed)');
    expect(within(budget).getAllByRole('radio').map((r) => (r as HTMLInputElement).value)).toEqual(['Under 1,000', '1,000 to 5,000']);
    const first = screen.getByRole('group', { name: /^Is this your first visit\?/ });
    expect(first.querySelector('legend')?.textContent).toBe('Is this your first visit? (optional)');
    expect(within(first).getAllByRole('radio').map((r) => (r as HTMLInputElement).value)).toEqual(['Yes', 'No']);
    expect(screen.getByLabelText(/^How did you hear about us\?/).tagName).toBe('INPUT');
    expect(screen.getByText(/Needed to book\./)).toBeTruthy();
  });

  it('says at the field what is missing, sends nothing until it is there, then sends each answer under its question', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json(200, { ok: true, token: TOKEN, emailed: false, booking: { ...VIEW, location: 'video', link: JOIN } }) : json(200, VIDEO_PAGE));
    open(fetchMock);
    await pick();
    nameAndEmail();
    const send = () => fireEvent.click(screen.getByRole('button', { name: 'Book meeting' }));
    send();
    expect(screen.getByRole('alert').textContent).toBe('Please enter your company.');
    const company = screen.getByLabelText(/^Company/);
    expect(company.getAttribute('aria-invalid')).toBe('true');
    // The reader is taken to the field.
    expect(document.activeElement).toBe(company);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.change(company, { target: { value: 'Harbour Dental' } });
    expect(screen.queryByRole('alert')).toBeNull();
    send();
    expect(screen.getByRole('alert').textContent).toBe('Please answer: Your budget?');
    expect(screen.getByRole('group', { name: /^Your budget\?/ }).getAttribute('aria-invalid')).toBe('true');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('radio', { name: '1,000 to 5,000' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Yes' }));
    send();
    expect(await screen.findByRole('heading', { name: 'You are booked' })).toBeTruthy();
    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    // Only what the page asks for is sent: no phone here.
    expect(JSON.parse(String(init.body))).toEqual({
      start: MON[0], name: 'Elena Rossi', email: 'elena@harbourdental.example', company: 'Harbour Dental', about: '',
      answers: { budget: '1,000 to 5,000', first: 'Yes', heard: '' }, timeZone: ZONE, website: '',
    });
  });

  it('lets an answer that is not needed be taken back', async () => {
    open(vi.fn(async () => json(200, VIDEO_PAGE)));
    await pick();
    expect(screen.queryByRole('button', { name: 'Clear my answer' })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'No' }));
    expect((screen.getByRole('radio', { name: 'No' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Clear my answer' }));
    expect((screen.getByRole('radio', { name: 'No' }) as HTMLInputElement).checked).toBe(false);
  });

  it('shows the server’s own sentence when it refuses an answer', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST' ? json(400, { error: 'Please pick one of the choices.' }) : json(200, { ...VIDEO_PAGE, form: { ...FULL, company: 'hidden', questions: [] } }));
    open(fetchMock);
    await pick();
    nameAndEmail();
    fireEvent.click(screen.getByRole('button', { name: 'Book meeting' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Please pick one of the choices.');
    // They stay on the form, with what they typed.
    expect((screen.getByLabelText(/^Your name/) as HTMLInputElement).value).toBe('Elena Rossi');
  });

  it('gives the booker of a video call their own way in', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? json(200, { ok: true, token: TOKEN, emailed: false, booking: { ...VIEW, location: 'video', link: JOIN } })
        : json(200, { ...VIDEO_PAGE, form: DEFAULT_FORM }));
    open(fetchMock);
    // Before they book there is no link anywhere on the page.
    await pick();
    expect(screen.getByText('Video call')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    nameAndEmail();
    fireEvent.click(screen.getByRole('button', { name: 'Book meeting' }));
    const join = await screen.findByRole('link', { name: 'Join the video call' });
    expect(join.getAttribute('href')).toBe(JOIN);
    expect(join.getAttribute('rel')).toContain('noopener');
    expect(screen.getByText('Video call. Open the link below to join.')).toBeTruthy();
  });

  it('still shows the plain questions of a page when the server answers the old way', async () => {
    const old = { ...PAGE, form: undefined, questions: ['Old question?'] };
    open(vi.fn(async () => json(200, old)));
    await pick();
    expect(labelOf(screen.getByLabelText(/^Old question\?/))).toBe('Old question? (optional)');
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

  it('keeps the way into a video call, until the meeting is cancelled', async () => {
    const link = 'https://taskcalendar.co.uk/m/abc-defg-hij';
    open(vi.fn(async () => json(200, { ...VIEW, location: 'video', link })));
    expect((await screen.findByRole('link', { name: 'Join the video call' })).getAttribute('href')).toBe(link);
    expect(screen.getByText('Video call')).toBeTruthy();
    cleanup();
    open(vi.fn(async () => json(200, { ...VIEW, location: 'video', link: null, status: 'cancelled', canChange: false })));
    await screen.findByText('This meeting was cancelled.');
    expect(screen.queryByRole('link', { name: 'Join the video call' })).toBeNull();
    // A video call whose link could not be made says the link comes later.
    cleanup();
    open(vi.fn(async () => json(200, { ...VIEW, location: 'video', link: null })));
    expect(await screen.findByText('Video call. The link will be sent to you.')).toBeTruthy();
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

describe('the Booking page in the app', () => {
  const saved = (over: Partial<SavedPage> = {}): SavedPage => ({
    id: 'page-1', slug: 'sam-carter', enabled: true, title: 'Intro call', intro: '', durationMinutes: 30, timeZone: 'Europe/London',
    hours: [[], [{ from: '09:00', to: '17:00' }], [{ from: '09:00', to: '17:00' }], [{ from: '09:00', to: '17:00' }], [{ from: '09:00', to: '17:00' }], [{ from: '09:00', to: '17:00' }], []],
    bufferMinutes: 0, noticeMinutes: 240, maxDays: 30, stepMinutes: null, dailyMax: null, daysOff: [], extraDays: [], form: DEFAULT_FORM,
    locationKind: 'phone', locationDetail: '', confirmEmail: false, notifyEmail: true, ...over,
  });
  const booking = (over: Partial<Booking> = {}): Booking => ({
    id: 'booking-1', contactId: 'lead-1', userId: 'u1', title: 'Intro call', startsAt: new Date('2027-03-15T11:00:00Z'), endsAt: new Date('2027-03-15T11:30:00Z'),
    name: 'Elena Rossi', email: 'elena@harbourdental.example', phone: '+44 20 7946 0000', answers: [], locationKind: 'phone', locationDetail: '', status: 'booked', ...over,
  });
  const show = async (path = '/booking') => {
    const view = render(<MemoryRouter initialEntries={[path]}><CrmBookingPage /></MemoryRouter>);
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    return view;
  };
  /** A moment so many days from now, at noon: the lists sort meetings into those to come and those that were. */
  const inDays = (days: number, minutes = 0) => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12, minutes);
  };
  const meeting = (id: string, days: number, over: Partial<Booking> = {}): Booking =>
    booking({ id, name: `Guest ${id}`, email: `${id}@harbourdental.example`, contactId: null, startsAt: inDays(days), endsAt: inDays(days, 30), ...over });
  // The name as a line of the list (the workspace is called Harbour Dental too, in the page's top row).
  const rowOf = (name: string) => screen.getByText(name, { selector: 'p' }).closest('[role="row"]') as HTMLElement;
  const openTab = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0, ctrlKey: false });

  beforeEach(() => {
    h.getMyBookingPage.mockResolvedValue({ page: null, ready: true });
    h.listBookings.mockResolvedValue([]);
    h.listBookingActivity.mockResolvedValue({ ready: true, events: [] });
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
    expect(input).toMatchObject({ slug: 'sam-carter', enabled: true, title: 'Intro call', durationMinutes: 45, confirmEmail: false, locationKind: 'phone' });
    expect(input.form).toEqual({ phone: 'optional', company: 'hidden', about: 'hidden', questions: [{ id: 'q1', label: 'What would you like to talk about?', kind: 'short', required: false, options: [] }] });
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

  // ── the three tabs ──────────────────────────────────────────────────────────

  it('has three tabs: Set-up first, then Booked meetings and Activity; the meetings are no longer under the settings', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue([booking()]);
    await show();
    expect(screen.getByRole('heading', { level: 1, name: 'Booking' })).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Set-up', 'Booked meetings', 'Activity']);
    expect(screen.getByRole('tab', { name: 'Set-up' }).getAttribute('aria-selected')).toBe('true');
    // The set-up is what it was, without the list at its foot: that is read only when its tab is opened.
    expect(screen.getByLabelText('Link name')).toBeTruthy();
    expect(screen.queryByText('Elena Rossi')).toBeNull();
    expect(h.listBookings).not.toHaveBeenCalled();
  });

  it('opens a tab when it is pressed, and keeps what was typed in the set-up while another tab is open', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue([booking({ startsAt: inDays(3), endsAt: inDays(3, 30) })]);
    await show();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'A longer first talk' } });
    openTab('Booked meetings');
    expect(await screen.findByText('Elena Rossi')).toBeTruthy();
    expect(h.listBookings).toHaveBeenCalledWith('ws-1');
    expect(screen.queryByLabelText('Title')).toBeNull();
    openTab('Set-up');
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('A longer first talk');
    expect(screen.getByRole('button', { name: 'Save changes' }).hasAttribute('disabled')).toBe(false);
  });

  it('opens the tab an address asks for: a notice leads straight to the booked meetings', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue([booking({ startsAt: inDays(3), endsAt: inDays(3, 30) })]);
    await show('/booking?tab=meetings');
    expect(screen.getByRole('tab', { name: 'Booked meetings' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('Elena Rossi')).toBeTruthy();
    cleanup();
    await show('/booking?tab=nonsense');
    expect(screen.getByRole('tab', { name: 'Set-up' }).getAttribute('aria-selected')).toBe('true');
  });

  it('follows the selected workspace: another workspace, its own page and its own meetings', async () => {
    const view = await show('/booking?tab=meetings');
    await waitFor(() => expect(h.listBookings).toHaveBeenLastCalledWith('ws-1'));
    h.workspace = { selected: { workspaceId: 'ws-2', name: 'Second Studio' } };
    view.rerender(<MemoryRouter initialEntries={['/booking?tab=meetings']}><CrmBookingPage /></MemoryRouter>);
    await waitFor(() => expect(h.getMyBookingPage).toHaveBeenLastCalledWith('ws-2', 'u1'));
    await waitFor(() => expect(h.listBookings).toHaveBeenLastCalledWith('ws-2'));
    expect(screen.getByText('Second Studio')).toBeTruthy();
  });

  it('says so when the team has no workspace yet, and picks one when none is selected, as the CRM does', async () => {
    const select = vi.fn();
    h.workspace = { selected: null, isAll: true, isUnassigned: false, loading: false, DEFAULT_WORKSPACE_ID: 'ws-1', select, workspaces: [{ workspaceId: 'ws-9' }, { workspaceId: 'ws-1' }] } as never;
    render(<MemoryRouter><CrmBookingPage /></MemoryRouter>);
    await waitFor(() => expect(select).toHaveBeenCalledWith('ws-1'));
    expect(h.getMyBookingPage).not.toHaveBeenCalled();
    cleanup();
    h.workspace = { selected: null, isAll: true, isUnassigned: false, loading: false, DEFAULT_WORKSPACE_ID: 'ws-1', select, workspaces: [] } as never;
    render(<MemoryRouter><CrmBookingPage /></MemoryRouter>);
    expect(screen.getByText('Create a workspace to set up a booking page.')).toBeTruthy();
  });

  // ── Booked meetings ─────────────────────────────────────────────────────────

  it('lists the booked meetings in a table: who, when in the person’s own time zone, what and where; and cancels one after a yes', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue([booking()]);
    h.cancelBookingFromCrm.mockResolvedValue({ emailed: false });
    await show('/booking?tab=meetings');
    await screen.findByText('Elena Rossi');
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Who', 'When', 'What', 'Where', 'Actions']);
    const row = rowOf('Elena Rossi');
    expect(row.textContent).toContain('Monday 15 March 2027 · 11:00 – 11:30 (Europe/London)');
    expect(row.textContent).toContain('elena@harbourdental.example · +44 20 7946 0000');
    expect(row.textContent).toContain('Intro call');
    expect(row.textContent).toContain('Phone call: +44 20 7946 0000');
    expect(within(row).getByRole('link', { name: 'Open lead' }).getAttribute('href')).toBe('/crm/contacts/lead-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Cancel' }));
    expect(h.cancelBookingFromCrm).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' }));
    await waitFor(() => expect(h.cancelBookingFromCrm).toHaveBeenCalledWith('booking-1'));
    // No email went: the person is told to say so themself.
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Cancelled. No email went to Elena Rossi: please tell them yourself.'));
    // It leaves the meetings to come, and is among the cancelled ones.
    await waitFor(() => expect(screen.queryByText('Elena Rossi')).toBeNull());
    expect(screen.getByText('No meetings to come.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelled' }));
    expect(rowOf('Elena Rossi').textContent).toContain('by the team');
    expect(within(rowOf('Elena Rossi')).queryByRole('button', { name: 'Cancel' })).toBeNull();
  });

  it('tells the owner whose meeting it is when it is a colleague’s', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue([booking(), booking({ id: 'booking-2', name: 'Harbour Dental', userId: 'u2' })]);
    await show('/booking?tab=meetings');
    await screen.findByText('Elena Rossi');
    expect(rowOf('Elena Rossi').textContent).not.toContain('with ');
    expect(rowOf('Harbour Dental').textContent).toContain('with Dana');
  });

  it('leaves the way to the lead out for somebody who has Booking but not the CRM page', async () => {
    const before = h.org;
    h.org = { ...before, canAccessPage: (page: string) => page !== 'crm' } as typeof h.org;
    try {
      h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
      h.listBookings.mockResolvedValue([booking()]);
      await show('/booking?tab=meetings');
      await screen.findByText('Elena Rossi');
      expect(within(rowOf('Elena Rossi')).queryByRole('link', { name: 'Open lead' })).toBeNull();
      expect(within(rowOf('Elena Rossi')).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    } finally {
      h.org = before;
    }
  });

  it('shows the meetings to come first, the soonest on top; the past and the cancelled ones each on a press', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue([
      meeting('later', 9), meeting('soon', 2), meeting('before', -3), meeting('long-ago', -40),
      meeting('called-off', 5, { status: 'cancelled', cancelledAt: inDays(-1), cancelledBy: 'booker' }),
    ]);
    await show('/booking?tab=meetings');
    await screen.findByText('Guest soon');
    const names = () => screen.getAllByRole('row').slice(1).map((r) => r.querySelector('p')?.textContent);
    expect(screen.getByRole('button', { name: 'Upcoming' }).getAttribute('aria-pressed')).toBe('true');
    expect(names()).toEqual(['Guest soon', 'Guest later']);
    // The figures above the list count all of them.
    const figures = Object.fromEntries(Array.from(document.querySelectorAll('dl > div')).map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]));
    expect(figures).toEqual({ Upcoming: '2', Today: '0', 'Next 7 days': '1', Past: '2', Cancelled: '1' });
    fireEvent.click(screen.getByRole('button', { name: 'Past' }));
    expect(names()).toEqual(['Guest before', 'Guest long-ago']);
    // A meeting that was held cannot be cancelled any more.
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelled' }));
    expect(names()).toEqual(['Guest called-off']);
    expect(rowOf('Guest called-off').textContent).toContain('by Guest called-off');
  });

  it('finds a meeting by the name of the person who booked', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue([meeting('one', 2, { name: 'Elena Rossi' }), meeting('two', 3, { name: 'Harbour Dental' })]);
    await show('/booking?tab=meetings');
    await screen.findByText('Elena Rossi');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by name' }), { target: { value: '  elena ' } });
    expect(screen.getByText('Elena Rossi')).toBeTruthy();
    expect(screen.queryByText('Harbour Dental', { selector: 'p' })).toBeNull();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search by name' }), { target: { value: 'nobody like this' } });
    expect(screen.getByText('Nobody with that name.')).toBeTruthy();
  });

  it('has the dates on the same line: today, 7 and 30 days ahead for the meetings to come, back for the past ones, and one day', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue([meeting('today', 0, { startsAt: new Date(Date.now() + 60 * 60_000), endsAt: new Date(Date.now() + 90 * 60_000) }), meeting('this-week', 4), meeting('this-month', 20), meeting('far', 60), meeting('last-week', -4)]);
    await show('/booking?tab=meetings');
    await screen.findByText('Guest far');
    const dates = screen.getByRole('group', { name: 'Dates' });
    expect(within(dates).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Today', '7 days ahead', '30 days ahead']);
    // The search box and the dates share one line of tools.
    expect(dates.parentElement).toBe(screen.getByRole('searchbox', { name: 'Search by name' }).closest('div')?.parentElement);
    fireEvent.click(within(dates).getByRole('button', { name: '7 days ahead' }));
    expect(screen.queryByText('Guest this-month')).toBeNull();
    expect(screen.getByText('Guest this-week')).toBeTruthy();
    fireEvent.click(within(dates).getByRole('button', { name: '30 days ahead' }));
    expect(screen.getByText('Guest this-month')).toBeTruthy();
    expect(screen.queryByText('Guest far')).toBeNull();
    // One day of the person's own choice, also a day to come.
    const day = inDays(20);
    const ymd = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: ymd } });
    expect(screen.getAllByRole('row').slice(1).map((r) => r.querySelector('p')?.textContent)).toEqual(['Guest this-month']);
    fireEvent.click(screen.getByRole('button', { name: 'Show all days' }));
    // The past ones look back.
    fireEvent.click(screen.getByRole('button', { name: 'Past' }));
    expect(within(screen.getByRole('group', { name: 'Dates' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Today', 'Last 7 days', 'Last 30 days']);
    fireEvent.click(screen.getByRole('button', { name: 'Last 7 days' }));
    expect(screen.getByText('Guest last-week')).toBeTruthy();
  });

  it('shows a page of meetings at a time', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue(Array.from({ length: 12 }, (_, i) => meeting(String(i + 1).padStart(2, '0'), i + 1)));
    await show('/booking?tab=meetings');
    await screen.findByText('Guest 01');
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(10);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Pages of booked meetings' })).getByRole('button', { name: 'Next' }));
    expect(screen.getAllByRole('row').slice(1).map((r) => r.querySelector('p')?.textContent)).toEqual(['Guest 11', 'Guest 12']);
  });

  it('says so when nobody has booked yet, and never shows a raw error', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    await show('/booking?tab=meetings');
    expect(await screen.findByText('Nobody has booked yet.')).toBeTruthy();
    cleanup();
    h.listBookings.mockRejectedValue(new Error('permission denied for table crm_bookings'));
    await show('/booking?tab=meetings');
    const said = (await screen.findByRole('alert')).textContent ?? '';
    expect(said).not.toContain('crm_bookings');
    expect(said.length).toBeGreaterThan(10);
  });

  // ── Activity ────────────────────────────────────────────────────────────────

  const line = (over: Partial<ActivityLine>): ActivityLine => ({
    id: 'e1', kind: 'booked', at: inDays(-1), userId: 'u1', actorKind: 'system', actorId: null, detail: {},
    booking: { name: 'Elena Rossi', title: 'Intro call', startsAt: new Date('2027-03-15T11:00:00Z') }, ...over,
  });

  it('says on the Activity tab who created the booking page and what happened since, the latest first', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookingActivity.mockResolvedValue({
      ready: true,
      events: [
        line({ id: 'e5', kind: 'reminder_sent', detail: { when: 'day', to: ['booker', 'host'] } }),
        line({ id: 'e4', kind: 'cancelled', actorKind: 'member', actorId: 'u2', detail: { by: 'host', startsAt: '2027-03-15T11:00:00.000Z' } }),
        line({ id: 'e3', kind: 'booked', actorKind: 'booker', detail: { startsAt: '2027-03-15T11:00:00.000Z' }, booking: { name: '<b>Elena</b> Rossi', title: 'Intro call', startsAt: null } }),
        line({ id: 'e2', kind: 'page_on', actorKind: 'member', actorId: 'u1', booking: null }),
        line({ id: 'e1', kind: 'page_created', actorKind: 'member', actorId: 'u1', booking: null, detail: { slug: 'sam-carter' } }),
      ],
    });
    await show('/booking?tab=activity');
    const list = within(await screen.findByRole('region', { name: 'Booking activity' }));
    expect(h.listBookingActivity).toHaveBeenCalledWith('ws-1');
    expect(list.getAllByRole('listitem').map((li) => li.querySelector('p')?.textContent)).toEqual([
      'Reminder a day before “Intro call” sent to Elena Rossi by email, and to you in the app.',
      'Dana cancelled “Intro call” with Elena Rossi, Monday 15 March 2027, 11:00.',
      '<b>Elena</b> Rossi booked “Intro call” for Monday 15 March 2027, 11:00.',
      'You switched your booking page on.',
      'You created your booking page (link name: sam-carter).',
    ]);
    // A stranger's name is shown as words, never made into a page.
    expect(document.querySelector('li b')).toBeNull();
    // The same dates as the other lists, looking back.
    expect(within(list.getByRole('group', { name: 'Dates' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['All', 'Today', 'Last 7 days', 'Last 30 days']);
  });

  it('says nothing has happened yet on an empty Activity tab, and tells only the people who run the site what the database needs', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookingActivity.mockResolvedValue({ ready: false, events: [] });
    await show('/booking?tab=activity');
    expect(await screen.findByText('Nothing has happened yet.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('crm_setup.sql');
    cleanup();
    setInternalsVisible(true);
    await show('/booking?tab=activity');
    expect((await screen.findByRole('region', { name: 'Booking activity' })).textContent).toContain('Run supabase/crm_setup.sql');
  });

  // ── reminders ───────────────────────────────────────────────────────────────

  it('has reminders on for a new page and an older one, and says exactly what goes to whom before the yes', async () => {
    await show();
    const remind = screen.getByRole('switch', { name: 'Send reminders before the meeting' });
    expect(remind.getAttribute('aria-checked')).toBe('true');
    const words = remind.closest('div')?.parentElement?.textContent ?? '';
    expect(words).toContain('one a day before and one an hour before');
    expect(words).toContain('The person who booked gets an email each time');
    expect(words).toContain('their private link to move or cancel');
    expect(words).toContain('You get a notice in the app');
    expect(words).toContain('These reminders go also when the confirmation email above is off');
    cleanup();
    // A page saved before there were reminders.
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    await show();
    expect(screen.getByRole('switch', { name: 'Send reminders before the meeting' }).getAttribute('aria-checked')).toBe('true');
  });

  it('saves the person’s no to reminders, and their yes again', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    await show();
    fireEvent.click(screen.getByRole('switch', { name: 'Send reminders before the meeting' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(h.saveBookingPage).toHaveBeenCalledTimes(1));
    expect(h.saveBookingPage.mock.calls[0][2]).toMatchObject({ sendReminders: false, confirmEmail: false });
    // The database has reminders: the switch is written.
    expect(h.saveBookingPage.mock.calls[0][4]).toBe(true);
    expect(await screen.findByText('All changes are saved.')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Send reminders before the meeting' }).getAttribute('aria-checked')).toBe('false');
  });

  it('before the database has reminders, offers no reminder switch and saves the page as it did', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true, reminders: false });
    await show();
    expect(screen.queryByRole('switch', { name: 'Send reminders before the meeting' })).toBeNull();
    expect(document.body.textContent).not.toContain('crm_setup.sql');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'First talk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(h.saveBookingPage).toHaveBeenCalledTimes(1));
    expect(h.saveBookingPage.mock.calls[0][4]).toBe(false);
    cleanup();
    setInternalsVisible(true);
    await show();
    expect(screen.getByRole('note').textContent).toContain('Reminders before a meeting need a newer database');
  });

  const save = async (name = 'Save booking page') => {
    fireEvent.click(screen.getByRole('button', { name }));
    await waitFor(() => expect(h.saveBookingPage).toHaveBeenCalledTimes(1));
    return h.saveBookingPage.mock.calls[0][2] as SavedPage;
  };
  const addQuestion = (n: number, words: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    fireEvent.change(screen.getByLabelText(`Question ${n}`), { target: { value: words } });
  };

  it('lets the person choose which fields are required, optional or hidden; the name and the email are always required', async () => {
    await show();
    const fields = screen.getByRole('list', { name: 'Fields' });
    expect(within(fields).getAllByText('Always required')).toHaveLength(2);
    // A phone call always needs the number: there is nothing to choose.
    expect(screen.queryByRole('combobox', { name: 'Phone' })).toBeNull();
    expect(within(fields).getByText('Always required for a phone call')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Where it happens'), { target: { value: 'link' } });
    fireEvent.change(screen.getByLabelText('Meeting link'), { target: { value: 'https://meet.example/sam' } });
    const phone = screen.getByRole('combobox', { name: 'Phone' }) as HTMLSelectElement;
    expect(within(phone).getAllByRole('option').map((o) => o.textContent)).toEqual(['Required', 'Optional', 'Hidden']);
    fireEvent.change(phone, { target: { value: 'hidden' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Company' }), { target: { value: 'required' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'What is this meeting about?' }), { target: { value: 'optional' } });
    const input = await save();
    expect(input.form).toEqual({ phone: 'hidden', company: 'required', about: 'optional', questions: [] });
  });

  it('builds the person’s own questions: the kind, required or optional, the choices, the order, and taking one away', async () => {
    await show();
    addQuestion(1, '  Your budget?  ');
    fireEvent.change(screen.getByLabelText('Kind of answer for question 1'), { target: { value: 'choice' } });
    fireEvent.change(screen.getByLabelText('Choices for question 1'), { target: { value: 'Under 1,000\n 1,000 to 5,000 \n\n' } });
    fireEvent.change(screen.getByLabelText('Question 1 is required or optional'), { target: { value: 'required' } });
    addQuestion(2, 'Is this your first visit?');
    fireEvent.change(screen.getByLabelText('Kind of answer for question 2'), { target: { value: 'yesno' } });
    addQuestion(3, 'Anything else?');
    fireEvent.change(screen.getByLabelText('Kind of answer for question 3'), { target: { value: 'long' } });
    expect(screen.getByText('(3 of 8)')).toBeTruthy();
    // Only a choice has choices to write.
    expect(screen.queryByLabelText('Choices for question 2')).toBeNull();
    // The third goes up one place; what is then the third is taken away.
    fireEvent.click(screen.getByRole('button', { name: 'Move question 3 up' }));
    expect((screen.getByLabelText('Question 2') as HTMLInputElement).value).toBe('Anything else?');
    fireEvent.click(screen.getByRole('button', { name: 'Remove question 3' }));
    // The first cannot go up, the last cannot go down.
    expect(screen.getByRole('button', { name: 'Move question 1 up' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Move question 2 down' }).hasAttribute('disabled')).toBe(true);
    const input = await save();
    expect(input.form.questions).toEqual([
      { id: 'q1', label: 'Your budget?', kind: 'choice', required: true, options: ['Under 1,000', '1,000 to 5,000'] },
      { id: 'q3', label: 'Anything else?', kind: 'long', required: false, options: [] },
    ]);
  });

  it('does not save a question without words, or a choice with fewer than two choices, and says which question', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add a question' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save booking page' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Question 1 needs its words.');
    fireEvent.change(screen.getByLabelText('Question 1'), { target: { value: 'Your budget?' } });
    fireEvent.change(screen.getByLabelText('Kind of answer for question 1'), { target: { value: 'choice' } });
    fireEvent.change(screen.getByLabelText('Choices for question 1'), { target: { value: 'Only one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save booking page' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Question 1 needs at least two choices.');
    expect(h.saveBookingPage).not.toHaveBeenCalled();
  });

  it('takes up to eight questions', async () => {
    await show();
    for (let n = 1; n <= 8; n++) addQuestion(n, `Question number ${n}?`);
    expect(screen.queryByRole('button', { name: 'Add a question' })).toBeNull();
    expect(screen.getByText('That is the most questions a page can ask.')).toBeTruthy();
    expect((await save()).form.questions).toHaveLength(8);
  });

  it('moves only where it helps: a new question rises in, a moved one is seen going to its place, and nothing moves for somebody who asked for less motion', async () => {
    const animate = vi.fn();
    const proto = HTMLElement.prototype as unknown as { animate?: unknown };
    proto.animate = animate;
    // The browser of the test lays nothing out: each row is given a place by its position in the list.
    const places = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const row = this.closest('ol > li');
      const top = row ? Array.from(row.parentElement?.children ?? []).indexOf(row) * 60 : 0;
      return { top, bottom: top + 50, left: 0, right: 300, width: 300, height: 50, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
    });
    try {
      await show();
      const rows = () => within(screen.getByRole('list', { name: 'Your own questions' })).getAllByRole('listitem');
      addQuestion(1, 'One?');
      expect(rows()[0].className).toContain('ai-rise-sm');
      // The typing starts in the new row.
      expect(document.activeElement).toBe(screen.getByLabelText('Question 1'));
      addQuestion(2, 'Two?');
      expect(rows().map((row) => row.className.includes('ai-rise-sm'))).toEqual([false, true]);
      // Adding and typing move nothing.
      expect(animate).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: 'Move question 2 up' }));
      expect((screen.getByLabelText('Question 1') as HTMLInputElement).value).toBe('Two?');
      // Both rows changed place: each starts where it was and goes to where it is. Transform only, 200ms, the curve for things that move on screen.
      expect(animate).toHaveBeenCalledTimes(2);
      const moves = animate.mock.calls.map(([frames]) => (frames as Array<{ transform: string }>).map((f) => f.transform));
      expect(moves.sort()).toEqual([['translateY(-60px)', 'translateY(0)'], ['translateY(60px)', 'translateY(0)']]);
      for (const [, timing] of animate.mock.calls) expect(timing).toEqual({ duration: 200, easing: 'cubic-bezier(0.77, 0, 0.175, 1)' });
      // No row plays its rise again, and the row that was moved keeps the focus, on the button that still works.
      expect(rows().some((row) => row.className.includes('ai-rise-sm'))).toBe(false);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Move question 1 down' }));

      // Less motion: the rows are simply in their new place.
      animate.mockClear();
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('prefers-reduced-motion'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
      fireEvent.click(screen.getByRole('button', { name: 'Move question 1 down' }));
      expect((screen.getByLabelText('Question 2') as HTMLInputElement).value).toBe('Two?');
      expect(animate).not.toHaveBeenCalled();
    } finally {
      places.mockRestore();
      delete proto.animate;
    }
  });

  it('takes dates off and extra dates with their own hours', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add dates off' }));
    fireEvent.change(screen.getByLabelText('Time off 1 from'), { target: { value: '2027-12-24' } });
    // One day off stays one day until the end is set.
    expect((screen.getByLabelText('Time off 1 until') as HTMLInputElement).value).toBe('2027-12-24');
    fireEvent.change(screen.getByLabelText('Time off 1 until'), { target: { value: '2028-01-02' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add dates off' }));
    fireEvent.change(screen.getByLabelText('Time off 2 from'), { target: { value: '2027-11-05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add an extra date' }));
    fireEvent.change(screen.getByLabelText('Extra date 1'), { target: { value: '2027-12-18' } });
    fireEvent.change(screen.getByLabelText('Extra date 1 from'), { target: { value: '10:00' } });
    fireEvent.change(screen.getByLabelText('Extra date 1 until'), { target: { value: '12:00' } });
    const input = await save('Save changes');
    // Kept in order of date.
    expect(input.daysOff).toEqual([{ from: '2027-11-05', to: '2027-11-05' }, { from: '2027-12-24', to: '2028-01-02' }]);
    expect(input.extraDays).toEqual([{ date: '2027-12-18', ranges: [{ from: '10:00', to: '12:00' }] }]);
  });

  it('does not save two extra dates on the same day, or a row with no date', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add an extra date' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add an extra date' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Two extra dates are the same day. Keep one of them.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove extra date 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add dates off' }));
    fireEvent.change(screen.getByLabelText('Time off 1 until'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Choose both dates for each time off, or remove the row.');
    expect(h.saveBookingPage).not.toHaveBeenCalled();
  });

  it('sets how far apart the start times are, and the most bookings in a day', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    await show();
    const step = screen.getByLabelText('Start times every') as HTMLSelectElement;
    expect(within(step).getAllByRole('option').map((o) => o.textContent)).toEqual(['Automatic (30 minutes)', '15 minutes', '30 minutes', '60 minutes']);
    fireEvent.change(step, { target: { value: '60' } });
    const most = screen.getByLabelText('Most bookings in a day') as HTMLSelectElement;
    expect(most.value).toBe('');
    fireEvent.change(most, { target: { value: '3' } });
    const input = await save('Save changes');
    expect(input).toMatchObject({ stepMinutes: 60, dailyMax: 3 });
  });

  it('offers a video call in TaskCalendar only when the server can make its join links', async () => {
    const option = () => within(screen.getByLabelText('Where it happens')).queryByRole('option', { name: 'A video call in TaskCalendar' });
    await show();
    expect(option()).toBeNull();
    // A customer reads nothing about how the site is set up.
    expect(document.body.textContent).not.toContain('CALL_INVITE_SECRET');
    cleanup();
    // The people who run the site are told what to add.
    setInternalsVisible(true);
    await show();
    expect(option()).toBeNull();
    expect(document.body.textContent).toContain('Add CALL_INVITE_SECRET to Vercel (same value as the Supabase function secret), then redeploy.');
    expect(document.body.textContent).toContain('Only you see this');
    cleanup();
    setInternalsVisible(false);
    h.bookingOptions.mockResolvedValue({ video: true });
    await show();
    await waitFor(() => expect(option()).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Where it happens'), { target: { value: 'video' } });
    expect(screen.getByText(/Every booking gets its own video room and its own join link\./)).toBeTruthy();
    expect(screen.getByText(/The link works until a\s+day after the meeting starts\./)).toBeTruthy();
    // No link of the person's own is asked for.
    expect(screen.queryByLabelText('Meeting link')).toBeNull();
    const input = await save();
    expect(input).toMatchObject({ locationKind: 'video' });
  });

  it('keeps the choice on a page that is already a video call, and says so when no link can be made right now', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved({ locationKind: 'video' }), ready: true });
    await show();
    expect((screen.getByLabelText('Where it happens') as HTMLSelectElement).value).toBe('video');
    expect(screen.getByText(/Video calls are not switched on right now: people who book get no join link\./)).toBeTruthy();
    expect(document.body.textContent).not.toContain('CALL_INVITE_SECRET');
    cleanup();
    setInternalsVisible(true);
    await show();
    expect(document.body.textContent).toContain('Add CALL_INVITE_SECRET to Vercel');
  });

  it('shares the link: copy it, email it from the app, or use the fill-in word; and always says which address emails go out from', async () => {
    const link = `${window.location.origin}/book/sam-carter`;
    const sender = {
      name: 'Harbour Dental', app: { address: 'documents@taskcalendar.example', name: 'Harbour Dental via TaskCalendar', replyTo: null },
      mailboxes: true, link, canEmail: true, canPickLeads: true, atOnce: 20,
    };
    await show();
    // Nothing to share before the page is saved.
    expect(screen.queryByRole('heading', { name: 'Share' })).toBeNull();
    cleanup();
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.shareSender.mockResolvedValue(sender);
    h.mailboxes = { canChange: true, available: true, mailboxes: [{ id: 'main', kind: 'smtp', email: 'sam@harbourdental.example', ready: true, isDefault: true, reading: 'on' }] };
    await show();
    const share = screen.getByRole('heading', { name: 'Share' }).closest('section') as HTMLElement;
    expect(within(share).getByText(link)).toBeTruthy();
    expect(within(share).getByRole('button', { name: 'Copy link' })).toBeTruthy();
    // Said all the time, before anything is pressed: the CRM mailbox of this workspace.
    await waitFor(() => expect(share.textContent).toContain('Emails go out from Harbour Dental <sam@harbourdental.example> · your workspace’s CRM mailbox.'));
    expect(h.shareSender).toHaveBeenCalledWith('ws-1');
    expect(share.textContent).toContain('nothing is sent until you say yes');
    expect(share.textContent).toContain('{{booking_link}}');
    // No longer the person's own mail program: a window of the app, and nothing is sent by opening it.
    expect(share.querySelector('a[href^="mailto:"]')).toBeNull();
    fireEvent.click(within(share).getByRole('button', { name: 'Email this link' }));
    const window_ = await screen.findByRole('dialog');
    expect(within(window_).getByRole('heading', { name: 'Email your booking link' })).toBeTruthy();
    expect((within(window_).getByLabelText('Subject') as HTMLInputElement).value).toBe('Book a time: Intro call');
    expect(within(window_).getByRole('region', { name: 'From' }).textContent).toContain('sam@harbourdental.example');
    // With no CRM mailbox connected it names the app's own sender, and where to connect one.
    cleanup();
    h.mailboxes = { canChange: true, available: true, mailboxes: [] };
    await show();
    const plain = screen.getByRole('heading', { name: 'Share' }).closest('section') as HTMLElement;
    await waitFor(() => expect(plain.textContent).toContain('emails go out from TaskCalendar’s own address: Harbour Dental via TaskCalendar <documents@taskcalendar.example>.'));
    expect(within(plain).getByRole('link', { name: 'CRM, Settings, Email' }).getAttribute('href')).toBe('/crm/settings?section=email');
    // Somebody who may not email from here is not told about a sender.
    cleanup();
    h.shareSender.mockResolvedValue({ ...sender, canEmail: false });
    await show();
    await waitFor(() => expect(h.shareSender).toHaveBeenCalled());
    expect(screen.queryByText(/emails go out from/i)).toBeNull();
    // A page that is off says so here.
    cleanup();
    h.getMyBookingPage.mockResolvedValue({ page: saved({ enabled: false }), ready: true });
    await show();
    expect(screen.getByText('The page is off. Switch it on and save before you send the link.')).toBeTruthy();
  });

  it('shows what they answered as words, and joins a video call from the list', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: saved(), ready: true });
    h.listBookings.mockResolvedValue([
      booking({ locationKind: 'video', roomName: 'crm:ws-1:room-1', meetingId: 'meeting-1', answers: [{ question: 'Company', answer: '<b>Harbour</b> Dental' }, { question: 'Your budget?', answer: 'Under 1,000' }] }),
      booking({ id: 'booking-2', name: 'Dana' }),
    ]);
    await show('/booking?tab=meetings');
    await screen.findByText('Elena Rossi');
    const row = rowOf('Elena Rossi');
    expect(within(row).getByText('Their answers (2)')).toBeTruthy();
    expect(within(row).getByText('<b>Harbour</b> Dental')).toBeTruthy();
    expect(row.querySelector('b')).toBeNull();
    expect(row.textContent).toContain('Video call in TaskCalendar');
    fireEvent.click(within(row).getByRole('button', { name: 'Join' }));
    expect(h.call.actions.startMeeting).toHaveBeenCalledWith({ type: 'meeting', targetId: 'meeting-1', label: 'Intro call: Elena Rossi', roomName: 'crm:ws-1:room-1' }, 'video');
    // A phone call has nothing to join, and no answers has no list.
    const other = rowOf('Dana');
    expect(within(other).queryByRole('button', { name: 'Join' })).toBeNull();
    expect(within(other).queryByText(/Their answers/)).toBeNull();
  });

  it('before the database has the form builder, works as it did: three plain questions, no dates and no video call', async () => {
    h.getMyBookingPage.mockResolvedValue({ page: null, ready: true, extras: false });
    h.bookingOptions.mockResolvedValue({ video: true });
    await show();
    expect(screen.queryByRole('list', { name: 'Fields' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add dates off' })).toBeNull();
    expect(screen.queryByLabelText('Start times every')).toBeNull();
    expect(within(screen.getByLabelText('Where it happens')).queryByRole('option', { name: 'A video call in TaskCalendar' })).toBeNull();
    for (let n = 1; n <= 3; n++) addQuestion(n, `Plain question ${n}?`);
    expect(screen.queryByRole('button', { name: 'Add a question' })).toBeNull();
    expect(screen.queryByLabelText('Kind of answer for question 1')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Move question 2 up' })).toBeNull();
    // A customer is told nothing about the database.
    expect(document.body.textContent).not.toContain('crm_setup.sql');
    await save();
    // The page is saved the old way: nothing the database does not know is sent.
    expect(h.saveBookingPage.mock.calls[0][3]).toBe(false);
    cleanup();
    setInternalsVisible(true);
    await show();
    expect(screen.getByRole('note').textContent).toContain('Run supabase/crm_setup.sql');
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
