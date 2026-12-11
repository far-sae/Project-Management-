// The Send window of an invoice: the tick "Send reminders automatically" is
// the sender's yes to the two reminders. On by default, shown for a first
// send only, and never for a receipt.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { invoice as draftInvoice, issued, payment } from './fixtures';

const render = (ui: React.ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

const h = vi.hoisted(() => {
  const call = vi.fn();
  return { call, signroom: { client: { call }, workspaceId: 'ws-1' } };
});
vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => h.signroom }));
vi.mock('@/services/signroom/client', () => ({
  signroomClient: () => ({ call: async (path: string) => (path === 'crm-email' ? { mailboxes: [], settings: {}, canChange: false, available: true } : {}) }),
}));
vi.mock('@/services/supabase/crmHub/emailTemplates', () => ({ listEmailTemplates: async () => [], createEmailTemplate: vi.fn() }));

import { SendCheck } from '@/components/signroom/billing/SendDocumentDialog';

const TICK = /Send reminders automatically: 2 days before the due date and on the day/;
const TO = 'elena@northwind.example';

/** What the documents server says about the workspace: reminders set up or not, and how the tick starts. */
const session = (over: { remindersReady?: boolean; autoReminders?: boolean } = {}) =>
  h.call.mockImplementation(async (path: string) =>
    path === 'session'
      ? {
        workspace: { id: 'ws-1', name: 'Sam Studio', ...(over.autoReminders === undefined ? {} : { autoReminders: over.autoReminders }) },
        ...(over.remindersReady === undefined ? { remindersReady: true } : { remindersReady: over.remindersReady }),
      }
      : {});

const open = (props: Partial<React.ComponentProps<typeof SendCheck>> = {}) => {
  const onYes = vi.fn();
  render(<SendCheck open onOpenChange={() => undefined} title="Send invoice INV-0001?" to={TO} invoice={issued()} onYes={onYes} {...props} />);
  return onYes;
};
const sendIt = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, send it' }));
};

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  h.call.mockReset();
  session();
});
afterEach(cleanup);

describe('the reminders tick when an invoice is sent', () => {
  it('is ticked by default, says what goes and to whom, and goes with the send', async () => {
    const onYes = open();
    const tick = (await screen.findByRole('checkbox', { name: TICK })) as HTMLInputElement;
    expect(tick.checked).toBe(true);
    expect(screen.getByText(new RegExp(`If it is not marked paid, ${TO.replace('.', '\\.')} gets one short email 2 days before the due date and one on the day`))).toBeTruthy();
    // The last question says it once more.
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findByRole('alertdialog')).textContent).toContain('Reminders then go by themselves 2 days before the due date and on the day, unless it is marked paid.');
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Back' }));
    await sendIt();
    expect(onYes).toHaveBeenCalledWith(expect.objectContaining({ autoReminders: true, attachPdf: true }));
  });

  it('unticked, the send says no reminders', async () => {
    const onYes = open();
    fireEvent.click(await screen.findByRole('checkbox', { name: TICK }));
    expect(screen.getByText('No reminders are sent for this one.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findByRole('alertdialog')).textContent).not.toContain('Reminders then go');
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Back' }));
    await sendIt();
    expect(onYes).toHaveBeenCalledWith(expect.objectContaining({ autoReminders: false }));
  });

  it('starts unticked when the workspace switched automatic reminders off', async () => {
    session({ autoReminders: false });
    const onYes = open();
    const tick = (await screen.findByRole('checkbox', { name: TICK })) as HTMLInputElement;
    expect(tick.checked).toBe(false);
    await sendIt();
    expect(onYes).toHaveBeenCalledWith(expect.objectContaining({ autoReminders: false }));
  });

  it('is offered when a draft is issued and sent in one go', async () => {
    open({ invoice: draftInvoice({ customer: { name: 'Northwind Studio', contactName: 'Elena Rossi', email: TO, companyNumber: '' } }), confirmLabel: 'Issue and send' });
    expect(await screen.findByRole('checkbox', { name: TICK })).toBeTruthy();
  });

  it('is not shown for a receipt, a paid invoice, or an invoice already sent: nothing about reminders is sent along', async () => {
    for (const props of [
      { invoice: issued({ status: 'Part paid', payments: [payment()] }), payment: payment() },
      { invoice: issued({ status: 'Paid', payments: [payment({ amountMinor: 1800 })] }) },
      { invoice: issued({ sentAt: '2026-11-03T09:00:00Z' }) },
    ]) {
      const onYes = open(props);
      await screen.findByRole('button', { name: 'Send' });
      expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull();
      await sendIt();
      expect(onYes.mock.calls[0][0]).not.toHaveProperty('autoReminders');
      cleanup();
    }
  });

  it('is not shown, and says nothing in the send, until reminders are set up', async () => {
    session({ remindersReady: false });
    const onYes = open();
    await screen.findByRole('button', { name: 'Send' });
    await waitFor(() => expect(h.call).toHaveBeenCalledWith('session'));
    expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull();
    await sendIt();
    expect(onYes.mock.calls[0][0]).not.toHaveProperty('autoReminders');
  });
});
