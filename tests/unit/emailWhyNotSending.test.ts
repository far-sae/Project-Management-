// @vitest-environment node
// "Why it is not sending": one plain line for a campaign or a sequence that is
// not going out, with the reason and what to do about it.
import { describe, expect, it } from 'vitest';
import type { MailboxHealth, SendWindow } from '@/lib/email/types';
import { whyCampaignNotSending, whySequenceNotSending, type SendingState } from '@/lib/email/whyNotSending';

// Wednesday 2 December 2026, 10:00 in London.
const NOW = new Date('2026-12-02T10:00:00Z');
const HOURS: SendWindow = { enabled: true, startHour: 9, endHour: 17, days: [1, 2, 3, 4, 5], timezone: 'Europe/London' };

const box = (over: Partial<MailboxHealth> = {}): MailboxHealth => ({
  id: 'box-1', label: 'Sales', fromEmail: 'tom@northwind.example', isActive: true, pausedReason: null, status: 'active',
  consecutiveFailures: 0, lastSentAt: null, effectiveLimit: 50, sentToday: 10, ...over,
});
const state = (over: Partial<SendingState> = {}): SendingState => ({ mailboxes: [box()], window: HOURS, outOfCredits: false, now: NOW, ...over });
const campaign = (over: Partial<Parameters<typeof whyCampaignNotSending>[0]> = {}) => ({ status: 'sending' as const, accountId: null, scheduledAt: null, queuedCount: 12, ...over });
const sequence = (over: Partial<Parameters<typeof whySequenceNotSending>[0]> = {}) => ({ status: 'active' as const, ...over });
const PEOPLE = { total: 8, active: 5, paused: 0 };

describe('why a campaign is not sending', () => {
  it('says nothing while it is going out', () => {
    expect(whyCampaignNotSending(campaign(), state())).toBeNull();
  });

  it('paused by you', () => {
    expect(whyCampaignNotSending(campaign({ status: 'paused' }), state())).toMatchObject({ reason: 'paused_by_you', line: 'Paused by you. Press Resume to send the rest.' });
  });

  it('waiting for your yes', () => {
    const why = whyCampaignNotSending(campaign({ status: 'draft' }), state());
    expect(why?.reason).toBe('waiting_for_yes');
    expect(why?.line).toMatch(/^Waiting for your yes\./);
  });

  it('planned for later', () => {
    const why = whyCampaignNotSending(campaign({ status: 'scheduled', scheduledAt: new Date('2026-12-04T09:00:00Z') }), state());
    expect(why).toMatchObject({ reason: 'scheduled', tone: 'info' });
    expect(why?.line).toMatch(/^Planned to start on 4 Dec 2026/);
  });

  it('everybody already emailed', () => {
    expect(whyCampaignNotSending(campaign({ status: 'sent', queuedCount: 0 }), state())).toMatchObject({ reason: 'everyone_emailed', tone: 'info' });
    // Going out with nothing waiting: it is about to close, so no mailbox or hours reason is given.
    expect(whyCampaignNotSending(campaign({ queuedCount: 0 }), state({ mailboxes: [] }))).toBeNull();
  });

  it('no mailbox connected', () => {
    expect(whyCampaignNotSending(campaign(), state({ mailboxes: [] }))).toMatchObject({
      reason: 'no_mailbox', tone: 'warning', line: 'No mailbox is connected. Connect one on the Accounts tab.',
    });
  });

  it('the mailbox it sends from was removed', () => {
    expect(whyCampaignNotSending(campaign({ accountId: 'gone' }), state())?.reason).toBe('no_mailbox');
  });

  it('mailbox paused for bounces, without the raw reason', () => {
    const paused = box({ isActive: false, pausedReason: "Paused automatically: 12% of the last 200 messages bounced, over this mailbox's 8% limit. Clean the list, then resume it." });
    const why = whyCampaignNotSending(campaign(), state({ mailboxes: [paused] }));
    expect(why).toMatchObject({ reason: 'mailbox_paused_bounces', tone: 'warning' });
    expect(why?.line).toBe('The mailbox tom@northwind.example is paused: too many emails bounced. Clean your list, then resume the mailbox on the Accounts tab.');
  });

  it('mailbox paused after failed sends: never the raw error', () => {
    const failed = box({ isActive: false, status: 'error', consecutiveFailures: 3, pausedReason: '535 5.7.8 Username and Password not accepted' });
    const why = whyCampaignNotSending(campaign(), state({ mailboxes: [failed] }));
    expect(why?.reason).toBe('mailbox_paused_failures');
    expect(why?.line).not.toMatch(/535|Username/);
    expect(why?.line).toMatch(/Accounts tab/);
  });

  it('mailbox switched off, and mailbox not checked yet', () => {
    expect(whyCampaignNotSending(campaign(), state({ mailboxes: [box({ isActive: false })] }))?.reason).toBe('mailbox_off');
    expect(whyCampaignNotSending(campaign(), state({ mailboxes: [box({ status: 'unverified' })] }))?.reason).toBe('mailbox_not_checked');
  });

  it('looks only at the mailbox the campaign is tied to', () => {
    const boxes = [box({ id: 'a', isActive: false }), box({ id: 'b', fromEmail: 'elena@northwind.example' })];
    expect(whyCampaignNotSending(campaign({ accountId: 'a' }), state({ mailboxes: boxes }))?.reason).toBe('mailbox_off');
    expect(whyCampaignNotSending(campaign({ accountId: 'b' }), state({ mailboxes: boxes }))).toBeNull();
    // Any mailbox may send it: one working mailbox is enough.
    expect(whyCampaignNotSending(campaign(), state({ mailboxes: boxes }))).toBeNull();
  });

  it('speaks of all of them when several mailboxes cannot send', () => {
    const boxes = [box({ id: 'a', isActive: false }), box({ id: 'b', isActive: false })];
    expect(whyCampaignNotSending(campaign(), state({ mailboxes: boxes }))?.line).toBe('None of your 2 mailboxes can send. Open the Accounts tab to switch them on or fix them.');
  });

  it('out of credits', () => {
    expect(whyCampaignNotSending(campaign(), state({ outOfCredits: true }))).toMatchObject({
      reason: 'out_of_credits', line: 'Your team is out of credits. The emails go out when your team has credits again.',
    });
  });

  it('daily limit reached: it resumes tomorrow', () => {
    const why = whyCampaignNotSending(campaign(), state({ mailboxes: [box({ sentToday: 50 })] }));
    expect(why).toMatchObject({ reason: 'daily_limit', tone: 'info', line: 'Today’s sending limit is reached (50 of 50). It goes on by itself tomorrow.' });
  });

  it('outside sending hours', () => {
    const night = new Date('2026-12-02T22:00:00Z');
    const why = whyCampaignNotSending(campaign(), state({ now: night }));
    expect(why).toMatchObject({ reason: 'outside_hours', tone: 'info' });
    expect(why?.line).toBe('Outside your sending hours (09:00 to 17:00, Mon, Tue, Wed, Thu, Fri, Europe/London). It goes on by itself.');
    expect(whyCampaignNotSending(campaign(), state({ now: night, window: { ...HOURS, enabled: false } }))).toBeNull();
  });

  it('names what a person has to fix before what passes by itself', () => {
    const night = new Date('2026-12-02T22:00:00Z');
    expect(whyCampaignNotSending(campaign(), state({ now: night, mailboxes: [], outOfCredits: true }))?.reason).toBe('no_mailbox');
    expect(whyCampaignNotSending(campaign(), state({ now: night, outOfCredits: true, mailboxes: [box({ sentToday: 50 })] }))?.reason).toBe('out_of_credits');
    expect(whyCampaignNotSending(campaign(), state({ now: night, mailboxes: [box({ sentToday: 50 })] }))?.reason).toBe('daily_limit');
  });

  it('a planned campaign whose time has come is checked like one that is sending', () => {
    expect(whyCampaignNotSending(campaign({ status: 'scheduled', scheduledAt: new Date('2026-12-01T09:00:00Z') }), state({ mailboxes: [] }))?.reason).toBe('no_mailbox');
  });

  it('says nothing about mailboxes or hours it could not read', () => {
    expect(whyCampaignNotSending(campaign(), state({ mailboxes: null, window: null }))).toBeNull();
  });

  it('leaves a campaign that failed to its own line', () => {
    expect(whyCampaignNotSending(campaign({ status: 'failed' }), state())).toBeNull();
  });
});

describe('why a sequence is not sending', () => {
  it('says nothing while it is on and people are in it', () => {
    expect(whySequenceNotSending(sequence(), PEOPLE, state())).toBeNull();
  });

  it('not turned on yet, paused by you, archived', () => {
    expect(whySequenceNotSending(sequence({ status: 'draft' }), PEOPLE, state())).toMatchObject({ reason: 'waiting_for_yes', line: 'Waiting for your yes. Turn it on to start sending.' });
    expect(whySequenceNotSending(sequence({ status: 'paused' }), PEOPLE, state())).toMatchObject({ reason: 'paused_by_you', line: 'Paused by you. Turn it on to go on.' });
    expect(whySequenceNotSending(sequence({ status: 'archived' }), PEOPLE, state())).toBeNull();
  });

  it('nobody in it, and everybody already emailed', () => {
    expect(whySequenceNotSending(sequence(), { total: 0, active: 0, paused: 0 }, state())).toMatchObject({ reason: 'no_people', line: 'Nobody is in this sequence yet. Add people to start.' });
    expect(whySequenceNotSending(sequence(), { total: 8, active: 0, paused: 0 }, state())).toMatchObject({ reason: 'everyone_emailed', line: 'Everybody in it has finished or stopped. Add people to send more.' });
    expect(whySequenceNotSending(sequence(), { total: 8, active: 0, paused: 3 }, state())?.reason).toBe('paused_by_you');
  });

  it('the same mailbox, credits and hours reasons as a campaign', () => {
    expect(whySequenceNotSending(sequence(), PEOPLE, state({ mailboxes: [] }))?.reason).toBe('no_mailbox');
    expect(whySequenceNotSending(sequence(), PEOPLE, state({ outOfCredits: true }))?.reason).toBe('out_of_credits');
    expect(whySequenceNotSending(sequence(), PEOPLE, state({ mailboxes: [box({ sentToday: 50 })] }))?.reason).toBe('daily_limit');
    expect(whySequenceNotSending(sequence(), PEOPLE, state({ now: new Date('2026-12-02T22:00:00Z') }))?.reason).toBe('outside_hours');
  });

  it('its own days and hours', () => {
    const own = sequence({ scheduleEnabled: true, sendDays: [1, 2], sendStartHour: 9, sendEndHour: 12, timeZone: 'Europe/London' });
    const why = whySequenceNotSending(own, PEOPLE, state());
    expect(why).toMatchObject({ reason: 'outside_hours', line: 'Outside this sequence’s sending hours (09:00 to 12:00, Mon, Tue, Europe/London). It goes on by itself.' });
    // With each person's own time zone the page cannot know: it says nothing.
    expect(whySequenceNotSending({ ...own, usePersonTimeZone: true }, PEOPLE, state())).toBeNull();
  });
});
