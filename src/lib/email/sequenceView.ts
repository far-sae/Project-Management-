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
