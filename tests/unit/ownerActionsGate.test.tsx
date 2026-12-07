// The risky actions the owner can switch off for one person (Team page,
// "Pages" → Actions): a button that is off is simply not there. Here on the
// invoices card of a company, and on the bar for many tasks at once.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { crmCompany, crmCurrency, crmDeal, crmList, issued, payment, stubBrowser } from './signroom/billing/fixtures';

const sr = vi.hoisted(() => {
  const call = vi.fn();
  const pdf = vi.fn();
  return { call, pdf, state: { client: { call, pdf, upload: vi.fn() }, workspaceId: 'w' as string | null }, closed: new Set<string>() };
});

vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => sr.state }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useCrmHub', () => ({
  useCrmCompanies: () => crmList([crmCompany('co1', 'Northwind Studio')]),
  useCrmDeals: () => crmList([crmDeal('d1', 'Northwind website', 'co1', 9500)]),
}));
vi.mock('@/context/CrmCurrencyContext', () => ({ useCrmCurrency: () => crmCurrency }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ partOpen: (key: string) => !sr.closed.has(key) }) }));

import { InvoicesPanel } from '@/components/signroom/billing/InvoicesPanel';
import { BulkActionBar } from '@/components/kanban/BulkActionBar';

const partPaid = issued({
  id: 'c', number: 'INV-0003', status: 'Part paid', revision: 4, totalMinor: 20000, subtotalMinor: 20000, taxMinor: 0,
  payments: [payment({ id: 'p1', amountMinor: 5000, paidOn: '2026-11-05', receiptNumber: 'INV-0003-R01' })],
});

const show = async () => {
  sr.call.mockImplementation(async (path: string) => {
    if (path === 'billing?companyId=co1') return [partPaid];
    throw new Error(`unexpected ${path}`);
  });
  render(<MemoryRouter><InvoicesPanel companyId="co1" /></MemoryRouter>);
  await screen.findByRole('link', { name: 'INV-0003' });
  return within(screen.getByRole('link', { name: 'INV-0003' }).closest('li') as HTMLElement);
};

beforeEach(() => {
  stubBrowser();
  sr.call.mockReset();
  sr.closed = new Set();
});
afterEach(cleanup);

describe('the actions the owner switched off', () => {
  it('are gone from an invoice: no Record payment, no Send, no Download, no Send receipt', async () => {
    sr.closed = new Set(['action_record_payment', 'action_send_invoice', 'action_export']);
    const row = await show();
    expect(row.queryByRole('button', { name: /Record payment/ })).toBeNull();
    expect(row.queryByRole('button', { name: /Send invoice/ })).toBeNull();
    expect(row.queryByRole('button', { name: /Download the PDF/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Download receipt INV-0003-R01' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send receipt INV-0003-R01' })).toBeNull();
    // The invoice itself is still there to open.
    expect(row.getByRole('link', { name: 'INV-0003' })).toBeTruthy();
  });

  it('close one action and leave the others', async () => {
    sr.closed = new Set(['action_send_invoice']);
    const row = await show();
    expect(row.queryByRole('button', { name: /Send invoice/ })).toBeNull();
    expect(row.getByRole('button', { name: 'Record payment for INV-0003' })).toBeTruthy();
    expect(row.getByRole('button', { name: 'Download the PDF of INV-0003' })).toBeTruthy();
  });

  it('are all there for somebody nothing was closed for, as for the owner', async () => {
    const row = await show();
    expect(row.getByRole('button', { name: 'Record payment for INV-0003' })).toBeTruthy();
    expect(row.getByRole('button', { name: 'Send invoice INV-0003' })).toBeTruthy();
    expect(row.getByRole('button', { name: 'Download the PDF of INV-0003' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download receipt INV-0003-R01' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send receipt INV-0003-R01' })).toBeTruthy();
  });

  it('take Delete off the bar for many tasks at once when the page gives no way to delete', () => {
    const bar = (onDelete?: () => void) => render(
      <BulkActionBar
        selectedIds={new Set(['t1', 't2'])} tasks={[]} columns={[{ id: 'todo', title: 'To do', color: '#999' }] as never}
        onClear={() => undefined} onSelectAll={() => undefined} onSetStatus={() => undefined}
        onSetPriority={() => undefined} onSetDue={() => undefined} onDelete={onDelete}
      />,
    );
    bar();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    cleanup();
    bar(() => undefined);
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });
});
