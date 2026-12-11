/**
 * A person's booking page and the meetings booked on it (crm_booking_pages
 * and crm_bookings, migration 277), as the CRM reads and changes them.
 *
 * The page is the person's own: they read and write it straight from here.
 * A booking is only read here. It is written by the server, so cancelling one
 * from the CRM asks the server (/api/lead-form?booking=host-cancel), which
 * also frees the time, takes the follow-up away and tells the booker.
 *
 * The public side (a visitor reading a page and booking) is src/lib/bookingSend.
 */
import { supabase } from '../config';
import { cleanHours, isTimeZone, WORKDAY_HOURS } from '../../../../api/_booking/shared/slots';
import {
  BOOKING_FAILED_MESSAGE, MEETING_LENGTHS, QUESTION_MAX, QUESTIONS_AT_MOST, SLUG_TAKEN_MESSAGE, bookingPath, isMeetingLink,
  type ChangeReply, type LocationKind, type MeetingLength, type WeekHours,
} from '../../../../api/_booking/shared/types';

export interface BookingPage {
  id: string;
  slug: string;
  enabled: boolean;
  title: string;
  intro: string;
  durationMinutes: MeetingLength;
  timeZone: string;
  hours: WeekHours;
  bufferMinutes: number;
  noticeMinutes: number;
  maxDays: number;
  questions: string[];
  locationKind: LocationKind;
  locationDetail: string;
  confirmEmail: boolean;
  notifyEmail: boolean;
}

export type BookingPageInput = Omit<BookingPage, 'id'>;

/** What a new page starts with. Switched off, and no email to anybody who books until the person says yes. */
export const newBookingPage = (slug: string, timeZone: string): BookingPageInput => ({
  slug,
  enabled: false,
  title: 'Meeting',
  intro: '',
  durationMinutes: 30,
  timeZone: isTimeZone(timeZone) ? timeZone : 'UTC',
  hours: WORKDAY_HOURS,
  bufferMinutes: 0,
  noticeMinutes: 240,
  maxDays: 30,
  questions: [],
  locationKind: 'phone',
  locationDetail: '',
  confirmEmail: false,
  notifyEmail: true,
});

export interface Booking {
  id: string;
  contactId: string | null;
  userId: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  name: string;
  email: string;
  phone: string | null;
  answers: Array<{ question: string; answer: string }>;
  locationKind: LocationKind;
  locationDetail: string;
  status: 'booked' | 'cancelled';
}

export const BOOKING_NOT_SET_UP_MESSAGE = 'Booking pages are not set up yet. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';

type Row = Record<string, unknown>;

/** The table is not in the database yet: the SQL has not been run. */
const notSetUp = (error: { code?: string; message?: string }): boolean =>
  error.code === '42P01' || error.code === 'PGRST205' || /schema cache|does not exist/i.test(error.message ?? '');

const pageFrom = (r: Row): BookingPage => ({
  id: String(r.id),
  slug: String(r.slug ?? ''),
  enabled: r.enabled === true,
  title: String(r.title ?? 'Meeting'),
  intro: String(r.intro ?? ''),
  durationMinutes: ((MEETING_LENGTHS as readonly number[]).includes(Number(r.duration_minutes)) ? Number(r.duration_minutes) : 30) as MeetingLength,
  timeZone: isTimeZone(r.time_zone) ? r.time_zone : 'UTC',
  hours: cleanHours(r.hours),
  bufferMinutes: Number(r.buffer_minutes) || 0,
  noticeMinutes: Number.isFinite(Number(r.notice_minutes)) ? Number(r.notice_minutes) : 240,
  maxDays: Number(r.max_days) || 30,
  questions: (Array.isArray(r.questions) ? r.questions : []).filter((q): q is string => typeof q === 'string').slice(0, QUESTIONS_AT_MOST),
  locationKind: r.location_kind === 'link' ? 'link' : 'phone',
  locationDetail: String(r.location_detail ?? ''),
  confirmEmail: r.confirm_email === true,
  notifyEmail: r.notify_email !== false,
});

const bookingFrom = (r: Row): Booking => ({
  id: String(r.id),
  contactId: (r.contact_id as string | null) ?? null,
  userId: String(r.user_id),
  title: String(r.title ?? 'Meeting'),
  startsAt: new Date(String(r.starts_at)),
  endsAt: new Date(String(r.ends_at)),
  name: String(r.name ?? ''),
  email: String(r.email ?? ''),
  phone: (r.phone as string | null) ?? null,
  answers: (Array.isArray(r.answers) ? r.answers : []).filter(
    (a): a is { question: string; answer: string } => !!a && typeof a === 'object' && typeof (a as Row).question === 'string' && typeof (a as Row).answer === 'string',
  ),
  locationKind: r.location_kind === 'link' ? 'link' : 'phone',
  locationDetail: String(r.location_detail ?? ''),
  status: r.status === 'cancelled' ? 'cancelled' : 'booked',
});

/**
 * The person's own page in a workspace, or null when they have none yet.
 * `ready` is false when the tables are not there: the page then says booking
 * is not switched on, and offers nothing that would fail.
 */
export async function getMyBookingPage(workspaceId: string, userId: string): Promise<{ page: BookingPage | null; ready: boolean }> {
  const { data, error } = await supabase.from('crm_booking_pages').select('*').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
  if (error) {
    if (notSetUp(error)) return { page: null, ready: false };
    throw error;
  }
  return { page: data ? pageFrom(data as Row) : null, ready: true };
}

/** What goes to the database: trimmed, in range, and only questions that say something. */
const rowOf = (input: BookingPageInput): Row => {
  const link = input.locationKind === 'link';
  return {
    slug: input.slug.trim().toLowerCase(),
    enabled: input.enabled,
    title: input.title.trim() || 'Meeting',
    intro: input.intro.trim(),
    duration_minutes: input.durationMinutes,
    time_zone: input.timeZone,
    hours: cleanHours(input.hours),
    buffer_minutes: input.bufferMinutes,
    notice_minutes: input.noticeMinutes,
    max_days: input.maxDays,
    questions: input.questions.map((q) => q.replace(/\s+/g, ' ').trim().slice(0, QUESTION_MAX)).filter(Boolean).slice(0, QUESTIONS_AT_MOST),
    location_kind: input.locationKind,
    location_detail: link && isMeetingLink(input.locationDetail.trim()) ? input.locationDetail.trim() : link ? '' : input.locationDetail.trim(),
    confirm_email: input.confirmEmail,
    notify_email: input.notifyEmail,
    updated_at: new Date().toISOString(),
  };
};

/** Saves the person's page: the first time it is made, after that it is changed. A link name somebody else has is refused in plain words. */
export async function saveBookingPage(scope: { organizationId: string; workspaceId: string; userId: string }, pageId: string | null, input: BookingPageInput): Promise<BookingPage> {
  const row = rowOf(input);
  const query = pageId
    ? supabase.from('crm_booking_pages').update(row).eq('id', pageId).select('*').single()
    : supabase.from('crm_booking_pages').insert({ ...row, organization_id: scope.organizationId, workspace_id: scope.workspaceId, user_id: scope.userId }).select('*').single();
  const { data, error } = await query;
  if (error) {
    if (error.code === '23505' && /slug/.test(error.message ?? '')) throw new Error(SLUG_TAKEN_MESSAGE);
    if (notSetUp(error)) throw new Error(BOOKING_NOT_SET_UP_MESSAGE);
    throw error;
  }
  return pageFrom(data as Row);
}

/** The full address of a booking page, for copying and for emails. */
export const bookingUrl = (slug: string, origin: string = typeof window === 'undefined' ? '' : window.location.origin): string => `${origin}${bookingPath(slug)}`;

/**
 * The link of the person's own page in a workspace, or null when they have no
 * page, it is switched off, or it cannot be read. Never throws: where a link
 * is offered as an extra (a fill-in word, a Copy button), no link is a fine answer.
 */
export async function myBookingLink(workspaceId: string | null | undefined, userId: string | null | undefined): Promise<string | null> {
  if (!workspaceId || !userId) return null;
  try {
    const { page } = await getMyBookingPage(workspaceId, userId);
    return page && page.enabled && page.slug ? bookingUrl(page.slug) : null;
  } catch {
    return null;
  }
}

/** The meetings booked in a workspace that have not ended, the soonest first. The database shows a person their own, and the owner and admins everybody's. */
export async function listUpcomingBookings(workspaceId: string, now: Date = new Date()): Promise<Booking[]> {
  const { data, error } = await supabase.from('crm_bookings').select('*')
    .eq('workspace_id', workspaceId).eq('status', 'booked').gte('ends_at', now.toISOString()).order('starts_at', { ascending: true }).limit(200);
  if (error) {
    if (notSetUp(error)) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map(bookingFrom);
}

/** The meetings one lead booked that are still on, the soonest first. */
export async function listLeadBookings(workspaceId: string, contactId: string): Promise<Booking[]> {
  const { data, error } = await supabase.from('crm_bookings').select('*')
    .eq('workspace_id', workspaceId).eq('contact_id', contactId).eq('status', 'booked').order('starts_at', { ascending: true }).limit(50);
  if (error) {
    if (notSetUp(error)) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map(bookingFrom);
}

/**
 * Cancels a booking from the CRM. The server frees the time, takes the
 * follow-up away and writes it on the lead. `emailed` says whether the booker
 * was told by email (only when the page sends confirmations).
 */
export async function cancelBookingFromCrm(bookingId: string): Promise<{ emailed: boolean }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Please sign in again.');
  let response: Response;
  try {
    response = await fetch('/api/lead-form?booking=host-cancel', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: bookingId }),
      cache: 'no-store',
    });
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
    throw new Error(typeof sentence === 'string' && sentence.trim() ? sentence : 'The booking could not be cancelled. Please try again.');
  }
  return { emailed: (reply as ChangeReply | null)?.emailed === true };
}
