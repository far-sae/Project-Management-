// The invoices card on a company, deal or lead page: each invoice can be paid,
// sent and downloaded from the card, and its receipts are listed under it.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { crmCompany, crmCurrency, crmDeal, crmList, invoice, issued, payment, stubBrowser } from './fixtures';

const sr = vi.hoisted(() => {
  const call = vi.fn();
  const pdf = vi.fn();
  return { call, pdf, state: { client: { call, pdf, upload: vi.fn() }, workspaceId: 'w' as string | null } };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => sr.state }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useCrmHub', () => ({
  useCrmCompanies: () => crmList([crmCompany('co1', 'Northwind Studio')]),
  useCrmDeals: () => crmList([crmDeal('d1', 'Northwind website', 'co1', 9500)]),
}));
vi.mock('@/context/CrmCurrencyContext', () => ({ useCrmCurrency: () => crmCurrency }));

import { InvoicesPanel } from '@/components/signroom/billing/InvoicesPanel';

const draft = invoice({ id: 'a', number: 'INV-0001' });
const owed = issued({ id: 'b', number: 'INV-0002', dueDate: '2099-01-10' });
const partPaid = issued({
  id: 'c', number: 'INV-0003', status: 'Part paid', revision: 4, totalMinor: 20000, subtotalMinor: 20000, taxMinor: 0,
  payments: [payment({ id: 'p1', amountMinor: 5000, paidOn: '2026-11-05', receiptNumber: 'INV-0003-R01' })],
});
const paid = issued({
  id: 'd', number: 'INV-0004', status: 'Paid', sentAt: '2026-11-03T09:00:00Z',
  payments: [payment({ id: 'p2', amountMinor: 1800, paidOn: '2026-11-06', receiptNumber: 'INV-0004-R01' })],
});
const noEmail = issued({ id: 'e', number: 'INV-0005', customer: { name: 'Northwind Studio', contactName: '', email: '', companyNumber: '' } });
const voided = issued({ id: 'f', number: 'INV-0006', status: 'Voided' });

function serve(list = [draft, owed, partPaid, paid, noEmail, voided], extra: Record<string, () => unknown> = {}) {
  sr.call.mockImplementation(async (path: string) => {
    if (path === 'billing?companyId=co1') return list;
    const answer = extra[path];
    if (answer) return answer();
    throw new Error(`unexpected ${path}`);
  });
}
const show = async () => {
  render(<MemoryRouter><InvoicesPanel companyId="co1" /></MemoryRouter>);
  await screen.findByRole('link', { name: 'INV-0002' });
};
/** The part of the card that is one invoice. */
const entry = (number: string) => within(screen.getByRole('link', { name: number }).closest('li') as HTMLElement);
const listCalls = () => sr.call.mock.calls.filter((c) => c[0] === 'billing?companyId=co1').length;

beforeEach(() => {
  stubBrowser();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T12:00:00Z'));
  sr.state.workspaceId = 'w';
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

describe('what each invoice offers, by its status', () => {
  it('offers a draft only to carry on editing it', async () => {
    serve([draft, owed]);
    await show();
    const row = entry('INV-0001');
    expect(row.getByRole('link', { name: 'Continue editing INV-0001' }).getAttribute('href')).toBe('/crm/invoices/a');
    expect(row.queryByRole('button', { name: /Record payment/ })).toBeNull();
    expect(row.queryByRole('button', { name: /Send invoice/ })).toBeNull();
  });

  it('offers payment, sending and the PDF while money is owed', async () => {
    serve();
    await show();
    const row = entry('INV-0002');
    expect(row.getByRole('button', { name: 'Record payment for INV-0002' })).toBeTruthy();
    expect(row.getByRole('button', { name: 'Send invoice INV-0002' }).textContent).toBe('Send');
    expect(row.getByRole('button', { name: 'Download the PDF of INV-0002' })).toBeTruthy();
    expect(row.queryByRole('link', { name: /Continue editing/ })).toBeNull();
  });

  it('offers no payment once it is paid, and says it was sent before', async () => {
    serve();
    await show();
    const row = entry('INV-0004');
    expect(row.queryByRole('button', { name: /Record payment/ })).toBeNull();
    expect(row.getByRole('button', { name: 'Send invoice INV-0004' }).textContent).toBe('Send again');
  });

  it('cannot send an invoice that has no email address', async () => {
    serve();
    await show();
    const row = entry('INV-0005');
    expect(row.queryByRole('button', { name: /Send invoice/ })).toBeNull();
    expect(row.getByRole('button', { name: 'Record payment for INV-0005' })).toBeTruthy();
  });

  it('offers neither payment nor sending for a voided invoice', async () => {
    serve();
    await show();
    const row = entry('INV-0006');
    expect(row.queryByRole('button', { name: /Record payment/ })).toBeNull();
    expect(row.queryByRole('button', { name: /Send invoice/ })).toBeNull();
  });
});

describe('paying from the card', () => {
  it('records the payment in the card, makes the receipt and reads the list again', async () => {
    serve(undefined, { 'billing/b/payment': () => ({ ...owed, status: 'Paid' }) });
    await show();
    fireEvent.click(entry('INV-0002').getByRole('button', { name: 'Record payment for INV-0002' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Create a receipt' }));
    expect((dialog.getByLabelText('Amount received (GBP)') as HTMLInputElement).value).toBe('18.00');
    fireEvent.click(dialog.getByRole('checkbox', { name: 'I confirm this payment has actually been received.' }));
    const before = listCalls();
    fireEvent.click(dialog.getByRole('button', { name: 'Record payment and create receipt' }));
    await waitFor(() => expect(sr.call).toHaveBeenCalledWith('billing/b/payment', {
      revision: 3, amount: '18.00', paidOn: '2026-11-19', method: 'Bank transfer', reference: '',
    }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Payment recorded and receipt created.'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(listCalls()).toBeGreaterThan(before);
  });

  it('keeps the window open and says why when the payment is refused', async () => {
    serve(undefined, { 'billing/b/payment': () => { throw new Error('Payment must be positive and no larger than the outstanding balance.'); } });
    await show();
    fireEvent.click(entry('INV-0002').getByRole('button', { name: 'Record payment for INV-0002' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Create a receipt' }));
    fireEvent.click(dialog.getByRole('checkbox', { name: 'I confirm this payment has actually been received.' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Record payment and create receipt' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Payment must be positive and no larger than the outstanding balance.'));
    expect(screen.getByRole('dialog', { name: 'Create a receipt' })).toBeTruthy();
  });
});

describe('sending and downloading from the card', () => {
  it('sends the words that were written, with a link instead of the PDF when that is chosen', async () => {
    serve(undefined, { 'billing/b/send': () => ({ ...owed, sentAt: '2026-11-19T12:00:00Z' }) });
    await show();
    fireEvent.click(entry('INV-0002').getByRole('button', { name: 'Send invoice INV-0002' }));
    const check = within(await screen.findByRole('dialog', { name: 'Send invoice INV-0002?' }));
    expect((check.getByLabelText('Subject') as HTMLInputElement).value).toBe('Invoice INV-0002 from Sam Studio');
    fireEvent.change(check.getByLabelText('Message'), { target: { value: 'Here it is, thank you.' } });
    const yes = check.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    fireEvent.click(check.getByRole('checkbox', { name: /Attach the PDF/ }));
    expect(yes.disabled).toBe(true);
    expect(check.getByText('Choose the PDF, the link, or both.')).toBeTruthy();
    fireEvent.click(check.getByRole('checkbox', { name: /Add a private link/ }));
    expect(yes.disabled).toBe(false);
    fireEvent.click(yes);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(sr.call).toHaveBeenCalledWith('billing/b/send', {
      subject: 'Invoice INV-0002 from Sam Studio', message: 'Here it is, thank you.', attachPdf: false, includeLink: true,
    }));
  });

  it('asks before the invoice is emailed, and sends it on yes', async () => {
    serve(undefined, { 'billing/b/send': () => ({ ...owed, sentAt: '2026-11-19T12:00:00Z' }) });
    await show();
    fireEvent.click(entry('INV-0002').getByRole('button', { name: 'Send invoice INV-0002' }));
    const check = within(await screen.findByRole('dialog', { name: 'Send invoice INV-0002?' }));
    expect(check.getByText(/elena@northwind\.example/)).toBeTruthy();
    expect(sr.call).not.toHaveBeenCalledWith('billing/b/send', expect.objectContaining({ attachPdf: true, includeLink: false }));
    fireEvent.click(check.getByRole('button', { name: 'Send' }));
    // Send asks once more: who it goes to and the subject, and nothing has gone yet.
    const sure = within(await screen.findByRole('alertdialog', { name: 'Send this email?' }));
    expect(sure.getByText('elena@northwind.example')).toBeTruthy();
    expect(sr.call.mock.calls.some((c) => c[0] === 'billing/b/send')).toBe(false);
    fireEvent.click(sure.getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(sr.call).toHaveBeenCalledWith('billing/b/send', expect.objectContaining({ attachPdf: true, includeLink: false })));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email sent to elena@northwind.example.'));
  });

  it('sends nothing when the question is answered with Cancel', async () => {
    serve();
    await show();
    fireEvent.click(entry('INV-0002').getByRole('button', { name: 'Send invoice INV-0002' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sr.call).not.toHaveBeenCalledWith('billing/b/send', expect.objectContaining({ attachPdf: true, includeLink: false }));
  });

  it('downloads the invoice PDF with one press', async () => {
    serve();
    await show();
    fireEvent.click(entry('INV-0002').getByRole('button', { name: 'Download the PDF of INV-0002' }));
    await waitFor(() => expect(sr.pdf).toHaveBeenCalledWith('billing/b/artifact'));
  });
});

describe('receipts under each invoice', () => {
  it('lists each receipt with its date and amount', async () => {
    serve();
    await show();
    const receipts = within(entry('INV-0003').getByRole('list', { name: 'Receipts for INV-0003' }));
    const item = within(receipts.getByText('INV-0003-R01').closest('li') as HTMLElement);
    expect(item.getByText('5 Nov 2026')).toBeTruthy();
    expect(item.getByText('£50.00')).toBeTruthy();
    expect(entry('INV-0002').queryByRole('list', { name: /Receipts/ })).toBeNull();
  });

  it('downloads a receipt', async () => {
    serve();
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Download receipt INV-0003-R01' }));
    await waitFor(() => expect(sr.pdf).toHaveBeenCalledWith('billing/c/artifact?payment=p1'));
  });

  it('asks before a receipt is emailed, and sends that receipt on yes', async () => {
    serve(undefined, { 'billing/c/send-receipt': () => partPaid });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Send receipt INV-0003-R01' }));
    const check = within(await screen.findByRole('dialog', { name: 'Send receipt INV-0003-R01?' }));
    expect(sr.call).not.toHaveBeenCalledWith('billing/c/send-receipt', expect.objectContaining({ paymentId: 'p1', attachPdf: true, includeLink: false }));
    fireEvent.click(check.getByRole('button', { name: 'Send' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(sr.call).toHaveBeenCalledWith('billing/c/send-receipt', expect.objectContaining({ paymentId: 'p1', attachPdf: true, includeLink: false })));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email sent to elena@northwind.example.'));
  });

  it('says it in plain words when the email could not be sent', async () => {
    serve(undefined, { 'billing/c/send-receipt': () => { throw new Error('This invoice has no customer email address.'); } });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Send receipt INV-0003-R01' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('This invoice has no customer email address.'));
  });
});
