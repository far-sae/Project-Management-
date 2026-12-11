// "Why it is not sending": one plain line for a campaign or a sequence that is
// not going out, with the reason and what to do about it.
//
// Pure: no React, no Supabase, no network. The page hands in what it already
// reads (the campaign or sequence, the workspace's mailboxes, the sending
// hours, whether the team is out of credits) and gets a sentence back, or
// null when it is going out or when nothing can be said for sure.
//
// The mail worker decides for real (worker/lib/engine.ts): it sends nothing
// outside the sending hours, nothing when no mailbox can send, and nothing
// while the team cannot pay. This file reads the same facts the same way
// (isWithinSendWindow, isUsable, remainingToday), so the line says what the
// worker is doing. What a person has to fix comes before what passes by
// itself.
//
// A mailbox's own "paused" text can be a raw error from a mail server; it is
// never shown. Only which kind of stop it is, in our own words.

import { format } from 'date-fns';
import { isUsable, remainingToday } from './mailboxPool';
import { isWithinSendWindow } from './sendWindow';
import type { CampaignStatus, MailboxHealth, SendWindow, SequenceStatus } from './types';

export type NotSendingReason =
  | 'paused_by_you'
  | 'waiting_for_yes'
  | 'scheduled'
  | 'no_people'
  | 'everyone_emailed'
  | 'no_mailbox'
  | 'mailbox_paused_bounces'
  | 'mailbox_paused_failures'
  | 'mailbox_off'
  | 'mailbox_not_checked'
  | 'out_of_credits'
  | 'daily_limit'
  | 'outside_hours';

export interface NotSending {
  reason: NotSendingReason;
  /** The reason and the fix, in one or two short sentences. */
  line: string;
  /** 'warning': a person has to do something. 'info': it is as it should be, or passes by itself. */
  tone: 'info' | 'warning';
}

export interface SendingState {
  /** The workspace's mailboxes. Null when they could not be read: nothing is then said about them. */
  mailboxes: MailboxHealth[] | null;
  /** The organisation's sending hours. Null when they could not be read. */
  window: SendWindow | null;
  /** The team cannot pay for one email, and emails are refused for that. */
  outOfCredits: boolean;
  now: Date;
}

const warn = (reason: NotSendingReason, line: string): NotSending => ({ reason, line, tone: 'warning' });
const info = (reason: NotSendingReason, line: string): NotSending => ({ reason, line, tone: 'info' });

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const two = (n: number): string => String(n).padStart(2, '0');
const hoursOf = (w: SendWindow): string =>
  `${two(w.startHour)}:00 to ${two(w.endHour)}:00, ${[...w.days].sort((a, b) => a - b).map((d) => DAYS[d - 1] ?? String(d)).join(', ')}, ${w.timezone}`;

/** True when the window is on and `now` is outside it. A time zone the browser does not know says nothing. */
function outside(w: SendWindow, now: Date): boolean {
  try {
    return !isWithinSendWindow(w, now);
  } catch {
    return false;
  }
}

/** Why this one mailbox cannot send, in our own words. */
function mailboxStop(m: MailboxHealth): NotSending {
  const name = `The mailbox ${m.fromEmail}`;
  // The sentence the database writes when it pauses a mailbox for its bounce rate (migration 164).
  if (m.pausedReason !== null && /^paused automatically:.*bounced/i.test(m.pausedReason)) {
    return warn('mailbox_paused_bounces', `${name} is paused: too many emails bounced. Clean your list, then resume the mailbox on the Accounts tab.`);
  }
  if (m.pausedReason !== null || m.status === 'error' || m.consecutiveFailures >= 3) {
    return warn('mailbox_paused_failures', `${name} is paused: sending from it failed several times. Check its password on the Accounts tab, then resume it.`);
  }
  if (m.status === 'unverified') return warn('mailbox_not_checked', `${name} has not been checked yet. Send a test from it on the Accounts tab.`);
  return warn('mailbox_off', `${name} is switched off. Switch it on, on the Accounts tab.`);
}

/**
 * What holds back something that should be going out now. `accountId` is the
 * one mailbox it is tied to, or null when any mailbox of the workspace may
 * send it.
 */
function blocker(state: SendingState, accountId: string | null, ownWindow: SendWindow | null): NotSending | null {
  let atLimit: NotSending | null = null;
  if (state.mailboxes !== null) {
    const pool = accountId ? state.mailboxes.filter((m) => m.id === accountId) : state.mailboxes;
    if (pool.length === 0) {
      return warn('no_mailbox', accountId
        ? 'The mailbox it sends from is not connected any more. Connect a mailbox on the Accounts tab.'
        : 'No mailbox is connected. Connect one on the Accounts tab.');
    }
    const usable = pool.filter(isUsable);
    if (usable.length === 0) {
      if (pool.length === 1) return mailboxStop(pool[0]);
      return { ...mailboxStop(pool[0]), line: `None of your ${pool.length} mailboxes can send. Open the Accounts tab to switch them on or fix them.` };
    }
    if (usable.every((m) => remainingToday(m) === 0)) {
      const sent = usable.reduce((n, m) => n + m.sentToday, 0);
      const limit = usable.reduce((n, m) => n + Math.max(m.effectiveLimit, 0), 0);
      atLimit = info('daily_limit', `Today’s sending limit is reached (${sent} of ${limit}). It goes on by itself tomorrow.`);
    }
  }
  if (state.outOfCredits) return warn('out_of_credits', 'Your team is out of credits. The emails go out when your team has credits again.');
  if (atLimit) return atLimit;
  if (state.window && state.window.enabled && outside(state.window, state.now)) {
    return info('outside_hours', `Outside your sending hours (${hoursOf(state.window)}). It goes on by itself.`);
  }
  if (ownWindow && outside(ownWindow, state.now)) {
    return info('outside_hours', `Outside this sequence’s sending hours (${hoursOf(ownWindow)}). It goes on by itself.`);
  }
  return null;
}

export interface CampaignToExplain {
  status: CampaignStatus;
  /** The one mailbox it is tied to, or null for any mailbox of the workspace. */
  accountId: string | null;
  scheduledAt: Date | null;
  /** Emails still waiting to be sent. */
  queuedCount: number;
}

export function whyCampaignNotSending(campaign: CampaignToExplain, state: SendingState): NotSending | null {
  switch (campaign.status) {
    case 'paused':
      return info('paused_by_you', 'Paused by you. Press Resume to send the rest.');
    case 'draft':
      return info('waiting_for_yes', 'Waiting for your yes. It was prepared but not started: say yes where you prepared it, and it is sent.');
    case 'sent':
      return info('everyone_emailed', 'Finished: everybody on the list has been emailed.');
    case 'failed':
      return null;
    case 'scheduled':
      if (campaign.scheduledAt && campaign.scheduledAt.getTime() > state.now.getTime()) {
        return info('scheduled', `Planned to start on ${format(campaign.scheduledAt, 'd MMM yyyy, HH:mm')}. Pause it to keep it from starting.`);
      }
      return blocker(state, campaign.accountId, null);
    default:
      // Nothing waiting: it is being closed, or its people are still being put on the list. Nothing is held back.
      if (campaign.queuedCount <= 0) return null;
      return blocker(state, campaign.accountId, null);
  }
}

export interface SequenceToExplain {
  status: SequenceStatus;
  scheduleEnabled?: boolean;
  sendDays?: number[];
  sendStartHour?: number;
  sendEndHour?: number;
  timeZone?: string;
  usePersonTimeZone?: boolean;
}

/** The people of a sequence: all of them, the ones still getting emails, and the ones paused. */
export interface SequencePeopleCount {
  total: number;
  active: number;
  paused: number;
}

/** The sequence's own days and hours as a window, or null when it has none the page can judge. */
function ownWindowOf(s: SequenceToExplain): SendWindow | null {
  // With each person's own time zone, the hour differs from person to person.
  if (!s.scheduleEnabled || s.usePersonTimeZone) return null;
  if (!s.timeZone || !s.sendDays || s.sendDays.length === 0 || s.sendStartHour === undefined || s.sendEndHour === undefined) return null;
  return { enabled: true, startHour: s.sendStartHour, endHour: s.sendEndHour, days: s.sendDays, timezone: s.timeZone };
}

export function whySequenceNotSending(sequence: SequenceToExplain, people: SequencePeopleCount, state: SendingState): NotSending | null {
  if (sequence.status === 'archived') return null;
  if (sequence.status === 'draft') return info('waiting_for_yes', 'Waiting for your yes. Turn it on to start sending.');
  if (sequence.status === 'paused') return info('paused_by_you', 'Paused by you. Turn it on to go on.');
  if (people.total <= 0) return info('no_people', 'Nobody is in this sequence yet. Add people to start.');
  if (people.active <= 0) {
    return people.paused > 0
      ? info('paused_by_you', `The ${people.paused === 1 ? 'one person' : `${people.paused} people`} still in it ${people.paused === 1 ? 'is' : 'are'} paused. Resume them to go on.`)
      : info('everyone_emailed', 'Everybody in it has finished or stopped. Add people to send more.');
  }
  return blocker(state, null, ownWindowOf(sequence));
}
