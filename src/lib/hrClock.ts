import { format } from 'date-fns';

/**
 * The words and checks of the HR clock.
 *
 * The database (supabase/migrations/249_hr_clock_safe.sql) makes the same
 * checks with the same sentences, so the person reads the same thing whether
 * the page or the server stops a fix.
 */

/** The longest shift a fix may make. */
export const MAX_SHIFT_HOURS = 24;

export const REASON_NEEDED = 'Please say why you are changing the time.';
export const START_NEEDED = 'Enter the time the shift started.';
export const END_NEEDED = 'Enter the time the shift ended.';
export const START_IN_FUTURE = 'A shift cannot start in the future.';
export const END_IN_FUTURE = 'A shift cannot end in the future.';
export const END_BEFORE_START = 'A shift must end after it starts.';
export const SHIFT_TOO_LONG = `A shift can be ${MAX_SHIFT_HOURS} hours at most.`;

/** "2h 14m", or "14m" under an hour. Never below nothing (the device clock may be behind). */
export function shortDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/**
 * How long somebody has been on the clock, for the clock itself: "just now"
 * in the first minute (a bare "0m" reads like nothing happened), then "14m",
 * "2h 14m".
 */
export function timeOnClock(clockedInAt: Date, now: Date = new Date()): string {
  const seconds = (now.getTime() - clockedInAt.getTime()) / 1000;
  return seconds < 60 ? 'just now' : shortDuration(seconds);
}

/** What the clock in the menu says: "On the clock · 2h 14m", or "Clock in". */
export function clockStatusLabel(
  openEntry: { clockedInAt: Date } | null | undefined,
  now: Date = new Date(),
): string {
  if (!openEntry) return 'Clock in';
  return `On the clock · ${timeOnClock(openEntry.clockedInAt, now)}`;
}

/** Said when Clock in finds a shift that is already open. */
export function alreadyOnClockMessage(clockedInAt: Date): string {
  return `You are already on the clock since ${format(clockedInAt, 'HH:mm')}.`;
}

export interface TimeFixCheck {
  clockedInAt: Date;
  clockedOutAt: Date | null;
  /** The shift was still open before the fix. */
  wasOpen: boolean;
  reason: string;
  now?: Date;
}

/** Why a fix of a shift cannot be saved, or null when it can. */
export function timeFixProblem({ clockedInAt, clockedOutAt, wasOpen, reason, now = new Date() }: TimeFixCheck): string | null {
  if (!(clockedInAt instanceof Date) || Number.isNaN(clockedInAt.getTime())) return START_NEEDED;
  if (!reason.trim()) return REASON_NEEDED;
  if (clockedInAt.getTime() > now.getTime()) return START_IN_FUTURE;
  if (!clockedOutAt) return wasOpen ? null : END_NEEDED;
  if (Number.isNaN(clockedOutAt.getTime())) return END_NEEDED;
  if (clockedOutAt.getTime() > now.getTime()) return END_IN_FUTURE;
  if (clockedOutAt.getTime() <= clockedInAt.getTime()) return END_BEFORE_START;
  if (clockedOutAt.getTime() - clockedInAt.getTime() > MAX_SHIFT_HOURS * 3600 * 1000) return SHIFT_TOO_LONG;
  return null;
}

export interface TimeChangeLike {
  changedByName?: string | null;
  changedAt: Date;
  oldClockedInAt: Date | null;
  newClockedInAt: Date | null;
  oldClockedOutAt: Date | null;
  newClockedOutAt: Date | null;
  reason: string;
}

const same = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

const sameDay = (a: Date | null, b: Date | null) =>
  !a || !b || format(a, 'yyyy-MM-dd') === format(b, 'yyyy-MM-dd');

/** "17:00 → 18:30", with the day when the two times are on different days. */
function move(from: Date | null, to: Date | null, missing: string): string {
  const pattern = sameDay(from, to) ? 'HH:mm' : 'd MMM HH:mm';
  const say = (d: Date | null) => (d ? format(d, pattern) : missing);
  return `${say(from)} → ${say(to)}`;
}

/** One fix of a shift, the way the owner reads it in the fix dialog. */
export function describeTimeChange(change: TimeChangeLike): string {
  const startMoved = !same(change.oldClockedInAt, change.newClockedInAt);
  const endMoved = !same(change.oldClockedOutAt, change.newClockedOutAt);
  const parts: string[] = [];
  if (startMoved) parts.push(`start ${move(change.oldClockedInAt, change.newClockedInAt, 'none')}`);
  if (endMoved) {
    const end = move(change.oldClockedOutAt, change.newClockedOutAt, 'not clocked out');
    parts.push(startMoved ? `end ${end}` : end);
  }
  const who = change.changedByName?.trim() || 'someone';
  const what = parts.length ? parts.join(', ') : 'notes';
  return `Changed by ${who} on ${format(change.changedAt, 'd MMM')}: ${what} (${change.reason})`;
}
