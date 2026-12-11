/**
 * Reminders before a booked meeting: when each one goes, and what is still to
 * send. Pure: moments in, an answer out. Nothing here reads a clock, a time
 * zone or a database: a reminder follows the meeting's own moment, so it is
 * right wherever the people are and on the days the clocks change.
 *
 * Two reminders: one a day before and one an hour before. Each goes to the
 * person who booked (an email), to the person the meeting is with (a notice
 * in the app) and, when they asked for emails, to that person by email too.
 */

export type ReminderKind = "day" | "hour";
/** booker: an email to the person who booked. host: a notice in the app. host_email: an email to the person the meeting is with. */
export type ReminderTo = "booker" | "host" | "host_email";

export const REMINDER_KINDS: readonly ReminderKind[] = ["day", "hour"];
export const REMINDER_TOS: readonly ReminderTo[] = ["booker", "host", "host_email"];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * before: how long before the meeting the reminder goes.
 * late:   how long after that moment it may still go (the timer runs every
 *         five minutes, and can be late): after that it would say the wrong
 *         thing, so it is not sent at all.
 * gap:    the least time between the booking (or the move to this time) and
 *         the reminder. Closer than that the reminder would come straight
 *         after the confirmation, so it is skipped: a meeting booked less
 *         than about a day ahead gets only the one an hour before, and one
 *         booked less than about an hour ahead gets none.
 */
export const REMINDER_RULES: Record<ReminderKind, { before: number; late: number; gap: number }> = {
  day: { before: 24 * HOUR, late: 6 * HOUR, gap: HOUR },
  hour: { before: HOUR, late: 45 * MINUTE, gap: 15 * MINUTE },
};

/** The furthest ahead a meeting can be and still have a reminder due now. */
export const REMINDER_LOOK_AHEAD_MS = REMINDER_RULES.day.before;

/**
 * Whether one reminder of a meeting is due at this moment. `setAt` is when
 * the meeting got its present time: when it was booked, or last moved.
 */
export function reminderDue(kind: ReminderKind, startsAt: number, setAt: number, now: number): boolean {
  const rule = REMINDER_RULES[kind];
  const sendAt = startsAt - rule.before;
  if (!Number.isFinite(sendAt) || !Number.isFinite(setAt)) return false;
  return now >= sendAt && now < sendAt + rule.late && setAt <= sendAt - rule.gap;
}

/** The reminders of one meeting that are due at this moment (never both at once). */
export const remindersDue = (startsAt: number, setAt: number, now: number): ReminderKind[] =>
  REMINDER_KINDS.filter((kind) => reminderDue(kind, startsAt, setAt, now));

/** A reminder that could not be sent is tried this often in all. */
export const MAX_REMINDER_ATTEMPTS = 3;
/** A run that took a reminder and never said how it went is taken as dead after this long. */
export const STALE_CLAIM_MS = 10 * MINUTE;

/** One reminder as it is written down: which meeting and time, which reminder, to whom, and how it went. */
export type ReminderRow = {
  id: string;
  bookingId: string;
  kind: ReminderKind;
  to: ReminderTo;
  /** The time of the meeting it was for. A meeting that moves gets reminders of its own for the new time. */
  startsAt: string;
  status: "claimed" | "sent" | "failed" | "skipped";
  attempts: number;
  claimedAt: string;
};

/** One thing to send. `again` is the row of an earlier try that failed, or of a run that died; null for a first try. */
export type ReminderJob = { to: ReminderTo; again: ReminderRow | null };

/**
 * What is still to send for one reminder of one meeting, from what was
 * written down before. Sent or left out: done. Failed: again, up to
 * MAX_REMINDER_ATTEMPTS. Taken by a run that is still fresh: left alone.
 */
export function reminderJobs(kind: ReminderKind, bookingId: string, startsAt: string, rows: ReminderRow[], now: number): ReminderJob[] {
  const start = Date.parse(startsAt);
  const out: ReminderJob[] = [];
  for (const to of REMINDER_TOS) {
    const row = rows.find((r) => r.bookingId === bookingId && r.kind === kind && r.to === to && Date.parse(r.startsAt) === start) ?? null;
    if (!row) {
      out.push({ to, again: null });
      continue;
    }
    if (row.status === "sent" || row.status === "skipped" || row.attempts >= MAX_REMINDER_ATTEMPTS) continue;
    const stale = row.status === "claimed" && now - Date.parse(row.claimedAt) > STALE_CLAIM_MS;
    if (row.status === "failed" || stale) out.push({ to, again: row });
  }
  return out;
}

/** "is in about a day", "starts in about an hour": how soon the meeting is, for the words of a reminder. */
export function soonWords(msLeft: number): string {
  if (msLeft >= 20 * HOUR) return "is in about a day";
  if (msLeft >= 90 * MINUTE) return `is in about ${Math.round(msLeft / HOUR)} hours`;
  if (msLeft >= 50 * MINUTE) return "starts in about an hour";
  if (msLeft >= 10 * MINUTE) return `starts in about ${Math.round(msLeft / (5 * MINUTE)) * 5} minutes`;
  return "starts soon";
}
