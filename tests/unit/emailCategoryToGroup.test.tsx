// Email, Groups: a whole category of prospects is put in a group with one
// press, so a bulk email can be written to it. Only the Email page's
// prospects: the CRM's leads are not part of it (migration 235).
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  leadCategoryCounts: vi.fn(), putCategoryInGroup: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/supabase/crmHub/contacts', () => ({ leadCategoryCounts: h.leadCategoryCounts, putCategoryInGroup: h.putCategoryInGroup }));

import { CategoryToGroupDialog } from '@/components/email/CategoryToGroupDialog';

const onDone = vi.fn();
const onOpenChange = vi.fn();
const show = () => render(
  <CategoryToGroupDialog open onOpenChange={onOpenChange} organizationId="org-1" workspaceId="ws-1" group={{ id: 'g1', name: 'Agencies' }} onDone={onDone} />,
);

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  for (const fn of [h.leadCategoryCounts, h.putCategoryInGroup, h.toast.success, h.toast.error, onDone, onOpenChange]) fn.mockReset();
  h.leadCategoryCounts.mockResolvedValue([
    { name: 'Dentists', count: 12, spellings: ['Dentists', ' Dentists '] },
    { name: 'VIP', count: 1, spellings: ['VIP'] },
  ]);
  h.putCategoryInGroup.mockResolvedValue(12);
});
afterEach(cleanup);

describe('a category of prospects into a group', () => {
  it('lists the categories of the prospects of the workspace with how many each has', async () => {
    show();
    const dialog = await screen.findByRole('dialog', { name: 'Add a category of prospects to “Agencies”' });
    await waitFor(() => expect(within(dialog).getAllByRole('radio')).toHaveLength(2));
    expect(h.leadCategoryCounts).toHaveBeenCalledWith('org-1', 'ws-1', 'prospects');
    expect(dialog.textContent).toContain('Dentists');
    expect(dialog.textContent).toContain('12 prospects');
    expect(dialog.textContent).toContain('1 prospect');
    expect((within(dialog).getByRole('button', { name: 'Add to the group' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('puts every prospect of the chosen category in the group, however the category was typed', async () => {
    show();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('radio', { name: /Dentists/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to the group' }));
    await waitFor(() => expect(h.putCategoryInGroup).toHaveBeenCalledWith('org-1', 'ws-1', ['Dentists', ' Dentists '], 'g1', 'prospects'));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith('12 prospects of “Dentists” are now in “Agencies”.'));
    expect(onDone).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('says a prospect can be in one group, so it leaves the group it was in', async () => {
    show();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toMatch(/A prospect is in one group at a time/);
  });

  it('says where categories are made when the workspace has none', async () => {
    h.leadCategoryCounts.mockResolvedValue([]);
    show();
    expect(await screen.findByText(/No prospect has a category yet/)).toBeTruthy();
  });

  it('keeps the window open and says so when it could not be done', async () => {
    h.putCategoryInGroup.mockRejectedValue({ message: 'new row violates row-level security policy for table "crm_contacts"' });
    show();
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('radio', { name: /VIP/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add to the group' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls[0][0])).not.toMatch(/row-level|crm_contacts/);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});
