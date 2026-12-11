// "Send as a campaign" from the Booking page: the Email page's own composer
// opens with the words and the people that were handed over. It is the usual
// campaign: nothing is made or sent until its review is pressed there.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { campaignHandOver } from '@/services/bookingShare';

const h = vi.hoisted(() => ({
  createCampaign: vi.fn(),
  queueRecipients: vi.fn(),
  setCampaignStatus: vi.fn(),
  contactsForCampaign: vi.fn(),
  suppressions: [] as Array<{ id: string; email: string; reason: string }>,
}));

vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1', email: 'sam@harbourdental.example', displayName: 'Sam Carter' } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/services/supabase/email', () => ({
  listAccounts: async () => [{ id: 'hello', label: 'hello', fromName: 'Sam', fromEmail: 'hello@harbourdental.example', status: 'active', signatureHtml: '' }],
  listMailboxStatus: async () => [{ id: 'hello', label: 'hello', fromEmail: 'hello@harbourdental.example', isActive: true, pausedReason: null, status: 'active', consecutiveFailures: 0, lastSentAt: null, effectiveLimit: 40, sentToday: 0 }],
  listSuppressions: async () => h.suppressions,
  getEmailSettings: async () => null,
  mailboxesTakeTurns: async () => true,
  createCampaign: h.createCampaign,
  queueRecipients: h.queueRecipients,
  setCampaignStatus: h.setCampaignStatus,
  contactsForCampaign: h.contactsForCampaign,
  parsePastedRecipients: () => ({ recipients: [], errors: [] }),
  parseRecipientsCsv: () => ({ recipients: [], errors: [] }),
}));
vi.mock('@/services/supabase/emailAudience', () => ({ listGroups: async () => [] }));
vi.mock('@/hooks/useMyBookingLink', () => ({ useMyBookingLink: () => 'https://taskcalendar.example/book/sam-carter' }));
vi.mock('@/components/email/RichTextEditor', () => ({ RichTextEditor: ({ value, mergeFields }: { value: string; mergeFields: string[] }) => <div data-testid="body" data-fields={mergeFields.join(',')}>{value}</div> }));
vi.mock('@/components/email/LaunchReview', () => ({
  LaunchReview: ({ open, onConfirm, recipients }: { open: boolean; onConfirm: () => void; recipients: unknown[] }) =>
    (open ? <button type="button" onClick={onConfirm}>Send to {recipients.length} now</button> : null),
}));
vi.mock('@/components/email/verifyAccount', () => ({ verifyAccount: vi.fn() }));

import { ComposeTab } from '@/components/email/ComposeTab';

const HAND_OVER = campaignHandOver(
  { subject: 'Book a time: Intro call', body: 'Hi {{first_name}},\n\nPlease pick a time here:\n{{booking_link}}' },
  [
    { email: 'elena@harbourdental.example', firstName: 'Elena', lastName: 'Rossi', contactId: 'l1' },
    { email: 'tom@okafor.example', firstName: 'Tom', lastName: 'Okafor', contactId: 'l2' },
    { email: 'kim@studio.example' },
  ],
);
const show = (handOver: typeof HAND_OVER | null = HAND_OVER) =>
  render(<ComposeTab orgId="org-1" workspaceId="ws-1" isAdmin onSent={() => undefined} onCancel={() => undefined} pendingTemplate={null} onTemplateLoaded={() => undefined} handOver={handOver} />);

beforeAll(() => {
  const g = globalThis as unknown as Record<string, unknown>;
  g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  vi.clearAllMocks();
  h.suppressions = [];
  h.contactsForCampaign.mockResolvedValue([]);
  h.createCampaign.mockResolvedValue({ id: 'campaign-1' });
  h.queueRecipients.mockResolvedValue({ queued: 3, suppressed: 0 });
  h.setCampaignStatus.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('a booking link handed over as a campaign', () => {
  it('opens the composer with its words and its people, and makes nothing by itself', async () => {
    show();
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe('Book a time: Intro call');
    expect((screen.getByLabelText('Campaign name') as HTMLInputElement).value).toBe('Book a time: Intro call');
    expect(screen.getByTestId('body').textContent).toBe('<p>Hi {{first_name}},</p><p>Please pick a time here:<br>{{booking_link}}</p>');
    // The fill-in words these people carry, with the sender's link.
    expect(screen.getByTestId('body').getAttribute('data-fields')).toBe('first_name,full_name,email,booking_link');
    expect(screen.getByText('3 people from the Booking page')).toBeTruthy();
    expect(screen.getByText('Elena Rossi, Tom Okafor, kim@studio.example')).toBeTruthy();
    expect(await screen.findByText('3 people will be emailed')).toBeTruthy();
    // The whole list of prospects is not read for it, and nothing exists yet.
    expect(h.contactsForCampaign).not.toHaveBeenCalled();
    expect(h.createCampaign).not.toHaveBeenCalled();
    expect(h.queueRecipients).not.toHaveBeenCalled();
  });

  it('is sent only by the usual review, to those people, each with their own name and the link', async () => {
    show();
    await screen.findByText('3 people will be emailed');
    await waitFor(() => expect((screen.getByRole('button', { name: /Review and send/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: /Review and send/ }));
    expect(h.createCampaign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Send to 3 now' }));
    await waitFor(() => expect(h.setCampaignStatus).toHaveBeenCalledWith('campaign-1', 'sending'));
    expect(h.createCampaign).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'ws-1', kind: 'bulk', subject: 'Book a time: Intro call' }));
    const queued = h.queueRecipients.mock.calls[0][2] as Array<{ email: string; contactId?: string; mergeData: Record<string, unknown> }>;
    expect(queued.map((r) => r.email)).toEqual(['elena@harbourdental.example', 'tom@okafor.example', 'kim@studio.example']);
    expect(queued[0]).toMatchObject({ contactId: 'l1', mergeData: { first_name: 'Elena', booking_link: 'https://taskcalendar.example/book/sam-carter' } });
    // Somebody whose name is not known is greeted "Hi there,".
    expect(queued[2].mergeData.first_name).toBe('there');
  });

  it('leaves out people on the do-not-email list, as every campaign does', async () => {
    h.suppressions = [{ id: 's1', email: 'tom@okafor.example', reason: 'unsubscribed' }];
    show();
    expect(await screen.findByText('2 people will be emailed')).toBeTruthy();
    expect(screen.getByText(/1 unsubscribed/)).toBeTruthy();
  });

  it('lets somebody choose other people instead, and is the plain composer without a hand-over', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
    expect(screen.queryByText('3 people from the Booking page')).toBeNull();
    expect(await screen.findByText('0 people will be emailed')).toBeTruthy();
    cleanup();
    show(null);
    expect(screen.queryByRole('button', { name: 'From Booking' })).toBeNull();
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe('');
  });
});
