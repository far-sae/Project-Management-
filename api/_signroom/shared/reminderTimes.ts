/**
 * When the automatic reminders of a document go. Pure: no Node or browser-only
 * imports, so the server and the screens can both use it.
 *
 * A document with a deadline (an agreement's sign-by date, an invoice's due
 * date) gets at most two reminders: one 2 days before the deadline and one on
 * the deadline day. Each goes in the morning of its day, by the clock of the
 * workspace's time zone, and never later than the evening:
 *
 *   - from 09:00, and not after 20:00 of its own day;
 *   - never within 12 hours of the moment the document was sent. The first
 *     one is then left out; the deadline-day one waits until the 12 hours have
 *     passed, and is left out when that is after 20:00;
 *   - the two are always on different days.
 */

export type ReminderKind = "before" | "due";

/** The first reminder goes this many days before the deadline. */
export const DAYS_BEFORE = 2;
/** Reminders go from this hour of the day (workspace time)… */
export const FIRST_HOUR = 9;
/** …and are not started at or after this hour. */
export const LAST_HOUR = 20;
/** No reminder within this long of the moment the document was sent. */
export const QUIET_AFTER_SEND_MS = 12 * 3_600_000;
/** No automatic reminder within this long of one sent by hand. */
export const QUIET_AFTER_MANUAL_MS = 24 * 3_600_000;

const DAY_MS = 86_400_000;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date written YYYY-MM-DD. */
export function isYmd(value: unknown): value is string {
  if (typeof value !== "string" || !YMD.test(value)) return false;
  const t = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

/** A YYYY-MM-DD date plus whole days. */
export const addDays = (ymd: string, days: number): string => new Date(Date.parse(ymd + "T00:00:00Z") + days * DAY_MS).toISOString().slice(0, 10);

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The zone's formatter, or UTC's when the zone is not one this runtime knows: a reminder can be an hour off, never lost. */
function formatterOf(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (f) return f;
  const make = (timeZone: string) =>
    new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  try {
    f = make(zone);
  } catch {
    f = make("UTC");
  }
  formatters.set(zone, f);
  return f;
}

/** How far the zone's clock is ahead of UTC at an instant, in milliseconds. */
function offsetAt(zone: string, at: number): number {
  const parts = formatterOf(zone).formatToParts(new Date(at));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const local = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute"), n("second"));
  return local - Math.floor(at / 1000) * 1000;
}

/** The instant a zone's clock shows `hour`:00 on a calendar date. */
export function zonedTime(ymd: string, hour: number, zone: string): Date {
  const wall = Date.parse(ymd + "T00:00:00Z") + hour * 3_600_000;
  // The offset at the first guess, then once more at the answer: right across a clock change too.
  let at = wall - offsetAt(zone, wall);
  at = wall - offsetAt(zone, at);
  return new Date(at);
}

export type ReminderSlot = {
  kind: ReminderKind;
  /** The day it belongs to (YYYY-MM-DD, workspace time). */
  date: string;
  /** It may go from here… */
  from: Date;
  /** …and is not started at or after here. */
  until: Date;
  /** Why it is never sent: the document was sent too close to it. */
  skip: "sent-late" | null;
};

/**
 * The two reminders of a document. `sentAt` is when the document was sent (an
 * ISO time); `lastMoment`, when given, is a moment after which nothing may go
 * (an agreement's signing links end with its deadline, 23:59 UTC). Nothing for
 * a deadline that is not a date.
 */
export function reminderSlots(input: { dueDate: string; sentAt: string; zone: string; lastMoment?: string }): ReminderSlot[] {
  if (!isYmd(input.dueDate)) return [];
  const sent = Date.parse(input.sentAt);
  const quietUntil = Number.isFinite(sent) ? sent + QUIET_AFTER_SEND_MS : 0;
  const last = input.lastMoment ? Date.parse(input.lastMoment) : NaN;
  const slot = (kind: ReminderKind, date: string): ReminderSlot => {
    const opens = zonedTime(date, FIRST_HOUR, input.zone).getTime();
    let until = zonedTime(date, LAST_HOUR, input.zone).getTime();
    if (Number.isFinite(last)) until = Math.min(until, last);
    // The first one is left out rather than moved: moved, it would crowd the deadline-day one.
    const from = kind === "due" ? Math.max(opens, quietUntil) : opens;
    const skip = (kind === "before" ? opens < quietUntil : from >= until) ? "sent-late" : null;
    return { kind, date, from: new Date(from), until: new Date(until), skip };
  };
  return [slot("before", addDays(input.dueDate, -DAYS_BEFORE)), slot("due", input.dueDate)];
}

/** Where a slot stands at `now`: not yet, may go now, its day is over, or never. */
export function slotState(slot: ReminderSlot, now: Date): "waiting" | "open" | "over" | "skipped" {
  if (slot.skip) return "skipped";
  const t = now.getTime();
  if (t < slot.from.getTime()) return "waiting";
  return t < slot.until.getTime() ? "open" : "over";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "14 December 2026": a deadline as an email says it. */
export function longDay(ymd: string): string {
  const m = YMD.exec(ymd);
  return m ? `${Number(m[3])} ${LONG_MONTHS[Number(m[2]) - 1]} ${m[1]}` : ymd;
}

/** "14 Dec"; with the year when it is not the year of `today` (YYYY-MM-DD). */
export function dayWords(ymd: string, today?: string): string {
  const m = YMD.exec(ymd);
  if (!m) return ymd;
  const year = today && today.slice(0, 4) !== m[1] ? ` ${m[1]}` : "";
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}${year}`;
}

/** The calendar day of an instant in a zone, YYYY-MM-DD. */
export function dayIn(at: Date, zone: string): string {
  const parts = formatterOf(zone).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** "14 Dec, 09:02": an instant by the zone's clock. */
export function momentWords(iso: string, zone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const parts = formatterOf(zone).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${dayWords(`${part("year")}-${part("month")}-${part("day")}`)}, ${String(Number(part("hour")) % 24).padStart(2, "0")}:${part("minute")}`;
}
