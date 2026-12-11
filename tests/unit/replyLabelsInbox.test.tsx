// Labels on replies, in the Email inbox and the CRM inbox: the pill, the
// filter, the Label button (the AI reads one reply) and a label by hand.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReplyRow } from '@/lib/email/replies';
import type { ReplyLabelView } from '@/services/replyLabels';

const h = vi.hoisted(() => ({
  listReplies: vi.fn(),
  listLeadEmailReplies: vi.fn(),
  listReplyLabels: vi.fn(),
  labelReplyWithAi: vi.fn(),
  setReplyLabel: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock('@/services/supabase/emailReplies', () => ({ listReplies: h.listReplies, loadSentEmail: vi.fn(), loadReplyText: vi.fn() }));
vi.mock('@/services/supabase/crmHub/leadEmailReplies', () => ({ listLeadEmailReplies: h.listLeadEmailReplies, loadLeadEmailReply: vi.fn() }));
vi.mock('@/services/replyLabels', () => ({ listReplyLabels: h.listReplyLabels, labelReplyWithAi: h.labelReplyWithAi, setReplyLabel: h.setReplyLabel }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: { costs: { ai_short: 2 } }, drop: null, refresh: () => undefined }) }));
vi.mock('sonner', () => ({ toast: { error: h.toastError, success: vi.fn() } }));

import { RepliesTab } from '@/components/email/RepliesTab';

const row = (id: string, who: string, over: Partial<ReplyRow> = {}): ReplyRow => ({
  id, messageId: `m-${id}`, who, address: `${who.split(' ')[0].toLowerCase()}@harbour.example`, automatic: false,
  answered: 'Autumn offer', subject: 'A thought for Harbour Dental', mailbox: 'Sales (tom@northwind.example)', contactId: `lead-${id}`,
  at: new Date('2026-12-01T10:00:00Z'), ...over,
});
const view = (replyId: string, over: Partial<ReplyLabelView> = {}): ReplyLabelView => ({
  source: 'campaign', replyId, label: 'interested', setBy: 'ai', quote: null, suppressedAt: null,
  labelledAt: '2026-12-01T10:05:00Z', replyAt: '2026-12-01T10:00:00Z', contactId: `lead-${replyId}`, ...over,
});

const ROWS = [row('e1', 'Elena Rossi'), row('e2', 'Tom Okafor'), row('e3', 'Priya Nair', { automatic: true, contactId: null })];
const item = (name: string): HTMLElement => screen.getByText(name).closest('li') as HTMLElement;
/** The label pill of a person's reply (the same words are also choices in the row's list of labels). */
const pill = (name: string, label: string): HTMLElement => within(item(name)).getByText(label, { selector: '[data-tone]' });
const show = (source: 'campaigns' | 'crm' = 'campaigns') => render(<MemoryRouter><RepliesTab orgId="org-1" workspaceId="ws-1" source={source} /></MemoryRouter>);

beforeEach(() => {
  for (const fn of Object.values(h)) fn.mockReset();
  h.listReplies.mockResolvedValue(ROWS);
  h.listLeadEmailReplies.mockResolvedValue([row('r1', 'Elena Rossi')]);
  h.listReplyLabels.mockResolvedValue(new Map());
});
afterEach(cleanup);

describe('labels on the replies list', () => {
  it('shows each reply’s label as a pill, standing still when the list loads', async () => {
    h.listReplyLabels.mockResolvedValue(new Map([['e1', view('e1', { quote: 'Can you call me on Thursday?' })], ['e2', view('e2', { label: 'not_now', setBy: 'person' })]]));
    show();
    const elena = await waitFor(() => pill('Elena Rossi', 'Interested'));
    expect(h.listReplyLabels).toHaveBeenCalledWith('campaign', ['e1', 'e2', 'e3']);
    // A label that was already there does not move: the inbox is read all day.
    expect(elena.className).not.toContain('ai-pop');
    expect(pill('Tom Okafor', 'Not now')).toBeTruthy();
    // The words that show the interest, as plain text, with a way to open a deal.
    expect(within(item('Elena Rossi')).getByText(/Why this lead is hot/)).toBeTruthy();
    expect(within(item('Elena Rossi')).getByText(/Can you call me on Thursday\?/)).toBeTruthy();
    expect(within(item('Elena Rossi')).getByRole('link', { name: 'Open a deal' }).getAttribute('href')).toBe('/crm/contacts/lead-e1?deal=hot');
    expect(within(item('Tom Okafor')).queryByRole('link', { name: 'Open a deal' })).toBeNull();
  });

  it('filters by label; an automatic answer counts as Out of office and costs nothing', async () => {
    h.listReplyLabels.mockResolvedValue(new Map([['e1', view('e1')]]));
    show();
    await screen.findByText('Elena Rossi');
    const filter = screen.getByLabelText('Show replies with the label');
    fireEvent.change(filter, { target: { value: 'interested' } });
    expect(screen.getByText('Elena Rossi')).toBeTruthy();
    expect(screen.queryByText('Tom Okafor')).toBeNull();
    fireEvent.change(filter, { target: { value: 'out_of_office' } });
    expect(screen.getByText('Priya Nair')).toBeTruthy();
    expect(screen.queryByText('Elena Rossi')).toBeNull();
    // An automatic answer has no Label button: nothing is read and nothing is charged.
    expect(within(item('Priya Nair')).queryByRole('button', { name: /with AI/ })).toBeNull();
    fireEvent.change(filter, { target: { value: 'none' } });
    expect(screen.getByText('Tom Okafor')).toBeTruthy();
    expect(screen.queryByText('Priya Nair')).toBeNull();
    fireEvent.change(filter, { target: { value: 'unsubscribe' } });
    expect(screen.getByText('No reply has this label.')).toBeTruthy();
  });

  it('labels one reply with the AI: it says so while it reads, then the pill lands and the quote appears', async () => {
    let done: (v: ReplyLabelView) => void = () => undefined;
    h.labelReplyWithAi.mockReturnValue(new Promise<ReplyLabelView>((resolve) => { done = resolve; }));
    show();
    await screen.findByText('Tom Okafor');
    const button = within(item('Tom Okafor')).getByRole('button', { name: 'Label the reply from Tom Okafor with AI' });
    // What it costs is said before it is pressed.
    expect(button.getAttribute('title')).toBe('The AI reads this reply. Uses 2 credits.');
    fireEvent.click(button);
    expect(h.labelReplyWithAi).toHaveBeenCalledWith('ws-1', 'campaign', 'e2');
    expect(within(item('Tom Okafor')).getByRole('status').textContent).toContain('Reading the reply');

    done(view('e2', { quote: 'Send me <b>your</b> prices please' }));
    const landed = await waitFor(() => pill('Tom Okafor', 'Interested'));
    expect(landed.className).toContain('ai-pop');
    // The quote comes in word by word, and is a stranger's text: shown as words, never as HTML.
    const quote = within(item('Tom Okafor')).getByLabelText('Send me <b>your</b> prices please');
    expect(quote.querySelectorAll('.ai-word').length).toBe(5);
    expect(item('Tom Okafor').querySelector('b')).toBeNull();
    expect(within(item('Tom Okafor')).queryByRole('button', { name: /with AI/ })).toBeNull();
  });

  it('says plainly when the label could not be made, and leaves the reply as it was', async () => {
    h.labelReplyWithAi.mockRejectedValue(new Error('Your team is out of credits. Top up to continue.'));
    show();
    await screen.findByText('Tom Okafor');
    fireEvent.click(within(item('Tom Okafor')).getByRole('button', { name: 'Label the reply from Tom Okafor with AI' }));
    await waitFor(() => expect(h.toastError).toHaveBeenCalledWith('Your team is out of credits. Top up to continue.'));
    expect(within(item('Tom Okafor')).getByRole('button', { name: 'Label the reply from Tom Okafor with AI' })).toBeTruthy();
  });

  it('takes a label chosen by hand, and says when the address went on the do-not-email list', async () => {
    h.listReplyLabels.mockResolvedValue(new Map([['e1', view('e1')]]));
    h.setReplyLabel.mockResolvedValue(view('e1', { label: 'unsubscribe', setBy: 'person', suppressedAt: '2026-12-01T11:00:00Z' }));
    show();
    await waitFor(() => pill('Elena Rossi', 'Interested'));
    fireEvent.change(within(item('Elena Rossi')).getByLabelText('Change the label of the reply from Elena Rossi'), { target: { value: 'unsubscribe' } });
    expect(h.setReplyLabel).toHaveBeenCalledWith('ws-1', 'campaign', 'e1', 'unsubscribe');
    await waitFor(() => expect(pill('Elena Rossi', 'Unsubscribe')).toBeTruthy());
    expect(within(item('Elena Rossi')).getByText('Added to the do-not-email list.')).toBeTruthy();
    expect(within(item('Elena Rossi')).queryByRole('link', { name: 'Open a deal' })).toBeNull();
  });

  it('works the same in the CRM inbox, for answers to lead emails', async () => {
    h.labelReplyWithAi.mockResolvedValue(view('r1', { source: 'crm', label: 'question' }));
    show('crm');
    await screen.findByText('Elena Rossi');
    expect(h.listReplyLabels).toHaveBeenCalledWith('crm', ['r1']);
    fireEvent.click(screen.getByRole('button', { name: 'Label the reply from Elena Rossi with AI' }));
    expect(h.labelReplyWithAi).toHaveBeenCalledWith('ws-1', 'crm', 'r1');
    await waitFor(() => expect(pill('Elena Rossi', 'Question')).toBeTruthy());
  });

  it('still lists the replies when the labels cannot be read', async () => {
    h.listReplyLabels.mockRejectedValue(new Error('relation "email_reply_labels" does not exist'));
    show();
    expect(await screen.findByText('Elena Rossi')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
