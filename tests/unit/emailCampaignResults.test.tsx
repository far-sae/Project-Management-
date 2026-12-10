// What the Email page shows after a campaign was sent: figures in words, a
// summary of all campaigns, and for one campaign what happened to each person.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { EmailCampaign, EmailMessage } from '@/lib/email/types';

const h = vi.hoisted(() => ({ listCampaigns: vi.fn(), listMessages: vi.fn(), unsubscribes: vi.fn(), chart: [] as unknown[] }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
// The charts need a real browser to measure themselves; here only what they are given is looked at.
vi.mock('@/components/dashboards/StackedBar', () => ({
  StackedBar: (props: { data: Array<{ label: string }>; series: Array<{ name: string }> }) => {
    h.chart.push(props);
    return <div data-testid="chart">{props.data.map((d) => d.label).join('|')} :: {props.series.map((s) => s.name).join(',')}</div>;
  },
}));
vi.mock('@/services/supabase/config', () => ({ supabase: { from: () => ({}) } }));
vi.mock('@/services/supabase/email', async (original) => ({
  ...(await original<typeof import('@/services/supabase/email')>()),
  listCampaigns: h.listCampaigns, listMessages: h.listMessages,
}));
vi.mock('@/services/supabase/emailCampaignResults', () => ({ countCampaignUnsubscribes: h.unsubscribes }));
vi.mock('@/components/email/FullEmailDialog', () => ({ FullEmailDialog: (props: { messageId: string | null }) => (props.messageId ? <div data-testid="full-email">{props.messageId}</div> : null) }));

import { CampaignsTab } from '@/components/email/CampaignsTab';

const campaign = (id: string, name: string, over: Partial<EmailCampaign> = {}) => ({
  id, organizationId: 'o', workspaceId: 'w', createdBy: 'u', accountId: null, kind: 'bulk', name, subject: 'Hello', bodyHtml: '<p>x</p>',
  status: 'paused', scheduledAt: null, queuedCount: 100, sentCount: 80, failedCount: 5, suppressedCount: 4, repliedCount: 8, openedCount: 40,
  openedPrefetchCount: 10, templateId: null, bouncedCount: 2, createdAt: new Date('2026-11-20T10:00:00Z'), ...over,
}) as unknown as EmailCampaign;
const at = (iso: string) => new Date(iso);
const person = (id: string, over: Partial<EmailMessage> = {}): EmailMessage => ({
  id, campaignId: 'c1', organizationId: 'o', contactId: null, toEmail: `${id}@northwind.example`, toName: null, mergeData: {}, status: 'sent', attempts: 1, lastError: null,
  sentAt: at('2026-11-20T10:00:00'), repliedAt: null, bouncedAt: null, openedAt: null, lastOpenedAt: null, openCount: 0, openWasPrefetch: false, ...over,
});
const PEOPLE = [
  person('elena', { toName: 'Elena Rossi', repliedAt: at('2026-11-22T09:00:00'), openedAt: at('2026-11-20T15:00:00') }),
  person('tom', { openedAt: at('2026-11-21T08:00:00') }),
  person('dana'),
  person('priya', { bouncedAt: at('2026-11-20T10:02:00') }),
  person('sam', { status: 'failed', sentAt: null, lastError: 'Mailbox refused the message' }),
];

const show = async (campaigns: EmailCampaign[], people: EmailMessage[] = PEOPLE) => {
  h.listCampaigns.mockResolvedValue(campaigns);
  h.listMessages.mockResolvedValue(people);
  render(<CampaignsTab orgId="o" workspaceId="w" onNewCampaign={() => undefined} />);
  await screen.findByText(campaigns[0].name);
};
const card = (name: string) => screen.getByText(name).closest('[data-campaign]') as HTMLElement;
const figure = (root: HTMLElement, label: string) => {
  const term = within(root).getAllByText(label).find((el) => el.tagName === 'DT');
  return term?.parentElement?.textContent ?? null;
};
const openResults = async (name: string) => {
  fireEvent.click(within(card(name)).getByText(name));
  return screen.findByRole('region', { name: `Results of ${name}` });
};

beforeEach(() => {
  for (const fn of [h.listCampaigns, h.listMessages, h.unsubscribes]) fn.mockReset();
  h.unsubscribes.mockResolvedValue(3);
  h.chart.length = 0;
});
afterEach(cleanup);

describe('a campaign in the list', () => {
  it('says its figures in words, with what each is a share of', async () => {
    await show([campaign('c1', 'Spring news')]);
    const row = card('Spring news');
    expect(figure(row, 'Sent')).toBe('Sent80of 100');
    expect(figure(row, 'Replied')).toBe('Replied810%');
    expect(figure(row, 'Opened')).toBe('Opened4050% · +10 auto');
    expect(figure(row, 'Bounced')).toBe('Bounced22.5%');
    expect(figure(row, 'Failed')).toBe('Failed5');
    expect(figure(row, 'Left out')).toBe('Left out4');
    expect(figure(row, 'Still to send')).toBe('Still to send15');
    // No more single letters that have to be guessed.
    expect(row.textContent).not.toMatch(/\bQ \d|\bS \d|\bR \d|\bB \d/);
  });

  it('leaves out what did not happen, and shows no rate before anything is sent', async () => {
    await show([campaign('c1', 'Not started', { status: 'draft', queuedCount: 20, sentCount: 0, failedCount: 0, suppressedCount: 0, repliedCount: 0, openedCount: 0, openedPrefetchCount: 0, bouncedCount: 0 })]);
    const row = card('Not started');
    expect(figure(row, 'Replied')).toBe('Replied0–');
    expect(within(row).queryByText('Failed')).toBeNull();
    expect(within(row).queryByText('Left out')).toBeNull();
  });

  it('shows how far it has got while there is something left to send', async () => {
    await show([campaign('c1', 'Going out', { status: 'sending' }), campaign('c2', 'Done', { status: 'sent' })]);
    expect(within(card('Going out')).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('85');
    expect(within(card('Done')).queryByRole('progressbar')).toBeNull();
    // Finished: what it did not send, it will not send, so nothing is said to be waiting.
    expect(within(card('Done')).queryByText('Still to send')).toBeNull();
  });
});

describe('all campaigns together', () => {
  it('are added up above the list, the rates on the sums', async () => {
    await show([campaign('c1', 'Spring news'), campaign('c2', 'Winter sale', { status: 'sending', queuedCount: 50, sentCount: 20, failedCount: 0, repliedCount: 2, openedCount: 5, openedPrefetchCount: 0, bouncedCount: 3 })]);
    const summary = screen.getByLabelText('All campaigns together');
    expect(figure(summary, 'Campaigns')).toBe('Campaigns21 active · 1 paused');
    expect(screen.getByText('Winter sale')).toBeTruthy();
    expect(figure(summary, 'Delivered')).toBe('Delivered95of 100 sent');
    // 30 of the campaign that is going out; the 15 of the paused one wait for a person.
    expect(figure(summary, 'Not sent')).toBe('Not sent30waiting for their turn · 15 more in paused campaigns and drafts');
    expect(figure(summary, 'Replies')).toBe('Replies1010% of sent');
    expect(figure(summary, 'Bounced')).toBe('Bounced55% of sent · not charged');
  });
});

describe('the results of one campaign', () => {
  it('open under the campaign, with every figure in words', async () => {
    await show([campaign('c1', 'Spring news')]);
    const results = await openResults('Spring news');
    expect(h.listMessages).toHaveBeenCalledWith('c1');
    expect(figure(results, 'People')).toBe('People100in this campaign');
    expect(figure(results, 'Still to send')).toBe('Still to send15not sent yet');
    // Sent and did not come back: 80 sent, 2 bounced.
    expect(figure(results, 'Delivered')).toBe('Delivered7898% of sent');
    expect(figure(results, 'Replied')).toBe('Replied810% of sent');
    expect(figure(results, 'Opened')).toBe('Opened4050% of sent · +10 automatic');
    await waitFor(() => expect(figure(results, 'Unsubscribed')).toBe('Unsubscribed34 left out before sending'));
    expect(h.unsubscribes).toHaveBeenCalledWith('c1');
  });

  it('show a dash for unsubscribes that could not be counted, never a zero that is not known', async () => {
    h.unsubscribes.mockResolvedValue(null);
    await show([campaign('c1', 'Spring news')]);
    const results = await openResults('Spring news');
    await waitFor(() => expect(h.unsubscribes).toHaveBeenCalled());
    expect(figure(results, 'Unsubscribed')).toContain('–');
  });

  it('say what happened to each person, each counted once', async () => {
    await show([campaign('c1', 'Spring news')]);
    const results = await openResults('Spring news');
    const section = await within(results).findByRole('region', { name: 'What happened to each person' });
    expect(within(section).getByRole('img').getAttribute('aria-label')).toBe('Replied 1, Opened 1, Sent, not opened 1, Bounced 1, Failed 1');
    expect(section.textContent).toContain('Replied1 · 20%');
  });

  it('draw what happened over time, by the day for a campaign of several days', async () => {
    await show([campaign('c1', 'Spring news')]);
    const results = await openResults('Spring news');
    const section = await within(results).findByRole('region', { name: 'Over time' });
    expect(within(section).getByTestId('chart').textContent).toBe('Nov 20|Nov 21|Nov 22 :: Sent,Opened,Replied,Bounced');
    expect(section.textContent).toContain('by the day');
  });

  it('list the people, with when each email was sent and what came back', async () => {
    await show([campaign('c1', 'Spring news')]);
    const results = await openResults('Spring news');
    const list = await within(results).findByRole('list', { name: 'People of this campaign' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(5);
    expect(rows[0].textContent).toContain('Elena Rossi · elena@northwind.example');
    expect(rows[0].textContent).toContain('Sent Nov 20, 10:00 · replied Nov 22, 09:00 · opened Nov 20, 15:00');
    expect(rows[4].textContent).toContain('Mailbox refused the message');
    expect(rows[4].textContent).toContain('Not sent yet');
  });

  it('narrow the people by what happened to them, and by a search', async () => {
    await show([campaign('c1', 'Spring news')]);
    const results = await openResults('Spring news');
    const chips = await within(results).findByRole('group', { name: 'Show' });
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['All 5', 'Replied 1', 'Opened 1', 'Sent, not opened 1', 'Bounced 1', 'Failed 1']);
    fireEvent.click(within(chips).getByRole('button', { name: 'Bounced 1' }));
    const list = within(results).getByRole('list', { name: 'People of this campaign' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(list.textContent).toContain('priya@northwind.example');
    fireEvent.click(within(chips).getByRole('button', { name: 'All 5' }));
    fireEvent.change(within(results).getByLabelText('Search the people of this campaign'), { target: { value: 'rossi' } });
    expect(within(within(results).getByRole('list', { name: 'People of this campaign' })).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.change(within(results).getByLabelText('Search the people of this campaign'), { target: { value: 'nobody' } });
    expect(within(results).getByText('Nobody matches.')).toBeTruthy();
  });

  it('open the full email that went to one person', async () => {
    await show([campaign('c1', 'Spring news')]);
    const results = await openResults('Spring news');
    fireEvent.click(await within(results).findByRole('button', { name: 'View the email to tom@northwind.example' }));
    expect(screen.getByTestId('full-email').textContent).toBe('tom');
  });

  it('list 25 people at a time, with no day to choose', async () => {
    const many = Array.from({ length: 30 }, (_, i) => person(`person${String(i + 1).padStart(2, '0')}`));
    await show([campaign('c1', 'Spring news')], many);
    const results = await openResults('Spring news');
    const rows = () => within(within(results).getByRole('list', { name: 'People of this campaign' })).getAllByRole('listitem');
    await waitFor(() => expect(rows()).toHaveLength(25));
    expect(within(results).queryByLabelText('Show a day')).toBeNull();
    // The chips still count everybody.
    expect(within(within(results).getByRole('group', { name: 'Show' })).getAllByRole('button')[0].textContent).toBe('All 30');
    fireEvent.click(within(within(results).getByRole('navigation', { name: 'Pages of people' })).getByRole('button', { name: /Next/ }));
    expect(rows()).toHaveLength(5);
    expect(rows()[0].textContent).toContain('person26@northwind.example');
  });

  it('say so when the campaign has nobody in it', async () => {
    await show([campaign('c1', 'Empty one', { queuedCount: 0, sentCount: 0, failedCount: 0 })], []);
    const results = await openResults('Empty one');
    expect(await within(results).findByText('No recipients queued.')).toBeTruthy();
    expect(within(results).queryByRole('region', { name: 'Over time' })).toBeNull();
  });
});

describe('the list of campaigns', () => {
  // Newest first, one a day at noon: 12 December down to 1 December.
  const MANY = Array.from({ length: 12 }, (_, i) => campaign(`c${i}`, `Campaign ${String(12 - i).padStart(2, '0')}`, {
    createdAt: new Date(2026, 11, 12 - i, 12, 0),
  }));
  const shown = () => Array.from(document.querySelectorAll('[data-campaign]')).map((el) => el.getAttribute('data-campaign'));

  it('shows ten campaigns at a time, and still adds up all of them', async () => {
    await show(MANY);
    expect(shown()).toHaveLength(10);
    expect(figure(screen.getByLabelText('All campaigns together'), 'Campaigns')).toBe('Campaigns120 active · 12 paused');
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Pages of campaigns' })).getByRole('button', { name: /Next/ }));
    expect(shown()).toEqual(['c10', 'c11']);
  });

  it('shows only the campaigns made on the day chosen', async () => {
    await show(MANY);
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-12-03' } });
    expect(shown()).toEqual(['c9']);
    expect(screen.getByText('Campaign 03')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-11-03' } });
    expect(screen.getByText('No campaign was made on 3 Nov 2026.')).toBeTruthy();
  });
});
