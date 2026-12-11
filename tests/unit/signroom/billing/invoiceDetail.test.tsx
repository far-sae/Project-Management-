// One invoice: the draft editor and its totals, issuing, payments and receipts, voiding and sending.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter } from 'react-router-dom';
import type { Invoice } from '../../../../api/_signroom/shared/types';
import { crmCurrency, crmDeal, crmList, customer, delivery, designLine, invoice, issued, payment, stubBrowser, workspace } from './fixtures';

const sr = vi.hoisted(() => {
  const call = vi.fn();
  const pdf = vi.fn();
  return { call, pdf, state: { client: { call, pdf, upload: vi.fn() }, workspaceId: 'w' as string | null } };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const crm = vi.hoisted(() => ({ deals: [] as unknown[], currency: 'GBP' }));

vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => sr.state }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ isAdmin: true }) }));
vi.mock('@/hooks/useCrmHub', () => ({ useCrmCompanies: () => crmList([]), useCrmDeals: () => crmList(crm.deals) }));
vi.mock('@/context/CrmCurrencyContext', () => ({ useCrmCurrency: () => ({ ...crmCurrency, code: crm.currency }) }));

import { InvoiceDetailPage } from '@/pages/signroom/InvoiceDetail';

type Body = Record<string, unknown>;
/** What the pretend server holds, and how it answers each change. */
const server = {
  invoice: invoice() as Invoice,
  customers: [customer()],
  /** What the CRM says about the company now, when it differs from the customer on the list. */
  latest: null as ReturnType<typeof customer> | null,
  delivery,
  on: {} as Record<string, (body: Body) => Invoice>,
};

const savedDraft = () => invoice({ revision: 2, lines: [designLine], subtotalMinor: 1500, taxMinor: 300, totalMinor: 1800 });

function serve(start: Invoice, on: Record<string, (body: Body) => Invoice> = {}) {
  server.invoice = start;
  server.on = on;
  sr.call.mockImplementation(async (path: string, body?: Body) => {
    if (path === 'clients') return server.customers;
    if (path === 'clients/from-company') return server.latest ?? server.customers[0];
    if (path === 'billing/delivery') return server.delivery;
    if (path === 'session') return { workspace: workspace() };
    if (path === 'billing/i1') return server.invoice;
    // Billing plans and the email log have their own tests (invoicePlanAndEmails.test.tsx). Here the
    // server has neither set up yet, which must leave everything else on the page working.
    if (path === 'billing/i1/deliveries' || path.startsWith('client-projects/')) {
      throw Object.assign(new Error('Run the latest database update to use this.'), { status: 503 });
    }
    const action = path.replace('billing/i1/', '');
    if (server.on[action]) {
      server.invoice = server.on[action]!(body ?? {});
      return server.invoice;
    }
    throw new Error(`unexpected ${path}`);
  });
  sr.pdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
}
const open = async (at = '/crm/invoices/i1') => {
  render(
    <MemoryRouter initialEntries={[at]}>
      <Routes><Route path="/crm/invoices/:id" element={<InvoiceDetailPage />} /></Routes>
    </MemoryRouter>,
  );
  await screen.findByRole('heading', { level: 1 });
};
const bodyOf = (path: string) => sr.call.mock.calls.find((c) => c[0] === path)?.[1];
const paths = () => sr.call.mock.calls.map((c) => c[0] as string).filter((p) => /\/(save|issue|send|payment|void|send-receipt)$/.test(p));
const totals = () => within(screen.getByLabelText('Invoice totals'));
/** A headline figure. The strip comes before the invoice's own totals, which also say "Total". */
const stat = (label: string) => screen.getAllByText(label, { selector: 'dt' })[0]!.parentElement as HTMLElement;
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  stubBrowser();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T12:00:00Z'));
  sr.state.workspaceId = 'w';
  sr.call.mockReset();
  sr.pdf.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  crm.currency = 'GBP';
  crm.deals = [crmDeal('d1', 'Northwind website', 'co1', 9500)];
  server.customers = [customer()];
  server.latest = null;
  server.delivery = delivery;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Draft invoice', () => {
  it('shows who made and changed the draft, the newest first', async () => {
    serve(invoice({
      events: [
        { at: '2026-11-18T09:00:00.000Z', type: 'Draft created', actor: 'sam@example.com' },
        { at: '2026-11-19T10:30:00.000Z', type: 'Draft updated: due date, notes', actor: 'dana@example.com' },
      ],
    }));
    await open();
    const activity = within(screen.getByRole('region', { name: /^Activity/ }));
    const rows = activity.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Draft updated: due date, notes');
    expect(rows[0].textContent).toContain('dana@example.com');
    expect(rows[1].textContent).toContain('Draft created');
    // Still the draft: it can be changed.
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeTruthy();
  });

  it('says who it is for and links to the company and the deal', async () => {
    serve(invoice({ dealId: 'd1' }));
    await open();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('INV-0001');
    expect(within(screen.getByRole('heading', { level: 1 })).getByText('Draft')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Northwind Studio' }).getAttribute('href')).toBe('/crm/companies/co1');
    expect(screen.getByRole('link', { name: 'Northwind website' }).getAttribute('href')).toBe('/crm/deals/d1');
    expect(screen.getByText('elena@northwind.example')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Invoices/ }).getAttribute('href')).toBe('/crm/invoices');
  });

  it('works out the totals as the lines are typed, with tax on each line', async () => {
    serve(invoice());
    await open();
    expect(totals().getByText('Each line needs a description and quantity greater than zero.')).toBeTruthy();
    type('Description for item 1', 'Design');
    type('Quantity for item 1', '1.5');
    type('Unit price for item 1', '10.00');
    type('Tax percent for item 1', '20');
    expect(screen.getByLabelText('Total for item 1').textContent).toBe('£18.00');
    expect(totals().getByText('£15.00')).toBeTruthy();
    expect(totals().getByText('£3.00')).toBeTruthy();
    expect(totals().getByText('£18.00')).toBeTruthy();

    press(/Add line/);
    type('Description for item 2', 'Hosting');
    type('Unit price for item 2', '2.50');
    expect(totals().getByText('£17.50')).toBeTruthy();
    expect(totals().getByText('£20.50')).toBeTruthy();
    press('Remove item 2');
    expect(totals().getByText('£18.00')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Remove item 1' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('lets the name, email and address the draft is made out to be changed, and emails the new address', async () => {
    serve(invoice(), {
      save: (body) => invoice({ revision: 2, customer: body.customer as Invoice['customer'] }),
    });
    await open();
    const billTo = within(screen.getByRole('group', { name: 'Bill to' }));
    expect((billTo.getByLabelText('Name') as HTMLInputElement).value).toBe('Northwind Studio');
    expect((billTo.getByLabelText('Email') as HTMLInputElement).value).toBe('elena@northwind.example');
    fireEvent.change(billTo.getByLabelText('Name'), { target: { value: 'Priya Nair' } });
    fireEvent.change(billTo.getByLabelText('Email'), { target: { value: 'priya@example.com' } });
    expect(screen.getByText(/will be emailed to/).textContent).toContain('priya@example.com');
    type('Description for item 1', 'Design');
    type('Unit price for item 1', '10.00');

    press('Save draft');
    await waitFor(() => expect([toast.success.mock.calls, toast.error.mock.calls]).toEqual([[['Draft saved']], []]));
    expect(bodyOf('billing/i1/save')).toMatchObject({
      customer: { name: 'Priya Nair', contactName: 'Elena Rossi', email: 'priya@example.com', billingAddress: '' },
    });
  });

  it('saves the draft with what was typed, and only then lets it be issued', async () => {
    serve(invoice(), { save: () => savedDraft() });
    await open();
    type('Description for item 1', 'Design');
    type('Quantity for item 1', '1.5');
    type('Unit price for item 1', '10.00');
    type('Tax percent for item 1', '20');
    type('Reference (optional)', 'PO 1182');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Issue invoice' }) as HTMLButtonElement).disabled).toBe(true);

    press('Save draft');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Draft saved'));
    expect(bodyOf('billing/i1/save')).toEqual({
      revision: 1,
      lines: [{ description: 'Design', quantity: '1.5', rate: '10.00', billingType: 'One-off', billingLabel: '', taxPercent: '20' }],
      currency: 'GBP',
      issueDate: '2026-11-01',
      dueDate: '2026-12-01',
      taxPercent: '0',
      receiptDraft: null,
      project: 'PO 1182',
      notes: '',
    });
    expect(screen.getByText('All changes saved')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Issue invoice' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('can use one tax rate for the whole invoice instead', async () => {
    serve(savedDraft(), { save: () => savedDraft() });
    await open();
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Tax' }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: 'One tax rate for the whole invoice' }), { key: 'Enter' });
    const rate = await screen.findByLabelText('Tax rate (%)') as HTMLInputElement;
    expect(rate.value).toBe('20');
    expect(screen.queryByLabelText('Tax percent for item 1')).toBeNull();
    fireEvent.change(rate, { target: { value: '10' } });
    expect(totals().getByText('£1.50')).toBeTruthy();
    expect(totals().getByText('£16.50')).toBeTruthy();

    press('Save draft');
    await waitFor(() => expect(bodyOf('billing/i1/save')).toBeTruthy());
    expect(bodyOf('billing/i1/save')).toMatchObject({
      taxPercent: '10',
      lines: [{ description: 'Design', quantity: '1.5', rate: '10.00', billingType: 'One-off', billingLabel: '' }],
    });
  });

  it('starts a new draft in our company currency when the account has none set', async () => {
    crm.currency = 'EUR';
    serve(invoice(), { save: (body) => invoice({ revision: 2, currency: String(body.currency) }) });
    await open();
    expect(screen.getByRole('combobox', { name: 'Currency' }).textContent).toContain('EUR');
    expect(screen.getByText('Unit price (EUR)')).toBeTruthy();
    type('Description for item 1', 'Design');
    press('Save draft');
    await waitFor(() => expect(bodyOf('billing/i1/save')).toMatchObject({ currency: 'EUR' }));
  });

  it('keeps the account currency when the company has one', async () => {
    crm.currency = 'EUR';
    server.customers = [customer({ account: { currency: 'USD', paymentTermsDays: 14, reference: '', notes: '', revision: 1 } })];
    serve(invoice({ currency: 'USD' }));
    await open();
    expect(screen.getByRole('combobox', { name: 'Currency' }).textContent).toContain('USD');
  });

  it('issues after a confirmation, and the invoice becomes read-only', async () => {
    serve(savedDraft(), { issue: () => issued() });
    await open();
    press('Issue invoice');
    const confirm = within(screen.getByRole('alertdialog'));
    expect(confirm.getByText(/cannot be edited afterwards/)).toBeTruthy();
    fireEvent.click(confirm.getByRole('button', { name: 'Issue invoice' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invoice issued.'));
    expect(bodyOf('billing/i1/issue')).toEqual({ revision: 2, createReceipt: false, payment: undefined });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull());
    expect(screen.queryByLabelText('Description for item 1')).toBeNull();
    expect(within(screen.getByRole('heading', { level: 1 })).getByText('Issued')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send invoice' })).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Invoice line items' })).getByText('Design')).toBeTruthy();
  });

  it('can record a payment received as it issues, once the payment is confirmed', async () => {
    serve(savedDraft(), { issue: () => issued({ status: 'Paid', payments: [payment({ amountMinor: 1800 })] }) });
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: /Make a receipt with this invoice/ }));
    expect((screen.getByRole('button', { name: 'Issue invoice' }) as HTMLButtonElement).disabled).toBe(true);
    type('Payment reference', 'BACS 4471');
    fireEvent.click(screen.getByRole('checkbox', { name: 'I confirm this payment has actually been received.' }));
    press('Issue invoice');
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Issue invoice' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invoice issued and receipt created.'));
    expect(bodyOf('billing/i1/issue')).toEqual({
      revision: 2,
      createReceipt: true,
      payment: { amount: '18.00', paidOn: '2026-11-19', method: 'Bank transfer', reference: 'BACS 4471', confirmed: true },
    });
    expect(await screen.findByText('INV-0001-R01')).toBeTruthy();
  });

  it('issues as paid in one step: asks first, then records the whole total as paid today', async () => {
    serve(savedDraft(), { issue: () => issued({ status: 'Paid', payments: [payment({ amountMinor: 1800, paidOn: '2026-11-19', method: 'Cash', reference: '' })] }) });
    await open();
    press('Issue as paid');
    const confirm = within(screen.getByRole('alertdialog', { name: 'Issue INV-0001 as paid?' }));
    expect(confirm.getByText(/cannot be edited afterwards/)).toBeTruthy();
    expect(confirm.getByText(/£18\.00/)).toBeTruthy();
    expect(paths()).toEqual([]);
    fireEvent.change(confirm.getByLabelText('Payment method'), { target: { value: 'Cash' } });
    fireEvent.click(confirm.getByRole('button', { name: 'Issue as paid' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invoice issued and receipt created.'));
    expect(paths()).toEqual(['billing/i1/issue']);
    expect(bodyOf('billing/i1/issue')).toEqual({
      revision: 2,
      createReceipt: true,
      payment: { amount: '18.00', paidOn: '2026-11-19', method: 'Cash', reference: '', confirmed: true },
    });
    expect(await screen.findByText('INV-0001-R01')).toBeTruthy();
    expect(within(screen.getByRole('heading', { level: 1 })).getByText('Paid')).toBeTruthy();
  });

  it('issues nothing when issuing as paid is cancelled', async () => {
    serve(savedDraft(), { issue: () => issued() });
    await open();
    press('Issue as paid');
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(paths()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeTruthy();
  });

  it('waits for unsaved changes to be saved before issuing as paid', async () => {
    serve(savedDraft());
    await open();
    expect((screen.getByRole('button', { name: 'Issue as paid' }) as HTMLButtonElement).disabled).toBe(false);
    type('Description for item 1', 'Design and build');
    expect((screen.getByRole('button', { name: 'Issue as paid' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps the draft and says why when issuing as paid is refused', async () => {
    serve(savedDraft(), { issue: () => { throw new Error('Save a non-zero invoice draft before issuing it.'); } });
    await open();
    press('Issue as paid');
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Issue as paid' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Save a non-zero invoice draft before issuing it.', undefined));
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeTruthy();
  });

  it('saves, issues and sends in that order', async () => {
    serve(invoice(), {
      save: () => savedDraft(),
      issue: () => issued(),
      send: () => issued({ revision: 4, sentAt: '2026-11-19T12:00:00Z' }),
    });
    await open();
    type('Description for item 1', 'Design');
    type('Quantity for item 1', '1.5');
    type('Unit price for item 1', '10.00');
    press(/Save, issue and send/);
    const confirm = within(await screen.findByRole('dialog', { name: 'Issue and send INV-0001?' }));
    expect(confirm.getByText(/emailed to/).textContent).toContain('elena@northwind.example');
    fireEvent.click(confirm.getByRole('button', { name: 'Issue and send' }));
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Issue and send?' })).getByRole('button', { name: 'Yes, issue and send' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email sent to elena@northwind.example.'));
    expect(paths()).toEqual(['billing/i1/save', 'billing/i1/issue', 'billing/i1/send']);
    expect(bodyOf('billing/i1/issue')).toMatchObject({ revision: 2, createReceipt: false });
    expect(bodyOf('billing/i1/send')).toMatchObject({ attachPdf: true, includeLink: false, subject: 'Invoice INV-0001 from Sam Studio' });
    expect(await screen.findByRole('button', { name: 'Send invoice again' })).toBeTruthy();
  });

  it('says the invoice was issued when only the email fails', async () => {
    serve(invoice(), {
      save: () => savedDraft(),
      issue: () => issued(),
      send: () => { throw new Error('This invoice has been sent 5 times this hour. Try again in 12 minutes.'); },
    });
    await open();
    type('Description for item 1', 'Design');
    press(/Save, issue and send/);
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Issue and send INV-0001?' })).getByRole('button', { name: 'Issue and send' }));
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Issue and send?' })).getByRole('button', { name: 'Yes, issue and send' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0]![0]).toBe(
      'The invoice was issued, but the email was not sent. Use Send invoice to try again. This invoice has been sent 5 times this hour. Try again in 12 minutes.',
    );
    expect(await screen.findByRole('button', { name: 'Send invoice' })).toBeTruthy();
  });

  it('cannot be sent while the company has no email address', async () => {
    server.customers = [customer({ email: '' })];
    serve(savedDraft());
    await open();
    expect(screen.getByText(/This company has no email address/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add one on the company page' }).getAttribute('href')).toBe('/crm/companies/co1');
    expect((screen.getByRole('button', { name: /Save, issue and send/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('uses an email address added in the CRM since the draft was started', async () => {
    server.customers = [customer({ email: '' })];
    server.latest = customer({ email: 'accounts@northwind.example' });
    serve(savedDraft());
    await open();
    expect(await screen.findByText('accounts@northwind.example')).toBeTruthy();
    expect(sr.call).toHaveBeenCalledWith('clients/from-company', { companyId: 'co1' });
    expect((screen.getByRole('button', { name: /Save, issue and send/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('says so when email is not set up, and still lets the invoice be issued', async () => {
    server.delivery = { mode: 'securovix', sender: '', ready: false };
    serve(savedDraft());
    await open();
    expect(await screen.findByText(/Sending email is not set up for this app yet/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Save, issue and send/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Issue invoice' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows the server sentence when a save is refused, and offers to reload a stale draft', async () => {
    serve(savedDraft(), {
      save: () => { throw Object.assign(new Error('Only the current draft can be edited. Reload this invoice.'), { status: 409 }); },
    });
    await open();
    type('Description for item 1', 'Design work');
    press('Save draft');
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0]![0]).toBe('Only the current draft can be edited. Reload this invoice.');
    expect(toast.error.mock.calls[0]![1]).toMatchObject({ action: { label: 'Reload' } });
  });

  it('previews the saved draft as a PDF', async () => {
    serve(savedDraft());
    await open();
    press('Preview PDF');
    expect(await screen.findByTitle('Invoice INV-0001 preview')).toBeTruthy();
    expect(sr.pdf).toHaveBeenCalledWith('billing/i1/preview?v=2');
    expect(screen.getByRole('link', { name: /Download PDF/ }).getAttribute('download')).toBe('INV-0001-draft.pdf');
  });
});

describe('Leaving a draft', () => {
  // The app's router builds a Request for every move. Node's Request refuses jsdom's AbortSignal, so stand in a plain one.
  class PlainRequest {
    readonly method = 'GET';
    readonly headers = new Headers();
    readonly signal: AbortSignal | null | undefined;
    constructor(readonly url: string, init?: RequestInit) { this.signal = init?.signal; }
  }
  beforeEach(() => { vi.stubGlobal('Request', PlainRequest); });
  afterEach(() => { vi.unstubAllGlobals(); });

  const openInApp = async () => {
    const router = createMemoryRouter(
      [
        { path: '/crm/invoices/:id', element: <InvoiceDetailPage /> },
        { path: '/crm/invoices', element: <p>All invoices</p> },
      ],
      { initialEntries: ['/crm/invoices/i1'] },
    );
    render(<RouterProvider router={router} />);
    await screen.findByRole('heading', { level: 1 });
  };

  it('asks before unsaved changes are lost, and stays or leaves as chosen', async () => {
    serve(savedDraft());
    await openInApp();
    type('Description for item 1', 'Design work');
    fireEvent.click(screen.getByRole('link', { name: /Invoices/ }));
    const ask = within(await screen.findByRole('alertdialog'));
    expect(ask.getByText('Leave without saving?')).toBeTruthy();
    fireEvent.click(ask.getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect((screen.getByLabelText('Description for item 1') as HTMLTextAreaElement).value).toBe('Design work');

    fireEvent.click(screen.getByRole('link', { name: /Invoices/ }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('All invoices')).toBeTruthy();
  });

  it('does not ask when nothing has changed', async () => {
    serve(savedDraft());
    await openInApp();
    fireEvent.click(screen.getByRole('link', { name: /Invoices/ }));
    expect(await screen.findByText('All invoices')).toBeTruthy();
  });
});

describe('Issued invoice', () => {
  it('shows what is owed and when, with nothing left to edit', async () => {
    serve(issued({ dueDate: '2026-11-10', notes: 'Thank you for your business.' }));
    await open();
    expect(within(stat('Total')).getByText('£18.00')).toBeTruthy();
    expect(within(stat('Paid')).getByText('£0.00')).toBeTruthy();
    expect(within(stat('Outstanding')).getByText('£18.00').getAttribute('data-tone')).toBe('danger');
    expect(within(stat('Due')).getByText('10 Nov 2026')).toBeTruthy();
    expect(within(screen.getByRole('heading', { level: 1 })).getByText('Overdue')).toBeTruthy();
    expect(screen.getByText('Thank you for your business.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    const activity = within(screen.getByRole('region', { name: /^Activity/ }));
    expect(activity.getByText('Invoice issued; PDF and details frozen')).toBeTruthy();
  });

  it('records a part payment: a receipt appears and the status moves to Part paid', async () => {
    serve(issued(), {
      payment: () => issued({ status: 'Part paid', revision: 4, payments: [payment({ amountMinor: 800, paidOn: '2026-11-19' })] }),
    });
    await open();
    press('Create a receipt');
    const dialog = within(screen.getByRole('dialog'));
    const amount = dialog.getByLabelText('Amount received (GBP)') as HTMLInputElement;
    expect(amount.value).toBe('18.00');
    expect((dialog.getByLabelText('Payment date') as HTMLInputElement).value).toBe('2026-11-19');
    fireEvent.change(amount, { target: { value: '8.00' } });
    fireEvent.change(dialog.getByLabelText('Payment reference'), { target: { value: 'BACS 4471' } });
    const record = dialog.getByRole('button', { name: 'Record payment and create receipt' }) as HTMLButtonElement;
    expect(record.disabled).toBe(true);
    fireEvent.click(dialog.getByRole('checkbox', { name: 'I confirm this payment has actually been received.' }));
    fireEvent.click(record);

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Payment recorded and receipt created.'));
    expect(bodyOf('billing/i1/payment')).toEqual({
      revision: 3, amount: '8.00', paidOn: '2026-11-19', method: 'Bank transfer', reference: 'BACS 4471',
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(within(screen.getByRole('heading', { level: 1 })).getByText('Part paid')).toBeTruthy();
    const receipts = within(screen.getByRole('region', { name: 'Payments and receipts' }));
    expect(receipts.getByText('INV-0001-R01')).toBeTruthy();
    expect(receipts.getByText('£8.00')).toBeTruthy();
    expect(within(stat('Outstanding')).getByText('£10.00')).toBeTruthy();
    expect(within(stat('Paid')).getByText('£8.00')).toBeTruthy();
  });

  it('moves to Paid when the rest arrives, and no more payments can be recorded', async () => {
    const first = payment({ amountMinor: 800 });
    serve(issued({ status: 'Part paid', revision: 4, payments: [first] }), {
      payment: () => issued({
        status: 'Paid', revision: 5,
        payments: [first, payment({ id: 'p2', amountMinor: 1000, paidOn: '2026-11-19', receiptNumber: 'INV-0001-R02', reference: '' })],
      }),
    });
    await open();
    press('Create a receipt');
    const dialog = within(screen.getByRole('dialog'));
    expect((dialog.getByLabelText('Amount received (GBP)') as HTMLInputElement).value).toBe('10.00');
    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.click(dialog.getByRole('button', { name: 'Record payment and create receipt' }));

    expect(await screen.findByText('INV-0001-R02')).toBeTruthy();
    expect(bodyOf('billing/i1/payment')).toMatchObject({ revision: 4, amount: '10.00' });
    expect(within(screen.getByRole('heading', { level: 1 })).getByText('Paid')).toBeTruthy();
    expect(within(stat('Outstanding')).getByText('£0.00')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create a receipt' })).toBeNull();
  });

  it('keeps the payment form open and shows the server sentence when a payment is refused', async () => {
    serve(issued(), {
      payment: () => { throw new Error('Payment must be positive and no larger than the outstanding balance.'); },
    });
    await open();
    press('Create a receipt');
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Amount received (GBP)'), { target: { value: '99.00' } });
    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.click(dialog.getByRole('button', { name: 'Record payment and create receipt' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0]![0]).toBe('Payment must be positive and no larger than the outstanding balance.');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('opens the payment form straight away from the list link', async () => {
    serve(issued());
    await open('/crm/invoices/i1?payment=new');
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByLabelText('Amount received (GBP)')).toBeTruthy();
  });

  it('voids an unpaid issued invoice after a confirmation', async () => {
    serve(issued(), { void: () => issued({ status: 'Voided', revision: 4 }) });
    await open();
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions for INV-0001' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: /Void this invoice/ }));
    const confirm = within(await screen.findByRole('alertdialog'));
    expect(confirm.getByText(/links already emailed stop working/)).toBeTruthy();
    fireEvent.click(confirm.getByRole('button', { name: 'Void invoice' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invoice voided.'));
    expect(bodyOf('billing/i1/void')).toEqual({ revision: 3 });
    expect(within(screen.getByRole('heading', { level: 1 })).getByText('Voided')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Send invoice/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create a receipt' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for INV-0001' })).toBeNull();
  });

  it('does not offer to void an invoice that has a payment, or one that is paid', async () => {
    serve(issued({ status: 'Part paid', payments: [payment()] }));
    await open();
    expect(screen.queryByRole('button', { name: 'More actions for INV-0001' })).toBeNull();
    cleanup();
    serve(issued({ status: 'Paid', payments: [payment({ amountMinor: 1800 })] }));
    await open();
    expect(screen.queryByRole('button', { name: 'More actions for INV-0001' })).toBeNull();
  });

  it('sends the invoice, and a receipt, to the customer, each only after asking', async () => {
    const paid = issued({ status: 'Part paid', payments: [payment()] });
    serve(paid, {
      send: () => ({ ...paid, sentAt: '2026-11-19T12:00:00Z' }),
      'send-receipt': () => ({ ...paid, sentAt: '2026-11-19T12:05:00Z' }),
    });
    await open();
    expect(screen.getByText(/sent from invoices@example.com/)).toBeTruthy();
    expect(screen.getByText(/Not sent yet\./)).toBeTruthy();
    press('Send invoice');
    const check = within(await screen.findByRole('dialog', { name: 'Send invoice INV-0001?' }));
    expect(check.getByText(/elena@northwind\.example/)).toBeTruthy();
    expect(paths()).toEqual([]);
    fireEvent.click(check.getByRole('button', { name: 'Send' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email sent to elena@northwind.example.'));
    expect(bodyOf('billing/i1/send')).toMatchObject({ attachPdf: true, includeLink: false, subject: 'Invoice INV-0001 from Sam Studio' });
    expect(await screen.findByRole('button', { name: 'Send invoice again' })).toBeTruthy();

    press('Send receipt INV-0001-R01');
    const again = within(await screen.findByRole('dialog', { name: 'Send receipt INV-0001-R01?' }));
    expect(paths()).toEqual(['billing/i1/send']);
    fireEvent.click(again.getByRole('button', { name: 'Send' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(bodyOf('billing/i1/send-receipt')).toMatchObject({ paymentId: 'p1', attachPdf: true, includeLink: false, subject: 'Receipt INV-0001-R01 from Sam Studio' }));
  });

  it('sends nothing from the invoice when the question is answered with Cancel', async () => {
    serve(issued({ status: 'Part paid', payments: [payment()] }));
    await open();
    press('Send invoice');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    press('Send receipt INV-0001-R01');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(paths()).toEqual([]);
  });

  it('previews and downloads the invoice and receipt PDFs', async () => {
    serve(issued({ status: 'Part paid', payments: [payment()] }));
    await open();
    press('Preview PDF');
    expect(await screen.findByTitle('Invoice INV-0001')).toBeTruthy();
    expect(sr.pdf).toHaveBeenCalledWith('billing/i1/artifact');

    const saved = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    press('Download receipt INV-0001-R01');
    await waitFor(() => expect(sr.pdf).toHaveBeenCalledWith('billing/i1/artifact?payment=p1'));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    saved.mockRestore();
    press('Preview receipt INV-0001-R01');
    expect(await screen.findByTitle('Receipt INV-0001-R01')).toBeTruthy();
  });
});

describe('Invoice page states', () => {
  it('shows the server sentence when the invoice cannot be opened', async () => {
    sr.call.mockImplementation(async (path: string) => {
      if (path === 'billing/i1') throw new Error('Invoice not found.');
      return path === 'clients' ? [] : delivery;
    });
    render(
      <MemoryRouter initialEntries={['/crm/invoices/i1']}>
        <Routes><Route path="/crm/invoices/:id" element={<InvoiceDetailPage />} /></Routes>
      </MemoryRouter>,
    );
    expect((await screen.findByRole('alert')).textContent).toBe('Invoice not found.');
    expect(screen.getByRole('link', { name: 'Back to invoices' }).getAttribute('href')).toBe('/crm/invoices');
  });

  it('asks for a workspace, and calls nothing, while none is selected', async () => {
    sr.state.workspaceId = null;
    serve(issued());
    await open();
    expect(screen.getByText('Pick a workspace in the sidebar to see this invoice.')).toBeTruthy();
    await Promise.resolve();
    expect(sr.call).not.toHaveBeenCalled();
  });
});

describe('the receipt, said plainly', () => {
  it('starts a draft with its receipt switched on when the new-invoice window asked for one', async () => {
    serve(savedDraft());
    await open('/crm/invoices/i1?receipt=with');
    expect((screen.getByRole('checkbox', { name: /Make a receipt with this invoice/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByLabelText('Amount received (GBP)')).toBeTruthy();
    // Nothing is made until the payment is confirmed and the invoice issued.
    expect((screen.getByRole('button', { name: 'Issue invoice' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('leaves the receipt off otherwise, and says when it is made', async () => {
    serve(savedDraft());
    await open();
    expect((screen.getByRole('checkbox', { name: /Make a receipt with this invoice/ }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText(/When the money arrives, open the invoice and choose Create a receipt/)).toBeTruthy();
    press('Issue invoice');
    expect(screen.getByRole('alertdialog').textContent).toContain('No receipt is made now. Create it when the money has arrived.');
  });

  it('calls the payment window what it makes: a receipt', async () => {
    serve(issued());
    await open();
    press('Create a receipt');
    expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Create a receipt' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Record payment and create receipt' })).toBeTruthy();
  });
});

describe('Deleting an invoice from its page', () => {
  const openWithList = async () => {
    render(
      <MemoryRouter initialEntries={['/crm/invoices/i1']}>
        <Routes>
          <Route path="/crm/invoices/:id" element={<InvoiceDetailPage />} />
          <Route path="/crm/invoices" element={<p>The list of invoices</p>} />
        </Routes>
      </MemoryRouter>,
    );
    await screen.findByRole('heading', { level: 1 });
  };

  it('deletes a draft and goes back to the list', async () => {
    serve(invoice(), { delete: () => invoice() });
    await openWithList();
    press('Delete');
    const ask = await screen.findByRole('alertdialog');
    fireEvent.click(within(ask).getByRole('button', { name: /^Delete INV-/ }));
    await waitFor(() => expect(sr.call).toHaveBeenCalledWith('billing/i1/delete', {}));
    expect(await screen.findByText('The list of invoices')).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/was deleted\.$/));
  });

  it('asks for a tick before an issued invoice is deleted', async () => {
    serve(issued(), { delete: () => issued() });
    await openWithList();
    press('Delete');
    const ask = await screen.findByRole('alertdialog');
    const confirm = within(ask).getByRole('button', { name: /^Delete INV-/ }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    expect(sr.call).not.toHaveBeenCalledWith('billing/i1/delete', {});
    fireEvent.click(within(ask).getByRole('checkbox'));
    fireEvent.click(confirm);
    expect(await screen.findByText('The list of invoices')).toBeTruthy();
  });
});

describe('Draft invoice, laid out like Xero', () => {
  const choose = async (combo: string, option: string) => {
    fireEvent.keyDown(screen.getByRole('combobox', { name: combo }), { key: 'ArrowDown' });
    fireEvent.keyDown(await screen.findByRole('option', { name: option }), { key: 'Enter' });
  };
  const value = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

  it('sets the due date from the payment terms, and keeps the terms when the invoice date moves', async () => {
    serve(invoice());
    await open();
    expect(screen.getByRole('combobox', { name: 'Payment terms' }).textContent).toBe('Net 30');
    await choose('Payment terms', 'Net 14');
    expect(value('Due date')).toBe('2026-11-15');
    type('Invoice date', '2026-11-10');
    expect(value('Due date')).toBe('2026-11-24');
    await choose('Payment terms', 'End of next month');
    expect(value('Due date')).toBe('2026-12-31');
    type('Due date', '2026-12-03');
    expect(screen.getByRole('combobox', { name: 'Payment terms' }).textContent).toBe('Custom date');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
  });

  it('shows the invoice number in the details', async () => {
    serve(invoice());
    await open();
    expect(within(screen.getByRole('group', { name: 'Invoice details' })).getByText('INV-0001')).toBeTruthy();
  });

  it('takes a discount off a line, and adds the VAT up per rate', async () => {
    serve(invoice(), { save: () => savedDraft() });
    await open();
    type('Description for item 1', 'Design');
    type('Quantity for item 1', '1.5');
    type('Unit price for item 1', '10.00');
    type('Tax percent for item 1', '20');
    type('Discount percent for item 1', '10');
    expect(screen.getByLabelText('Total for item 1').textContent).toBe('£16.20');
    expect(totals().getByText('£13.50')).toBeTruthy();
    expect(totals().getByText('Total VAT 20%')).toBeTruthy();
    expect(totals().getByText('£2.70')).toBeTruthy();

    press(/Add line/);
    type('Description for item 2', 'Print');
    type('Unit price for item 2', '10.00');
    type('Tax percent for item 2', '5');
    expect(totals().getByText('Total VAT 5%')).toBeTruthy();
    expect(totals().getByText('£0.50')).toBeTruthy();

    press('Save draft');
    await waitFor(() => expect(bodyOf('billing/i1/save')).toBeTruthy());
    expect((bodyOf('billing/i1/save') as { lines: unknown[] }).lines[0]).toMatchObject({ description: 'Design', discountPercent: '10', taxPercent: '20' });
    expect((bodyOf('billing/i1/save') as { lines: unknown[] }).lines[1]).not.toHaveProperty('discountPercent');
  });
});

describe('Issued invoice, laid out like Xero', () => {
  it('shows a discount column, the VAT per rate, what was paid and the amount due', async () => {
    const discounted = { ...designLine, discountBps: 1000, totalMinor: 1350, taxMinor: 270 };
    serve(issued({ status: 'Part paid', lines: [discounted], subtotalMinor: 1350, taxMinor: 270, totalMinor: 1620, payments: [payment({ amountMinor: 620 })] }));
    await open();
    const table = within(screen.getByRole('region', { name: 'Invoice line items' }));
    expect(table.getByRole('columnheader', { name: 'Disc. %' })).toBeTruthy();
    expect(table.getByText('10')).toBeTruthy();
    expect(totals().getByText('Total VAT 20%')).toBeTruthy();
    expect(totals().getByText('£2.70')).toBeTruthy();
    expect(totals().getByText('Less amount paid')).toBeTruthy();
    expect(totals().getByText('£6.20')).toBeTruthy();
    expect(totals().getByText('Amount due')).toBeTruthy();
    expect(totals().getByText('£10.00')).toBeTruthy();
  });

  it('leaves the discount column and the paid rows off when there are none', async () => {
    serve(issued());
    await open();
    expect(within(screen.getByRole('region', { name: 'Invoice line items' })).queryByRole('columnheader', { name: 'Disc. %' })).toBeNull();
    expect(totals().queryByText('Less amount paid')).toBeNull();
  });
});

describe('automatic reminders on the invoice page', () => {
  const PATH = 'billing/i1/reminders';
  const view = (over: Record<string, unknown> = {}) => ({
    ready: true, on: true, note: 'One reminder goes 2 days before the due date and one on the day, in the morning (time zone: UTC), unless it is marked paid first.',
    lines: [{ kind: 'before', state: 'sent', text: 'Reminder sent 29 Nov, 09:02 to elena@northwind.example' }, { kind: 'due', state: 'planned', text: 'Reminder planned for 1 Dec' }],
    repeatDays: 0, canStop: true, canStart: false, ...over,
  });
  /** The page's server, with the reminders of this invoice added. */
  const withReminders = (answer: (body?: Body) => unknown) => {
    const rest = sr.call.getMockImplementation()!;
    sr.call.mockImplementation(async (path: string, body?: Body) => (path === PATH ? answer(body) : rest(path, body)));
  };

  it('shows what went and what is planned for an issued invoice, and stops them from there', async () => {
    serve(issued({ sentAt: '2026-11-03T09:00:00Z' }));
    withReminders((body) => (body ? view({ on: false, lines: [view().lines[0]], canStop: false, canStart: true, note: 'Reminders are stopped for this invoice.' }) : view()));
    await open();
    const box = within((await screen.findByRole('heading', { name: 'Reminders' })).closest('section') as HTMLElement);
    expect(await box.findByText('Reminder sent 29 Nov, 09:02 to elena@northwind.example')).toBeTruthy();
    expect(box.getByText('Reminder planned for 1 Dec')).toBeTruthy();
    fireEvent.click(box.getByRole('button', { name: 'Stop reminders' }));
    expect(await box.findByText('Reminders are stopped for this invoice.')).toBeTruthy();
    expect(sr.call.mock.calls.filter((c) => c[0] === PATH && c[1]).map((c) => c[1])).toEqual([{ on: false }]);
  });

  it('asks nothing about reminders for a draft or a voided invoice', async () => {
    for (const doc of [savedDraft(), issued({ status: 'Voided' })]) {
      serve(doc);
      withReminders(() => view());
      await open();
      expect(sr.call.mock.calls.some((c) => c[0] === PATH)).toBe(false);
      expect(screen.queryByRole('heading', { name: 'Reminders' })).toBeNull();
      cleanup();
      sr.call.mockReset();
    }
  });
});
