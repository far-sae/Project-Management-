// A sent invoice: "Change due date" (a new date, and the client can be
// emailed the new PDF) and "Change and send again" (void, then an editable copy).
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { Invoice } from '../../../../api/_signroom/shared/types';
import { crmCurrency, crmList, customer, delivery, invoice, issued, payment, stubBrowser, workspace } from './fixtures';

const sr = vi.hoisted(() => {
  const call = vi.fn();
  const pdf = vi.fn();
  return { call, pdf, state: { client: { call, pdf, upload: vi.fn() }, workspaceId: 'w' as string | null } };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 20_000 });

vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => sr.state }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ isAdmin: true }) }));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmCompanies: () => crmList([]), useCrmDeals: () => crmList([]) }));
vi.mock('@/context/CrmCurrencyContext', () => ({ useCrmCurrency: () => crmCurrency }));

import { InvoiceDetailPage } from '@/pages/signroom/InvoiceDetail';

type Body = Record<string, unknown>;
type Answer = (body: Body) => unknown;
const TOM = { name: 'Kestrel Gym', contactName: 'Tom Okafor', email: 'tom@kestrelgym.example', companyNumber: '' };
const sent = (over: Partial<Invoice> = {}) => issued({ customer: TOM, dueDate: '2026-12-20', sentAt: '2026-12-01T10:00:00Z', ...over });
const copyDraft = invoice({ id: 'i2', number: 'INV-0002', customer: TOM });

const server = { invoice: sent() as Invoice, on: {} as Record<string, Answer> };

function serve(start: Invoice, on: Record<string, Answer> = {}) {
  server.invoice = start;
  server.on = on;
  sr.call.mockImplementation(async (path: string, body?: Body) => {
    if (path === 'clients') return [customer()];
    if (path === 'billing/delivery') return delivery;
    if (path === 'session') return { workspace: workspace() };
    if (path === 'billing/i1') return server.invoice;
    if (path === 'billing/i2') return copyDraft;
    if (path === 'billing/i1/deliveries') return { deliveries: [] };
    const action = path.replace('billing/i1/', '');
    if (server.on[action]) return server.on[action]!(body ?? {});
    throw Object.assign(new Error('Run the latest database update to use this.'), { status: 503 });
  });
}

/** Where the page is now. */
const Where: React.FC = () => <output data-testid="where">{useLocation().pathname}</output>;
const where = () => screen.getByTestId('where').textContent;
const open = async () => {
  render(
    <MemoryRouter initialEntries={['/crm/invoices/i1']}>
      <Routes><Route path="/crm/invoices/:id" element={<><InvoiceDetailPage /><Where /></>} /></Routes>
    </MemoryRouter>,
  );
  await screen.findByRole('heading', { level: 1 });
};
const bodyOf = (path: string) => sr.call.mock.calls.find((c) => c[0] === path)?.[1] as Body | undefined;
const called = (path: string) => sr.call.mock.calls.some((c) => c[0] === path);

beforeEach(() => {
  stubBrowser();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T12:00:00Z'));
  sr.call.mockReset();
  sr.pdf.mockReset();
  sr.pdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
  toast.success.mockReset();
  toast.error.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Change due date', () => {
  it('is offered on a sent invoice with no payment, and not on a part-paid, paid or voided one', async () => {
    serve(sent());
    await open();
    expect(screen.getByRole('button', { name: 'Change due date' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Change and send again' })).toBeTruthy();
    cleanup();

    for (const doc of [
      sent({ status: 'Part paid', payments: [payment({ amountMinor: 500 })] }),
      sent({ status: 'Paid', payments: [payment({ amountMinor: 1800 })] }),
      sent({ status: 'Voided' }),
    ]) {
      serve(doc);
      await open();
      expect(screen.queryByRole('button', { name: 'Change due date' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Change and send again' })).toBeNull();
      cleanup();
    }
  });

  it('saves the new date and, with the switch on (the default), emails the client', async () => {
    serve(sent(), { 'due-date': (b) => ({ invoice: sent({ dueDate: String(b.dueDate), revision: 4 }), emailed: true }) });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change due date' }));
    const dialog = within(await screen.findByRole('dialog'));
    const date = dialog.getByLabelText('New due date') as HTMLInputElement;
    expect(date.value).toBe('2026-12-20');
    expect(date.min).toBe('2026-11-01');
    const tell = dialog.getByRole('switch', { name: 'Email the client the updated invoice' });
    expect(tell.getAttribute('aria-checked')).toBe('true');
    fireEvent.change(date, { target: { value: '2027-01-10' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Due date changed to 10 Jan 2027. Email sent to tom@kestrelgym.example.'));
    expect(bodyOf('billing/i1/due-date')).toEqual({ revision: 3, dueDate: '2027-01-10', notify: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('with the switch off, sends no email', async () => {
    serve(sent(), { 'due-date': (b) => ({ invoice: sent({ dueDate: String(b.dueDate), revision: 4 }), emailed: false }) });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change due date' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('New due date'), { target: { value: '2027-01-10' } });
    fireEvent.click(dialog.getByRole('switch', { name: 'Email the client the updated invoice' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Due date changed to 10 Jan 2027.'));
    expect(bodyOf('billing/i1/due-date')).toMatchObject({ notify: false });
  });

  it('says so when the date changed but the email did not go', async () => {
    serve(sent(), {
      'due-date': (b) => ({ invoice: sent({ dueDate: String(b.dueDate), revision: 4 }), emailed: false, emailError: 'This invoice has been sent 5 times this hour. Try again in 42 minutes.' }),
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change due date' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('New due date'), { target: { value: '2027-01-10' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Due date changed to 10 Jan 2027.'));
    expect(toast.error).toHaveBeenCalledWith('The email was not sent. This invoice has been sent 5 times this hour. Try again in 42 minutes.');
  });

  it('shows a refusal in plain words and keeps the window open', async () => {
    serve(sent(), {
      'due-date': () => {
        throw Object.assign(new Error('The due date cannot be before the invoice date.'), { status: 400 });
      },
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change due date' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The due date cannot be before the invoice date.', undefined));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('the history shows both dates and who changed it, and not the stored record of the earlier PDF', async () => {
    serve(sent({
      events: [
        ...sent().events,
        { at: '2026-12-04T09:00:00Z', type: 'Due date changed from 20 Dec 2026 to 10 Jan 2027', actor: 'sam@example.com' },
        { at: '2026-12-04T09:00:00Z', type: `Earlier PDF kept: ${'a'.repeat(64)}`, actor: 'sam@example.com' },
      ],
    }));
    await open();
    expect(await screen.findByText('Due date changed from 20 Dec 2026 to 10 Jan 2027')).toBeTruthy();
    expect(screen.queryByText(/Earlier PDF kept/)).toBeNull();
  });

  it('with no email address the switch is off and cannot be turned on', async () => {
    serve(sent({ customer: { ...TOM, email: '' } }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change due date' }));
    const dialog = within(await screen.findByRole('dialog'));
    const tell = dialog.getByRole('switch', { name: 'Email the client the updated invoice' }) as HTMLButtonElement;
    expect(tell.getAttribute('aria-checked')).toBe('false');
    expect(tell.disabled).toBe(true);
  });
});

describe('Change and send again', () => {
  it('asks first, then voids the invoice, makes the copy and opens it', async () => {
    serve(sent(), {
      void: () => sent({ status: 'Voided', revision: 4 }),
      copy: () => copyDraft,
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change and send again' }));
    const confirm = within(await screen.findByRole('alertdialog'));
    expect(confirm.getByText('This voids the invoice you sent. A copy opens for you to change and send. Go on?')).toBeTruthy();
    expect(called('billing/i1/void')).toBe(false);
    fireEvent.click(confirm.getByRole('button', { name: 'Go on' }));

    await waitFor(() => expect(where()).toBe('/crm/invoices/i2'));
    expect(bodyOf('billing/i1/void')).toEqual({ revision: 3 });
    expect(bodyOf('billing/i1/copy')).toEqual({});
    const order = sr.call.mock.calls.map((c) => c[0]).filter((p) => p === 'billing/i1/void' || p === 'billing/i1/copy');
    expect(order).toEqual(['billing/i1/void', 'billing/i1/copy']);
    expect(toast.success).toHaveBeenCalledWith('INV-0001 is voided. INV-0002 is ready to change and send.');
  });

  it('cancel changes nothing', async () => {
    serve(sent());
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change and send again' }));
    const confirm = within(await screen.findByRole('alertdialog'));
    fireEvent.click(confirm.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(called('billing/i1/void')).toBe(false);
  });

  it('when the void is refused, no copy is made', async () => {
    serve(sent(), {
      void: () => {
        throw Object.assign(new Error('The invoice changed. Reload it and try again.'), { status: 409 });
      },
      copy: () => copyDraft,
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change and send again' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Go on' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(called('billing/i1/copy')).toBe(false);
    expect(where()).toBe('/crm/invoices/i1');
  });

  it('when the copy cannot be made after the void, says what to do', async () => {
    serve(sent(), {
      void: () => sent({ status: 'Voided', revision: 4 }),
      copy: () => {
        throw Object.assign(new Error('Restore this client before making a new invoice for them.'), { status: 409 });
      },
    });
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Change and send again' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Go on' }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('INV-0001 is voided, but the copy could not be made. Restore this client before making a new invoice for them.'),
    );
    expect(where()).toBe('/crm/invoices/i1');
  });
});
