// "Why it is not sending", on the lists of campaigns and sequences: one plain
// line under the ones that are not going out, and nothing under the ones that are.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { EmailCampaign, EmailSequence, MailboxHealth } from '@/lib/email/types';
import type { SendingState } from '@/lib/email/whyNotSending';

const h = vi.hoisted(() => ({
  listCampaigns: vi.fn(),
  listSequences: vi.fn(),
  listSequenceStats: vi.fn(),
  state: null as unknown,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/dashboards/StackedBar', () => ({ StackedBar: () => null }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: null, drop: null, refresh: () => undefined }) }));
vi.mock('@/hooks/useSendingState', () => ({ useSendingState: () => ({ state: h.state, refresh: () => undefined }) }));
vi.mock('@/services/email/warmup', () => ({ warmupStatus: () => Promise.resolve(null) }));
vi.mock('@/services/supabase/email', () => ({
  listCampaigns: h.listCampaigns, listMessages: vi.fn(), pauseCampaign: vi.fn(), resumeCampaign: vi.fn(), deleteCampaign: vi.fn(),
}));
vi.mock('@/services/supabase/emailSequences', () => ({
  listSequences: h.listSequences, listSequenceStats: h.listSequenceStats, countStepsWaitingOnPausedMailbox: () => Promise.resolve(0),
  listStepCounts: vi.fn(), listEnrollmentCounts: vi.fn(), listSequenceDeliveryCounts: vi.fn(), createSequence: vi.fn(), updateSequence: vi.fn(),
}));
vi.mock('@/components/email/SequenceEditor', () => ({ SequenceEditor: () => null }));

import { CampaignsTab } from '@/components/email/CampaignsTab';
import { SequencesTab } from '@/components/email/SequencesTab';

// Wednesday 2 December 2026, 10:00 in London: inside the sending hours.
const NOW = new Date('2026-12-02T10:00:00Z');
const box = (over: Partial<MailboxHealth> = {}): MailboxHealth => ({
  id: 'box-1', label: 'Sales', fromEmail: 'tom@northwind.example', isActive: true, pausedReason: null, status: 'active',
  consecutiveFailures: 0, lastSentAt: null, effectiveLimit: 50, sentToday: 10, ...over,
});
const state = (over: Partial<SendingState> = {}): SendingState => ({
  mailboxes: [box()], window: { enabled: true, startHour: 9, endHour: 17, days: [1, 2, 3, 4, 5], timezone: 'Europe/London' }, outOfCredits: false, now: NOW, ...over,
});

const campaign = (id: string, name: string, over: Partial<EmailCampaign> = {}): EmailCampaign => ({
  id, organizationId: 'o', workspaceId: 'w', createdBy: 'u1', accountId: null, kind: 'bulk', name, subject: 'Hello', bodyHtml: '<p>Hi</p>',
  status: 'sending', scheduledAt: null, queuedCount: 20, sentCount: 5, failedCount: 0, suppressedCount: 0, repliedCount: 0, openedCount: 0,
  openedPrefetchCount: 0, templateId: null, bouncedCount: 0, createdAt: new Date('2026-12-01T09:00:00Z'), ...over,
});
const sequence = (id: string, name: string, status: EmailSequence['status']): EmailSequence => ({
  id, organizationId: 'o', workspaceId: 'w', createdBy: 'u1', name, status, createdAt: new Date('2026-12-01T09:00:00Z'), updatedAt: new Date('2026-12-01T09:00:00Z'),
});
const stats = (people: number, active: number) => ({
  steps: 2, people, active, paused: 0, finished: people - active, replied: 0, bounced: 0, unsubscribed: 0, stopped: 0, sent: 0, delivered: 0, opened: 0, clicked: 0, repliedMessages: 0,
});

const line = (name: string): string | null =>
  (screen.getByText(name).closest('[data-campaign], tr') as HTMLElement).querySelector('[data-not-sending]')?.getAttribute('data-not-sending') ?? null;

beforeEach(() => {
  for (const fn of [h.listCampaigns, h.listSequences, h.listSequenceStats]) fn.mockReset();
  h.state = state();
});
afterEach(cleanup);

describe('the campaigns list', () => {
  const list = [
    campaign('c1', 'Going out'),
    campaign('c2', 'Held by me', { status: 'paused' }),
    campaign('c3', 'Prepared in Claude', { status: 'draft', sentCount: 0 }),
    campaign('c4', 'All done', { status: 'sent', queuedCount: 0, sentCount: 20 }),
  ];

  it('says why under each campaign that is not sending, and nothing under one that is', async () => {
    h.listCampaigns.mockResolvedValue(list);
    render(<MemoryRouter><CampaignsTab orgId="o" workspaceId="w" onNewCampaign={() => undefined} /></MemoryRouter>);
    await screen.findByText('Going out');
    expect(line('Going out')).toBeNull();
    expect(line('Held by me')).toBe('paused_by_you');
    expect(screen.getByText('Paused by you. Press Resume to send the rest.')).toBeTruthy();
    expect(line('Prepared in Claude')).toBe('waiting_for_yes');
    expect(line('All done')).toBe('everyone_emailed');
  });

  it('names the mailbox problem with the fix, and never the mail server’s own words', async () => {
    h.state = state({ mailboxes: [box({ isActive: false, status: 'error', consecutiveFailures: 3, pausedReason: '535 5.7.8 Username and Password not accepted' })] });
    h.listCampaigns.mockResolvedValue(list);
    render(<MemoryRouter><CampaignsTab orgId="o" workspaceId="w" onNewCampaign={() => undefined} /></MemoryRouter>);
    await screen.findByText('Going out');
    expect(line('Going out')).toBe('mailbox_paused_failures');
    expect(screen.getByText(/Check its password on the Accounts tab, then resume it\./)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/535|Username and Password/);
    // A campaign paused by a person keeps its own reason.
    expect(line('Held by me')).toBe('paused_by_you');
  });

  it('says when the day’s limit is reached and that it goes on tomorrow', async () => {
    h.state = state({ mailboxes: [box({ sentToday: 50 })] });
    h.listCampaigns.mockResolvedValue(list);
    render(<MemoryRouter><CampaignsTab orgId="o" workspaceId="w" onNewCampaign={() => undefined} /></MemoryRouter>);
    await screen.findByText('Going out');
    expect(line('Going out')).toBe('daily_limit');
    expect(screen.getByText('Today’s sending limit is reached (50 of 50). It goes on by itself tomorrow.')).toBeTruthy();
  });
});

describe('the sequences list', () => {
  it('says why under each sequence that is not sending', async () => {
    h.listSequences.mockResolvedValue([sequence('s1', 'Autumn outreach', 'active'), sequence('s2', 'Winter outreach', 'draft'), sequence('s3', 'Spring outreach', 'active'), sequence('s4', 'Old outreach', 'paused')]);
    h.listSequenceStats.mockResolvedValue({ s1: stats(8, 5), s2: stats(0, 0), s3: stats(0, 0), s4: stats(4, 2) });
    render(<MemoryRouter><SequencesTab orgId="o" workspaceId="w" /></MemoryRouter>);
    await screen.findByText('Autumn outreach');
    expect(line('Autumn outreach')).toBeNull();
    expect(line('Winter outreach')).toBe('waiting_for_yes');
    expect(line('Spring outreach')).toBe('no_people');
    expect(screen.getByText('Nobody is in this sequence yet. Add people to start.')).toBeTruthy();
    expect(line('Old outreach')).toBe('paused_by_you');
  });

  it('says when no mailbox is connected', async () => {
    h.state = state({ mailboxes: [] });
    h.listSequences.mockResolvedValue([sequence('s1', 'Autumn outreach', 'active')]);
    h.listSequenceStats.mockResolvedValue({ s1: stats(8, 5) });
    render(<MemoryRouter><SequencesTab orgId="o" workspaceId="w" /></MemoryRouter>);
    await screen.findByText('Autumn outreach');
    expect(line('Autumn outreach')).toBe('no_mailbox');
    expect(screen.getByText(/No mailbox is connected\. Connect one on the Accounts tab\./)).toBeTruthy();
  });
});
