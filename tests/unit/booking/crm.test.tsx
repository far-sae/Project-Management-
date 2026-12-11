// Booking in the rest of the CRM: the booked meetings on a lead's page, and
// {{booking_link}} in an email written to a lead.
import React, { useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Booking } from '@/services/supabase/crmHub/booking';

const h = vi.hoisted(() => ({
  listLeadBookings: vi.fn(),
  cancelBookingFromCrm: vi.fn(),
  myBookingLink: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), message: vi.fn() }),
  auth: { user: { userId: 'u1' } },
  call: { state: { status: 'idle' }, actions: { startMeeting: vi.fn() } },
}));

vi.mock('sonner', () => ({ toast: h.toast }));
// The app's calls: only "Join" on a video booking reaches for them.
vi.mock('@/hooks/useCall', () => ({ useCall: () => h.call }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/services/supabase/config', () => ({ supabase: {} }));
vi.mock('@/services/supabase/crmHub/booking', async (original) => ({
  ...(await original<typeof import('@/services/supabase/crmHub/booking')>()),
  listLeadBookings: h.listLeadBookings,
  cancelBookingFromCrm: h.cancelBookingFromCrm,
  myBookingLink: h.myBookingLink,
}));
vi.mock('@/services/supabase/crmHub/emailTemplates', () => ({ listEmailTemplates: vi.fn(async () => []), createEmailTemplate: vi.fn() }));
vi.mock('@/services/signroom/client', () => ({ signroomClient: () => ({ call: vi.fn(async () => ({ workspace: { name: 'Harbour Dental' } })) }) }));

import { LeadBookings } from '@/components/crmHub/LeadBookings';
import { EmailComposer } from '@/components/crmHub/EmailComposer';

const LINK = 'https://taskcalendar.co.uk/book/sam-carter';

const booking = (over: Partial<Booking> = {}): Booking => ({
  id: 'booking-1', contactId: 'lead-1', userId: 'u1', title: 'Intro call', startsAt: new Date('2027-03-15T11:00:00Z'), endsAt: new Date('2027-03-15T11:30:00Z'),
  name: 'Elena Rossi', email: 'elena@harbourdental.example', phone: '+44 20 7946 0000',
  answers: [{ question: 'What would you like to talk about?', answer: '<b>Our</b> website' }], locationKind: 'phone', locationDetail: '', status: 'booked', ...over,
});

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('booked meetings on a lead’s page', () => {
  it('shows nothing when the lead has booked nothing', async () => {
    h.listLeadBookings.mockResolvedValue([]);
    const { container } = render(<LeadBookings workspaceId="ws-1" leadId="lead-1" />);
    await waitFor(() => expect(h.listLeadBookings).toHaveBeenCalledWith('ws-1', 'lead-1'));
    expect(container.textContent).toBe('');
  });

  it('shows the meeting, the number to ring and what they answered, as words', async () => {
    h.listLeadBookings.mockResolvedValue([booking()]);
    render(<LeadBookings workspaceId="ws-1" leadId="lead-1" />);
    expect(await screen.findByRole('heading', { name: 'Booked meetings' })).toBeTruthy();
    expect(screen.getByText('Intro call')).toBeTruthy();
    expect(screen.getByText('Phone call: +44 20 7946 0000')).toBeTruthy();
    expect(screen.getByText('What would you like to talk about?')).toBeTruthy();
    // A stranger's answer is never made into a page.
    expect(screen.getByText(/<b>Our<\/b> website/)).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
  });

  it('links a meeting link only when it is a plain https address', async () => {
    h.listLeadBookings.mockResolvedValue([
      booking({ id: 'b1', locationKind: 'link', locationDetail: 'https://meet.example/sam' }),
      booking({ id: 'b2', locationKind: 'link', locationDetail: 'javascript:alert(1)' }),
    ]);
    render(<LeadBookings workspaceId="ws-1" leadId="lead-1" />);
    expect((await screen.findAllByRole('link')).map((a) => a.getAttribute('href'))).toEqual(['https://meet.example/sam']);
  });

  it('joins the room of a video call in TaskCalendar, and shows every answer of a longer form', async () => {
    h.listLeadBookings.mockResolvedValue([
      booking({
        locationKind: 'video', roomName: 'crm:ws-1:room-1', meetingId: 'meeting-1', joinUrl: 'https://taskcalendar.co.uk/m/abc-defg-hij',
        answers: [{ question: 'Company', answer: 'Harbour Dental' }, { question: 'Your budget?', answer: 'Under 1,000' }, { question: 'Is this your first visit?', answer: 'Yes' }],
      }),
    ]);
    render(<LeadBookings workspaceId="ws-1" leadId="lead-1" />);
    expect(await screen.findByText('Video call in TaskCalendar')).toBeTruthy();
    for (const words of ['Company', 'Harbour Dental', 'Your budget?', 'Under 1,000', 'Is this your first visit?', 'Yes']) expect(screen.getByText(words)).toBeTruthy();
    // The guest's own link is the guest's: the person joins the room itself.
    expect(screen.queryByRole('link')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(h.call.actions.startMeeting).toHaveBeenCalledWith({ type: 'meeting', targetId: 'meeting-1', label: 'Intro call: Elena Rossi', roomName: 'crm:ws-1:room-1' }, 'video');
  });

  it('offers nothing to join for a video call that has no room, or a room that is not one', async () => {
    h.listLeadBookings.mockResolvedValue([
      booking({ id: 'b1', locationKind: 'video', roomName: null }),
      booking({ id: 'b2', locationKind: 'video', roomName: 'project:123' }),
      booking({ id: 'b3', locationKind: 'phone', roomName: 'crm:ws-1:room-1' }),
    ]);
    render(<LeadBookings workspaceId="ws-1" leadId="lead-1" />);
    await screen.findAllByText('Intro call');
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
  });

  it('cancels after a yes, says whether the lead was told, and reads the page again', async () => {
    h.listLeadBookings.mockResolvedValueOnce([booking()]).mockResolvedValue([]);
    h.cancelBookingFromCrm.mockResolvedValue({ emailed: true });
    const onChanged = vi.fn();
    render(<LeadBookings workspaceId="ws-1" leadId="lead-1" onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(h.cancelBookingFromCrm).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' }));
    await waitFor(() => expect(h.cancelBookingFromCrm).toHaveBeenCalledWith('booking-1'));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Cancelled. Elena Rossi was told by email.'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('Intro call')).toBeNull());
  });

  it('says so in plain words when it could not be cancelled', async () => {
    h.listLeadBookings.mockResolvedValue([booking()]);
    h.cancelBookingFromCrm.mockRejectedValue(new Error('This meeting can no longer be changed.'));
    render(<LeadBookings workspaceId="ws-1" leadId="lead-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel meeting' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('This meeting can no longer be changed.'));
  });
});

describe('{{booking_link}} in an email to a lead', () => {
  const BODY = 'Hello Elena,\n\nI would like to show you our plan.\n\nPick a time that suits you: {{booking_link}}\n\nKind regards,\nSam';
  const Harness: React.FC<{ kind?: 'lead' | 'invoice' }> = ({ kind = 'lead' }) => {
    const [email, setEmail] = useState({ subject: 'A quick call', body: BODY });
    return (
      <MemoryRouter>
        <EmailComposer kind={kind} workspaceId="ws-1" values={{ first_name: 'Elena', name: 'Elena Rossi', company: 'Harbour Dental' }} value={email} onChange={setEmail} />
        <output data-testid="now">{email.body}</output>
      </MemoryRouter>
    );
  };
  const body = () => screen.getByTestId('now').textContent ?? '';

  it('becomes the sender’s own booking link in this workspace', async () => {
    h.myBookingLink.mockResolvedValue(LINK);
    render(<Harness />);
    await waitFor(() => expect(body()).toContain(`Pick a time that suits you: ${LINK}`));
    expect(h.myBookingLink).toHaveBeenCalledWith('ws-1', 'u1');
    expect(body()).not.toContain('{{');
  });

  it('is left out, line and all, for a sender with no booking page', async () => {
    h.myBookingLink.mockResolvedValue(null);
    render(<Harness />);
    await waitFor(() => expect(body()).toBe('Hello Elena,\n\nI would like to show you our plan.\n\nKind regards,\nSam'));
  });

  it('is not looked up for an email that cannot carry it', async () => {
    h.myBookingLink.mockResolvedValue(LINK);
    render(<Harness kind="invoice" />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.myBookingLink).not.toHaveBeenCalled();
    expect(body()).toContain('{{booking_link}}');
  });
});
