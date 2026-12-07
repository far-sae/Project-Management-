// The invoice list: what is owed, what is late, and finding an invoice.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { crmCompany, crmCurrency, crmDeal, crmList, customer, designLine, invoice, issued, payment, stubBrowser } from './fixtures';

const sr = vi.hoisted(() => {
  const call = vi.fn();
  const pdf = vi.fn();
  // One object for the whole file: the screens keep `client` in effect dependencies.
  return { call, pdf, state: { client: { call, pdf, upload: vi.fn() }, workspaceId: 'w' as string | null } };
});
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const crm = vi.hoisted(() => ({ companies: [] as unknown[], deals: [] as unknown[] }));

vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => sr.state }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useCrmHub', () => ({
  useCrmCompanies: () => crmList(crm.companies),
  useCrmDeals: () => crmList(crm.deals),
}));
vi.mock('@/context/CrmCurrencyContext', () => ({ useCrmCurrency: () => crmCurrency }));

import { InvoicesPage } from '@/pages/signroom/Invoices';

const northwind = customer();
const harbour = customer({ id: 'c2', crmCompanyId: 'co2', name: 'Harbour Dental', contactName: 'Sam', email: 'sam@harbour.example' });
const harbourCustomer = { name: 'Harbour Dental', contactName: 'Sam', email: 'sam@harbour.example', companyNumber: '' };

const all = [
  invoice({ id: 'a', number: 'INV-0001' }),
  issued({ id: 'b', number: 'INV-0002', dueDate: '2026-11-10' }),
  issued({
    id: 'c', number: 'INV-0003', clientId: 'c2', status: 'Part paid', totalMinor: 20000, subtotalMinor: 20000, taxMinor: 0,
    dueDate: '2026-12-10', customer: harbourCustomer,
    payments: [payment({ id: 'p1', amountMinor: 5000, paidOn: '2026-11-05', receiptNumber: 'INV-0003-R01' })],
  }),
  issued({
    id: 'd', number: 'INV-0004', clientId: 'c2', status: 'Paid', currency: 'USD', totalMinor: 3000, subtotalMinor: 3000, taxMinor: 0,
    customer: harbourCustomer, sentAt: '2026-10-02T08:00:00Z',
    payments: [payment({ id: 'p2', amountMinor: 3000, paidOn: '2026-10-20', receiptNumber: 'INV-0004-R01', recordedAt: '2026-10-20T10:00:00Z' })],
  }),
  issued({ id: 'e', number: 'INV-0005', status: 'Voided', dueDate: '2026-01-01' }),
];

function serve(invoices = all) {
  sr.call.mockImplementation(async (path: string) => {
    if (path === 'billing') return invoices;
    if (path === 'clients') return [northwind, harbour];
    if (path === 'billing/b/send') return { ...all[1]!, sentAt: '2026-11-19T12:00:00Z' };
    throw new Error(`unexpected ${path}`);
  });
}
const Where: React.FC = () => { const at = useLocation(); return <p data-testid="where">{at.pathname}</p>; };
const open = () => render(
  <MemoryRouter initialEntries={['/crm/invoices']}>
    <Routes>
      <Route path="/crm/invoices" element={<InvoicesPage />} />
      <Route path="*" element={<Where />} />
    </Routes>
  </MemoryRouter>,
);
const row = (number: string) => screen.getByRole('link', { name: number }).closest('tr') as HTMLElement;
const stat = (label: string) => screen.getByText(label, { selector: 'dt' }).parentElement as HTMLElement;

beforeEach(() => {
  stubBrowser();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T12:00:00Z'));
  sr.state.workspaceId = 'w';
  sr.call.mockReset();
  sr.pdf.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  crm.companies = [crmCompany('co1', 'Northwind Studio'), crmCompany('co2', 'Harbour Dental')];
  crm.deals = [crmDeal('d1', 'Northwind website', 'co1', 9500)];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('Invoices list', () => {
  it('shows each invoice with its company, status and amounts in its own currency', async () => {
    serve();
    open();
    const overdue = within(await waitFor(() => row('INV-0002')));
    expect(overdue.getByRole('link', { name: 'Northwind Studio' }).getAttribute('href')).toBe('/crm/companies/co1');
    expect(overdue.getByText('Issued')).toBeTruthy();
    expect(overdue.getByText('Overdue')).toBeTruthy();
    expect(overdue.getByText('10 Nov 2026')).toBeTruthy();
    expect(overdue.getAllByText('£18.00')).toHaveLength(2);
    expect(overdue.getByText('Not sent')).toBeTruthy();

    const part = within(row('INV-0003'));
    expect(part.getByText('Part paid')).toBeTruthy();
    expect(part.getByText('£200.00')).toBeTruthy();
    expect(part.getByText('£50.00')).toBeTruthy();
    expect(part.getByText('£150.00')).toBeTruthy();
    expect(part.queryByText('Overdue')).toBeNull();

    expect(within(row('INV-0004')).getAllByText('$30.00')).toHaveLength(2);
    expect(within(row('INV-0004')).getByText('2 Oct 2026')).toBeTruthy();
    expect(within(row('INV-0005')).getAllByText('Voided')).toHaveLength(2);
    expect(within(row('INV-0001')).getByText('Draft')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'INV-0002' }).getAttribute('href')).toBe('/crm/invoices/b');
  });

  it('adds up what is outstanding, overdue and paid this month, without mixing currencies', async () => {
    serve();
    open();
    await waitFor(() => row('INV-0002'));
    expect(within(stat('Outstanding')).getByText('£168.00')).toBeTruthy();
    expect(within(stat('Outstanding')).getByText('2 invoices waiting to be paid')).toBeTruthy();
    expect(within(stat('Overdue')).getByText('£18.00').getAttribute('data-tone')).toBe('danger');
    expect(within(stat('Paid this month')).getByText('£50.00')).toBeTruthy();
  });

  it('filters by status, with a count on each, and by words', async () => {
    serve();
    open();
    await waitFor(() => row('INV-0002'));
    const filters = screen.getByRole('group', { name: 'Filter by status' });
    expect(within(filters).getByRole('button', { name: /^All 5$/ })).toBeTruthy();
    fireEvent.click(within(filters).getByRole('button', { name: /^Overdue 1$/ }));
    expect(screen.getByRole('link', { name: 'INV-0002' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'INV-0003' })).toBeNull();

    fireEvent.click(within(filters).getByRole('button', { name: /^All 5$/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Search invoices' }), { target: { value: 'harbour' } });
    expect(screen.getByRole('link', { name: 'INV-0003' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'INV-0004' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'INV-0002' })).toBeNull();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search invoices' }), { target: { value: 'nothing like this' } });
    expect(screen.getByText('No invoices match these filters.')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
    expect(screen.getByRole('link', { name: 'INV-0002' })).toBeTruthy();
  });

  it('shows the invoices of one company, counts the statuses for it, and clears again', async () => {
    serve();
    open();
    await waitFor(() => row('INV-0002'));
    const choose = screen.getByRole('combobox', { name: 'Company' }) as HTMLSelectElement;
    // Every company that has an invoice can be chosen, by name.
    const harbour = [...choose.options].find((o) => /harbour/i.test(o.textContent ?? ''));
    expect(harbour).toBeTruthy();
    fireEvent.change(choose, { target: { value: harbour!.value } });
    expect(screen.getByRole('link', { name: 'INV-0003' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'INV-0004' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'INV-0002' })).toBeNull();
    // The counts on the status buttons are now this company's.
    expect(within(screen.getByRole('group', { name: 'Filter by status' })).getByRole('button', { name: /^All 2$/ })).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: 'Clear filters' })[0]!);
    expect(choose.value).toBe('');
    expect(screen.getByRole('link', { name: 'INV-0002' })).toBeTruthy();
  });

  it('lists the receipts on their own tab', async () => {
    serve();
    open();
    await waitFor(() => row('INV-0002'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Receipts 2/ }));
    const receipt = within((await screen.findByText('INV-0003-R01')).closest('tr') as HTMLElement);
    expect(receipt.getByRole('link', { name: 'INV-0003' })).toBeTruthy();
    expect(receipt.getByText('Harbour Dental')).toBeTruthy();
    expect(receipt.getByText('5 Nov 2026')).toBeTruthy();
    expect(receipt.getByText('£50.00')).toBeTruthy();
    expect(screen.getByText('INV-0004-R01')).toBeTruthy();
  });

  it('sends an issued invoice from its row, after asking', async () => {
    serve();
    open();
    await waitFor(() => row('INV-0002'));
    fireEvent.click(within(row('INV-0002')).getByRole('button', { name: 'Send invoice INV-0002' }));
    const check = within(await screen.findByRole('dialog', { name: 'Send invoice INV-0002?' }));
    expect(sr.call).not.toHaveBeenCalledWith('billing/b/send', expect.objectContaining({ attachPdf: true, includeLink: false }));
    fireEvent.click(check.getByRole('button', { name: 'Send' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(sr.call).toHaveBeenCalledWith('billing/b/send', expect.objectContaining({ attachPdf: true, includeLink: false })));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email sent to elena@northwind.example.'));
  });

  it('offers on each row only what fits its status', async () => {
    serve();
    open();
    await waitFor(() => row('INV-0002'));
    const draft = within(row('INV-0001'));
    expect(draft.getByRole('link', { name: 'Continue editing INV-0001' }).getAttribute('href')).toBe('/crm/invoices/a');
    expect(draft.queryByRole('button', { name: /Record payment|Send invoice/ })).toBeNull();
    expect(within(row('INV-0003')).getByRole('button', { name: 'Record payment for INV-0003' })).toBeTruthy();
    // Paid: it can still be sent, but no more money is owed on it.
    expect(within(row('INV-0004')).queryByRole('button', { name: /Record payment/ })).toBeNull();
    expect(within(row('INV-0004')).getByRole('button', { name: 'Send invoice INV-0004' })).toBeTruthy();
    const voided = within(row('INV-0005'));
    expect(voided.queryByRole('button', { name: /Record payment|Send invoice/ })).toBeNull();
  });

  it('asks before a receipt is emailed from the receipts tab', async () => {
    serve();
    sr.call.mockImplementation(async (path: string) => {
      if (path === 'billing') return all;
      if (path === 'clients') return [northwind, harbour];
      if (path === 'billing/c/send-receipt') return all[2];
      throw new Error(`unexpected ${path}`);
    });
    open();
    await waitFor(() => row('INV-0002'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Receipts 2/ }));
    await screen.findByText('INV-0003-R01');
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions for INV-0003-R01' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Send receipt' }));
    const check = within(await screen.findByRole('dialog', { name: 'Send receipt INV-0003-R01?' }));
    expect(sr.call).not.toHaveBeenCalledWith('billing/c/send-receipt', expect.objectContaining({ paymentId: 'p1', attachPdf: true, includeLink: false }));
    fireEvent.click(check.getByRole('button', { name: 'Send' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, send it' }));
    await waitFor(() => expect(sr.call).toHaveBeenCalledWith('billing/c/send-receipt', expect.objectContaining({ paymentId: 'p1', attachPdf: true, includeLink: false })));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email sent to sam@harbour.example.'));
  });

  it('says so when there are no invoices yet, and opens the start dialog', async () => {
    serve([]);
    open();
    expect(await screen.findByText('No invoices yet. Create the first one for a company in your CRM.')).toBeTruthy();
    expect(within(stat('Outstanding')).getByText('—')).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: /New invoice/ })[0]!);
    expect(within(screen.getByRole('dialog')).getByText('Company')).toBeTruthy();
  });

  it('links to the accounts overview from its header', async () => {
    serve();
    open();
    expect(screen.getByRole('link', { name: 'Accounts overview' }).getAttribute('href')).toBe('/crm/accounts-overview');
    await waitFor(() => row('INV-0002'));
  });

  it('shows the server sentence when the list cannot be loaded', async () => {
    sr.call.mockRejectedValue(new Error('You do not have access to this workspace.'));
    open();
    expect((await screen.findByRole('alert')).textContent).toBe('You do not have access to this workspace.');
  });

  it('asks for a workspace, and calls nothing, while none is selected', async () => {
    sr.state.workspaceId = null;
    serve();
    open();
    expect(screen.getByText('Pick a workspace in the sidebar to see its invoices.')).toBeTruthy();
    expect((screen.getByRole('button', { name: /New invoice/ }) as HTMLButtonElement).disabled).toBe(true);
    await Promise.resolve();
    expect(sr.call).not.toHaveBeenCalled();
  });
});

describe('making a receipt from the list', () => {
  const Where: React.FC = () => { const at = useLocation(); return <p data-testid="where">{at.pathname}{at.search}</p>; };
  const openRouted = () => render(
    <MemoryRouter initialEntries={['/crm/invoices']}>
      <Routes>
        <Route path="/crm/invoices" element={<InvoicesPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );

  it('offers only the invoices still waiting for money, and goes on to the payment', async () => {
    serve();
    openRouted();
    await screen.findByRole('link', { name: 'INV-0002' });
    fireEvent.click(screen.getByRole('button', { name: 'New receipt' }));
    const dialog = within(screen.getByRole('dialog', { name: 'New receipt' }));
    expect((dialog.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(dialog.getByRole('combobox', { name: 'Invoice the money is for' }), { key: 'ArrowDown' });
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '');
    // The draft, the paid one and the voided one cannot have a receipt made.
    expect(options).toHaveLength(2);
    expect(options[0]).toContain('INV-0002');
    expect(options[1]).toContain('INV-0003');
    expect(options[1]).toContain('Harbour Dental');
    expect(options[1]).toContain('£150.00 to pay');
    fireEvent.keyDown(screen.getByRole('option', { name: /INV-0003/ }), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/crm/invoices/c?payment=new'));
  });

  it('says there is nothing to make a receipt for, and offers an invoice instead', async () => {
    serve([all[0]!, all[3]!]);
    openRouted();
    await screen.findByRole('link', { name: 'INV-0001' });
    fireEvent.click(screen.getByRole('button', { name: 'New receipt' }));
    const dialog = within(screen.getByRole('dialog', { name: 'New receipt' }));
    expect(dialog.getByText(/No issued invoice is waiting for money/)).toBeTruthy();
    expect(dialog.queryByRole('button', { name: 'Continue' })).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'New invoice' }));
    expect(await screen.findByRole('dialog', { name: 'New invoice' })).toBeTruthy();
  });

  it('has the same button where the receipts are listed, when there are none', async () => {
    serve([all[1]!]);
    openRouted();
    await screen.findByRole('link', { name: 'INV-0002' });
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Receipts/ }), { button: 0 });
    const panel = within(await screen.findByRole('tabpanel'));
    expect(panel.getByText(/A receipt is made when the money for an invoice has arrived/)).toBeTruthy();
    fireEvent.click(panel.getByRole('button', { name: 'New receipt' }));
    // Only one invoice could be meant, so it is chosen already.
    expect((within(screen.getByRole('dialog', { name: 'New receipt' })).getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('records a payment from an invoice’s row, without opening the invoice', async () => {
    serve();
    const base = sr.call.getMockImplementation()!;
    sr.call.mockImplementation(async (path: string, body?: unknown) =>
      (path === 'billing/b/payment' ? { ...all[1]!, status: 'Paid' } : base(path, body)));
    openRouted();
    await screen.findByRole('link', { name: 'INV-0002' });
    fireEvent.click(within(row('INV-0002')).getByRole('button', { name: 'Record payment for INV-0002' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Create a receipt' }));
    fireEvent.click(dialog.getByRole('checkbox', { name: 'I confirm this payment has actually been received.' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Record payment and create receipt' }));
    await waitFor(() => expect(sr.call).toHaveBeenCalledWith('billing/b/payment', {
      revision: 3, amount: '18.00', paidOn: '2026-11-19', method: 'Bank transfer', reference: '',
    }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Payment recorded and receipt created.'));
    // Still on the list.
    expect(screen.queryByTestId('where')).toBeNull();
  });
});

describe('the PDF of an invoice, straight from its row', () => {
  it('downloads an issued invoice with one press, no menu', async () => {
    serve();
    sr.pdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    open();
    await waitFor(() => row('INV-0002'));
    fireEvent.click(within(row('INV-0002')).getByRole('button', { name: 'Download the PDF of INV-0002' }));
    await waitFor(() => expect(sr.pdf).toHaveBeenCalledWith('billing/b/artifact'));
  });

  it('has nothing to download for a draft without lines, and says why', async () => {
    serve();
    open();
    await waitFor(() => row('INV-0001'));
    const button = within(row('INV-0001')).getByRole('button', { name: 'Download the PDF of INV-0001' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toMatch(/Add a line/);
  });

  it('downloads a draft that has lines as a draft', async () => {
    serve([invoice({ id: 'a', number: 'INV-0001', revision: 3, lines: [designLine] })]);
    sr.pdf.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    open();
    await waitFor(() => row('INV-0001'));
    fireEvent.click(within(row('INV-0001')).getByRole('button', { name: 'Download the PDF of INV-0001' }));
    await waitFor(() => expect(sr.pdf).toHaveBeenCalledWith('billing/a/preview?v=3'));
  });

  it('says it in plain words when the PDF cannot be made', async () => {
    serve();
    sr.pdf.mockRejectedValue(new Error('This PDF is not ready.'));
    open();
    await waitFor(() => row('INV-0002'));
    fireEvent.click(within(row('INV-0002')).getByRole('button', { name: 'Download the PDF of INV-0002' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
  });
});

describe('a new invoice from an existing one', () => {
  it('makes a draft with the same customer and lines, and opens it', async () => {
    const source = issued({ id: 'b', number: 'INV-0002', dueDate: '2026-11-10', lines: [{ ...designLine, description: 'Design work' }] });
    sr.call.mockImplementation(async (path: string, body?: Record<string, unknown>) => {
      if (path === 'billing' && body) return invoice({ id: 'new1', number: 'INV-0009' });
      if (path === 'billing') return [source];
      if (path === 'clients') return [northwind, harbour];
      if (path === 'billing/new1/save') return invoice({ id: 'new1', number: 'INV-0009', revision: 2 });
      throw new Error(`unexpected ${path}`);
    });
    open();
    await waitFor(() => row('INV-0002'));
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions for INV-0002' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'New invoice from this one' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/crm/invoices/new1'));
    expect(sr.call).toHaveBeenCalledWith('billing', { clientId: source.clientId });
    const saved = sr.call.mock.calls.find((c) => c[0] === 'billing/new1/save')![1] as { lines: { description: string }[] };
    expect(saved.lines.map((l) => l.description)).toEqual(['Design work']);
    expect(toast.success).toHaveBeenCalledWith('INV-0009 made from INV-0002. Check it, then issue it.');
  });
});

describe('the company logo', () => {
  const withSession = (logo: string) => {
    sr.call.mockImplementation(async (path: string) => {
      if (path === 'billing') return all;
      if (path === 'clients') return [northwind, harbour];
      if (path === 'session') return { workspace: { id: 'w', name: 'Northwind Studio', logo, branding: { logo } }, role: 'Owner' };
      throw new Error(`unexpected ${path}`);
    });
  };

  it('says where to add it while there is none', async () => {
    withSession('');
    open();
    const hint = await screen.findByText(/have no company logo yet/);
    expect(within(hint.closest('p') as HTMLElement).getByRole('link', { name: 'Add your logo' }).getAttribute('href')).toBe('/crm/document-settings');
  });

  it('says nothing once there is one, and nothing when it cannot be known', async () => {
    withSession('data:image/png;base64,AAAA');
    open();
    await waitFor(() => row('INV-0002'));
    await waitFor(() => expect(sr.call).toHaveBeenCalledWith('session'));
    expect(screen.queryByText(/have no company logo yet/)).toBeNull();
    cleanup();
    serve();
    open();
    await waitFor(() => row('INV-0002'));
    expect(screen.queryByText(/have no company logo yet/)).toBeNull();
    // A header link to the settings is always there.
    expect(screen.getByRole('link', { name: 'Logo and look' }).getAttribute('href')).toBe('/crm/document-settings');
  });
});
