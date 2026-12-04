// The figures of a campaign, as the Email page shows them: how many people it
// goes to, how far it has got, who replied, and what happened to each person
// over time. Pure: the campaigns and their messages are read elsewhere.
//
// The counts of a campaign are the counters kept on the campaign itself (the
// same ones the Claude connector's "campaign_results" reads), so the page and
// the connector say the same numbers. What happened to each person, and when,
// comes from the campaign's messages.
import type { EmailCampaign, EmailMessage } from './types';
import type { WarmupStatus } from '../../../api/_warmup/shared/types';

export interface CampaignFigures {
  /** Everybody the campaign was made for. */
  people: number;
  sent: number;
  /** Sent, and did not come back. */
  delivered: number;
  /** Not sent yet, and not failed. Nothing for a campaign that is finished: what it did not send, it will not send. */
  stillToSend: number;
  replied: number;
  /** Opened by a person. An estimate, and a floor: mail programs that block images record nothing. */
  opened: number;
  /** Opened by a mail program or a scanner, by itself. Never counted as a person reading. */
  openedAuto: number;
  /** Came back as undeliverable. */
  bounced: number;
  /** Could not be sent. */
  failed: number;
  /** Left out: on the "do not email" list. */
  leftOut: number;
  /** How far it has got, 0 to 1: sent and failed, of everybody. */
  progress: number;
  /** Of the emails sent. Null before anything is sent. */
  replyRate: number | null;
  openRate: number | null;
  bounceRate: number | null;
}

const rate = (part: number, whole: number): number | null => (whole > 0 ? Math.min(1, Math.max(0, part / whole)) : null);
const whole = (n: number): number => Math.max(0, Math.round(Number(n) || 0));

export function campaignFigures(c: EmailCampaign): CampaignFigures {
  const people = whole(c.queuedCount);
  const sent = whole(c.sentCount);
  const failed = whole(c.failedCount);
  // A finished campaign sends nothing more, whatever its counters add up to.
  const finished = c.status === 'sent' || c.status === 'failed';
  return {
    people, sent, failed,
    delivered: Math.max(0, sent - whole(c.bouncedCount)),
    stillToSend: finished ? 0 : Math.max(0, people - sent - failed),
    replied: whole(c.repliedCount), opened: whole(c.openedCount), openedAuto: whole(c.openedPrefetchCount),
    bounced: whole(c.bouncedCount), leftOut: whole(c.suppressedCount),
    progress: people > 0 ? (finished ? 1 : Math.min(1, (sent + failed) / people)) : 0,
    replyRate: rate(c.repliedCount, sent), openRate: rate(c.openedCount, sent), bounceRate: rate(c.bouncedCount, sent),
  };
}

export interface CampaignTotals extends Omit<CampaignFigures, 'progress'> {
  campaigns: number;
  /** Campaigns going out now or waiting for their start time. */
  sending: number;
  /** The same, under the name the page uses beside "paused". */
  active: number;
  /** Campaigns somebody paused: nothing more goes out until they are resumed. */
  paused: number;
  /** Emails that go out by themselves when their turn comes: those of the active campaigns. */
  waiting: number;
  /** Emails that go nowhere until a person acts: those of paused campaigns and of drafts. */
  onHold: number;
}

/** All campaigns together. The rates are worked out on the sums, not averaged. */
export function campaignTotals(campaigns: EmailCampaign[]): CampaignTotals {
  const sum = { people: 0, sent: 0, delivered: 0, stillToSend: 0, replied: 0, opened: 0, openedAuto: 0, bounced: 0, failed: 0, leftOut: 0 };
  let sending = 0;
  let paused = 0;
  let waiting = 0;
  for (const c of campaigns) {
    const f = campaignFigures(c);
    for (const key of Object.keys(sum) as Array<keyof typeof sum>) sum[key] += f[key];
    if (c.status === 'sending' || c.status === 'scheduled') {
      sending += 1;
      waiting += f.stillToSend;
    }
    if (c.status === 'paused') paused += 1;
  }
  return {
    ...sum, campaigns: campaigns.length, sending, active: sending, paused, waiting, onHold: sum.stillToSend - waiting,
    replyRate: rate(sum.replied, sum.sent), openRate: rate(sum.opened, sum.sent), bounceRate: rate(sum.bounced, sum.sent),
  };
}

/**
 * What landed in spam, as the warm-up service measured it over its period:
 * the warm-up emails of every mailbox together. Null while it is not known
 * (warm-up is not connected, has a problem, or has sent nothing yet).
 */
export function warmupSpam(status: WarmupStatus | null): { sent: number; spam: number; percent: number; days: number } | null {
  if (!status || !status.linked || status.problem) return null;
  let sent = 0;
  let spam = 0;
  for (const mailbox of Object.values(status.mailboxes ?? {})) {
    sent += whole(mailbox.sent);
    spam += whole(mailbox.spam);
  }
  if (sent === 0) return null;
  return { sent, spam, percent: Math.round((spam / sent) * 1000) / 10, days: status.periodDays };
}

/** A share as a person reads it: "10%", "2.5%", or a dash when there is nothing to divide by. */
export function share(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '–';
  const percent = value * 100;
  if (percent === 0 || percent >= 10) return `${Math.round(percent)}%`;
  const one = Math.round(percent * 10) / 10;
  return `${Number.isInteger(one) ? one.toFixed(0) : one.toFixed(1)}%`;
}

// ── what happened to each person ────────────────────────────────────────────

export type Outcome = 'replied' | 'opened' | 'sent' | 'bounced' | 'failed' | 'leftOut' | 'waiting';

/** Every outcome, in the order they are shown, with the words and the colour of each. */
export const OUTCOMES: Array<{ key: Outcome; label: string; hint: string; color: string }> = [
  { key: 'replied', label: 'Replied', hint: 'Wrote back.', color: '#3b82f6' },
  { key: 'opened', label: 'Opened', hint: 'Opened it and did not reply. An estimate.', color: '#8b5cf6' },
  { key: 'sent', label: 'Sent, not opened', hint: 'Sent, with no sign that it was opened.', color: '#10b981' },
  { key: 'bounced', label: 'Bounced', hint: 'Came back: the address does not take mail.', color: '#f59e0b' },
  { key: 'failed', label: 'Failed', hint: 'Could not be sent.', color: '#ef4444' },
  { key: 'leftOut', label: 'Left out', hint: 'On the "do not email" list, so nothing was sent.', color: '#94a3b8' },
  { key: 'waiting', label: 'Waiting', hint: 'Not sent yet.', color: '#cbd5e1' },
];

/** A person opened it: an open a mail program made by itself is not one. */
const openedByPerson = (m: EmailMessage): boolean => Boolean(m.openedAt) && !m.openWasPrefetch;

/** The furthest thing that happened to one person's email. Each person has exactly one. */
export function outcomeOf(m: EmailMessage): Outcome {
  if (m.status === 'failed') return 'failed';
  if (m.status === 'suppressed') return 'leftOut';
  if (m.status !== 'sent') return 'waiting';
  if (m.bouncedAt) return 'bounced';
  if (m.repliedAt) return 'replied';
  if (openedByPerson(m)) return 'opened';
  return 'sent';
}

export function outcomeCounts(messages: EmailMessage[]): Record<Outcome, number> {
  const counts: Record<Outcome, number> = { replied: 0, opened: 0, sent: 0, bounced: 0, failed: 0, leftOut: 0, waiting: 0 };
  for (const m of messages) counts[outcomeOf(m)] += 1;
  return counts;
}

/** The people of a campaign with one outcome ('all': everybody), narrowed by a part of their address or name. */
export function filterRecipients(messages: EmailMessage[], outcome: Outcome | 'all', search: string): EmailMessage[] {
  const wanted = search.trim().toLowerCase();
  return messages.filter((m) => {
    if (outcome !== 'all' && outcomeOf(m) !== outcome) return false;
    if (!wanted) return true;
    return m.toEmail.toLowerCase().includes(wanted) || (m.toName ?? '').toLowerCase().includes(wanted);
  });
}

// ── over time ───────────────────────────────────────────────────────────────

export interface TimelinePoint {
  label: string;
  sent: number;
  opened: number;
  replied: number;
  bounced: number;
}

export interface CampaignTimeline {
  /** What one point covers. */
  unit: 'hour' | 'day' | 'week';
  points: TimelinePoint[];
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number): string => String(n).padStart(2, '0');
/** The most points a chart is given: more than this cannot be read. */
const MAX_POINTS = 120;

/**
 * What happened when, in the person's own time: by the hour for a campaign
 * that was over within a day and a half, by the day otherwise, by the week
 * for one that ran for months. Every hour or day in between has a point, also
 * when nothing happened in it, so the distances on the chart are even.
 */
export function campaignTimeline(messages: EmailMessage[]): CampaignTimeline {
  const events: Array<{ at: number; kind: keyof Omit<TimelinePoint, 'label'> }> = [];
  for (const m of messages) {
    if (m.status !== 'sent' || !m.sentAt) continue;
    events.push({ at: m.sentAt.getTime(), kind: 'sent' });
    if (m.openedAt && !m.openWasPrefetch) events.push({ at: m.openedAt.getTime(), kind: 'opened' });
    if (m.repliedAt) events.push({ at: m.repliedAt.getTime(), kind: 'replied' });
    if (m.bouncedAt) events.push({ at: m.bouncedAt.getTime(), kind: 'bounced' });
  }
  if (events.length === 0) return { unit: 'day', points: [] };

  let first = Infinity;
  let last = -Infinity;
  for (const e of events) {
    if (e.at < first) first = e.at;
    if (e.at > last) last = e.at;
  }
  const span = last - first;
  let unit: CampaignTimeline['unit'] = span <= 36 * HOUR ? 'hour' : 'day';

  const startOf = (ms: number, u: CampaignTimeline['unit']): Date => {
    const d = new Date(ms);
    if (u === 'hour') return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours());
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  };
  if (unit === 'day' && Math.ceil(span / DAY) + 1 > MAX_POINTS) unit = 'week';
  const step = (d: Date): Date => {
    if (unit === 'hour') return new Date(d.getTime() + HOUR);
    // By the calendar, so a day with a changed clock is still one day.
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (unit === 'week' ? 7 : 1));
  };
  const labelOf = (d: Date): string => (unit === 'hour' ? `${two(d.getHours())}:00` : `${MONTHS[d.getMonth()]} ${d.getDate()}`);

  const starts: Date[] = [];
  for (let d = startOf(first, unit); d.getTime() <= last && starts.length < MAX_POINTS * 4; d = step(d)) starts.push(d);
  const points: TimelinePoint[] = starts.map((d) => ({ label: labelOf(d), sent: 0, opened: 0, replied: 0, bounced: 0 }));
  for (const e of events) {
    // The last point that starts at or before the event.
    let i = starts.length - 1;
    while (i > 0 && starts[i].getTime() > e.at) i -= 1;
    points[i][e.kind] += 1;
  }
  return { unit, points };
}
