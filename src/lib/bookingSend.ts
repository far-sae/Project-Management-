// Talking to a public booking page (/api/lead-form?booking=...): reading a
// page and its free times, booking one, and moving or cancelling a booking
// with its private link. No sign-in. A refusal comes back as the server's own
// sentence.
import {
  BOOKING_FAILED_MESSAGE, type BookReply, type BookingRequest, type BookingView, type ChangeReply, type PublicPage,
} from '../../api/_booking/shared/types';
import { calendarFile, calendarFileName } from '../../api/_booking/shared/ics';

const endpoint = (action: string, params: Record<string, string>): string => {
  const query = new URLSearchParams({ booking: action, ...params });
  return `/api/lead-form?${query.toString()}`;
};

async function ask<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: 'no-store' });
  } catch {
    throw new Error(BOOKING_FAILED_MESSAGE);
  }
  let reply: unknown = null;
  try {
    reply = await response.json();
  } catch {
    reply = null;
  }
  if (!response.ok) {
    const sentence = (reply as { error?: unknown } | null)?.error;
    throw new Error(typeof sentence === 'string' && sentence.trim() ? sentence : BOOKING_FAILED_MESSAGE);
  }
  return reply as T;
}

const post = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** A page's words and free times. With `token`, the booking behind that private link does not block its own time. */
export const readBookingPage = (slug: string, token?: string): Promise<PublicPage> =>
  ask<PublicPage>(endpoint('page', token ? { slug, token } : { slug }));

export const bookTime = (slug: string, request: BookingRequest): Promise<BookReply> => ask<BookReply>(endpoint('book', { slug }), post(request));

export const readBooking = (token: string): Promise<BookingView> => ask<BookingView>(endpoint('manage', { token }));

export const moveBooking = (token: string, start: string, timeZone: string): Promise<ChangeReply> =>
  ask<ChangeReply>(endpoint('move', { token }), post({ start, timeZone }));

export const cancelBooking = (token: string): Promise<ChangeReply> => ask<ChangeReply>(endpoint('cancel', { token }), post({}));

/** Where the meeting happens, in a few words. */
export const whereWords = (booking: Pick<BookingView, 'location' | 'hostName'> & { link?: string | null }): string => {
  if (booking.location === 'phone') return `Phone call. ${booking.hostName || 'We'} will ring you.`;
  // A video call in TaskCalendar has a join link of its own; without one (the call could not be set up) it is sent later.
  if (booking.location === 'video') return booking.link ? 'Video call. Open the link below to join.' : 'Video call. The link will be sent to you.';
  return 'Video call, on the link below.';
};

/** The calendar file of a booking, built in the browser for "Add to calendar". */
export function bookingCalendarFile(booking: BookingView, now: Date = new Date()): { name: string; content: string } {
  const title = booking.hostName ? `${booking.title} with ${booking.hostName}` : booking.title;
  return {
    name: calendarFileName(booking.title),
    content: calendarFile({
      uid: booking.uid,
      sequence: booking.sequence,
      start: Date.parse(booking.start),
      durationMinutes: booking.durationMinutes,
      title,
      description: booking.link ? `Join: ${booking.link}` : whereWords(booking),
      location: booking.link ?? (booking.location === 'phone' ? 'Phone call' : 'Video call'),
      cancelled: booking.status === 'cancelled',
      now,
    }),
  };
}

/** Hands the calendar file to the browser as a download. */
export function downloadCalendarFile(booking: BookingView): void {
  const file = bookingCalendarFile(booking);
  const url = URL.createObjectURL(new Blob([file.content], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // The browser has taken the file by now; the address is no longer needed.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
