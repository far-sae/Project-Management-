import { DAILY_MAX_MOST, DAYS_OFF_AT_MOST, EXTRA_DAYS_AT_MOST, RANGES_PER_DAY, SLOT_STEPS, type DayRange, type DaysOff, type ExtraDay, type WeekHours } from "./types.js";

/**
 * The free times of a booking page. Pure: no clock, no database.
 *
 * A page has weekly hours in its owner's time zone ("Monday 09:00 to 17:00").
 * On top of them it can have dates that are off (a holiday, or a run of
 * days), and single dates with hours of their own. Those hours are used on
 * that date in place of the weekly hours, and they win over a date that is
 * off: the single date is the more exact wish.
 * A free time is a start inside those hours, on a step of the clock, that
 *   - leaves the whole meeting inside the hours,
 *   - is at least the notice away from now,
 *   - is on one of the days that may be booked (today is day one),
 *   - is on a day that has not had its most bookings yet, when a most is set,
 *   - and keeps the "time between meetings" clear of everything busy.
 *
 * Days are counted in the owner's zone. Clock times are turned into moments
 * with the zone's own rules, so nine o'clock stays nine o'clock after the
 * clocks change, an hour the clocks jump over is never offered, and an hour
 * they show twice is offered once.
 */

export type Busy = {
  start: number;
  end: number;
  /** True for a meeting booked on a booking page: it counts towards the most bookings in a day. */
  booking?: boolean;
};

export type SlotRules = {
  timeZone: string;
  hours: WeekHours;
  durationMinutes: number;
  /** Kept free before and after everything busy. */
  bufferMinutes: number;
  /** The earliest a meeting may start, counted from now. */
  noticeMinutes: number;
  /** How many days may be booked, today included. */
  maxDays: number;
  /** Start times every 15, 30 or 60 minutes. Left out: the meeting's own length, up to half an hour. */
  stepMinutes?: number | null;
  /** The most bookings on one day. Left out: as many as fit. */
  dailyMax?: number | null;
  /** Dates when nothing can be booked. */
  daysOff?: DaysOff[];
  /** Single dates with hours of their own. */
  extraDays?: ExtraDay[];
};

const MINUTE = 60_000;

/** Monday to Friday, nine to five: what a new page starts with. */
export const WORKDAY_HOURS: WeekHours = [[], [{ from: "09:00", to: "17:00" }], [{ from: "09:00", to: "17:00" }], [{ from: "09:00", to: "17:00" }], [{ from: "09:00", to: "17:00" }], [{ from: "09:00", to: "17:00" }], []];

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const formats = new Map<string, Intl.DateTimeFormat>();
function partsFormat(timeZone: string): Intl.DateTimeFormat {
  let format = formats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formats.set(timeZone, format);
  }
  return format;
}

type Wall = { year: number; month: number; day: number; hour: number; minute: number };

/** What the clocks of a zone show at a moment. */
export function wallAt(ms: number, timeZone: string): Wall {
  const out: Record<string, number> = {};
  for (const part of partsFormat(timeZone).formatToParts(new Date(ms))) if (part.type !== "literal") out[part.type] = Number(part.value);
  return { year: out.year, month: out.month, day: out.day, hour: out.hour % 24, minute: out.minute };
}

/** How far the zone's clocks are ahead of UTC at a moment, in minutes. */
function offsetAt(ms: number, timeZone: string): number {
  const w = wallAt(ms, timeZone);
  const whole = Math.floor(ms / MINUTE) * MINUTE;
  return Math.round((Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - whole) / MINUTE);
}

/**
 * The moment the clocks of a zone show this date and time. Null for a time
 * they never show (the hour skipped when the clocks go forward).
 */
export function wallToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): number | null {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = offsetAt(guess, timeZone);
  let ms = guess - first * MINUTE;
  const second = offsetAt(ms, timeZone);
  if (second !== first) ms = guess - second * MINUTE;
  const w = wallAt(ms, timeZone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) === guess ? ms : null;
}

const two = (n: number): string => String(n).padStart(2, "0");

/** The day a moment falls on in a zone: "2026-12-14". */
export function dayKey(ms: number, timeZone: string): string {
  const w = wallAt(ms, timeZone);
  return `${w.year}-${two(w.month)}-${two(w.day)}`;
}

const CLOCK = /^([01]\d|2[0-4]):([0-5]\d)$/;
/** "09:30" as 570; null for anything that is not a time of day. "24:00" is the end of the day. */
export function minutesOf(clock: unknown): number | null {
  const m = typeof clock === "string" ? CLOCK.exec(clock) : null;
  if (!m) return null;
  const total = Number(m[1]) * 60 + Number(m[2]);
  return total <= 24 * 60 ? total : null;
}
export const clockOf = (minutes: number): string => `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;

/**
 * Weekly hours as they are kept: seven days, each with at most three
 * stretches, in order, none touching the next. Whatever is not a stretch of a
 * day is dropped, so hours from anywhere (a form, the database) are safe to use.
 */
export function cleanHours(raw: unknown): WeekHours {
  const week: WeekHours = [];
  for (let d = 0; d < 7; d++) week.push(cleanDay(Array.isArray(raw) ? raw[d] : null));
  return week;
}

/** The hours of one day as they are kept: at most three stretches, in order, none touching the next. */
export function cleanDay(raw: unknown): DayRange[] {
  const spans: Array<[number, number]> = [];
  for (const item of Array.isArray(raw) ? (raw as unknown[]) : []) {
    if (!item || typeof item !== "object") continue;
    const from = minutesOf((item as DayRange).from);
    const to = minutesOf((item as DayRange).to);
    if (from === null || to === null || from >= to || from >= 24 * 60) continue;
    spans.push([from, to]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const joined: Array<[number, number]> = [];
  for (const span of spans) {
    const last = joined[joined.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else joined.push([span[0], span[1]]);
  }
  return joined.slice(0, RANGES_PER_DAY).map(([from, to]) => ({ from: clockOf(from), to: clockOf(to) }));
}

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** "2026-12-24": a date that exists, written the way a date box writes it. */
export function isDateKey(value: unknown): value is string {
  const m = typeof value === "string" ? DATE_KEY.exec(value) : null;
  if (!m) return false;
  // UTC here is only a counter of days: no clock is involved.
  const date = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return date.getUTCFullYear() === Number(m[1]) && date.getUTCMonth() === Number(m[2]) - 1 && date.getUTCDate() === Number(m[3]);
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The dates off as they are kept: real dates, the earlier end first, in
 * order. One day is a run that starts and ends on it. Whatever is not a date
 * is dropped.
 */
export function cleanDaysOff(raw: unknown): DaysOff[] {
  const out: DaysOff[] = [];
  for (const item of Array.isArray(raw) ? (raw as unknown[]) : []) {
    if (!item || typeof item !== "object") continue;
    const from = (item as DaysOff).from;
    const to = (item as Partial<DaysOff>).to ?? from;
    if (!isDateKey(from) || !isDateKey(to)) continue;
    out.push(from <= to ? { from, to } : { from: to, to: from });
  }
  return out.sort((a, b) => byText(a.from, b.from)).slice(0, DAYS_OFF_AT_MOST);
}

/** The single dates with hours of their own as they are kept: a real date once, with at least one stretch, in order. */
export function cleanExtraDays(raw: unknown): ExtraDay[] {
  const out: ExtraDay[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(raw) ? (raw as unknown[]) : []) {
    if (!item || typeof item !== "object") continue;
    const date = (item as ExtraDay).date;
    if (!isDateKey(date) || seen.has(date)) continue;
    const ranges = cleanDay((item as ExtraDay).ranges);
    if (ranges.length === 0) continue;
    seen.add(date);
    out.push({ date, ranges });
  }
  return out.sort((a, b) => byText(a.date, b.date)).slice(0, EXTRA_DAYS_AT_MOST);
}

/** How far apart the offered starts are when the person chose nothing: the meeting's own length up to half an hour, half an hour after that. */
export const slotStep = (durationMinutes: number): number => (durationMinutes <= 30 ? Math.max(5, durationMinutes) : 30);

/** The step a page uses: the one its owner chose (15, 30 or 60 minutes), else the meeting's own. */
export const stepOf = (rules: Pick<SlotRules, "durationMinutes" | "stepMinutes">): number =>
  (SLOT_STEPS as readonly number[]).includes(Number(rules.stepMinutes)) ? Number(rules.stepMinutes) : slotStep(Math.round(rules.durationMinutes));

/** The most bookings in a day as it is kept: a whole number from 1 up, or null for no limit. */
export function cleanDailyMax(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= DAILY_MAX_MOST ? n : null;
}

/** True when a meeting from `start` to `end` leaves `buffer` clear of everything busy. */
function clear(start: number, end: number, busy: Busy[], buffer: number): boolean {
  for (const b of busy) if (start < b.end + buffer && end + buffer > b.start) return false;
  return true;
}

/** The start of every free time, as moments, the soonest first. */
export function freeSlots(rules: SlotRules, busy: Busy[], now: Date): number[] {
  if (!isTimeZone(rules.timeZone)) return [];
  const duration = Math.round(rules.durationMinutes);
  if (!(duration >= 5 && duration <= 480)) return [];
  const hours = cleanHours(rules.hours);
  const step = stepOf({ durationMinutes: duration, stepMinutes: rules.stepMinutes });
  const off = cleanDaysOff(rules.daysOff);
  const extra = new Map(cleanExtraDays(rules.extraDays).map((day) => [day.date, day.ranges]));
  const dailyMax = cleanDailyMax(rules.dailyMax);
  // How many bookings each day already has, counted on the day they start in the owner's zone.
  const booked = new Map<string, number>();
  if (dailyMax !== null) {
    for (const b of busy) {
      if (!b.booking) continue;
      const key = dayKey(b.start, rules.timeZone);
      booked.set(key, (booked.get(key) ?? 0) + 1);
    }
  }
  const buffer = Math.max(0, rules.bufferMinutes) * MINUTE;
  const earliest = now.getTime() + Math.max(0, rules.noticeMinutes) * MINUTE;
  const days = Math.min(366, Math.max(0, Math.floor(rules.maxDays)));
  const today = wallAt(now.getTime(), rules.timeZone);
  const found = new Set<number>();
  for (let i = 0; i < days; i++) {
    // The calendar day itself, worked out without any clock: UTC here is only a counter of days.
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
    const key = `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
    if (dailyMax !== null && (booked.get(key) ?? 0) >= dailyMax) continue;
    // A date with hours of its own uses them; a date that is off has none; any other day has its weekday's.
    const ranges = extra.get(key) ?? (off.some((run) => run.from <= key && key <= run.to) ? [] : hours[date.getUTCDay()]);
    for (const range of ranges) {
      const from = minutesOf(range.from) ?? 0;
      const to = minutesOf(range.to) ?? 0;
      for (let m = from; m + duration <= to; m += step) {
        const start = wallToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), Math.floor(m / 60), m % 60, rules.timeZone);
        if (start === null || start < earliest) continue;
        if (clear(start, start + duration * MINUTE, busy, buffer)) found.add(start);
      }
    }
  }
  const sorted = [...found].sort((a, b) => a - b);
  // On the day the clocks go back two clock times can land closer than a meeting is long: keep the first.
  const out: number[] = [];
  for (const start of sorted) if (out.length === 0 || start - out[out.length - 1] >= Math.min(step, duration) * MINUTE) out.push(start);
  return out;
}

/** Whether one start is a time the page really offers right now. The server asks this; it never trusts a list from the browser. */
export function slotIsFree(rules: SlotRules, busy: Busy[], now: Date, start: number): boolean {
  if (!Number.isFinite(start)) return false;
  return freeSlots(rules, busy, now).includes(start);
}

/** The free times under the days they fall on for somebody in `timeZone`, in order. */
export function groupByDay(slots: number[], timeZone: string): Map<string, number[]> {
  const zone = isTimeZone(timeZone) ? timeZone : "UTC";
  const days = new Map<string, number[]>();
  for (const start of [...slots].sort((a, b) => a - b)) {
    const key = dayKey(start, zone);
    const list = days.get(key);
    if (list) list.push(start);
    else days.set(key, [start]);
  }
  return days;
}

/** "10:00" for a moment in a zone. */
export function clockWords(ms: number, timeZone: string): string {
  const zone = isTimeZone(timeZone) ? timeZone : "UTC";
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
}

/** "Wednesday 16 December 2026" for a moment in a zone. */
export function dayWords(ms: number, timeZone: string): string {
  const zone = isTimeZone(timeZone) ? timeZone : "UTC";
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).formatToParts(new Date(ms));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("weekday")} ${get("day")} ${get("month")} ${get("year")}`;
}

/** "Wednesday 16 December 2026 · 10:00 – 10:30 (Europe/London)": the day, the start and the end, with the zone named. */
export function rangeWords(start: number, minutes: number, timeZone: string): string {
  const zone = isTimeZone(timeZone) ? timeZone : "UTC";
  return `${dayWords(start, zone)} · ${clockWords(start, zone)} – ${clockWords(start + Math.max(1, minutes) * MINUTE, zone)} (${zone})`;
}
