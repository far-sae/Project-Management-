/**
 * Forgot to clock out: when the app asks, and what the person has to say.
 *
 * Nothing ends a shift for anybody (see attendance.ts). A shift that was left
 * open stays open until the person says when they stopped and why. That goes
 * to the owner and HR, who approve it (or not). The database makes the same
 * checks with the same sentences: supabase/migrations/265_clock_out_requests.sql.
 */
import { ymdInZone } from '@/lib/companyTime';
import { END_BEFORE_START, END_IN_FUTURE, MAX_SHIFT_HOURS, SHIFT_TOO_LONG } from '@/lib/hrClock';
import type { StatusTone } from '@/components/common/StatusPill';

/** A shift open longer than this was left open, whatever the day. */
export const FORGOT_AFTER_HOURS = 16;
/**
 * A shift that started on an earlier day was left open once it is this long.
 * Shorter than that it is a night shift (22:00 to 06:00), which is not asked about.
 * The database refuses a request for a shift open 12 hours or less.
 */
export const FORGOT_NEXT_DAY_HOURS = 12;

export const REASON_MIN = 10;
export const REASON_MAX = 500;

export const STOP_NEEDED = 'Enter the time you stopped working.';
export const WHY_NEEDED = 'Please say why you did not clock out.';
export const WHY_TOO_LONG = `Please keep the reason under ${REASON_MAX} letters.`;

const HOUR = 3600 * 1000;

/** True when the open shift was left open: the person has to say when they stopped, and why. */
export function forgotClockOut(
  openEntry: { clockedInAt: Date } | null | undefined,
  now: Date,
  timeZone: string,
): boolean {
  if (!openEntry) return false;
  const open = now.getTime() - openEntry.clockedInAt.getTime();
  if (open > FORGOT_AFTER_HOURS * HOUR) return true;
  const earlierDay = ymdInZone(openEntry.clockedInAt, timeZone) < ymdInZone(now, timeZone);
  return earlierDay && open > FORGOT_NEXT_DAY_HOURS * HOUR;
}

export interface ClockOutRequestCheck {
  clockedInAt: Date;
  /** The time the person says they stopped. */
  stoppedAt: Date | null;
  reason: string;
  now?: Date;
}

/** Why the request cannot be sent, or null when it can. */
export function clockOutRequestProblem({ clockedInAt, stoppedAt, reason, now = new Date() }: ClockOutRequestCheck): string | null {
  if (!stoppedAt || Number.isNaN(stoppedAt.getTime())) return STOP_NEEDED;
  if (stoppedAt.getTime() <= clockedInAt.getTime()) return END_BEFORE_START;
  if (stoppedAt.getTime() > now.getTime()) return END_IN_FUTURE;
  if (stoppedAt.getTime() - clockedInAt.getTime() > MAX_SHIFT_HOURS * HOUR) return SHIFT_TOO_LONG;
  const why = reason.trim();
  if (why.length < REASON_MIN) return WHY_NEEDED;
  if (why.length > REASON_MAX) return WHY_TOO_LONG;
  return null;
}

export type ClockOutRequestStatus = 'pending' | 'approved' | 'declined';
/** The two states that keep a shift's hours out of pay. */
export type HeldStatus = Exclude<ClockOutRequestStatus, 'approved'>;

/** The small mark on a shift, and on the request itself. */
export const REQUEST_MARK: Record<ClockOutRequestStatus, { label: string; tone: StatusTone; hint: string }> = {
  pending: { label: 'Waiting for approval', tone: 'warning', hint: 'The owner or HR has not approved this clock-out yet. The hours are not paid until they do.' },
  approved: { label: 'Approved', tone: 'success', hint: 'The owner or HR approved this clock-out.' },
  declined: { label: 'Declined', tone: 'danger', hint: 'The owner or HR declined this clock-out. The hours are not paid until it is put right.' },
};

/** True while a request keeps the shift's hours out of pay. */
export const holdsPay = (status: ClockOutRequestStatus | null | undefined): status is HeldStatus =>
  status === 'pending' || status === 'declined';
