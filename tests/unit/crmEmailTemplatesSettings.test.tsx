// CRM settings: the team's email templates for what the CRM sends.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  list: [] as Array<Record<string, unknown>>,
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('@/services/supabase/crmHub/emailTemplates', () => ({
  listEmailTemplates: vi.fn(async () => h.list),
  createEmailTemplate: h.create,
  updateEmailTemplate: h.update,
  deleteEmailTemplate: h.remove,
}));
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const value = { selected: { workspaceId: 'w', name: 'Northwind' } };
  return { useSelectedWorkspace: () => value };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { EmailTemplatesSettings } from '@/components/crmHub/EmailTemplatesSettings';
import { stubBrowser } from './signroom/billing/fixtures';

const t = (over: Record<string, unknown>) => ({ id: 't1', workspaceId: 'w', organizationId: 'o', kind: 'invoice', name: 'Friendly', subject: 'Invoice {{number}}', body: 'Hi {{contact}}', updatedAt: new Date(), ...over });

beforeEach(() => {
  stubBrowser();
  h.list = [t({}), t({ id: 't2', kind: 'lead', name: 'First hello', subject: 'Hello', body: 'Hi {{first_name}}' })];
  h.create.mockReset().mockImplementation(async (scope: { kind: string }, input: Record<string, string>) => t({ id: 't3', kind: scope.kind, ...input }));
  h.update.mockReset().mockImplementation(async (id: string, input: Record<string, string>) => t({ id, ...input }));
  h.remove.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('email templates in CRM settings', () => {
  it('lists the templates under what they are for', async () => {
    render(<EmailTemplatesSettings />);
    const invoices = within(await screen.findByRole('region', { name: 'Invoice' }));
    expect(invoices.getByText('Friendly')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Email to a lead' })).getByText('First hello')).toBeTruthy();
  });

  it('adds a template for a kind, and shows the fill-in words it can use', async () => {
    render(<EmailTemplatesSettings />);
    const receipts = within(await screen.findByRole('region', { name: 'Receipt' }));
    fireEvent.click(receipts.getByRole('button', { name: 'New receipt template' }));
    const form = within(screen.getByRole('dialog', { name: 'New receipt template' }));
    expect(form.getByText('{{amount_paid}}')).toBeTruthy();
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'Thanks' } });
    fireEvent.change(form.getByLabelText('Subject'), { target: { value: 'Receipt {{number}}' } });
    fireEvent.change(form.getByLabelText('Message'), { target: { value: 'Thank you for {{amount_paid}}.' } });
    fireEvent.click(form.getByRole('button', { name: 'Save template' }));
    await waitFor(() => expect(h.create).toHaveBeenCalledWith(
      { workspaceId: 'w', kind: 'receipt' },
      { name: 'Thanks', subject: 'Receipt {{number}}', body: 'Thank you for {{amount_paid}}.' },
    ));
    expect(await screen.findByText('Thanks')).toBeTruthy();
  });

  it('changes a template', async () => {
    render(<EmailTemplatesSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Friendly' }));
    const form = within(screen.getByRole('dialog', { name: 'Edit template' }));
    fireEvent.change(form.getByLabelText('Name'), { target: { value: 'Warm' } });
    fireEvent.click(form.getByRole('button', { name: 'Save template' }));
    await waitFor(() => expect(h.update).toHaveBeenCalledWith('t1', { name: 'Warm', subject: 'Invoice {{number}}', body: 'Hi {{contact}}' }));
    expect(await screen.findByText('Warm')).toBeTruthy();
  });

  it('removes a template after asking', async () => {
    render(<EmailTemplatesSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Friendly' }));
    expect(h.remove).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.remove).toHaveBeenCalledWith('t1'));
    await waitFor(() => expect(screen.queryByText('Friendly')).toBeNull());
  });
});
