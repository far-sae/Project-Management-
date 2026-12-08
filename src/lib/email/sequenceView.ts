// Pure helpers for the sequence page: what a step is called, which day it
// happens on, the rates, and which People tab a person sits under. Same
// contract as the rest of src/lib/email: no Supabase, no React.
import type { EmailEnrollment, SequenceStepKind } from './types';

const KIND_LABEL: Record<SequenceStepKind, string> = {
  auto_email: 'Automatic email',
  manual_email: 'Manual email',
  call: 'Phone call',
  todo: 'To-do',
  linkedin: 'LinkedIn reminder',
};

export const STEP_KINDS: SequenceStepKind[] = ['auto_email', 'manual_email', 'call', 'todo', 'linkedin'];

export const stepKindLabel = (kind: SequenceStepKind): string => KIND_LABEL[kind] ?? KIND_LABEL.auto_email;

/** True for the two kinds that send an email. */
export const isEmailKind = (kind: SequenceStepKind): boolean => kind === 'auto_email' || kind === 'manual_email';

/**
 * The day each step happens on, counting the first as day 1. A step's wait
 * runs from the step before it, so the days add up; part days are left out
 * (a wait of 5 hours is still day 1).
 */
export function dayNumbers(delayHours: number[]): number[] {
  let hours = 0;
  return delayHours.map((delay, i) => {
    if (i > 0) hours += Math.max(Number(delay) || 0, 0);
    return 1 + Math.floor(hours / 24);
  });
}

/** "Day 3 · Phone call". */
export const stepTitle = (day: number, kind: SequenceStepKind): string => `Day ${day} · ${stepKindLabel(kind)}`;

/** A whole percent, 0 when there is nothing to divide by. */
export const rateOf = (part: number, whole: number): number => (whole > 0 ? Math.round((part * 100) / whole) : 0);

export const percent = (part: number, whole: number): string => `${rateOf(part, whole)}%`;

export type PeopleTabValue =
  | 'all' | 'active' | 'paused' | 'finished' | 'replied' | 'bounced' | 'unsubscribed' | 'not_sent';

export const PEOPLE_TABS: Array<{ value: PeopleTabValue; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'finished', label: 'Finished' },
  { value: 'replied', label: 'Replied' },
  { value: 'bounced', label: 'Bounced' },
  { value: 'unsubscribed', label: 'Unsubscribed' },
  { value: 'not_sent', label: 'Not sent' },
];

/** Where one person sits. 'stopped' is everything else that ended early (by hand, a meeting, a CRM step, a failure). */
export function peopleTab(e: EmailEnrollment): Exclude<PeopleTabValue, 'all' | 'not_sent'> | 'stopped' {
  if (e.status === 'active') return 'active';
  if (e.status === 'paused') return 'paused';
  if (e.status === 'completed') return 'finished';
  if (e.stopReason === 'replied') return 'replied';
  if (e.stopReason === 'bounced') return 'bounced';
  if (e.stopReason === 'unsubscribed') return 'unsubscribed';
  return 'stopped';
}

/** Still in the sequence, and no email has gone to them yet. */
const notSentYet = (e: EmailEnrollment): boolean =>
  (e.status === 'active' || e.status === 'paused') && e.pinnedAt === null;

export function matchesPeopleTab(e: EmailEnrollment, tab: PeopleTabValue): boolean {
  if (tab === 'all') return true;
  if (tab === 'not_sent') return notSentYet(e);
  return peopleTab(e) === tab;
}

/* ---------------------------------------------------- smarter sending (255) */

/** A time zone name the browser and the database both know, or null. */
export function validTimeZone(name: unknown): string | null {
  const tz = typeof name === 'string' ? name.trim() : '';
  if (!tz || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

/** The person's own time zone from what came with them (a list column such as "time_zone"). */
export function timeZoneOf(data: Record<string, unknown> | null | undefined): string | null {
  if (!data) return null;
  for (const [key, value] of Object.entries(data)) {
    if (/^time[\s_-]?zone$/i.test(key.trim())) return validTimeZone(value);
  }
  return null;
}

export interface SequenceSchedule {
  scheduleEnabled: boolean;
  /** ISO days: 1 is Monday, 7 is Sunday. */
  sendDays: number[];
  sendStartHour: number;
  sendEndHour: number;
  timeZone: string;
  usePersonTimeZone: boolean;
}

const DAY_SHORT = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEK_DAYS = [1, 2, 3, 4, 5, 6, 7].map((d) => ({ value: d, label: DAY_SHORT[d] }));

/** When a sequence sends, in one line. */
export function scheduleSummary(s: SequenceSchedule): string {
  if (!s.scheduleEnabled) return "Any day and time the team's own sending hours allow";
  const days = [...s.sendDays].sort((a, b) => a - b).map((d) => DAY_SHORT[d]).filter(Boolean).join(', ');
  const hours = `${s.sendStartHour}:00 to ${s.sendEndHour}:00`;
  return s.usePersonTimeZone
    ? `${days}, ${hours}, in each person's time zone (else ${s.timeZone})`
    : `${days}, ${hours}, ${s.timeZone} time`;
}

/** Why a schedule cannot be saved, or null. */
export function scheduleProblem(s: SequenceSchedule): string | null {
  if (!s.scheduleEnabled) return null;
  if (s.sendDays.length === 0) return 'Pick at least one day.';
  if (!(s.sendStartHour < s.sendEndHour)) return 'The start must be before the end.';
  if (!validTimeZone(s.timeZone)) return 'Pick a real time zone.';
  return null;
}

/** What one version of a step did, for comparing A and B. */
interface VersionNumbers { sent: number; delivered: number; opened: number; replied: number }

/** Below this many sent each, A and B are too close to call. */
export const AB_MIN_SENT = 20;

/**
 * The version doing better: more replies for what arrived, then more opens.
 * Null while either has gone to too few people, or they are level. Only a
 * suggestion: a person picks the winner.
 */
export function winnerOf(a: VersionNumbers, b: VersionNumbers): 'a' | 'b' | null {
  if (a.sent < AB_MIN_SENT || b.sent < AB_MIN_SENT) return null;
  const rate = (n: number, d: number) => (d > 0 ? n / d : 0);
  const ra = rate(a.replied, a.delivered);
  const rb = rate(b.replied, b.delivered);
  if (ra !== rb) return ra > rb ? 'a' : 'b';
  const oa = rate(a.opened, a.delivered);
  const ob = rate(b.opened, b.delivered);
  if (oa !== ob) return oa > ob ? 'a' : 'b';
  return null;
}
