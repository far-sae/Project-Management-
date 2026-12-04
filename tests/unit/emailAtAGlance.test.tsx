// The Email page's summary of all campaigns: what was delivered, what came
// back, what is still waiting (and why), what landed in spam, and how many
// campaigns are active or paused.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { EmailCampaign } from '@/lib/email/types';

const h = vi.hoisted(() => ({
  listCampaigns: vi.fn(), listMessages: vi.fn(), warmupStatus: vi.fn(),
  credits: null as null | Record<string, unknown>,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/dashboards/StackedBar', () => ({ StackedBar: () => null }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock('@/services/supabase/config', () => ({ supabase: { from: () => ({}) } }));
vi.mock('@/services/supabase/email', async (original) => ({
  ...(await original<typeof import('@/services/supabase/email')>()),
  listCampaigns: h.listCampaigns, listMessages: h.listMessages,
}));
vi.mock('@/services/email/warmup', () => ({ warmupStatus: h.warmupStatus }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: h.credits, refresh: () => undefined }) }));

import { CampaignsTab } from '@/components/email/CampaignsTab';

const campaign = (id: string, status: EmailCampaign['status'], over: Partial<EmailCampaign> = {}): EmailCampaign => ({
  id, organizationId: 'o', workspaceId: 'w', createdBy: 'u', accountId: null, kind: 'bulk' as EmailCampaign['kind'], name: `Campaign ${id}`, subject: 's', bodyHtml: '',
  status, scheduledAt: null, queuedCount: 100, sentCount: 80, failedCount: 5, suppressedCount: 0, repliedCount: 8, openedCount: 40, openedPrefetchCount: 0,
  templateId: null, bouncedCount: 2, createdAt: new Date('2026-11-20T10:00:00Z'), ...over,
});
const wallet = (over: Record<string, unknown> = {}) => ({ plan: 100, topup: 0, balance: 100, planGrant: 5000, periodEnd: null, tier: 'advanced', unlimited: false, enforced: true, costs: { email_sent: 0.1 }, ...over });
const box = (sent: number, spam: number) => ({ state: 'warming', score: 90, days: 20, sent, spam, spamPercent: 2.5, ready: true });

async function show(canManageCredits = true) {
  render(<MemoryRouter><CampaignsTab orgId="o" workspaceId="w" canManageCredits={canManageCredits} onNewCampaign={() => undefined} /></MemoryRouter>);
  return screen.findByLabelText('All campaigns together');
}
const tile = (strip: HTMLElement, label: string) => {
  const term = within(strip).getByText(label, { selector: 'dt' });
  return term.parentElement as HTMLElement;
};

beforeEach(() => {
  h.listCampaigns.mockReset().mockResolvedValue([campaign('a', 'sending'), campaign('b', 'paused', { queuedCount: 50, sentCount: 20, failedCount: 0, repliedCount: 2, bouncedCount: 3 })]);
  h.listMessages.mockReset().mockResolvedValue([]);
  h.warmupStatus.mockReset().mockResolvedValue({ linked: true, problem: null, periodDays: 14, mailboxes: { m1: box(120, 3), m2: box(80, 2) } });
  h.credits = wallet();
});
afterEach(cleanup);

describe('all campaigns together', () => {
  it('says what was delivered, what came back and was not charged, and how many campaigns are active or paused', async () => {
    const strip = await show();
    expect(tile(strip, 'Campaigns').textContent).toContain('2');
    expect(tile(strip, 'Campaigns').textContent).toContain('1 active · 1 paused');
    // 100 sent, 5 came back.
    expect(tile(strip, 'Delivered').textContent).toContain('95');
    expect(tile(strip, 'Delivered').textContent).toContain('of 100 sent');
    expect(tile(strip, 'Replies').textContent).toContain('10');
    expect(tile(strip, 'Bounced').textContent).toContain('5');
    expect(tile(strip, 'Bounced').textContent).toContain('not charged');
    expect(tile(strip, 'Failed').textContent).toContain('could not be sent · not charged');
  });

  it('says how many emails are not sent yet: those that wait for their turn, and apart from them those of paused campaigns and drafts', async () => {
    const strip = await show();
    // 15 of the campaign that is going out; the 30 of the paused one do not go out by themselves.
    expect(tile(strip, 'Not sent').textContent).toContain('15');
    expect(tile(strip, 'Not sent').textContent).toContain('waiting for their turn · 30 more in paused campaigns and drafts');
    expect(screen.queryByText(/out of credits/)).toBeNull();
  });

  it('says so, with a way to top up, when they wait because the team is out of credits', async () => {
    h.credits = wallet({ plan: 0, balance: 0.05 });
    const strip = await show();
    expect(tile(strip, 'Not sent').textContent).toContain('your team is out of credits');
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toContain('Your team is out of credits. 15 emails are waiting. They go out when your team has credits again.');
    expect(within(notice).getByRole('link', { name: 'Top up' }).getAttribute('href')).toBe('/settings?tab=subscription');
  });

  it('tells somebody who cannot buy credits to ask the owner, instead of sending them to a page with nothing on it', async () => {
    h.credits = wallet({ plan: 0, balance: 0 });
    await show(false);
    const notice = await screen.findByRole('status');
    expect(notice.textContent).toContain('Ask the owner of your team to top up.');
    expect(within(notice).queryByRole('link')).toBeNull();
  });

  it('says emails are held also when none of these campaigns is waiting: follow-ups of sequences wait too', async () => {
    h.credits = wallet({ plan: 0, balance: 0 });
    h.listCampaigns.mockResolvedValue([campaign('a', 'sent', { queuedCount: 80, sentCount: 80, failedCount: 0 })]);
    await show();
    expect((await screen.findByRole('status')).textContent).toContain('Your team is out of credits. Emails are not sent until your team has credits again.');
  });

  it('holds nothing back in words while credits are only counted, or for an account that never runs out', async () => {
    for (const credits of [wallet({ balance: 0, enforced: false }), wallet({ balance: 0, unlimited: true }), null]) {
      h.credits = credits;
      const strip = await show();
      expect(tile(strip, 'Not sent').textContent).toContain('waiting for their turn');
      expect(screen.queryByRole('status')).toBeNull();
      cleanup();
    }
  });

  it('says how much landed in spam, as the warm-up measured it', async () => {
    const strip = await show();
    await within(strip).findByText('2.5% of 200 warm-up emails, last 14 days');
    expect(tile(strip, 'Spam (warm-up)').textContent).toContain('5');
    expect(h.warmupStatus).toHaveBeenCalledWith('o', 'w');
  });

  it('says spam is not measured while warm-up is not connected, or could not be read', async () => {
    h.warmupStatus.mockResolvedValue({ linked: false, problem: null, periodDays: 14, mailboxes: {} });
    let strip = await show();
    expect(tile(strip, 'Spam (warm-up)').textContent).toContain('not measured: warm-up is not connected');
    cleanup();
    h.warmupStatus.mockRejectedValue(new Error('down'));
    strip = await show();
    expect(tile(strip, 'Spam (warm-up)').textContent).toContain('not measured');
  });
});
