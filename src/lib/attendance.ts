import type { TimeEntry } from '@/services/supabase/timeEntries';
import { addDaysYmd } from '@/lib/leave';
import { browserTimeZone, mondayOf, startOfDayInZone, ymdInZone } from '@/lib/companyTime';
import { hoursPerPersonPerDay } from '@/lib/workHours';

/**
 * `left_open`: somebody who left the company (formerStaff.ts) with a shift
 * that is still open. Never "On the clock", and never counted as such.
 */
export type AttendanceStatus = 'on_clock' | 'out' | 'auto_out' | 'absent' | 'left_open';

export interface AttendancePerson {
  userId: string;
  name: string;
  photoURL?: string;
}

export interface AttendanceRow extends AttendancePerson {
  status: AttendanceStatus;
  /** First clock-in on the day. */
  firstIn: Date | null;
  /** Last clock-out on the day (null while still on the clock). */
  lastOut: Date | null;
  /** Hours worked on the day (open shifts counted up to now). */
  daySeconds: number;
  /** Hours worked in the Monday–Sunday week containing the day. */
  weekSeconds: number;
  sessions: number;
  /** A shift with no clock-out is part of the day: its hours are up to now. */
  open: boolean;
  /** The person left the company (not in the team any more, or "Has left"). */
  former: boolean;
}

export interface AttendanceOptions {
  /** True for somebody who left the company (formerStaffCheck in formerStaff.ts). */
  isFormer?: (userId: string) => boolean;
}

/**
 * The clock stops only when the person clocks out. Nothing closes a shift for
 * them: not closing the tab or the laptop, and no job in the database (the
 * one that did was taken away in migration 225). A shift that was closed for
 * somebody before that still says so (`autoClosed`).
 */
export const CLOCK_STOPS_BY_ITSELF = false;

/** When the shift ended, or now while it is still running. */
const endOf = (e: TimeEntry, now: Date): number => (e.clockedOutAt ?? now).getTime();

/**
 * True when the shift belongs to the time between `from` and `to`: it started
 * there, or it started before and was still running after `from`. A shift
 * that ended exactly at `from` (midnight) does not belong to the next day.
 */
function touches(e: TimeEntry, from: number, to: number, now: Date): boolean {
  const start = e.clockedInAt.getTime();
  if (start >= to) return false;
  return start >= from || endOf(e, now) > from;
}

const ORDER: Record<AttendanceStatus, number> = { on_clock: 0, auto_out: 1, out: 1, absent: 2, left_open: 3 };

/**
 * One row per teammate for `day`: status, first clock-in, last clock-out,
 * hours that day and hours that week.
 *
 * `day` is a company day (`yyyy-MM-dd`), or a moment whose day in the company
 * zone is meant. `timeZone` is the company zone; left out, the browser's own.
 *
 * A shift may go over midnight (a night shift, or one nobody clocked out of).
 * It is listed on every day it touches, and each day and each week gets only
 * its own part of the hours (the shared count in workHours.ts, which Time
 * tracking and Payroll use too), so nobody on the clock at 02:00 shows as
 * absent.
 *
 * Somebody who left (`options.isFormer`) with a shift still open is
 * `left_open`, never `on_clock`.
 */
export function buildAttendance(
  entries: TimeEntry[],
  people: AttendancePerson[],
  day: Date | string,
  now: Date,
  timeZone: string = browserTimeZone(),
  options: AttendanceOptions = {},
): AttendanceRow[] {
  const tz = timeZone;
  const ymd = typeof day === 'string' ? day : ymdInZone(day, tz);
  const dayStart = startOfDayInZone(ymd, tz).getTime();
  const dayEnd = startOfDayInZone(addDaysYmd(ymd, 1), tz).getTime();
  const weekFirst = mondayOf(ymd);
  const weekLast = addDaysYmd(weekFirst, 6);
  const weekStart = startOfDayInZone(weekFirst, tz).getTime();
  const weekEnd = startOfDayInZone(addDaysYmd(weekFirst, 7), tz).getTime();

  const inWeek = entries.filter((e) => touches(e, weekStart, weekEnd, now));
  // The open shift of somebody who left adds no hours: nobody knows yet when it
  // ended, and no end is ever made up for them.
  const counted = options.isFormer ? inWeek.filter((e) => e.clockedOutAt || !options.isFormer!(e.userId)) : inWeek;
  const hours = hoursPerPersonPerDay(counted, { timeZone: tz, now });

  const byUser = new Map<string, AttendancePerson>();
  for (const p of people) byUser.set(p.userId, p);
  for (const e of inWeek) {
    if (!byUser.has(e.userId)) {
      byUser.set(e.userId, { userId: e.userId, name: e.userName?.trim() || 'Unknown member' });
    }
  }

  const rows: AttendanceRow[] = [];
  for (const person of byUser.values()) {
    const today = inWeek
      .filter((e) => e.userId === person.userId && touches(e, dayStart, dayEnd, now))
      .sort((a, b) => a.clockedInAt.getTime() - b.clockedInAt.getTime());
    const myHours = hours.filter((h) => h.userId === person.userId);
    const todayHours = myHours.find((h) => h.day === ymd);

    const open = today.some((e) => !e.clockedOutAt);
    const former = options.isFormer?.(person.userId) ?? false;
    const lastOut = open
      ? null
      : today.reduce<Date | null>(
          (latest, e) => (e.clockedOutAt && (!latest || e.clockedOutAt > latest) ? e.clockedOutAt : latest),
          null,
        );
    const status: AttendanceStatus =
      today.length === 0
        ? 'absent'
        : open
          ? former
            ? 'left_open'
            : 'on_clock'
          : // Said on the day the shift was closed for them, not on the day it started.
            today.some((e) => e.autoClosed && e.clockedOutAt !== null && e.clockedOutAt !== undefined && e.clockedOutAt.getTime() <= dayEnd)
            ? 'auto_out'
            : 'out';

    rows.push({
      ...person,
      status,
      firstIn: today[0]?.clockedInAt ?? null,
      lastOut,
      daySeconds: todayHours?.seconds ?? 0,
      weekSeconds: myHours
        .filter((h) => h.day >= weekFirst && h.day <= weekLast)
        .reduce((sum, h) => sum + h.seconds, 0),
      sessions: today.length,
      open: todayHours?.open ?? false,
      former,
    });
  }

  return rows.sort((a, b) => {
    const o = ORDER[a.status] - ORDER[b.status];
    if (o !== 0) return o;
    if (a.firstIn && b.firstIn) return a.firstIn.getTime() - b.firstIn.getTime();
    return a.name.localeCompare(b.name);
  });
}

/**
 * The figures above the list. People who left are not part of the team and
 * are not counted (their hours that are known still add up).
 */
export function summarizeAttendance(rows: AttendanceRow[]) {
  const team = rows.filter((r) => !r.former);
  return {
    teamSize: team.length,
    onClock: team.filter((r) => r.status === 'on_clock').length,
    clockedIn: team.filter((r) => r.status !== 'absent').length,
    totalSeconds: rows.reduce((sum, r) => sum + r.daySeconds, 0),
  };
}
