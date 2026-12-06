// Writing an email to a lead from the lead's own page.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ call: vi.fn(), toast: { success: vi.fn(), error: vi.fn() }, clientFor: vi.fn() }));
vi.mock('sonner', () => ({ toast: h.toast }));
// Our company name for the sign-off, and no saved templates.
vi.mock('@/services/signroom/client', () => ({ signroomClient: () => ({ call: async () => ({ workspace: { name: 'Sam Studio' } }) }) }));
vi.mock('@/services/supabase/crmHub/emailTemplates', () => ({ listEmailTemplates: async () => [], createEmailTemplate: vi.fn() }));
vi.mock('@/services/automation/client', () => ({
  automationClient: (workspaceId: string) => { h.clientFor(workspaceId); return { call: h.call }; },
  errorSentence: (e: unknown) => (e instanceof Error ? e.message : 'The request could not be completed. Please try again.'),
}));

import { LeadEmailDialog } from '@/components/crmHub/LeadEmailDialog';

const onOpenChange = vi.fn();
const onSent = vi.fn();
const show = () => render(
  <MemoryRouter>
    <LeadEmailDialog open onOpenChange={onOpenChange} workspaceId="ws-1" lead={{ id: 'lead-1', name: 'Elena Rossi', email: 'elena@northwind.example' }} onSent={onSent} />
  </MemoryRouter>,
);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  for (const fn of [h.call, h.clientFor, h.toast.success, h.toast.error, onOpenChange, onSent]) fn.mockReset();
  h.call.mockResolvedValue({ sentTo: 'elena@northwind.example', tracked: true });
});
afterEach(cleanup);

describe('an email to a lead', () => {
  it('says who it goes to and where it is sent from', () => {
    show();
    const dialog = screen.getByRole('dialog', { name: 'Email Elena Rossi' });
    expect(dialog.textContent).toContain('To elena@northwind.example');
    expect(dialog.textContent).toContain('sent from your connected mailbox');
    // Where the answer will show: the CRM's own inbox, not the Email area's.
    // Honest before sending: the server only knows afterwards whether the answer can be caught.
    expect(dialog.textContent).toContain('If your team’s mailbox is connected on the Email page, their answer shows in the CRM inbox and on this lead’s timeline.');
    expect(dialog.textContent).not.toContain('arrives in your mailbox');
    expect((within(dialog).getByRole('button', { name: 'Send email' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('sends the subject and the words for this lead, and nothing else', async () => {
    show();
    type('Subject', '  Your website ');
    type('Message', 'Hello Elena,\n\nHere is the plan.\n');
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(h.call).toHaveBeenCalledTimes(1));
    expect(h.clientFor).toHaveBeenCalledWith('ws-1');
    // The lead is named by its id: the address is the server's to read.
    expect(h.call).toHaveBeenCalledWith('leads/lead-1/email', { subject: 'Your website', body: 'Hello Elena,\n\nHere is the plan.' });
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Email sent to elena@northwind.example.'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSent).toHaveBeenCalled();
  });

  it('says where the answer goes when it cannot be shown in the CRM inbox', async () => {
    h.call.mockResolvedValue({ sentTo: 'elena@northwind.example', tracked: false });
    show();
    type('Subject', 'Your website');
    type('Message', 'Hello.');
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Email sent to elena@northwind.example.', {
      description: 'Their answer will go to your own mailbox, not the CRM inbox.',
    }));
  });

  it('needs both a subject and a message', () => {
    show();
    type('Subject', 'Hi');
    expect((screen.getByRole('button', { name: 'Send email' }) as HTMLButtonElement).disabled).toBe(true);
    type('Message', 'Hello.');
    expect((screen.getByRole('button', { name: 'Send email' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps what was written, and the window open, when it could not be sent', async () => {
    h.call.mockRejectedValue(new Error('This person asked not to get emails from you, so the email was not sent.'));
    show();
    type('Subject', 'Hi');
    type('Message', 'Hello.');
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('This person asked not to get emails from you, so the email was not sent.'));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Hello.');
    expect(onSent).not.toHaveBeenCalled();
  });

  it('asks first: Send email shows who it goes to and the subject, and sends nothing yet', () => {
    show();
    type('Subject', 'Your website');
    type('Message', 'Hello.');
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }));
    const check = screen.getByRole('alertdialog', { name: 'Send this email?' });
    expect(check.textContent).toContain('Elena Rossi');
    expect(check.textContent).toContain('elena@northwind.example');
    expect(check.textContent).toContain('Your website');
    expect(h.call).not.toHaveBeenCalled();
  });

  it('goes back to the email, with what was written, when not sure yet', () => {
    show();
    type('Subject', 'Your website');
    type('Message', 'Hello.');
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to the email' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Hello.');
    expect(h.call).not.toHaveBeenCalled();
  });
});

describe('an email to a lead: ready words', () => {
  it('starts with a greeting by first name and our company in the sign-off, and offers templates and AI', async () => {
    show();
    await waitFor(() => expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toContain('Sam Studio'));
    expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value.startsWith('Hello Elena,')).toBe(true);
    expect(screen.getByRole('combobox', { name: 'Template' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Write with AI' })).toBeTruthy();
  });
});
