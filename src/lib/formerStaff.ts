/**
 * Former staff: people who left the company.
 *
 * Somebody who left is never shown as "On the clock". Nothing closes a shift
 * by itself (see attendance.ts), so a person who left with a shift still open
 * keeps that open shift until the owner says when it ended ("Fix time"). Until
 * then the owner alone sees it, as "Left the company — shift still open", and
 * it is not counted anywhere as somebody on the clock.
 *
 * A person counts as former when they are not in the team's member list any
 * more, or when the owner said they left (hr_leavers) and they have not joined
 * again since.
 */
import { instantFromZonedInput, shortDayText, timeInZone } from '@/lib/companyTime';
import { END_NEEDED, timeFixProblem } from '@/lib/hrClock';

/** The reason kept with the fix when the owner closes the shift of somebody who left. */
export const LEFT_REASON = 'Left the company';

/** The muted note on the row of a former member whose shift is still open. */
export const LEFT_OPEN_NOTE = 'Left the company — shift still open';

export interface MemberLike {
  userId: string;
  status?: string;
  joinedAt?: Date | string | null;
  addedAt?: Date | string | null;
}

export interface LeaverLike {
  userId: string;
  recordedAt?: Date | null;
}

const time = (d: Date | string | null | undefined): number | null => {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : t;
};

/**
 * Says whether a person is former staff. While the member list is still empty
 * (not loaded) only the people the owner said left count.
 */
export function formerStaffCheck(
  members: readonly MemberLike[] | null | undefined,
  leavers: readonly LeaverLike[] | null | undefined,
): (userId: string) => boolean {
  const current = new Map<string, MemberLike>();
  for (const m of members ?? []) if (m.status !== 'removed') current.set(m.userId, m);
  const left = new Map<string, LeaverLike>();
  for (const l of leavers ?? []) left.set(l.userId, l);
  const listKnown = current.size > 0;

  return (userId: string) => {
    const member = current.get(userId);
    if (!member) return listKnown || left.has(userId);
    const leaver = left.get(userId);
    if (!leaver) return false;
    // Somebody who left and was invited again works here again.
    const joined = time(member.addedAt) ?? time(member.joinedAt);
    const recorded = time(leaver.recordedAt);
    if (joined !== null && recorded !== null && joined > recorded) return false;
    return true;
  };
}

/**
 * "Wed 14:58" on the company's clock; a start more than six days ago also
 * says the date ("Wed 3 Dec 14:58").
 */
export function sinceText(start: Date, timeZone: string, now: Date = new Date()): string {
  const day = shortDayText(start, timeZone);
  const recent = now.getTime() - start.getTime() < 6 * 24 * 3600 * 1000;
  return `${recent ? day.split(' ')[0] : day} ${timeInZone(start, timeZone)}`;
}

/**
 * The end the owner typed for an open shift (a datetime-local value on the
 * company's clock), checked the way the database checks a fix: not in the
 * future, after the start, 24 hours at most. Empty: no end yet and no problem
 * to say (the button simply waits).
 */
export function readShiftEnd(
  value: string,
  clockedInAt: Date,
  timeZone: string,
  now: Date = new Date(),
): { end: Date | null; problem: string | null } {
  if (!value.trim()) return { end: null, problem: null };
  const end = instantFromZonedInput(value, timeZone);
  if (!end) return { end: null, problem: END_NEEDED };
  const problem = timeFixProblem({ clockedInAt, clockedOutAt: end, wasOpen: false, reason: LEFT_REASON, now });
  return problem ? { end: null, problem } : { end, problem: null };
}
