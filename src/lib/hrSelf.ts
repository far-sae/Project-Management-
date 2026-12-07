// My HR: the rules behind a person's own HR page. No React, no Supabase.
import { addDays, format, startOfWeek } from 'date-fns';

/** Shown on leave or an expense the owner approved for themselves. */
export const SELF_RECORDED_LABEL = 'Self-recorded by owner';

/** Shown where an Approve button would be on somebody's own request. */
export const NEEDS_OTHER_APPROVER = 'Someone else must approve this.';

/**
 * Who may approve or refuse a request: never the person who asked, except the
 * owner (their own is kept as "Self-recorded by owner"). The database says the
 * same (251_hr_self_service.sql); this only keeps the button away.
 */
export function canDecideFor(myId: string | null | undefined, isOwner: boolean): (requesterId: string) => boolean {
  return (requesterId: string) => {
    if (!myId) return false;
    return requesterId !== myId || isOwner;
  };
}

/** The parts of a time entry the weeks need. */
export interface ShiftLike {
  entryId: string;
  clockedInAt: Date;
  clockedOutAt: Date | null;
  durationSeconds: number | null;
}

export interface HoursWeek<T extends ShiftLike> {
  /** The Monday the week starts, `yyyy-MM-dd`. */
  weekStart: string;
  /** "30 Nov – 6 Dec 2026" */
  label: string;
  /** Newest first. */
  entries: T[];
  /** Worked seconds; a shift still running counts up to `now`. */
  totalSeconds: number;
}

/** Seconds of one shift; a shift still running counts up to `now`. */
export function shiftSeconds(entry: ShiftLike, now: Date): number {
  if (entry.clockedOutAt) {
    return entry.durationSeconds ?? Math.max(0, Math.floor((entry.clockedOutAt.getTime() - entry.clockedInAt.getTime()) / 1000));
  }
  return Math.max(0, Math.floor((now.getTime() - entry.clockedInAt.getTime()) / 1000));
}

/** A person's shifts by the week (Monday to Sunday) each started, newest week first. */
export function hoursByWeek<T extends ShiftLike>(entries: T[], now: Date): Array<HoursWeek<T>> {
  const weeks = new Map<string, HoursWeek<T>>();
  const sorted = [...entries].sort((a, b) => b.clockedInAt.getTime() - a.clockedInAt.getTime());
  for (const entry of sorted) {
    const monday = startOfWeek(entry.clockedInAt, { weekStartsOn: 1 });
    const key = format(monday, 'yyyy-MM-dd');
    let week = weeks.get(key);
    if (!week) {
      const sunday = addDays(monday, 6);
      week = {
        weekStart: key,
        label: `${format(monday, 'd MMM')} – ${format(sunday, 'd MMM yyyy')}`,
        entries: [],
        totalSeconds: 0,
      };
      weeks.set(key, week);
    }
    week.entries.push(entry);
    week.totalSeconds += shiftSeconds(entry, now);
  }
  return [...weeks.values()].sort((a, b) => b.weekStart.localeCompare(a.weekStart));
}

/** "7h 30m", "45m", "0m". */
export function hoursText(seconds: number): string {
  const total = Math.max(0, Math.round(seconds / 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/**
 * Open a file in a new tab through a link that is made after the click. The
 * tab is opened at once, while the click still counts as the person's action;
 * some browsers block a tab opened after waiting.
 */
export async function openInNewTab(getUrl: () => Promise<string>): Promise<void> {
  const tab = window.open('about:blank', '_blank');
  try {
    const url = await getUrl();
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  } catch (e) {
    tab?.close();
    throw e;
  }
}
