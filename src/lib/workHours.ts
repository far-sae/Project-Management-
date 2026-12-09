/**
 * Hours worked per person per day: the one count Attendance, Time tracking
 * and Payroll all use, so the three always agree.
 *
 * - Days are the company's days (see companyTime.ts).
 * - A shift over midnight is split at midnight: each day gets its own part.
 * - A shift with no clock-out counts up to `now` and its days are `open`.
 */
import { addDaysYmd } from '@/lib/leave';
import { mondayOf, shortDayText, startOfDayInZone, ymdInZone } from '@/lib/companyTime';

/** The parts of a time entry the count needs. */
export interface ShiftLike {
  userId: string;
  clockedInAt: Date;
  clockedOutAt: Date | null;
}

export interface DayHours {
  userId: string;
  /** `yyyy-MM-dd`, a day in the company zone. */
  day: string;
  seconds: number;
  /** A shift with no clock-out is part of this day: the hours are up to now. */
  open: boolean;
}

/** A shift longer than this is not split any further (a guard, not a rule). */
const MAX_DAYS = 3700;

export function hoursPerPersonPerDay(
  entries: ShiftLike[],
  opts: { timeZone: string; now: Date },
): DayHours[] {
  const { timeZone: tz, now } = opts;
  const ms = new Map<string, { userId: string; day: string; ms: number; open: boolean }>();
  for (const e of entries) {
    const start = e.clockedInAt.getTime();
    const open = !e.clockedOutAt;
    const end = (e.clockedOutAt ?? now).getTime();
    if (!(end > start)) continue;
    let day = ymdInZone(e.clockedInAt, tz);
    let cursor = start;
    for (let i = 0; cursor < end && i < MAX_DAYS; i++) {
      const nextDay = addDaysYmd(day, 1);
      const pieceEnd = Math.min(end, startOfDayInZone(nextDay, tz).getTime());
      const key = `${e.userId}|${day}`;
      const cur = ms.get(key) ?? { userId: e.userId, day, ms: 0, open: false };
      cur.ms += pieceEnd - cursor;
      cur.open = cur.open || open;
      ms.set(key, cur);
      cursor = pieceEnd;
      day = nextDay;
    }
  }
  return Array.from(ms.values())
    .map((r) => ({ userId: r.userId, day: r.day, seconds: Math.round(r.ms / 1000), open: r.open }))
    .sort((a, b) => (a.userId === b.userId ? a.day.localeCompare(b.day) : a.userId.localeCompare(b.userId)));
}

/** The weekly hours before overtime when nothing is set. */
export const DEFAULT_WEEKLY_LIMIT_HOURS = 40;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Regular and overtime hours for the days `from`–`to` (both counted).
 *
 * Overtime is worked out per week (Monday to Sunday in the company zone):
 * hours above the weekly limit in that week. The whole week counts towards
 * the limit, also days just before the period, but only the days inside the
 * period are paid here; so a period that starts mid-week neither loses nor
 * doubles overtime.
 */
export function splitOvertime(
  days: Array<{ day: string; seconds: number }>,
  opts: { weeklyLimitHours: number; from: string; to: string },
): { regularHours: number; overtimeHours: number } {
  const limitHours = opts.weeklyLimitHours > 0 ? opts.weeklyLimitHours : DEFAULT_WEEKLY_LIMIT_HOURS;
  const limit = limitHours * 3600;
  const weeks = new Map<string, Array<{ day: string; seconds: number }>>();
  for (const d of days) {
    const week = mondayOf(d.day);
    const list = weeks.get(week) ?? [];
    list.push(d);
    weeks.set(week, list);
  }
  let regular = 0;
  let overtime = 0;
  for (const list of weeks.values()) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    let worked = 0;
    for (const d of list) {
      const reg = Math.max(0, Math.min(d.seconds, limit - worked));
      worked += d.seconds;
      if (d.day < opts.from || d.day > opts.to) continue;
      regular += reg;
      overtime += d.seconds - reg;
    }
  }
  return { regularHours: round2(regular / 3600), overtimeHours: round2(overtime / 3600) };
}

/**
 * The warning for a shift that is not paid yet, before a payroll run: nobody
 * clocked out of it, or the person gave its end themselves ("forgot to clock
 * out") and that waits for approval or was declined.
 */
export function openShiftText(name: string, clockedInAt: Date, tz: string, waiting?: 'pending' | 'declined'): string {
  const day = shortDayText(clockedInAt, tz);
  if (waiting === 'pending') return `${name} has a clock-out waiting for approval (${day}). Approve it first or it will not be paid.`;
  if (waiting === 'declined') return `${name} has a declined clock-out (${day}). Approve it first or it will not be paid.`;
  return `${name} has a shift with no clock-out (${day}). Fix it first or it will not be paid.`;
}
