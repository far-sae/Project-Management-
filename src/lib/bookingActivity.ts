// The words of the Booking page's two lists: what happened (the Activity tab)
// and which booked meetings are shown (to come, past, cancelled). Pure: rows
// in, words and lists out. No screen, no database, and no clock of its own.
import type { Booking, BookingActivity } from '@/services/supabase/crmHub/booking';
import { clockWords, dayWords, isTimeZone } from '../../api/_booking/shared/slots';

// ── Booked meetings ─────────────────────────────────────────────────────────

/** Which meetings the list shows. */
export type MeetingsView = 'upcoming' | 'past' | 'cancelled';
export const MEETINGS_VIEWS: Array<{ id: MeetingsView; label: string }> = [
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'past', label: 'Past' },
  { id: 'cancelled', label: 'Cancelled' },
];

/** The moment a meeting is listed and filtered by: its start, or for a cancelled one when it was called off. */
export const meetingMoment = (b: Booking, view: MeetingsView): Date => (view === 'cancelled' ? b.cancelledAt ?? b.startsAt : b.startsAt);

/**
 * The meetings of one view, in the order they are read: those to come the
 * soonest first; the past ones and the cancelled ones the latest first. A
 * meeting is "to come" until it has ended.
 */
export function meetingsOf(rows: Booking[], view: MeetingsView, now: Date): Booking[] {
  const at = now.getTime();
  if (view === 'cancelled') {
    return rows.filter((b) => b.status === 'cancelled').sort((a, b) => meetingMoment(b, view).getTime() - meetingMoment(a, view).getTime());
  }
  const on = rows.filter((b) => b.status === 'booked');
  return view === 'upcoming'
    ? on.filter((b) => b.endsAt.getTime() >= at).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    : on.filter((b) => b.endsAt.getTime() < at).sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());
}

/** The figures above the list. "Today" and "next 7 days" are of the person's own day, like the dates of the list. */
export function meetingFigures(rows: Booking[], now: Date): { upcoming: number; today: number; week: number; past: number; cancelled: number } {
  const upcoming = meetingsOf(rows, 'upcoming', now);
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const within = (days: number) => upcoming.filter((b) => b.startsAt.getTime() < new Date(now.getFullYear(), now.getMonth(), now.getDate() + days).getTime() && b.startsAt.getTime() >= midnight).length;
  return { upcoming: upcoming.length, today: within(1), week: within(7), past: meetingsOf(rows, 'past', now).length, cancelled: meetingsOf(rows, 'cancelled', now).length };
}

// ── What happened ───────────────────────────────────────────────────────────

/** "Wed 16 Dec 2026, 10:00": a day and a time in one zone, short enough for a line. */
export function momentWords(when: Date | string | null | undefined, timeZone: string): string {
  const ms = when instanceof Date ? when.getTime() : typeof when === 'string' ? Date.parse(when) : Number.NaN;
  if (!Number.isFinite(ms)) return '';
  const zone = isTimeZone(timeZone) ? timeZone : 'UTC';
  return `${dayWords(ms, zone)}, ${clockWords(ms, zone)}`;
}

/** The settings of a page by the name people read on the set-up page; the columns the database names. */
const SETTING_WORDS: Record<string, string> = {
  title: 'the title', intro: 'the short text', duration_minutes: 'the length', time_zone: 'the time zone', hours: 'the hours',
  buffer_minutes: 'the time between meetings', notice_minutes: 'the earliest notice', max_days: 'how far ahead', questions: 'what people fill in',
  form: 'what people fill in', days_off: 'the dates', extra_days: 'the dates', slot_step: 'the start times', daily_max: 'the most bookings in a day',
  location_kind: 'where it happens', location_detail: 'where it happens', confirm_email: 'the confirmation email', notify_email: 'the email to you',
  send_reminders: 'the reminders',
};

/** "the title, the hours and the reminders": what was changed, each thing once, in the order of the set-up page. */
export function settingsWords(changed: unknown): string {
  const keys = Array.isArray(changed) ? changed.filter((k): k is string => typeof k === 'string') : [];
  const order = Object.keys(SETTING_WORDS);
  const words = [...new Set(keys.filter((k) => k in SETTING_WORDS).sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((k) => SETTING_WORDS[k]))];
  if (words.length === 0) return '';
  return words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

export interface ActivityWho {
  /** The signed-in person. */
  me: string | null;
  /** A member of the team by their id; '' when they are not known (they left). */
  nameOf: (userId: string) => string;
  /** The zone the times are said in: the person's own page's. */
  timeZone: string;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

/** What a line of the log says, in one plain sentence. Names of strangers come out as they are: the screen shows them as text. */
export function activityWords(e: BookingActivity, who: ActivityWho): string {
  const host = e.userId === who.me ? 'you' : who.nameOf(e.userId) || 'a colleague';
  const member = e.actorKind === 'member' && e.actorId ? (e.actorId === who.me ? 'You' : who.nameOf(e.actorId) || 'Somebody of the team') : '';
  const actor = member || 'The app';
  const booker = e.booking?.name.trim() || 'Somebody';
  const title = e.booking?.title.trim() ? `“${e.booking.title.trim()}”` : 'a meeting';
  const whose = e.userId === who.me ? 'your' : who.nameOf(e.userId) ? `${who.nameOf(e.userId)}’s` : 'a colleague’s';
  // Whose page it is, when it is not the page of the one who did it.
  const page = e.actorKind === 'member' && e.actorId === e.userId ? (e.userId === who.me ? 'your booking page' : 'their booking page') : `${whose} booking page`;
  const at = (v: unknown, fallback?: Date | null): string => momentWords(text(v) || fallback || null, who.timeZone);

  switch (e.kind) {
    case 'page_created': {
      const slug = text(e.detail.slug);
      return `${actor} created ${page}${slug ? ` (link name: ${slug})` : ''}.`;
    }
    case 'page_on':
      return `${actor} switched ${page} on.`;
    case 'page_off':
      return `${actor} switched ${page} off.`;
    case 'link_changed': {
      const [from, to] = [text(e.detail.from), text(e.detail.to)];
      return from && to ? `${actor} changed the link name of ${page} from ${from} to ${to}.` : `${actor} changed the link name of ${page}.`;
    }
    case 'settings_changed': {
      const what = settingsWords(e.detail.changed);
      return what ? `${actor} changed ${what} of ${page}.` : `${actor} changed the settings of ${page}.`;
    }
    case 'booked': {
      const when = at(e.detail.startsAt, e.booking?.startsAt);
      return `${booker} booked ${title}${host === 'you' ? '' : ` with ${host}`}${when ? ` for ${when}` : ''}.`;
    }
    case 'moved': {
      const [from, to] = [at(e.detail.from), at(e.detail.to, e.booking?.startsAt)];
      return from && to ? `${booker} moved ${title} from ${from} to ${to}.` : `${booker} moved ${title} to another time.`;
    }
    case 'cancelled': {
      const when = at(e.detail.startsAt, e.booking?.startsAt);
      const tail = when ? `, ${when}` : '';
      if (e.actorKind === 'booker') return `${booker} cancelled ${title}${tail}.`;
      if (member) return `${member} cancelled ${title} with ${booker}${tail}.`;
      return `${title.charAt(0).toUpperCase()}${title.slice(1)} with ${booker}${tail} was cancelled in the app.`;
    }
    case 'reminder_sent': {
      const to = Array.isArray(e.detail.to) ? e.detail.to : [];
      const readers = [
        ...(to.includes('booker') ? [`${booker} by email`] : []),
        ...(to.includes('host') || to.includes('host_email')
          ? [`${host}${to.includes('host') ? ' in the app' : ''}${to.includes('host') && to.includes('host_email') ? ' and' : ''}${to.includes('host_email') ? ' by email' : ''}`]
          : []),
      ];
      return `Reminder ${beforeWords(e.detail.when)} ${title} sent${readers.length ? ` to ${readers.join(', and to ')}` : ''}.`;
    }
    case 'link_emailed': {
      // Sent from the Share box: how many emails went, and how many of them wait for the sending hours. Nobody is named.
      const count = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : 0);
      const [sent, queued] = [count(e.detail.sent), count(e.detail.queued)];
      const all = sent + queued;
      const own = e.userId === who.me ? 'your' : 'their';
      if (all === 0) return `${actor} emailed ${own} booking link.`;
      const waits = queued === 0 ? '' : all === 1 ? ' The email waits for the sending hours.' : ` ${queued} of the emails wait for the sending hours.`;
      return `${actor} emailed ${own} booking link to ${all} ${all === 1 ? 'person' : 'people'}.${waits}`;
    }
    case 'reminder_failed': {
      const to = Array.isArray(e.detail.to) ? e.detail.to : [];
      const reader = to.includes('booker') ? booker : host;
      return `The reminder ${beforeWords(e.detail.when)} ${title} could not be sent to ${reader}.${to.includes('booker') ? ' Please tell them yourself.' : ''}`;
    }
    default:
      return '';
  }
}

const beforeWords = (when: unknown): string => (when === 'day' ? 'a day before' : when === 'hour' ? 'an hour before' : 'before');

/** One word for the kind of line, for its small mark. */
export const ACTIVITY_TONE: Record<BookingActivity['kind'], 'page' | 'booked' | 'moved' | 'cancelled' | 'reminder' | 'problem' | 'emailed'> = {
  page_created: 'page', page_on: 'page', page_off: 'page', link_changed: 'page', settings_changed: 'page', link_emailed: 'emailed',
  booked: 'booked', moved: 'moved', cancelled: 'cancelled', reminder_sent: 'reminder', reminder_failed: 'problem',
};
