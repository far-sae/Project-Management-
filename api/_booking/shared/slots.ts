import { RANGES_PER_DAY, type DayRange, type WeekHours } from "./types.js";

/**
 * The free times of a booking page. Pure: no clock, no database.
 *
 * A page has weekly hours in its owner's time zone ("Monday 09:00 to 17:00").
 * A free time is a start inside those hours, on a step of the clock, that
 *   - leaves the whole meeting inside the hours,
 *   - is at least the notice away from now,
 *   - is on one of the days that may be booked (today is day one),
 *   - and keeps the "time between meetings" clear of everything busy.
 *
 * Days are counted in the owner's zone. Clock times are turned into moments
 * with the zone's own rules, so nine o'clock stays nine o'clock after the
 * clocks change, an hour the clocks jump over is never offered, and an hour
 * they show twice is offered once.
 */

export type Busy = { start: number; end: number };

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
  for (let d = 0; d < 7; d++) {
    const day = Array.isArray(raw) && Array.isArray(raw[d]) ? (raw[d] as unknown[]) : [];
    const spans: Array<[number, number]> = [];
    for (const item of day) {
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
    week.push(joined.slice(0, RANGES_PER_DAY).map(([from, to]) => ({ from: clockOf(from), to: clockOf(to) })));
  }
  return week;
}

/** How far apart the offered starts are: the meeting's own length up to half an hour, half an hour after that. */
export const slotStep = (durationMinutes: number): number => (durationMinutes <= 30 ? Math.max(5, durationMinutes) : 30);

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
  const step = slotStep(duration);
  const buffer = Math.max(0, rules.bufferMinutes) * MINUTE;
  const earliest = now.getTime() + Math.max(0, rules.noticeMinutes) * MINUTE;
  const days = Math.min(366, Math.max(0, Math.floor(rules.maxDays)));
  const today = wallAt(now.getTime(), rules.timeZone);
  const found = new Set<number>();
  for (let i = 0; i < days; i++) {
    // The calendar day itself, worked out without any clock: UTC here is only a counter of days.
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
    for (const range of hours[date.getUTCDay()]) {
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
