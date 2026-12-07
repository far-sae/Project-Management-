/**
 * The company time zone: where a working day starts and ends for HR.
 *
 * Attendance, Time tracking, payroll periods and leave all count days in the
 * company's zone, not in UTC and not in the zone of whoever is looking, so a
 * shift lands on the same day for everyone. The owner saves the zone in HR
 * settings (organisation settings, `companyTimeZone`); until then the
 * browser's own zone is used.
 *
 * Days are plain `yyyy-MM-dd` strings. Nothing here needs a library: the
 * browser's Intl knows every zone and its clock changes.
 */
import { addDaysYmd } from '@/lib/leave';
import { TIMEZONES } from '@/lib/timezones';

/** True for a zone name the browser knows, such as "Europe/London". */
export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The zone this browser is in; UTC when it cannot tell. */
export function browserTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(tz) ? tz : 'UTC';
  } catch {
    return 'UTC';
  }
}

/** The organisation settings this needs. */
export interface CompanyTimeSettings {
  companyTimeZone?: string | null;
}

/** The company zone: the one the owner saved, else the browser's own. */
export function companyTimeZone(settings?: CompanyTimeSettings | null): string {
  const saved = settings?.companyTimeZone;
  return isValidTimeZone(saved) ? saved : browserTimeZone();
}

/** True when the owner has saved a zone. */
export function hasSavedTimeZone(settings?: CompanyTimeSettings | null): boolean {
  return isValidTimeZone(settings?.companyTimeZone);
}

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const partFormats = new Map<string, Intl.DateTimeFormat>();
function partFormat(tz: string): Intl.DateTimeFormat {
  let f = partFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    partFormats.set(tz, f);
  }
  return f;
}

/** The wall-clock date and time of a moment in a zone. */
export function zonedParts(d: Date, tz: string): Parts {
  const out: Record<string, number> = {};
  for (const p of partFormat(tz).formatToParts(d)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    // Some engines write midnight as 24.
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
    second: out.second,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The `yyyy-MM-dd` day a moment falls on in a zone. */
export function ymdInZone(d: Date, tz: string): string {
  const p = zonedParts(d, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** How far the zone's clock is ahead of UTC at a moment, in ms. */
function offsetMs(t: number, tz: string): number {
  const base = Math.floor(t / 1000) * 1000;
  const p = zonedParts(new Date(base), tz);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - base;
}

/** The moment the clock in a zone shows this day and time. */
export function zonedTimeToInstant(ymd: string, hour: number, minute: number, tz: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  const guess = Date.UTC(y, (m || 1) - 1, d || 1, hour, minute);
  const first = offsetMs(guess, tz);
  let t = guess - first;
  const second = offsetMs(t, tz);
  if (second !== first) t = guess - second;
  return new Date(t);
}

/** Midnight at the start of a day, in the zone. */
export function startOfDayInZone(ymd: string, tz: string): Date {
  return zonedTimeToInstant(ymd, 0, 0, tz);
}

/** The Monday of the week a day is in (weeks run Monday to Sunday). */
export function mondayOf(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sun … 6 Sat
  return addDaysYmd(ymd, -((weekday + 6) % 7));
}

/** The value of a datetime-local box for a moment, as the zone's clock shows it. */
export function zonedInputValue(d: Date, tz: string): string {
  const p = zonedParts(d, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** The moment a datetime-local box means, read on the zone's clock. Null when empty or not a time. */
export function instantFromZonedInput(value: string, tz: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value.trim());
  if (!m) return null;
  return zonedTimeToInstant(m[1], Number(m[2]), Number(m[3]), tz);
}

/** "Dec 3, 9:05 AM" on the zone's clock. */
export function formatInZone(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

/** "14:05" on the zone's clock. */
export function timeInZone(d: Date, tz: string): string {
  const p = zonedParts(d, tz);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** "Tue 3 Dec": the day a moment falls on in the zone. */
export function shortDayText(d: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('weekday')} ${get('day')} ${get('month')}`;
}

/** The zones to pick from: every zone the browser knows, with UTC first. */
export function timeZoneChoices(current?: string): string[] {
  let all: string[] = [];
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone');
    if (Array.isArray(list)) all = list;
  } catch {
    // Older browsers: the short list below.
  }
  if (all.length === 0) all = TIMEZONES;
  const out = ['UTC', ...all.filter((z) => z !== 'UTC')];
  if (current && isValidTimeZone(current) && !out.includes(current)) out.push(current);
  return out;
}
