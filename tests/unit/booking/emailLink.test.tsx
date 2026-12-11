// "Email this link" on the Booking page: the window that sends the booking
// link from the app's own email system. Which address it goes out from is
// always said; nothing is sent before the last "Yes, send"; a few people get
// an email each at once, and more is handed to the Email page as a campaign.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { CrmEmailView } from '@/lib/crmEmail';
import { canSendFrom, fromWords, leadsFrom, searchLeads, shareFrom, sharePeople } from '@/lib/bookingShare';
import type { ShareSender } from '@/services/bookingShare';
import type { CrmContact } from '@/types/crmHub';

const h = vi.hoisted(() => ({
  check: vi.fn(),
  send: vi.fn(),
  listContacts: vi.fn(),
  listCompanies: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }),
  org: { canAccessPage: (_page: string) => true as boolean, partOpen: (_key: string) => true as boolean },
  credits: { credits: null as unknown },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/hooks/useCredits', () => ({ useCredits: () => h.credits }));
vi.mock('@/services/supabase/config', () => ({ supabase: {} }));
vi.mock('@/components/crmHub/email/FromMailboxField', () => ({ FromMailboxField: () => null }));
vi.mock('@/services/supabase/crmHub/contacts', () => ({ listContacts: h.listContacts }));
vi.mock('@/services/supabase/crmHub/companies', () => ({ listCompanies: h.listCompanies }));
vi.mock('@/services/bookingShare', async (original) => ({
  ...(await original<typeof import('@/services/bookingShare')>()),
  checkBookingLink: h.check,
  sendBookingLink: h.send,
}));

import { EmailLinkDialog } from '@/components/booking/EmailLinkDialog';
import { CAMPAIGN_HAND_OVER, campaignHandOver, readCampaignHandOver } from '@/services/bookingShare';

const LINK = 'https://taskcalendar.example/book/sam-carter';
const SENDER: ShareSender = {
  name: 'Harbour Dental', app: { address: 'documents@taskcalendar.example', name: 'Harbour Dental via TaskCalendar', replyTo: null },
  mailboxes: true, link: LINK, canEmail: true, canPickLeads: true, atOnce: 20,
};
const MAILBOX: CrmEmailView = {
  canChange: true, available: true,
  mailboxes: [{ id: 'main', kind: 'smtp', email: 'sam@harbourdental.example', ready: true, isDefault: true, reading: 'on' }],
} as unknown as CrmEmailView;
const NO_MAILBOX = { canChange: true, available: true, mailboxes: [] } as unknown as CrmEmailView;

const contact = (over: Partial<CrmContact>): CrmContact => ({ id: 'l1', firstName: 'Elena', lastName: 'Rossi', email: 'elena@harbourdental.example', companyId: null, ...over } as CrmContact);
const LEADS = [
  contact({ id: 'l1', companyId: 'c1' }),
  contact({ id: 'l2', firstName: 'Tom', lastName: 'Okafor', email: 'tom@okafor.example' }),
  contact({ id: 'l3', firstName: 'Dana', lastName: null, email: null }),
];

/** Where the app went, and what it carried there. */
const Landed: React.FC = () => {
  const location = useLocation();
  return <p data-testid="landed">{JSON.stringify({ path: `${location.pathname}${location.search}`, handOver: readCampaignHandOver(location.state) })}</p>;
};

const show = (over: { sender?: ShareSender | null; mailboxes?: CrmEmailView | null } = {}) =>
  render(
    <MemoryRouter initialEntries={['/booking']}>
      <Routes>
        <Route
          path="/booking"
          element={(
            <EmailLinkDialog
              open onOpenChange={() => undefined} workspaceId="ws-1" organizationId="org-1" title="Intro call" hostName="Sam Carter" link={LINK}
              sender={over.sender === undefined ? SENDER : over.sender} mailboxes={over.mailboxes === undefined ? MAILBOX : over.mailboxes}
            />
          )}
        />
        <Route path="/email" element={<Landed />} />
      </Routes>
    </MemoryRouter>,
  );

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pickLead = async (search: string, name: RegExp) => {
  type('Leads of this workspace', search);
  fireEvent.click(await screen.findByRole('checkbox', { name }));
};
const review = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Review and send' }));
  await screen.findByRole('alertdialog');
};

beforeEach(() => {
  vi.clearAllMocks();
  h.org.canAccessPage = () => true;
  h.org.partOpen = () => true;
  h.credits.credits = null;
  h.listContacts.mockResolvedValue(LEADS);
  h.listCompanies.mockResolvedValue([{ id: 'c1', name: 'Harbour Dental' }]);
  h.check.mockResolvedValue({ leftOut: [], now: true, when: '' });
  h.send.mockResolvedValue({ sent: 2, queued: 0, when: '', leftOut: [], notSent: 0, problem: null });
});
afterEach(cleanup);

describe('which address it goes out from', () => {
  it('is the CRM mailbox of the workspace when one is connected', () => {
    const from = shareFrom(SENDER, MAILBOX);
    expect(from).toEqual({ kind: 'mailbox', id: 'main', name: 'Harbour Dental', address: 'sam@harbourdental.example' });
    expect(canSendFrom(from) && fromWords(from)).toBe('Harbour Dental <sam@harbourdental.example>');
  });

  it('is the app’s own sender, named, when no CRM mailbox is connected', () => {
    expect(shareFrom(SENDER, NO_MAILBOX)).toEqual({ kind: 'app', name: 'Harbour Dental via TaskCalendar', address: 'documents@taskcalendar.example', replyTo: null });
    // A server that cannot use a workspace's own mailbox at all: the same, without waiting for the list.
    expect(shareFrom({ ...SENDER, mailboxes: false }, null).kind).toBe('app');
  });

  it('is never guessed: not known while the list is being read, and none when nothing can send', () => {
    expect(shareFrom(SENDER, null)).toEqual({ kind: 'unknown' });
    expect(shareFrom(null, MAILBOX)).toEqual({ kind: 'unknown' });
    expect(shareFrom({ ...SENDER, app: null }, NO_MAILBOX)).toEqual({ kind: 'none' });
  });

  it('is said at the top of the window, with where the mailbox is connected when there is none', () => {
    show();
    const from = screen.getByRole('region', { name: 'From' });
    expect(from.textContent).toContain('Emails go out from Harbour Dental <sam@harbourdental.example> · your workspace’s CRM mailbox.');
    cleanup();
    show({ mailboxes: NO_MAILBOX });
    const app = screen.getByRole('region', { name: 'From' });
    expect(app.textContent).toContain('No CRM mailbox is connected, so emails go out from TaskCalendar’s own address: Harbour Dental via TaskCalendar <documents@taskcalendar.example>.');
    expect(app.textContent).toContain('Answers to this address are not read.');
    expect(within(app).getByRole('link', { name: 'CRM, Settings, Email' }).getAttribute('href')).toBe('/crm/settings?section=email');
  });

  it('does not let anything be sent while the address is not known', async () => {
    show({ mailboxes: null });
    type(/type or paste email addresses/i, 'dana@studio.example');
    expect(screen.getByRole('region', { name: 'From' }).textContent).toContain('Checking which address your emails go out from');
    expect((screen.getByRole('button', { name: 'Review and send' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('who it goes to', () => {
  it('offers the leads that have an address, found by name, company or email', () => {
    const leads = leadsFrom(LEADS, [{ id: 'c1', name: 'Harbour Dental' }]);
    expect(leads.map((l) => l.name)).toEqual(['Elena Rossi', 'Tom Okafor']);
    expect(searchLeads(leads, 'harbour').map((l) => l.id)).toEqual(['l1']);
    expect(searchLeads(leads, 'okafor.example').map((l) => l.id)).toEqual(['l2']);
    expect(searchLeads(leads, 'elena dental').map((l) => l.id)).toEqual(['l1']);
    expect(searchLeads(leads, 'nobody')).toEqual([]);
  });

  it('counts each person once: a typed address that is a lead is that lead', () => {
    const leads = leadsFrom(LEADS);
    const people = sharePeople([leads[0]], ['elena@harbourdental.example', 'tom@okafor.example', 'kim@studio.example'], leads);
    expect(people.map((p) => [p.email, p.lead?.id ?? null])).toEqual([
      ['elena@harbourdental.example', 'l1'], ['tom@okafor.example', 'l2'], ['kim@studio.example', null],
    ]);
  });

  it('picks leads of this workspace and takes typed addresses, checked, with doubles taken out', async () => {
    show();
    expect(screen.getByText('Nobody is chosen yet.')).toBeTruthy();
    await pickLead('rossi', /Elena Rossi/);
    expect(h.listContacts).toHaveBeenCalledWith('org-1', { workspaceId: 'ws-1', kind: 'leads' });
    type(/type or paste email addresses/i, 'tom@okafor.example, TOM@okafor.example, <img src=x>, kim@studio.example');
    expect(screen.getByText('3 people chosen')).toBeTruthy();
    expect(screen.getByText(/1 double was taken out/)).toBeTruthy();
    // What is not an address is shown as plain text, and left out.
    expect(screen.getByText(/Not an email address, so left out: <img, src=x>/)).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    // A chosen lead can be taken off again.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Elena Rossi' }));
    expect(screen.getByText('2 people chosen')).toBeTruthy();
  });

  it('lets somebody without the CRM only type addresses', () => {
    show({ sender: { ...SENDER, canPickLeads: false } });
    expect(screen.queryByLabelText('Leads of this workspace')).toBeNull();
    expect(screen.getByLabelText('Type or paste email addresses')).toBeTruthy();
    expect(h.listContacts).not.toHaveBeenCalled();
  });
});

describe('the email', () => {
  it('starts short, with the link in it, and shows the first person’s own email', async () => {
    show();
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe('Book a time: Intro call');
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toContain('{{booking_link}}');
    await pickLead('rossi', /Elena Rossi/);
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(preview.textContent).toContain('as Elena Rossi reads it');
    expect(preview.textContent).toContain('Hi Elena,');
    expect(preview.textContent).toContain(LINK);
    expect(preview.textContent).not.toContain('{{');
  });

  it('reads well for somebody whose name is not known', () => {
    show();
    type(/type or paste email addresses/i, 'kim@studio.example');
    expect(screen.getByRole('region', { name: 'Preview' }).textContent).toContain('Hi,');
  });

  it('must keep the link, and knows only its two fill-in words', () => {
    show();
    type(/type or paste email addresses/i, 'kim@studio.example');
    type('Message', 'Come and see us.');
    expect(screen.getByRole('alert').textContent).toContain('Keep {{booking_link}} in the message');
    expect((screen.getByRole('button', { name: 'Review and send' }) as HTMLButtonElement).disabled).toBe(true);
    type('Message', 'Hi {{company}}, {{booking_link}}');
    expect(screen.getByRole('alert').textContent).toContain('{{company}} is not filled in here');
  });
});

describe('the yes', () => {
  it('asks “Send to N people from <address>?” and sends nothing before that press', async () => {
    show();
    await pickLead('rossi', /Elena Rossi/);
    type(/type or paste email addresses/i, 'kim@studio.example');
    expect(h.check).not.toHaveBeenCalled();
    await review();
    expect(h.check).toHaveBeenCalledWith('ws-1', ['elena@harbourdental.example', 'kim@studio.example']);
    expect(screen.getByRole('heading', { name: 'Send to 2 people from sam@harbourdental.example?' })).toBeTruthy();
    expect(screen.getByText(/A line that says how to stop these emails is added at the end\./)).toBeTruthy();
    expect(h.send).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Yes, send to 2 people' }));
    await waitFor(() => expect(h.send).toHaveBeenCalledTimes(1));
    // The lead by its id (the server reads the address), the stranger by the address, from the mailbox that was shown.
    expect(h.send).toHaveBeenCalledWith('ws-1', expect.objectContaining({ subject: 'Book a time: Intro call', leadIds: ['l1'], emails: ['kim@studio.example'], fromMailbox: 'main' }));
    expect((h.send.mock.calls[0][1] as { body: string }).body).toContain('{{booking_link}}');
    expect(await screen.findByText(/Sent to 2 people from/)).toBeTruthy();
  });

  it('leaves out, and lists, people who asked not to be emailed', async () => {
    h.check.mockResolvedValue({ leftOut: [{ email: 'tom@okafor.example', why: 'unsubscribed' }, { email: 'old@studio.example', why: 'do_not_contact' }], now: true, when: '' });
    show();
    await pickLead('rossi', /Elena Rossi/);
    type(/type or paste email addresses/i, 'tom@okafor.example, old@studio.example');
    await review();
    expect(screen.getByRole('heading', { name: 'Send to 1 person from sam@harbourdental.example?' })).toBeTruthy();
    expect(screen.getByText('left out: 2 (asked not to be emailed): tom@okafor.example, old@studio.example')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send to 1 person' }));
    await waitFor(() => expect(h.send).toHaveBeenCalledTimes(1));
    expect(h.send.mock.calls[0][1]).toMatchObject({ leadIds: ['l1'], emails: [] });
  });

  it('says when it goes, when it is outside the sending hours', async () => {
    h.check.mockResolvedValue({ leftOut: [], now: false, when: 'It goes on Monday at 09:00 (Europe/London).' });
    show();
    type(/type or paste email addresses/i, 'kim@studio.example');
    await review();
    expect(screen.getByRole('status').textContent).toContain('It goes on Monday at 09:00 (Europe/London). 1 person is not a lead yet: an email to them cannot wait and is not sent now.');
  });

  it('says how it went: sent, waiting, not sent', async () => {
    h.send.mockResolvedValue({ sent: 1, queued: 1, when: 'It goes on Monday at 09:00 (Europe/London).', leftOut: [], notSent: 1, problem: 'You can send up to 20 emails a minute. Try again in a minute.' });
    show();
    type(/type or paste email addresses/i, 'a@studio.example, b@studio.example, c@studio.example');
    await review();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send to 3 people' }));
    const done = await screen.findByRole('status');
    expect(done.textContent).toContain('Sent to 1 person from sam@harbourdental.example.');
    expect(done.textContent).toContain('1 person will get it later. It goes on Monday at 09:00 (Europe/London).');
    expect(done.textContent).toContain('Not sent to 1 person. You can send up to 20 emails a minute. Try again in a minute.');
  });

  it('keeps the window open and says why when the server refuses', async () => {
    h.send.mockRejectedValue(new Error('boom'));
    show();
    type(/type or paste email addresses/i, 'kim@studio.example');
    await review();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send to 1 person' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The request could not be completed. Please try again.');
  });
});

describe('more people than go at once', () => {
  const many = Array.from({ length: 21 }, (_, i) => `person${i}@list.example`).join('\n');

  it('offers a campaign: the same words and people go to the Email page for its usual review, and nothing is sent', async () => {
    h.credits.credits = { unlimited: false, enforced: true, costs: { email_sent: 0.1 } };
    show();
    await pickLead('rossi', /Elena Rossi/);
    type(/type or paste email addresses/i, many);
    expect(screen.getByText(/more than 20: this goes as a campaign/)).toBeTruthy();
    await review();
    expect(screen.getByRole('heading', { name: '22 people is more than 20 at once: send it as a campaign' })).toBeTruthy();
    expect(screen.getByText(/Nothing is sent now: you review the campaign on the Email page and send it there\./)).toBeTruthy();
    expect(screen.getByText('A campaign uses credits: 0.1 for each email sent, about 2.2 for 22 people.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Yes, send/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Send as a campaign' }));
    const landed = JSON.parse((await screen.findByTestId('landed')).textContent ?? '{}');
    expect(landed.path).toBe('/email?tab=campaigns');
    expect(landed.handOver.subject).toBe('Book a time: Intro call');
    expect(landed.handOver.bodyHtml).toContain('<p>Hi {{first_name}},</p>');
    expect(landed.handOver.bodyHtml).toContain('{{booking_link}}');
    expect(landed.handOver.recipients).toHaveLength(22);
    expect(landed.handOver.recipients[0]).toEqual({ email: 'elena@harbourdental.example', name: 'Elena Rossi', contactId: 'l1', mergeData: { first_name: 'Elena', full_name: 'Elena Rossi', email: 'elena@harbourdental.example' } });
    // Somebody whose name is not known is greeted "Hi there," by the campaign.
    expect(landed.handOver.recipients[1].mergeData.first_name).toBe('there');
    expect(h.send).not.toHaveBeenCalled();
  });

  it('says so instead, for somebody who has no Email page', async () => {
    h.org.canAccessPage = (page) => page !== 'email';
    show();
    type(/type or paste email addresses/i, many);
    await review();
    expect(screen.getByText(/A campaign is sent from the Email page, which is not open for you\. Go back and choose 20 people or fewer/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send as a campaign' })).toBeNull();
  });

  it('carries the hand-over only as checked values', () => {
    const handOver = campaignHandOver({ subject: ' Hello ', body: 'Hi {{first_name}},\n<script>x</script> {{booking_link}}' }, [{ email: 'kim@studio.example' }]);
    expect(handOver.bodyHtml).toBe('<p>Hi {{first_name}},<br>&lt;script&gt;x&lt;/script&gt; {{booking_link}}</p>');
    expect(readCampaignHandOver({ [CAMPAIGN_HAND_OVER]: handOver })).toEqual(handOver);
    expect(readCampaignHandOver(null)).toBeNull();
    expect(readCampaignHandOver({ [CAMPAIGN_HAND_OVER]: { subject: 'x', bodyHtml: 'y', recipients: [{ nope: true }] } })).toBeNull();
  });
});

describe('somebody who may not email from here', () => {
  it('is told why, and can copy the link instead', () => {
    show({ sender: { ...SENDER, canEmail: false } });
    expect(screen.getByRole('status').textContent).toBe('Emailing leads is switched off for you. Copy the link and send it yourself, or ask the owner of your team.');
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Review and send' })).toBeNull();
    cleanup();
    // The part "Email button" closed on the Team page says the same.
    h.org.partOpen = (key) => key !== 'crm_lead_email';
    show();
    expect(screen.getByRole('status').textContent).toContain('Emailing leads is switched off for you.');
  });

  it('is told to switch the page on when the link does not work yet', () => {
    show({ sender: { ...SENDER, link: null } });
    expect(screen.getByRole('status').textContent).toBe('Your booking page is off. Switch it on and save it before you send the link.');
  });

  it('can still copy when the server could not be asked', () => {
    show({ sender: null });
    expect(screen.getByRole('status').textContent).toBe('The link cannot be emailed from here right now. Copy it and send it yourself.');
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeTruthy();
  });
});
