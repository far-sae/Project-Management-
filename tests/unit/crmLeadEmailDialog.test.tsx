// Writing an email to a lead from the lead's own page.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({ call: vi.fn(), toast: { success: vi.fn(), error: vi.fn() }, clientFor: vi.fn(), mailboxes: [] as unknown[], plan: { now: true, sentence: 'It goes now.' } as Record<string, unknown> }));
vi.mock('sonner', () => ({ toast: h.toast }));
// Our company name for the sign-off, and no saved templates.
// The CRM's mailboxes, for the From choice.
vi.mock('@/services/signroom/client', () => ({
  signroomClient: () => ({ call: async (path: string) => (path === 'crm-email' ? { mailboxes: h.mailboxes, settings: {}, canChange: false, available: true } : { workspace: { name: 'Sam Studio' } }) }),
}));
vi.mock('@/services/supabase/crmHub/emailTemplates', () => ({ listEmailTemplates: async () => [], createEmailTemplate: vi.fn() }));
vi.mock('@/services/automation/client', () => ({
  automationClient: (workspaceId: string) => {
    h.clientFor(workspaceId);
    // When it would go: the confirm step asks first.
    return { call: (path: string, body?: unknown) => (path === 'crm-email/plan' ? Promise.resolve(h.plan) : h.call(path, body)) };
  },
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
  h.mailboxes = [];
  h.plan = { now: true, sentence: 'It goes now.' };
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
    expect(dialog.textContent).toContain('Their answer shows in the CRM inbox and on this lead’s timeline when your CRM mailbox reads replies (CRM Settings → Email).');
    expect(dialog.textContent).not.toContain('Email page');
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

describe('when it goes, and from which mailbox', () => {
  const writeAndCheck = async () => {
    type('Subject', 'Your website');
    type('Message', 'Hello.');
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }));
    return screen.findByRole('alertdialog');
  };

  it('says in the confirm step when it goes outside the sending hours, and says it again once it waits', async () => {
    h.plan = { now: false, at: '2026-12-07T09:00:00.000Z', sentence: 'It goes on Monday at 09:00 (Europe/London).' };
    h.call.mockResolvedValue({ sentTo: 'elena@northwind.example', tracked: false, queued: true, at: '2026-12-07T09:00:00.000Z', when: 'It goes on Monday at 09:00 (Europe/London).' });
    show();
    const check = await writeAndCheck();
    await waitFor(() => expect(check.textContent).toContain('It goes on Monday at 09:00 (Europe/London).'));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('The email to elena@northwind.example waits. It goes on Monday at 09:00 (Europe/London).'));
  });

  it('offers From when the CRM has two mailboxes that can send, with the default chosen, and sends from the one chosen', async () => {
    h.mailboxes = [
      { id: 'main', kind: 'smtp', email: 'sam@northwind.example', ready: true, isDefault: true, reading: 'on' },
      { id: '5e000000-0000-4000-8000-000000000001', kind: 'smtp', email: 'sales@northwind.example', ready: true, isDefault: false, reading: 'off' },
    ];
    show();
    const from = (await screen.findByLabelText('From')) as HTMLSelectElement;
    await waitFor(() => expect(from.value).toBe('main'));
    fireEvent.change(from, { target: { value: '5e000000-0000-4000-8000-000000000001' } });
    await writeAndCheck();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(h.call).toHaveBeenCalledWith('leads/lead-1/email', { subject: 'Your website', body: 'Hello.', fromMailbox: '5e000000-0000-4000-8000-000000000001' }));
  });

  it('shows no From choice with one mailbox', async () => {
    h.mailboxes = [{ id: 'main', kind: 'smtp', email: 'sam@northwind.example', ready: true, isDefault: true, reading: 'on' }];
    show();
    await screen.findByLabelText('Subject');
    expect(screen.queryByLabelText('From')).toBeNull();
  });
});

describe('an email to a company, from the same window', () => {
  const showCompany = () => render(
    <MemoryRouter>
      <LeadEmailDialog
        open onOpenChange={onOpenChange} workspaceId="ws-1" to="company"
        lead={{ id: 'co-1', name: 'Northwind Studio', email: 'hello@northwind.example' }} onSent={onSent}
      />
    </MemoryRouter>,
  );

  it('says who it goes to, and that it shows on the company, not on a lead', () => {
    showCompany();
    const dialog = screen.getByRole('dialog', { name: 'Email Northwind Studio' });
    expect(dialog.textContent).toContain('To hello@northwind.example');
    expect(dialog.textContent).toContain('shows on this company’s timeline');
    expect(dialog.textContent).toContain('Their answer goes to the mailbox it is sent from.');
    expect(dialog.textContent).not.toContain('this lead');
  });

  it('sends the subject and the words for this company, and nothing else', async () => {
    h.call.mockResolvedValue({ sentTo: 'hello@northwind.example', tracked: false });
    showCompany();
    type('Subject', '  Our proposal ');
    type('Message', 'Hello,\n\nHere is the proposal.\n');
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(h.call).toHaveBeenCalledTimes(1));
    // The company is named by its id: the address is the server's to read.
    expect(h.call).toHaveBeenCalledWith('companies/co-1/email', { subject: 'Our proposal', body: 'Hello,\n\nHere is the proposal.' });
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('Email sent to hello@northwind.example.'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSent).toHaveBeenCalled();
  });

  it('says before sending when it cannot go now, because an email to a company does not wait', async () => {
    h.plan = { now: false, at: '2026-12-07T09:00:00.000Z', sentence: 'It goes on Monday at 09:00 (Europe/London).' };
    showCompany();
    type('Subject', 'Our proposal');
    type('Message', 'Hello.');
    fireEvent.click(screen.getByRole('button', { name: 'Send email' }));
    const check = screen.getByRole('alertdialog');
    await waitFor(() => expect(check.textContent).toContain('It cannot be sent now: it is outside your sending hours or over today’s limit, and an email to a company does not wait.'));
    expect((screen.getByRole('button', { name: 'Yes, send it' }) as HTMLButtonElement).disabled).toBe(true);
    expect(h.call).not.toHaveBeenCalled();
  });
});
