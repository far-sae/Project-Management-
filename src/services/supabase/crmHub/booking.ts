/**
 * A person's booking page and the meetings booked on it (crm_booking_pages
 * and crm_bookings, migrations 277 and 281), as the app reads and changes
 * them, and the log of what happened (crm_booking_events, migration 284).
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
  /** The person's yes to reminders before the meeting (a day and an hour before). On until they switch it off. */
  sendReminders?: boolean;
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
  // The owner asked for reminders: they are on, and the set-up page says exactly what goes to whom.
  sendReminders: true,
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
  /** When it was booked, and for a cancelled one when and by whom (the person who booked, or somebody of the team). */
  createdAt?: Date | null;
  cancelledAt?: Date | null;
  cancelledBy?: 'booker' | 'host' | null;
}

export const BOOKING_NOT_SET_UP_MESSAGE = 'Booking pages are not set up yet. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';
/** The page works as before; what was added later (the form builder, dates, video calls) waits for the SQL of migration 281. */
export const BOOKING_NEWER_MESSAGE = 'Choosing the fields, dates off and video calls need a newer database. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';
/** Reminders before a meeting, and the Activity tab, wait for the SQL of migration 284. Until then no reminder is sent. */
export const BOOKING_REMINDERS_SETUP_MESSAGE = 'Reminders before a meeting need a newer database: none is sent yet. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';
export const BOOKING_ACTIVITY_SETUP_MESSAGE = 'The activity list needs a newer database. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';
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
  sendReminders: r.send_reminders !== false,
});

const dateOrNull = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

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
  createdAt: dateOrNull(r.created_at),
  cancelledAt: dateOrNull(r.cancelled_at),
  cancelledBy: r.cancelled_by === 'booker' || r.cancelled_by === 'host' ? r.cancelled_by : null,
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
 * `reminders` is false while the database does not have what migration 284
 * added: the reminder switch is then not offered (and no reminder is sent).
 */
export async function getMyBookingPage(workspaceId: string, userId: string): Promise<{ page: BookingPage | null; ready: boolean; extras?: boolean; reminders?: boolean }> {
  const { data, error } = await supabase.from('crm_booking_pages').select('*').eq('workspace_id', workspaceId).eq('user_id', userId).maybeSingle();
  if (error) {
    if (notSetUp(error)) return { page: null, ready: false, extras: false, reminders: false };
    throw error;
  }
  if (data) return { page: pageFrom(data as Row), ready: true, extras: 'form' in (data as Row), reminders: 'send_reminders' in (data as Row) };
  // No page yet, so no row to look at: ask for the new columns by name.
  const [probe, later] = await Promise.all([
    supabase.from('crm_booking_pages').select('form').limit(1),
    supabase.from('crm_booking_pages').select('send_reminders').limit(1),
  ]);
  return { page: null, ready: true, extras: !(probe.error && noColumn(probe.error)), reminders: !(later.error && noColumn(later.error)) };
}

/**
 * Whether a person has a booking page that is switched on, in any workspace of
 * the organisation. For the owner on the Team page, before Booking is closed
 * for that person: closing it stops their link. False where booking pages are
 * not there. Null when it could not be read. Never throws: it only decides
 * whether one line is shown.
 */
export async function hasLiveBookingPage(organizationId: string, userId: string): Promise<boolean | null> {
  try {
    const { data, error } = await supabase.from('crm_booking_pages').select('id').eq('organization_id', organizationId).eq('user_id', userId).eq('enabled', true).limit(1);
    if (error) return notSetUp(error) ? false : null;
    return Array.isArray(data) && data.length > 0;
  } catch {
    return null;
  }
}

/**
 * What goes to the database: trimmed, in range, and only questions that say
 * something. With `extras` false (migration 281 not run) only what the first
 * tables know is written: the questions as plain questions, no dates, and
 * never a video call. With `reminders` false (migration 284 not run) the
 * reminder switch is not written.
 */
const rowOf = (input: BookingPageInput, extras: boolean, reminders: boolean): Row => {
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
    ...(reminders ? { send_reminders: input.sendReminders !== false } : {}),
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
  /** False while the database does not have what migration 284 added. */
  reminders = true,
): Promise<BookingPage> {
  const row = rowOf(input, extras, reminders);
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

/** The most meetings the list of booked meetings reads at once: the latest ones by their time. */
export const BOOKINGS_LIST_MAX = 1000;

/**
 * Every meeting booked in a workspace: those to come, those that were, and
 * the cancelled ones, the latest first. The "Booked meetings" tab sorts and
 * filters them. The database shows a person their own, and the owner and
 * admins everybody's.
 */
export async function listBookings(workspaceId: string): Promise<Booking[]> {
  const { data, error } = await supabase.from('crm_bookings').select('*')
    .eq('workspace_id', workspaceId).order('starts_at', { ascending: false }).limit(BOOKINGS_LIST_MAX);
  if (error) {
    if (notSetUp(error)) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map(bookingFrom);
}

// ── What happened (the Activity tab) ────────────────────────────────────────

export const BOOKING_EVENT_KINDS = [
  'page_created', 'page_on', 'page_off', 'link_changed', 'settings_changed', 'booked', 'moved', 'cancelled', 'reminder_sent', 'reminder_failed',
  // The person emailed their link from the Share box (migration 286).
  'link_emailed',
] as const;
export type BookingEventKind = (typeof BOOKING_EVENT_KINDS)[number];

/** One line of the log. It was written by the database or the server, never by a page: who did it can be trusted. */
export interface BookingActivity {
  id: string;
  kind: BookingEventKind;
  at: Date;
  /** Whose page or meeting it is. */
  userId: string;
  /** Who did it: a member of the team (actorId), the person who booked, or the app itself. */
  actorKind: 'member' | 'booker' | 'system';
  actorId: string | null;
  detail: Record<string, unknown>;
  /** The meeting it is about, when the person may still read it. Words of a stranger: shown as text only. */
  booking: { name: string; title: string; startsAt: Date | null } | null;
}

export const ACTIVITY_LIST_MAX = 500;

const activityFrom = (r: Row): BookingActivity | null => {
  const kind = r.kind as BookingEventKind;
  const at = dateOrNull(r.created_at);
  if (!BOOKING_EVENT_KINDS.includes(kind) || !at) return null;
  const booking = r.booking && typeof r.booking === 'object' && !Array.isArray(r.booking) ? (r.booking as Row) : null;
  return {
    id: String(r.id),
    kind,
    at,
    userId: String(r.user_id ?? ''),
    actorKind: r.actor_kind === 'member' || r.actor_kind === 'booker' ? r.actor_kind : 'system',
    actorId: typeof r.actor_id === 'string' && r.actor_id ? r.actor_id : null,
    detail: r.detail && typeof r.detail === 'object' && !Array.isArray(r.detail) ? (r.detail as Record<string, unknown>) : {},
    booking: booking ? { name: String(booking.name ?? ''), title: String(booking.title ?? ''), startsAt: dateOrNull(booking.starts_at) } : null,
  };
};

/**
 * What happened on the booking pages of a workspace, the latest first: a page
 * created, switched on or off, its link name or settings changed, somebody
 * booked, moved or cancelled, a reminder sent. The database shows a person
 * their own lines, and the owner and admins the workspace's. `ready` is false
 * while the log is not in the database yet (migration 284): the tab then says
 * there is nothing yet.
 */
export async function listBookingActivity(workspaceId: string): Promise<{ ready: boolean; events: BookingActivity[] }> {
  const read = (columns: string) =>
    supabase.from('crm_booking_events').select(columns).eq('workspace_id', workspaceId).order('created_at', { ascending: false }).limit(ACTIVITY_LIST_MAX);
  let got = await read('id, kind, created_at, user_id, actor_kind, actor_id, detail, booking:crm_bookings(name, title, starts_at)');
  // The table itself is not there: nothing to read. Anything else (the meetings could not be read with the
  // lines, say) is tried again without them: the lines alone still say what happened.
  if (got.error && (got.error.code === '42P01' || got.error.code === 'PGRST205')) return { ready: false, events: [] };
  if (got.error) got = await read('id, kind, created_at, user_id, actor_kind, actor_id, detail');
  if (got.error) {
    if (notSetUp(got.error)) return { ready: false, events: [] };
    throw got.error;
  }
  const rows = (got.data ?? []) as unknown as Row[];
  return { ready: true, events: rows.flatMap((r) => { const e = activityFrom(r); return e ? [e] : []; }) };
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
