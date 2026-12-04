// @vitest-environment node
// The figures of a campaign, in words a person reads: how many people, how far
// it has got, who replied, and what happened to each person over time.
import { describe, expect, it } from 'vitest';
import {
  OUTCOMES, campaignFigures, campaignTimeline, campaignTotals, filterRecipients, outcomeCounts, outcomeOf, share, warmupSpam,
} from '@/lib/email/campaignStats';
import type { EmailCampaign, EmailMessage } from '@/lib/email/types';

const campaign = (over: Partial<EmailCampaign> = {}): EmailCampaign => ({
  id: 'c1', organizationId: 'o', workspaceId: 'w', createdBy: 'u', accountId: null, kind: 'bulk' as EmailCampaign['kind'], name: 'Spring news', subject: 's', bodyHtml: '',
  status: 'sending', scheduledAt: null, queuedCount: 100, sentCount: 80, failedCount: 5, suppressedCount: 4, repliedCount: 8, openedCount: 40, openedPrefetchCount: 10,
  templateId: null, bouncedCount: 2, createdAt: new Date('2026-11-20T10:00:00Z'), ...over,
});
const at = (iso: string) => new Date(iso);
const message = (id: string, over: Partial<EmailMessage> = {}): EmailMessage => ({
  id, campaignId: 'c1', organizationId: 'o', contactId: null, toEmail: `${id}@northwind.example`, toName: null, mergeData: {}, status: 'sent', attempts: 1, lastError: null,
  sentAt: at('2026-11-20T10:00:00'), repliedAt: null, bouncedAt: null, openedAt: null, lastOpenedAt: null, openCount: 0, openWasPrefetch: false, ...over,
});

describe('the figures of one campaign', () => {
  it('are the people, how many are sent and still to send, and what came back', () => {
    expect(campaignFigures(campaign())).toEqual({
      people: 100, sent: 80, delivered: 78, stillToSend: 15, replied: 8, opened: 40, openedAuto: 10, bounced: 2, failed: 5, leftOut: 4,
      progress: 0.85, replyRate: 0.1, openRate: 0.5, bounceRate: 0.025,
    });
  });

  it('have no rate before anything is sent, and never a share above the whole', () => {
    const none = campaignFigures(campaign({ queuedCount: 20, sentCount: 0, failedCount: 0, repliedCount: 0, openedCount: 0, openedPrefetchCount: 0, bouncedCount: 0 }));
    expect(none).toMatchObject({ stillToSend: 20, progress: 0, replyRate: null, openRate: null, bounceRate: null });
    const odd = campaignFigures(campaign({ queuedCount: 10, sentCount: 12, failedCount: 3 }));
    expect(odd.stillToSend).toBe(0);
    expect(odd.progress).toBe(1);
    expect(campaignFigures(campaign({ queuedCount: 0, sentCount: 0, failedCount: 0 })).progress).toBe(0);
  });

  it('have nothing still to send once the campaign is finished, whatever the counters add up to', () => {
    for (const status of ['sent', 'failed'] as const) {
      expect(campaignFigures(campaign({ status }))).toMatchObject({ stillToSend: 0, progress: 1 });
    }
    for (const status of ['sending', 'scheduled', 'paused', 'draft'] as const) {
      expect(campaignFigures(campaign({ status })).stillToSend).toBe(15);
    }
  });
});

describe('the figures of all campaigns together', () => {
  it('are added up, and the rates worked out on the sum', () => {
    const totals = campaignTotals([campaign(), campaign({ id: 'c2', queuedCount: 50, sentCount: 20, failedCount: 0, repliedCount: 2, openedCount: 5, openedPrefetchCount: 0, bouncedCount: 3, status: 'sending' })]);
    expect(totals).toMatchObject({ campaigns: 2, sending: 2, people: 150, sent: 100, stillToSend: 45, replied: 10, opened: 45, bounced: 5, failed: 5, replyRate: 0.1, openRate: 0.45, bounceRate: 0.05 });
    // Delivered: what was sent and did not come back.
    expect(totals.delivered).toBe(95);
  });

  it('say how many campaigns are active (going out, or waiting for their time) and how many are paused', () => {
    const totals = campaignTotals([
      campaign({ id: 'a', status: 'sending' }), campaign({ id: 'b', status: 'scheduled' }), campaign({ id: 'c', status: 'paused' }),
      campaign({ id: 'd', status: 'sent' }), campaign({ id: 'e', status: 'draft' }), campaign({ id: 'f', status: 'failed' }),
    ]);
    expect(totals).toMatchObject({ campaigns: 6, active: 2, paused: 1 });
  });

  it('count as waiting only what will go out by itself: the emails of campaigns that are active', () => {
    const totals = campaignTotals([
      campaign({ id: 'a', status: 'sending' }),                                  // 15 still to send
      campaign({ id: 'b', status: 'scheduled', queuedCount: 10, sentCount: 0, failedCount: 0 }), // 10
      campaign({ id: 'c', status: 'paused' }),                                   // 15, held by a person
      campaign({ id: 'd', status: 'draft', queuedCount: 40, sentCount: 0, failedCount: 0 }),     // 40, never started
    ]);
    expect(totals).toMatchObject({ waiting: 25, onHold: 55, stillToSend: 80 });
  });

  it('never count fewer than none delivered, whatever the counters say', () => {
    expect(campaignFigures(campaign({ sentCount: 1, bouncedCount: 3 })).delivered).toBe(0);
  });

  it('are zeros, with no rates, for no campaigns', () => {
    expect(campaignTotals([])).toMatchObject({ campaigns: 0, sent: 0, replyRate: null });
  });
});

describe('a share in words', () => {
  it('is a whole per cent, one decimal when it is small, and a dash when there is nothing to divide by', () => {
    expect(share(0.1)).toBe('10%');
    expect(share(0.456)).toBe('46%');
    expect(share(0.025)).toBe('2.5%');
    expect(share(0.004)).toBe('0.4%');
    expect(share(0)).toBe('0%');
    expect(share(1)).toBe('100%');
    expect(share(null)).toBe('–');
  });
});

describe('what happened to one person', () => {
  it('is the furthest thing that happened: a reply before an open, a bounce before both', () => {
    expect(outcomeOf(message('a', { repliedAt: at('2026-11-21T09:00:00'), openedAt: at('2026-11-20T11:00:00') }))).toBe('replied');
    expect(outcomeOf(message('b', { bouncedAt: at('2026-11-20T10:05:00'), repliedAt: at('2026-11-21T09:00:00') }))).toBe('bounced');
    expect(outcomeOf(message('c', { openedAt: at('2026-11-20T11:00:00') }))).toBe('opened');
    expect(outcomeOf(message('d'))).toBe('sent');
    expect(outcomeOf(message('e', { status: 'failed', sentAt: null }))).toBe('failed');
    expect(outcomeOf(message('f', { status: 'suppressed', sentAt: null }))).toBe('leftOut');
    expect(outcomeOf(message('g', { status: 'queued', sentAt: null }))).toBe('waiting');
    expect(outcomeOf(message('h', { status: 'sending', sentAt: null }))).toBe('waiting');
  });

  it('does not count an open that a mail program made by itself as a person opening it', () => {
    expect(outcomeOf(message('a', { openedAt: at('2026-11-20T10:00:05'), openWasPrefetch: true }))).toBe('sent');
  });

  it('is counted for everybody, each person once, in a fixed order', () => {
    const counts = outcomeCounts([
      message('a', { repliedAt: at('2026-11-21T09:00:00') }), message('b', { openedAt: at('2026-11-20T11:00:00') }), message('c'), message('d'),
      message('e', { status: 'failed', sentAt: null }), message('f', { status: 'queued', sentAt: null }),
    ]);
    expect(counts).toEqual({ replied: 1, opened: 1, sent: 2, bounced: 0, failed: 1, leftOut: 0, waiting: 1 });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(6);
    expect(OUTCOMES.map((o) => o.key)).toEqual(['replied', 'opened', 'sent', 'bounced', 'failed', 'leftOut', 'waiting']);
  });
});

describe('the people of a campaign, narrowed', () => {
  const people = [
    message('elena', { repliedAt: at('2026-11-21T09:00:00') }), message('tom', { openedAt: at('2026-11-20T11:00:00') }),
    message('dana'), message('priya', { status: 'failed', sentAt: null, toName: 'Priya Nair' }),
  ];

  it('by what happened to them', () => {
    expect(filterRecipients(people, 'all', '').map((m) => m.id)).toEqual(['elena', 'tom', 'dana', 'priya']);
    expect(filterRecipients(people, 'replied', '').map((m) => m.id)).toEqual(['elena']);
    expect(filterRecipients(people, 'sent', '').map((m) => m.id)).toEqual(['dana']);
    expect(filterRecipients(people, 'failed', '').map((m) => m.id)).toEqual(['priya']);
  });

  it('and by a part of their address or name, whatever the capitals', () => {
    expect(filterRecipients(people, 'all', ' TOM@ ').map((m) => m.id)).toEqual(['tom']);
    expect(filterRecipients(people, 'all', 'nair').map((m) => m.id)).toEqual(['priya']);
    expect(filterRecipients(people, 'replied', 'tom')).toEqual([]);
  });
});

describe('a campaign over time', () => {
  it('is by the day when it ran over several days', () => {
    const line = campaignTimeline([
      message('a', { sentAt: at('2026-11-20T10:00:00'), openedAt: at('2026-11-20T15:00:00'), repliedAt: at('2026-11-22T09:00:00') }),
      message('b', { sentAt: at('2026-11-20T10:01:00') }),
      message('c', { sentAt: at('2026-11-21T10:00:00'), bouncedAt: at('2026-11-21T10:02:00') }),
    ]);
    expect(line.unit).toBe('day');
    expect(line.points).toEqual([
      { label: 'Nov 20', sent: 2, opened: 1, replied: 0, bounced: 0 },
      { label: 'Nov 21', sent: 1, opened: 0, replied: 0, bounced: 1 },
      { label: 'Nov 22', sent: 0, opened: 0, replied: 1, bounced: 0 },
    ]);
  });

  it('has a place for a day on which nothing happened, so the days are even', () => {
    const line = campaignTimeline([message('a', { sentAt: at('2026-11-20T10:00:00'), repliedAt: at('2026-11-23T09:00:00') })]);
    expect(line.points.map((p) => p.label)).toEqual(['Nov 20', 'Nov 21', 'Nov 22', 'Nov 23']);
    expect(line.points[1]).toEqual({ label: 'Nov 21', sent: 0, opened: 0, replied: 0, bounced: 0 });
  });

  it('is by the hour when everything happened within a day and a half', () => {
    const line = campaignTimeline([
      message('a', { sentAt: at('2026-11-20T10:05:00'), openedAt: at('2026-11-20T10:40:00') }),
      message('b', { sentAt: at('2026-11-20T12:10:00'), repliedAt: at('2026-11-20T12:50:00') }),
    ]);
    expect(line.unit).toBe('hour');
    expect(line.points).toEqual([
      { label: '10:00', sent: 1, opened: 1, replied: 0, bounced: 0 },
      { label: '11:00', sent: 0, opened: 0, replied: 0, bounced: 0 },
      { label: '12:00', sent: 1, opened: 0, replied: 1, bounced: 0 },
    ]);
  });

  it('leaves out opens a mail program made by itself, and has nothing to show before anything was sent', () => {
    expect(campaignTimeline([message('a', { openedAt: at('2026-11-20T10:00:05'), openWasPrefetch: true })]).points).toEqual([{ label: '10:00', sent: 1, opened: 0, replied: 0, bounced: 0 }]);
    expect(campaignTimeline([message('a', { status: 'queued', sentAt: null })]).points).toEqual([]);
    expect(campaignTimeline([]).points).toEqual([]);
  });

  it('does not grow without end for a campaign that ran for months', () => {
    const line = campaignTimeline([message('a', { sentAt: at('2026-01-01T10:00:00') }), message('b', { sentAt: at('2026-11-20T10:00:00') })]);
    expect(line.points.length).toBeLessThanOrEqual(120);
    expect(line.points.reduce((sum, p) => sum + p.sent, 0)).toBe(2);
  });
});

describe('what landed in spam, as the warm-up measures it', () => {
  const box = (sent: number, spam: number) => ({ state: 'warming' as const, score: 90, days: 20, sent, spam, spamPercent: sent ? Math.round((spam / sent) * 1000) / 10 : null, ready: true });

  it('adds up the warm-up emails of every mailbox, and how many of them landed in spam', () => {
    expect(warmupSpam({ linked: true, problem: null, periodDays: 14, mailboxes: { a: box(120, 3), b: box(80, 2) } } as never)).toEqual({ sent: 200, spam: 5, percent: 2.5, days: 14 });
  });

  it('is not known while warm-up is not connected, has a problem, or has sent nothing', () => {
    expect(warmupSpam(null)).toBeNull();
    expect(warmupSpam({ linked: false, problem: null, periodDays: 14, mailboxes: {} } as never)).toBeNull();
    expect(warmupSpam({ linked: true, problem: 'The key was refused.', periodDays: 14, mailboxes: { a: box(10, 1) } } as never)).toBeNull();
    expect(warmupSpam({ linked: true, problem: null, periodDays: 14, mailboxes: { a: box(0, 0) } } as never)).toBeNull();
  });
});
