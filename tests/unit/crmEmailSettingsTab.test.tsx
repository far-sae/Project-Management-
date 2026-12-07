// CRM Settings -> Email: the CRM's own mailboxes, the default one, how
// replies are read, the sender, the signature, the daily limit and the
// sending hours. Apart from the Email page.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => {
  const call = vi.fn();
  // One client, as the real hook memoises it.
  return { call, signroom: { client: { call }, workspaceId: 'ws-1' }, toast: { success: vi.fn(), error: vi.fn() } };
});
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useSignroom', () => ({ useSignroom: () => h.signroom }));
// The first mailbox and the Google or Microsoft sign-in keep their own panel, tested on its own.
vi.mock('@/components/signroom/email/EmailConnectionPanel', () => ({ EmailConnectionPanel: () => <div>Main mailbox panel</div> }));

import { CrmEmailSettings } from '@/components/crmHub/email/CrmEmailSettings';

const SETTINGS = { defaultMailbox: null, signature: '', dailyLimit: 200, hoursOn: false, timeZone: 'Europe/London', days: [1, 2, 3, 4, 5], startHour: 9, endHour: 17 };
const VIEW = {
  canChange: true,
  available: true,
  settings: SETTINGS,
  mailboxes: [
    { id: 'oauth', kind: 'google', email: 'sam@northwind.example', ready: true, isDefault: true, reading: 'reconnect' },
    { id: '5e000000-0000-4000-8000-000000000001', kind: 'smtp', email: 'sales@northwind.example', ready: true, isDefault: false, reading: 'off' },
  ],
};

beforeEach(() => {
  h.call.mockReset();
  for (const fn of Object.values(h.toast)) fn.mockReset();
  h.call.mockImplementation(async (path: string, body?: Record<string, unknown>) => {
    if (path === 'session') return { workspace: { id: 'ws-1', name: 'Northwind Studio', senderName: 'Northwind Studio', replyTo: 'hello@northwind.example' }, role: 'Owner' };
    if (path === 'crm-email') return VIEW;
    if (path === 'crm-email/settings') return { ...VIEW, settings: { ...SETTINGS, ...body } };
    if (path === 'crm-email/default') return { ...VIEW, mailboxes: VIEW.mailboxes.map((m) => ({ ...m, isDefault: m.id === body?.id })) };
    return VIEW;
  });
});
afterEach(cleanup);

const show = () => render(<MemoryRouter><CrmEmailSettings /></MemoryRouter>);

describe('the Email tab of CRM settings', () => {
  it('lists the CRM mailboxes with the default one, and asks to reconnect a sign-in that cannot read replies', async () => {
    show();
    const list = await screen.findByRole('list', { name: 'CRM mailboxes' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0].textContent).toContain('sam@northwind.example');
    expect(items[0].textContent).toContain('Default');
    expect(items[0].textContent).toContain('Reconnect to see replies here.');
    expect(items[1].textContent).toContain('sales@northwind.example');
    expect(screen.getByText('Main mailbox panel')).toBeTruthy();
    // Nothing of the Email page here.
    expect(document.body.textContent).not.toMatch(/mailbox (is )?connected on the Email page/);
  });

  it('makes another mailbox the default', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Make sales@northwind.example the default' }));
    await waitFor(() => expect(h.call).toHaveBeenCalledWith('crm-email/default', { id: '5e000000-0000-4000-8000-000000000001' }));
  });

  it('saves the signature, the daily limit and the sending hours', async () => {
    show();
    fireEvent.change(await screen.findByLabelText('Signature'), { target: { value: 'Sam\nNorthwind Studio' } });
    fireEvent.change(screen.getByLabelText('Emails to leads a day'), { target: { value: '150' } });
    fireEvent.click(screen.getByLabelText('Send emails to leads only in these hours'));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Until'), { target: { value: '18' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save email settings' }));
    await waitFor(() =>
      expect(h.call).toHaveBeenCalledWith('crm-email/settings', {
        signature: 'Sam\nNorthwind Studio', dailyLimit: 150, hoursOn: true, timeZone: 'Europe/London', days: [1, 2, 3, 4, 5], startHour: 8, endHour: 18,
      }),
    );
    expect(h.toast.success).toHaveBeenCalledWith('Email settings saved.');
  });

  it('adds another mailbox with its password', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Add another mailbox' }));
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'billing@northwind.example' } });
    fireEvent.change(screen.getByLabelText('Password or app password'), { target: { value: 'app-password-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add and check' }));
    await waitFor(() => expect(h.call).toHaveBeenCalledWith('crm-email/add', expect.objectContaining({ provider: 'gmail', email: 'billing@northwind.example', password: 'app-password-3' })));
  });

  it('shows a member the list and no buttons that change anything', async () => {
    h.call.mockImplementation(async (path: string) => (path === 'session' ? { workspace: { id: 'ws-1', name: 'Northwind Studio', replyTo: '' }, role: 'Member' } : { ...VIEW, canChange: false }));
    show();
    await screen.findByRole('list', { name: 'CRM mailboxes' });
    expect(screen.queryByRole('button', { name: /default/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save email settings' })).toBeNull();
  });
});
