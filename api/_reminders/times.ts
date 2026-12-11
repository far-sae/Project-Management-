/**
 * The time maths of the reminders. Every "today", "8 in the morning" and
 * "Monday" is the person's own: it is read in the time zone they chose
 * (user_profiles.timezone), and in UTC when they chose none or the words are
 * not a zone.
 *
 * Pure: no database, no network, no clock of its own. A moment always comes in
 * from the caller, so a test can name any day (the days the clocks change too).
 */

/** Reminders that wait for the morning go out from this hour of the person's own day (as the task reminders of migration 174 do). */
export const MORNING_HOUR = 8;
/** The morning pass (the summary) is for the morning: a person the run did not reach by this hour is not told that day. */
export const MORNING_UNTIL_HOUR = 12;

export type LocalTime = {
  /** The person's own day, "2026-12-11". */
  date: string;
  /** 0 to 23. */
  hour: number;
  minute: number;
  /** 1 = Monday … 7 = Sunday. */
  weekday: number;
};

const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatterOf(zone: string): Intl.DateTimeFormat | null {
  const known = formatters.get(zone);
  if (known !== undefined) return known;
  let made: Intl.DateTimeFormat | null = null;
  try {
    made = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" });
  } catch {
    made = null;
  }
  formatters.set(zone, made);
  return made;
}

/** The zone when it is one the runtime knows, else "UTC". */
export function safeTimeZone(zone: string | null | undefined): string {
  const name = typeof zone === "string" ? zone.trim() : "";
  if (!name || name.length > 64) return "UTC";
  return formatterOf(name) ? name : "UTC";
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** The day, the hour and the weekday a moment has for somebody in this zone. */
export function localTime(at: Date, zone: string | null | undefined): LocalTime {
  const format = formatterOf(safeTimeZone(zone)) as Intl.DateTimeFormat;
  const part: Record<string, string> = {};
  for (const p of format.formatToParts(at)) part[p.type] = p.value;
  return {
    date: `${part.year}-${part.month}-${part.day}`,
    // "24" is how some runtimes write midnight.
    hour: Number(part.hour) % 24,
    minute: Number(part.minute),
    weekday: WEEKDAYS[part.weekday] ?? 1,
  };
}

export const localDate = (at: Date, zone: string | null | undefined): string => localTime(at, zone).date;

/** True from `from` o'clock and before `until` o'clock of the person's own day (8, 12: from 08:00 to 11:59). */
export function inLocalHours(at: Date, zone: string | null | undefined, from: number, until: number): boolean {
  const { hour } = localTime(at, zone);
  return hour >= from && hour < until;
}

/** True from 8 in the morning of the person's own day. */
export const isMorningOrLater = (at: Date, zone: string | null | undefined): boolean => inLocalHours(at, zone, MORNING_HOUR, 24);

export type ZoneNow = {
  /** The zone exactly as it is stored ("" for none), so the database can be asked for the people who have it. */
  zone: string;
  /** Today's date there. */
  date: string;
  weekday: number;
};

/**
 * Of the zones people have stored, the ones where it is now between `from`
 * and `until` o'clock, each with its own date. A zone that is empty or is not
 * one counts as UTC, and keeps the words it was stored under.
 */
export function zonesInWindow(stored: string[], at: Date, from: number, until: number): ZoneNow[] {
  const out: ZoneNow[] = [];
  for (const zone of [...new Set(stored)]) {
    const t = localTime(at, zone);
    if (t.hour >= from && t.hour < until) out.push({ zone, date: t.date, weekday: t.weekday });
  }
  return out;
}

/** The week a date is in, Monday first, as "2026-W50" (ISO 8601). */
export function isoWeek(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00.000Z`);
  // Thursday of the same week decides the year.
  const weekday = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - weekday);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/**
 * True when a due moment carries a time of day. A follow-up for which only a
 * day was chosen is kept as midnight UTC of that day; everything else was
 * given a time by a person, a booking or an agent.
 */
export function hasTimeOfDay(iso: string): boolean {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && ms % 86_400_000 !== 0;
}

/** The day something is due for this person: the written day when it has no time, else the day that moment is in their own zone. */
export function dueDay(iso: string, zone: string | null | undefined): string {
  const at = new Date(iso);
  return hasTimeOfDay(iso) ? localDate(at, zone) : at.toISOString().slice(0, 10);
}

/** "15:00": the time of a moment on the person's own clock. */
export function clockOf(iso: string, zone: string | null | undefined): string {
  const t = localTime(new Date(iso), zone);
  return `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "12 Nov" for "2026-11-12". */
export function dayLabel(date: string): string {
  const [, month, day] = date.slice(0, 10).split("-").map(Number);
  return `${day} ${MONTHS[(month || 1) - 1] ?? ""}`.trim();
}

/** The date a number of days after (or, with a minus, before) a date: "2026-12-31", 1 → "2027-01-01". */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** How many days lie from one date to another: "2026-12-11" to "2026-12-18" is 7; a date before gives a minus. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00.000Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00.000Z`)) / 86_400_000);
}

/** A moment to the minute, in UTC: "2026-11-21T15:00". The same moment always gives the same words, however it was written. */
export const minuteSlot = (iso: string): string => new Date(iso).toISOString().slice(0, 16);

/** The longest stretch workingHoursBetween looks at: after two weeks the answer no longer matters. */
const WORKING_LOOK_HOURS = 14 * 24;

/**
 * How many hours of Monday to Friday (the person's own days) lie between two
 * moments. 24 is one working day: a lead that came in on Friday at 15:00 has
 * waited one working day on Monday at 15:00.
 */
export function workingHoursBetween(from: Date, to: Date, zone: string | null | undefined): number {
  let hours = 0;
  const end = Math.min(to.getTime(), from.getTime() + WORKING_LOOK_HOURS * 3_600_000);
  for (let t = from.getTime(); t + 3_600_000 <= end; t += 3_600_000) {
    if (localTime(new Date(t), zone).weekday <= 5) hours += 1;
  }
  return hours;
}
