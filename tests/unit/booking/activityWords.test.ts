// @vitest-environment node
// The words of the Booking page's lists: what happened (who created the page,
// who booked, who cancelled), and which booked meetings a view shows.
import { describe, expect, it } from 'vitest';
import { activityWords, meetingFigures, meetingMoment, meetingsOf, momentWords, settingsWords } from '@/lib/bookingActivity';
import type { Booking, BookingActivity } from '@/services/supabase/crmHub/booking';

const SAM = 'u-sam';
const DANA = 'u-dana';
const who = { me: SAM, nameOf: (id: string) => ({ [SAM]: 'Sam Carter', [DANA]: 'Dana' })[id] ?? '', timeZone: 'Europe/London' };

const line = (over: Partial<BookingActivity>): BookingActivity => ({
  id: 'e1', kind: 'booked', at: new Date('2026-12-10T09:00:00Z'), userId: SAM, actorKind: 'system', actorId: null, detail: {},
  booking: { name: 'Elena Rossi', title: 'Intro call', startsAt: new Date('2026-12-16T10:00:00Z') }, ...over,
});

describe('what happened, in words', () => {
  it('says who created the page, and with which link name', () => {
    expect(activityWords(line({ kind: 'page_created', actorKind: 'member', actorId: SAM, booking: null, detail: { slug: 'sam-harbour' } }), who))
      .toBe('You created your booking page (link name: sam-harbour).');
    // The owner reading a colleague's page.
    expect(activityWords(line({ kind: 'page_created', userId: DANA, actorKind: 'member', actorId: DANA, booking: null, detail: { slug: 'dana-harbour' } }), who))
      .toBe('Dana created their booking page (link name: dana-harbour).');
  });

  it('says who switched it on and off, and who changed the link name', () => {
    expect(activityWords(line({ kind: 'page_on', actorKind: 'member', actorId: SAM, booking: null }), who)).toBe('You switched your booking page on.');
    expect(activityWords(line({ kind: 'page_off', userId: DANA, actorKind: 'member', actorId: DANA, booking: null }), who)).toBe('Dana switched their booking page off.');
    expect(activityWords(line({ kind: 'link_changed', actorKind: 'member', actorId: SAM, booking: null, detail: { from: 'sam-harbour', to: 'sam-carter' } }), who))
      .toBe('You changed the link name of your booking page from sam-harbour to sam-carter.');
  });

  it('says who emailed their booking link, and to how many people', () => {
    const emailed = (over: Partial<BookingActivity>) => line({ kind: 'link_emailed', actorKind: 'member', actorId: SAM, booking: null, ...over });
    expect(activityWords(emailed({ detail: { sent: 12, queued: 0 } }), who)).toBe('You emailed your booking link to 12 people.');
    expect(activityWords(emailed({ detail: { sent: 1, queued: 0 } }), who)).toBe('You emailed your booking link to 1 person.');
    // The owner reading a colleague's line.
    expect(activityWords(emailed({ userId: DANA, actorId: DANA, detail: { sent: 3, queued: 0 } }), who)).toBe('Dana emailed their booking link to 3 people.');
    // Some wait for the sending hours: they are counted, and said.
    expect(activityWords(emailed({ detail: { sent: 2, queued: 3 } }), who)).toBe('You emailed your booking link to 5 people. 3 of the emails wait for the sending hours.');
    expect(activityWords(emailed({ detail: { sent: 0, queued: 1 } }), who)).toBe('You emailed your booking link to 1 person. The email waits for the sending hours.');
    // A line that lost its numbers still says what happened.
    expect(activityWords(emailed({ detail: {} }), who)).toBe('You emailed your booking link.');
  });

  it('says which settings changed, by the names on the set-up page, each once', () => {
    expect(settingsWords(['title'])).toBe('the title');
    expect(settingsWords(['send_reminders', 'hours', 'title'])).toBe('the title, the hours and the reminders');
    // The form and its older copy are one thing; so are the two kinds of dates.
    expect(settingsWords(['form', 'questions', 'days_off', 'extra_days'])).toBe('what people fill in and the dates');
    expect(settingsWords(['something_new'])).toBe('');
    expect(activityWords(line({ kind: 'settings_changed', actorKind: 'member', actorId: SAM, booking: null, detail: { changed: ['notice_minutes', 'title'] } }), who))
      .toBe('You changed the title and the earliest notice of your booking page.');
    expect(activityWords(line({ kind: 'settings_changed', actorKind: 'member', actorId: SAM, booking: null, detail: { changed: ['something_new'] } }), who))
      .toBe('You changed the settings of your booking page.');
  });

  it('says who booked, for when, in the person\'s own time zone', () => {
    expect(activityWords(line({ kind: 'booked', actorKind: 'booker', detail: { startsAt: '2026-12-16T10:00:00.000Z' } }), who))
      .toBe('Elena Rossi booked “Intro call” for Wednesday 16 December 2026, 10:00.');
    expect(activityWords(line({ kind: 'booked', actorKind: 'booker', detail: { startsAt: '2026-12-16T10:00:00.000Z' } }), { ...who, timeZone: 'Europe/Rome' }))
      .toBe('Elena Rossi booked “Intro call” for Wednesday 16 December 2026, 11:00.');
    // A colleague's meeting, as the owner reads it.
    expect(activityWords(line({ kind: 'booked', userId: DANA, actorKind: 'booker' }), who)).toBe('Elena Rossi booked “Intro call” with Dana for Wednesday 16 December 2026, 10:00.');
  });

  it('says a move with the old and the new time', () => {
    expect(activityWords(line({ kind: 'moved', actorKind: 'booker', detail: { from: '2026-12-16T10:00:00.000Z', to: '2026-12-18T14:30:00.000Z' } }), who))
      .toBe('Elena Rossi moved “Intro call” from Wednesday 16 December 2026, 10:00 to Friday 18 December 2026, 14:30.');
  });

  it('says who cancelled: the person who booked, or which member of the team', () => {
    const when = { startsAt: '2026-12-16T10:00:00.000Z' };
    expect(activityWords(line({ kind: 'cancelled', actorKind: 'booker', detail: { ...when, by: 'booker' } }), who)).toBe('Elena Rossi cancelled “Intro call”, Wednesday 16 December 2026, 10:00.');
    expect(activityWords(line({ kind: 'cancelled', actorKind: 'member', actorId: DANA, detail: { ...when, by: 'host' } }), who))
      .toBe('Dana cancelled “Intro call” with Elena Rossi, Wednesday 16 December 2026, 10:00.');
    expect(activityWords(line({ kind: 'cancelled', actorKind: 'member', actorId: SAM, detail: { ...when, by: 'host' } }), who))
      .toBe('You cancelled “Intro call” with Elena Rossi, Wednesday 16 December 2026, 10:00.');
    // From before the log kept which member it was.
    expect(activityWords(line({ kind: 'cancelled', actorKind: 'system', detail: { ...when, by: 'host' } }), who))
      .toBe('“Intro call” with Elena Rossi, Wednesday 16 December 2026, 10:00 was cancelled in the app.');
  });

  it('says which reminder went to whom, and when one could not be sent', () => {
    expect(activityWords(line({ kind: 'reminder_sent', detail: { when: 'day', to: ['booker', 'host', 'host_email'] } }), who))
      .toBe('Reminder a day before “Intro call” sent to Elena Rossi by email, and to you in the app and by email.');
    expect(activityWords(line({ kind: 'reminder_sent', detail: { when: 'hour', to: ['host'] } }), who)).toBe('Reminder an hour before “Intro call” sent to you in the app.');
    expect(activityWords(line({ kind: 'reminder_sent', userId: DANA, detail: { when: 'hour', to: ['booker'] } }), who)).toBe('Reminder an hour before “Intro call” sent to Elena Rossi by email.');
    expect(activityWords(line({ kind: 'reminder_failed', detail: { when: 'hour', to: ['booker'] } }), who))
      .toBe('The reminder an hour before “Intro call” could not be sent to Elena Rossi. Please tell them yourself.');
  });

  it('still says something when the meeting or the person is gone', () => {
    expect(activityWords(line({ kind: 'booked', actorKind: 'booker', booking: null }), who)).toBe('Somebody booked a meeting.');
    expect(activityWords(line({ kind: 'cancelled', actorKind: 'member', actorId: 'u-left', booking: null }), who)).toBe('Somebody of the team cancelled a meeting with Somebody.');
    expect(activityWords(line({ kind: 'page_on', userId: 'u-left', actorKind: 'system', booking: null }), who)).toBe('The app switched a colleague’s booking page on.');
  });

  it('says a moment as a day and a time, and nothing for what is not a moment', () => {
    expect(momentWords('2026-12-16T10:00:00Z', 'Europe/London')).toBe('Wednesday 16 December 2026, 10:00');
    expect(momentWords(new Date('2026-12-16T10:00:00Z'), 'Mars/Olympus')).toBe('Wednesday 16 December 2026, 10:00');
    expect(momentWords('soon', 'Europe/London')).toBe('');
    expect(momentWords(null, 'Europe/London')).toBe('');
  });
});

describe('which booked meetings a view shows', () => {
  const NOW = new Date(2026, 11, 14, 12, 0);
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 0);
  const meeting = (id: string, start: Date, over: Partial<Booking> = {}): Booking => ({
    id, contactId: null, userId: SAM, title: 'Intro call', startsAt: start, endsAt: new Date(start.getTime() + 30 * 60_000), name: `Guest ${id}`, email: `${id}@harbourdental.example`,
    phone: null, answers: [], locationKind: 'phone', locationDetail: '', status: 'booked', ...over,
  });
  const rows = [
    meeting('later', at(20, 10)), meeting('today', at(14, 15)), meeting('now', at(14, 11)), meeting('yesterday', at(13, 10)), meeting('long-ago', at(1, 10)),
    meeting('off-new', at(18, 10), { status: 'cancelled', cancelledAt: at(13, 9), cancelledBy: 'booker' }),
    meeting('off-old', at(22, 10), { status: 'cancelled', cancelledAt: at(2, 9), cancelledBy: 'host' }),
  ];

  it('lists the meetings to come the soonest first, and counts one as to come until it has ended', () => {
    // "now" started an hour ago at 11:00 and ended at 11:30: it is past. "today" at 15:00 is to come.
    expect(meetingsOf(rows, 'upcoming', NOW).map((b) => b.id)).toEqual(['today', 'later']);
    expect(meetingsOf([meeting('running', new Date(NOW.getTime() - 10 * 60_000))], 'upcoming', NOW).map((b) => b.id)).toEqual(['running']);
  });

  it('lists the past ones the latest first', () => {
    expect(meetingsOf(rows, 'past', NOW).map((b) => b.id)).toEqual(['now', 'yesterday', 'long-ago']);
  });

  it('lists the cancelled ones by when they were cancelled, the latest first, whenever the meeting would have been', () => {
    expect(meetingsOf(rows, 'cancelled', NOW).map((b) => b.id)).toEqual(['off-new', 'off-old']);
    expect(meetingMoment(rows[5], 'cancelled')).toEqual(at(13, 9));
    expect(meetingMoment(rows[5], 'upcoming')).toEqual(at(18, 10));
  });

  it('counts them for the figures above the list', () => {
    expect(meetingFigures(rows, NOW)).toEqual({ upcoming: 2, today: 1, week: 2, past: 3, cancelled: 2 });
    expect(meetingFigures([], NOW)).toEqual({ upcoming: 0, today: 0, week: 0, past: 0, cancelled: 0 });
  });
});
