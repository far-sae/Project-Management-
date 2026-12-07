// The Send window of an invoice or a receipt: with two or more CRM mailboxes
// that can send, it asks which one the email goes from, the default chosen.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const render = (ui: React.ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>);

const h = vi.hoisted(() => {
  const call = vi.fn();
  return { call, signroom: { client: { call }, workspaceId: 'ws-1' }, mailboxes: [] as unknown[] };
});
vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => h.signroom }));
vi.mock('@/services/signroom/client', () => ({
  signroomClient: () => ({ call: async (path: string) => (path === 'crm-email' ? { mailboxes: h.mailboxes, settings: {}, canChange: false, available: true } : {}) }),
}));
vi.mock('@/services/supabase/crmHub/emailTemplates', () => ({ listEmailTemplates: async () => [], createEmailTemplate: vi.fn() }));

import { SendCheck } from '@/components/signroom/billing/SendDocumentDialog';

const invoice = {
  id: 'inv-1', number: 'INV-1', currency: 'GBP', totalMinor: 10000, payments: [], dueDate: '2026-12-31',
  customer: { name: 'Northwind Studio', email: 'pay@northwind.example' }, branding: { companyName: 'Sam Studio' },
} as never;

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  h.call.mockReset();
  h.call.mockResolvedValue({});
});
afterEach(cleanup);

describe('From in the Send window', () => {
  it('offers the CRM mailboxes that can send, the default chosen, and sends the choice', async () => {
    h.mailboxes = [
      { id: 'oauth', kind: 'google', email: 'sam@northwind.example', ready: true, isDefault: true, reading: 'on' },
      { id: 'main', kind: 'smtp', email: 'billing@northwind.example', ready: true, isDefault: false, reading: 'off' },
      { id: '5e000000-0000-4000-8000-000000000001', kind: 'smtp', email: 'old@northwind.example', ready: false, isDefault: false, reading: 'off' },
    ];
    const onYes = vi.fn();
    render(<SendCheck open onOpenChange={() => undefined} title="Send invoice" to="pay@northwind.example" invoice={invoice} onYes={onYes} />);
    const from = (await screen.findByLabelText('From')) as HTMLSelectElement;
    await waitFor(() => expect(from.value).toBe('oauth'));
    expect([...from.options].map((o) => o.textContent)).toEqual(['sam@northwind.example (default)', 'billing@northwind.example']);
    fireEvent.change(from, { target: { value: 'main' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Yes, send it' }));
    expect(onYes).toHaveBeenCalledWith(expect.objectContaining({ fromMailbox: 'main' }));
  });

  it('asks nothing with one mailbox', async () => {
    h.mailboxes = [{ id: 'main', kind: 'smtp', email: 'billing@northwind.example', ready: true, isDefault: true, reading: 'off' }];
    const onYes = vi.fn();
    render(<SendCheck open onOpenChange={() => undefined} title="Send invoice" to="pay@northwind.example" invoice={invoice} onYes={onYes} />);
    await screen.findByRole('button', { name: 'Send' });
    expect(screen.queryByLabelText('From')).toBeNull();
  });
});
