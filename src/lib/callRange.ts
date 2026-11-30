/**
 * The dates and times the Calls page is narrowed to. The four boxes hold what
 * the person typed (in their own time zone); `rangeOf` turns them into the two
 * moments the server is asked for: `from` (included) and `to` (not included).
 */

export type WhenForm = { fromDate: string; fromTime: string; toDate: string; toTime: string };

export const EMPTY_WHEN: WhenForm = { fromDate: '', fromTime: '', toDate: '', toTime: '' };

export type CallRange = { from?: string; to?: string };

export type WhenPreset = 'today' | 'yesterday' | 'week' | 'month';

const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

/** A moment in the person's own time zone, or null when the date or time is not a real one. */
const momentOf = (day: string, time: string): Date | null => {
  if (!DAY.test(day) || (time && !TIME.test(time))) return null;
  const d = new Date(`${day}T${time || '00:00'}`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export const isEmptyWhen = (f: WhenForm): boolean => !f.fromDate && !f.fromTime && !f.toDate && !f.toTime;

/**
 * The range the boxes ask for. No time means the whole day; an end time takes
 * in its whole minute. A time without a date is on the other end's day, or
 * today when no date is given at all.
 */
export function rangeOf(f: WhenForm, now: Date = new Date()): CallRange | { problem: string } {
  const fallback = f.fromDate || f.toDate || dayOf(now);
  const out: CallRange = {};
  let start: Date | null = null;
  let end: Date | null = null;
  if (f.fromDate || f.fromTime) {
    start = momentOf(f.fromDate || fallback, f.fromTime);
    if (start) out.from = start.toISOString();
  }
  if (f.toDate || f.toTime) {
    const day = f.toDate || fallback;
    end = momentOf(day, f.toTime);
    if (end) {
      if (f.toTime) end = new Date(end.getTime() + 60_000);
      else end.setDate(end.getDate() + 1);
      out.to = end.toISOString();
    }
  }
  if (start && end && end <= start) return { problem: 'The end is before the start.' };
  return out;
}

/** The boxes filled for a quick choice: whole days, ending today. */
export function presetWhen(preset: WhenPreset, now: Date = new Date()): WhenForm {
  const today = dayOf(now);
  const back = (days: number) => { const d = new Date(now); d.setDate(d.getDate() - days); return dayOf(d); };
  switch (preset) {
    case 'today': return { fromDate: today, fromTime: '', toDate: today, toTime: '' };
    case 'yesterday': return { fromDate: back(1), fromTime: '', toDate: back(1), toTime: '' };
    case 'week': return { fromDate: back(6), fromTime: '', toDate: today, toTime: '' };
    case 'month': return { fromDate: `${today.slice(0, 8)}01`, fromTime: '', toDate: today, toTime: '' };
  }
}
