// Translate a reply: the reply in the reader's language under the original,
// in the Email inbox, the CRM inbox and on the lead's page ("Why this lead is
// hot"). The original is always kept and shown, and a stranger's words are
// never read as markup.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReplyRow } from '@/lib/email/replies';
import type { ReplyTranslationView } from '@/services/drafts';

const h = vi.hoisted(() => ({
  translate: vi.fn(),
  setLanguage: vi.fn(),
  listReplies: vi.fn(),
  listReplyLabels: vi.fn(),
  toastError: vi.fn(),
  costs: { ai_short: 4 } as Record<string, number> | null,
}));
vi.mock('@/services/drafts', () => ({ translateReply: h.translate, setLeadLanguage: h.setLanguage }));
vi.mock('@/services/supabase/emailReplies', () => ({ listReplies: h.listReplies, loadSentEmail: vi.fn(), loadReplyText: vi.fn() }));
vi.mock('@/services/supabase/crmHub/leadEmailReplies', () => ({ listLeadEmailReplies: vi.fn(async () => []), loadLeadEmailReply: vi.fn() }));
vi.mock('@/services/replyLabels', () => ({ listReplyLabels: h.listReplyLabels, labelReplyWithAi: vi.fn(), setReplyLabel: vi.fn() }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => ({ credits: h.costs ? { costs: h.costs } : null, drop: null, refresh: () => undefined }) }));
vi.mock('sonner', () => ({ toast: { error: h.toastError, success: vi.fn() } }));

import { ReplyTranslator } from '@/components/email/ReplyTranslation';
import { RepliesTab } from '@/components/email/RepliesTab';
import { HotLeadCard } from '@/components/crmHub/HotLeadCard';

const ITALIAN: ReplyTranslationView = {
  source: 'campaign', replyId: 'e1', original: 'Buongiorno, grazie.\nPossiamo sentirci giovedì?', language: 'Italian', languageCode: 'it',
  same: false, translation: 'Good morning, thank you.\nCan we talk on Thursday?', contactId: 'lead-1', contactLanguage: null,
};

beforeEach(() => {
  for (const fn of [h.translate, h.setLanguage, h.listReplies, h.listReplyLabels, h.toastError]) fn.mockReset();
  h.translate.mockResolvedValue(ITALIAN);
  h.setLanguage.mockResolvedValue(undefined);
  h.listReplyLabels.mockResolvedValue(new Map());
  h.costs = { ai_short: 4 };
});
afterEach(cleanup);

const show = (over: Partial<React.ComponentProps<typeof ReplyTranslator>> = {}) =>
  render(<ReplyTranslator workspaceId="ws-1" source="campaign" replyId="e1" who="Elena Rossi" {...over} />);

describe('the Translate button of a reply', () => {
  it('says what it costs before it is pressed, and that a reply is paid for once', () => {
    show();
    const button = screen.getByRole('button', { name: 'Translate the reply from Elena Rossi' });
    expect(button.getAttribute('title')).toBe('Shows this reply in English, under the original. Uses 4 credits, once for a reply.');
    expect(h.translate).not.toHaveBeenCalled();
  });

  it('says it is translating, then shows the translation under the original', async () => {
    let done: (v: unknown) => void = () => undefined;
    h.translate.mockReturnValue(new Promise((resolve) => { done = resolve; }));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Translate the reply from Elena Rossi' }));
    expect(screen.getByRole('status').textContent).toContain('Translating the reply');
    expect(h.translate).toHaveBeenCalledWith('ws-1', 'campaign', 'e1');
    done(ITALIAN);
    const block = await screen.findByRole('region', { name: 'The reply from Elena Rossi, translated' });
    // The original stays, first; the translation is under it.
    const text = block.textContent ?? '';
    expect(text).toContain('Buongiorno, grazie.');
    expect(text.indexOf('Buongiorno')).toBeLessThan(text.indexOf('Good morning'));
    expect(within(block).getByText('In English, from Italian')).toBeTruthy();
    expect(within(block).getByLabelText('Good morning, thank you.')).toBeTruthy();
    expect(screen.queryByText('Translating the reply')).toBeNull();
  });

  it('shows a stranger’s words as plain text, never as markup', async () => {
    h.translate.mockResolvedValue({ ...ITALIAN, original: '<img src=x onerror=alert(1)> Ciao', translation: '<b>Hello</b>' });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Translate/ }));
    await screen.findByRole('region');
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('b')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)> Ciao')).toBeTruthy();
  });

  it('says so when the reply is already in English, and offers no language', async () => {
    h.translate.mockResolvedValue({ ...ITALIAN, language: 'English', languageCode: 'en', same: true, translation: null });
    show();
    fireEvent.click(screen.getByRole('button', { name: /Translate/ }));
    expect(await screen.findByText('This reply is already in English. Nothing was charged.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Yes, set it/ })).toBeNull();
  });

  it('offers to set the lead’s language when the reply is in another one, and a person decides', async () => {
    const onLanguageSet = vi.fn();
    show({ onLanguageSet });
    fireEvent.click(screen.getByRole('button', { name: /Translate/ }));
    expect(await screen.findByText('Set this lead’s language to Italian?')).toBeTruthy();
    expect(h.setLanguage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, set it' }));
    expect(h.setLanguage).toHaveBeenCalledWith('lead-1', 'it');
    expect(await screen.findByText('This lead’s language is now Italian. AI writes to them in Italian.')).toBeTruthy();
    expect(onLanguageSet).toHaveBeenCalledWith('it');
  });

  it('does not offer it when the lead has that language already, is no lead, or the language is not known', async () => {
    for (const over of [{ contactLanguage: 'it' as const }, { contactId: null }, { contactLanguage: undefined }, { languageCode: null, language: 'Latin' }]) {
      h.translate.mockResolvedValue({ ...ITALIAN, ...over });
      const shown = show();
      fireEvent.click(screen.getByRole('button', { name: /Translate/ }));
      await screen.findByRole('region');
      expect(screen.queryByText(/Set this lead’s language/)).toBeNull();
      shown.unmount();
    }
  });

  it('can be put away and shown again without asking the AI twice', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Translate/ }));
    await screen.findByRole('region');
    fireEvent.click(screen.getByRole('button', { name: 'Hide the translation' }));
    expect(screen.queryByRole('region')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the translation' }));
    expect(screen.getByRole('region')).toBeTruthy();
    expect(h.translate).toHaveBeenCalledTimes(1);
  });

  it('says a plain sentence when it could not be translated', async () => {
    h.translate.mockRejectedValue(new Error('relation "email_reply_translations" does not exist'));
    show();
    fireEvent.click(screen.getByRole('button', { name: /Translate/ }));
    await waitFor(() => expect(h.toastError).toHaveBeenCalled());
    expect(String(h.toastError.mock.calls[0][0])).not.toContain('relation');
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('where it shows', () => {
  const row = (id: string, who: string, over: Partial<ReplyRow> = {}): ReplyRow => ({
    id, messageId: `m-${id}`, who, address: 'elena@harbour.example', automatic: false, answered: 'Autumn offer', subject: 'A thought for Harbour Dental',
    mailbox: 'Sales (tom@northwind.example)', contactId: `lead-${id}`, at: new Date('2026-12-01T10:00:00Z'), ...over,
  });

  it('is on each real reply of the inbox, not on an automatic answer, and nothing moves when the list loads', async () => {
    h.listReplies.mockResolvedValue([row('e1', 'Elena Rossi'), row('e3', 'Priya Nair', { automatic: true, contactId: null })]);
    render(<MemoryRouter><RepliesTab orgId="org-1" workspaceId="ws-1" /></MemoryRouter>);
    const button = await screen.findByRole('button', { name: 'Translate the reply from Elena Rossi' });
    expect(screen.queryByRole('button', { name: 'Translate the reply from Priya Nair' })).toBeNull();
    expect(h.translate).not.toHaveBeenCalled();
    expect(document.querySelector('.ai-rise-sm, .ai-word')).toBeNull();
    fireEvent.click(button);
    expect(h.translate).toHaveBeenCalledWith('ws-1', 'campaign', 'e1');
    expect(await screen.findByText('In English, from Italian')).toBeTruthy();
  });

  it('is on "Why this lead is hot" on the lead’s page, and tells the page when the language is set', async () => {
    const onLanguageSet = vi.fn();
    render(
      <HotLeadCard
        reason={{ quote: 'Possiamo sentirci giovedì?', at: new Date('2026-12-01T10:00:00Z') }} onOpenDeal={() => undefined}
        reply={{ workspaceId: 'ws-1', source: 'campaign', replyId: 'e1' }} onLanguageSet={onLanguageSet}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Translate the reply from this lead' }));
    expect(await screen.findByText('In English, from Italian')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, set it' }));
    await waitFor(() => expect(onLanguageSet).toHaveBeenCalledWith('it'));
  });

  it('is left off the card when the page does not say which reply it is', () => {
    render(<HotLeadCard reason={{ quote: 'Call me on Thursday.', at: new Date('2026-12-01T10:00:00Z') }} onOpenDeal={() => undefined} />);
    expect(screen.queryByRole('button', { name: /Translate/ })).toBeNull();
  });
});
