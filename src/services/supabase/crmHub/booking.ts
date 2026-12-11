/**
 * A person's booking page and the meetings booked on it (crm_booking_pages
 * and crm_bookings, migrations 277 and 281), as the CRM reads and changes them.
 *
 * The page is the person's own: they read and write it straight from here.
 * A booking is only read here. It is written by the server, so cancelling one
 * from the CRM asks the server (/api/lead-form?booking=host-cancel), which
 * also frees the time, takes the follow-up away and tells the booker.
 *
 * The public side (a visitor reading a page and booking) is src/lib/bookingSend.
 */
import { supabase } from '../config';
import { cleanForm } from '../../../../api/_booking/shared/form';
import { cleanDailyMax, cleanDaysOff, cleanExtraDays, cleanHours, isTimeZone, WORKDAY_HOURS } from '../../../../api/_booking/shared/slots';
import {
  BOOKING_FAILED_MESSAGE, DEFAULT_FORM, MEETING_LENGTHS, OLD_QUESTIONS_AT_MOST, SLOT_STEPS, SLUG_TAKEN_MESSAGE, bookingPath, isJoinLink, isMeetingLink, locationKindOf,
  type Answer, type BookingForm, type ChangeReply, type DaysOff, type ExtraDay, type HostOptions, type LocationKind, type MeetingLength, type WeekHours,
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
  /** Start times every 15, 30 or 60 minutes; null: the meeting's own length, up to half an hour. */
  stepMinutes: number | null;
  /** The most bookings in one day; null: no limit. */
  dailyMax: number | null;
  /** Dates when nothing can be booked. */
  daysOff: DaysOff[];
  /** Single dates with hours of their own. */
  extraDays: ExtraDay[];
  /** What a booker fills in, besides the name and the email. */
  form: BookingForm;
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
  stepMinutes: null,
  dailyMax: null,
  daysOff: [],
  extraDays: [],
  form: DEFAULT_FORM,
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
  answers: Answer[];
  locationKind: LocationKind;
  locationDetail: string;
  /** A video call in TaskCalendar: the room the person joins, the meeting it is written down as, and the booker's own link. */
  roomName?: string | null;
  meetingId?: string | null;
  joinUrl?: string | null;
  status: 'booked' | 'cancelled';
}

export const BOOKING_NOT_SET_UP_MESSAGE = 'Booking pages are not set up yet. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';
/** The page works as before; what was added later (the form builder, dates, video calls) waits for the SQL of migration 281. */
export const BOOKING_NEWER_MESSAGE = 'Choosing the fields, dates off and video calls need a newer database. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';
/** What the people who run the site read where a video call would be offered, while the server cannot sign its links. */
export const VIDEO_SETUP_MESSAGE = 'Add CALL_INVITE_SECRET to Vercel (same value as the Supabase function secret), then redeploy.';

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
  stepMinutes: (SLOT_STEPS as readonly number[]).includes(Number(r.slot_step)) ? Number(r.slot_step) : null,
  dailyMax: cleanDailyMax(r.daily_max),
  daysOff: cleanDaysOff(r.days_off),
  extraDays: cleanExtraDays(r.extra_days),
  // A page saved before the form builder has no form: its plain questions are asked as optional short texts.
  form: cleanForm(r.form, r.questions),
  locationKind: locationKindOf(r.location_kind),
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
    (a): a is Answer => !!a && typeof a === 'object' && typeof (a as Row).question === 'string' && typeof (a as Row).answer === 'string',
  ),
  locationKind: locationKindOf(r.location_kind),
  locationDetail: String(r.location_detail ?? ''),
  roomName: typeof r.room_name === 'string' && r.room_name ? r.room_name : null,
  meetingId: typeof r.meeting_id === 'string' && r.meeting_id ? r.meeting_id : null,
  joinUrl: isJoinLink(r.join_url) ? r.join_url : null,
  status: r.status === 'cancelled' ? 'cancelled' : 'booked',
});

/** A column is not in the database yet: a later part of the SQL has not been run. */
const noColumn = (error: { code?: string; message?: string }): boolean =>
  error.code === '42703' || error.code === 'PGRST204' || /column .* does not exist|could not find the '\w+' column/i.test(error.message ?? '');

/**
 * The person's own page in a workspace, or null when they have none yet.
 * `ready` is false when the tables are not there: the page then says booking
 * is not switched on, and offers nothing that would fail. `extras` is false
 * when the tables are there but not what migration 281 added (the form, the
 * dates, video calls): the page then works as it did, and offers none of it.
 */
export async function getMyBookingPage(workspaceId: string, userId: string): Promise<{ page: BookingPage | null; ready: boolean; extras?: boolean }> {
  const { data, error } = await supabase.from('crm_booking_pages').select('*').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
  if (error) {
    if (notSetUp(error)) return { page: null, ready: false, extras: false };
    throw error;
  }
  if (data) return { page: pageFrom(data as Row), ready: true, extras: 'form' in (data as Row) };
  // No page yet, so no row to look at: ask for the new column by name.
  const probe = await supabase.from('crm_booking_pages').select('form').limit(1);
  return { page: null, ready: true, extras: !(probe.error && noColumn(probe.error)) };
}

/**
 * What goes to the database: trimmed, in range, and only questions that say
 * something. With `extras` false (migration 281 not run) only what the first
 * tables know is written: the questions as plain questions, no dates, and
 * never a video call.
 */
const rowOf = (input: BookingPageInput, extras: boolean): Row => {
  const link = input.locationKind === 'link';
  const form = cleanForm(input.form);
  const kind: LocationKind = !extras && input.locationKind === 'video' ? 'phone' : input.locationKind;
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
    // The old column keeps the first questions as plain words, for a database (or a server) that does not know the form yet.
    questions: form.questions.map((q) => q.label).slice(0, OLD_QUESTIONS_AT_MOST),
    ...(extras
      ? {
          form,
          days_off: cleanDaysOff(input.daysOff),
          extra_days: cleanExtraDays(input.extraDays),
          slot_step: (SLOT_STEPS as readonly number[]).includes(Number(input.stepMinutes)) ? input.stepMinutes : null,
          daily_max: cleanDailyMax(input.dailyMax),
        }
      : {}),
    location_kind: kind,
    // A video call has a link of its own for every booking: the page keeps none.
    location_detail: link ? (isMeetingLink(input.locationDetail.trim()) ? input.locationDetail.trim() : '') : kind === 'video' ? '' : input.locationDetail.trim(),
    confirm_email: input.confirmEmail,
    notify_email: input.notifyEmail,
    updated_at: new Date().toISOString(),
  };
};

/** Saves the person's page: the first time it is made, after that it is changed. A link name somebody else has is refused in plain words. */
export async function saveBookingPage(
  scope: { organizationId: string; workspaceId: string; userId: string },
  pageId: string | null,
  input: BookingPageInput,
  /** False while the database does not have what migration 281 added. */
  extras = true,
): Promise<BookingPage> {
  const row = rowOf(input, extras);
  const query = pageId
    ? supabase.from('crm_booking_pages').update(row).eq('id', pageId).select('*').single()
    : supabase.from('crm_booking_pages').insert({ ...row, organization_id: scope.organizationId, workspace_id: scope.workspaceId, user_id: scope.userId }).select('*').single();
  const { data, error } = await query;
  if (error) {
    if (error.code === '23505' && /slug/.test(error.message ?? '')) throw new Error(SLUG_TAKEN_MESSAGE);
    if (notSetUp(error)) throw new Error(BOOKING_NOT_SET_UP_MESSAGE);
    if (noColumn(error)) throw new Error(BOOKING_NEWER_MESSAGE);
    throw error;
  }
  return pageFrom(data as Row);
}

/**
 * What the set-up page may offer on this server: `video` is true when a video
 * call in TaskCalendar can be given a join link. Never throws: when it cannot
 * be asked, the choice is simply not offered.
 */
export async function bookingOptions(): Promise<HostOptions> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return { video: false };
    const response = await fetch('/api/lead-form?booking=host-options', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    if (!response.ok) return { video: false };
    const reply = (await response.json()) as Partial<HostOptions> | null;
    return { video: reply?.video === true };
  } catch {
    return { video: false };
  }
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

/**
 * The meetings booked in these workspaces that start between two moments, the
 * soonest first: what the Calendar page shows for a month (one workspace, or
 * every one the person can open under "All workspaces"). The database shows a
 * person their own, and the owner and admins everybody's. Never throws: the
 * calendar's tasks do not depend on it.
 */
export async function listCalendarBookings(workspaceIds: string[], from: Date, to: Date): Promise<Booking[]> {
  if (workspaceIds.length === 0) return [];
  try {
    const { data, error } = await supabase.from('crm_bookings').select('*')
      .in('workspace_id', workspaceIds).eq('status', 'booked').gte('starts_at', from.toISOString()).lt('starts_at', to.toISOString())
      .order('starts_at', { ascending: true }).limit(500);
    return error ? [] : ((data ?? []) as Row[]).map(bookingFrom);
  } catch {
    return [];
  }
}

/** One booking the person may see, or null (also when it was cancelled, or is somebody else's). Never throws. */
export async function getBooking(id: string): Promise<(Booking & { workspaceId: string }) | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  try {
    const { data, error } = await supabase.from('crm_bookings').select('*').eq('id', id).eq('status', 'booked').maybeSingle();
    if (error || !data) return null;
    return { ...bookingFrom(data as Row), workspaceId: String((data as Row).workspace_id ?? '') };
  } catch {
    return null;
  }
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
