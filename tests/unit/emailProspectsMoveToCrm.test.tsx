// Email, Prospects: a prospect can be moved to the CRM, where it becomes a
// lead and leaves this list. One at a time from its row, or every ticked one.
// Before migration 235 the list is everybody (leads too), and nothing offers
// the move.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { EmailProspect } from '@/lib/email/types';

const h = vi.hoisted(() => ({
  listProspects: vi.fn(), listGroups: vi.fn(), saveProspect: vi.fn(), assignGroup: vi.fn(), deleteProspect: vi.fn(), moveProspectsToCrm: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/services/supabase/emailAudience', () => ({
  listProspects: h.listProspects, listGroups: h.listGroups, saveProspect: h.saveProspect,
  assignGroup: h.assignGroup, deleteProspect: h.deleteProspect, moveProspectsToCrm: h.moveProspectsToCrm,
}));

import { ProspectsTab } from '@/components/email/ProspectsTab';

const prospect = (id: string, firstName: string, lastName: string, isProspect = true): EmailProspect => ({
  id, organizationId: 'org-1', firstName, lastName, email: `${firstName.toLowerCase()}@harbour.example`, jobTitle: null,
  painPoint: null, groupId: null, suppressedReason: null, isProspect, lastContactedAt: null, createdAt: new Date('2026-12-01T10:00:00Z'),
});

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  for (const fn of [h.listProspects, h.listGroups, h.saveProspect, h.assignGroup, h.deleteProspect, h.moveProspectsToCrm, h.toast.success, h.toast.error]) fn.mockReset();
  h.listProspects.mockResolvedValue([prospect('p1', 'Priya', 'Nair'), prospect('p2', 'Elena', 'Rossi'), prospect('p3', 'Dana', 'Hart')]);
  h.listGroups.mockResolvedValue([]);
  h.moveProspectsToCrm.mockResolvedValue(undefined);
});
afterEach(cleanup);

const show = async () => {
  render(<ProspectsTab orgId="org-1" workspaceId="ws-1" />);
  await screen.findByText('Priya Nair');
};

describe('moving a prospect to the CRM', () => {
  it('moves one from its row, says so, and takes it off the list', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Move Priya Nair to CRM' }));
    await waitFor(() => expect(h.moveProspectsToCrm).toHaveBeenCalledWith(['p1']));
    expect(h.toast.success).toHaveBeenCalledWith('Moved to CRM leads');
    await waitFor(() => expect(screen.queryByText('Priya Nair')).toBeNull());
    expect(screen.getByText('Elena Rossi')).toBeTruthy();
  });

  it('moves every ticked one at once', async () => {
    await show();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Priya Nair' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Dana Hart' }));
    const bar = screen.getByText('2 selected').parentElement as HTMLElement;
    fireEvent.click(within(bar).getByRole('button', { name: 'Move to CRM' }));
    await waitFor(() => expect(h.moveProspectsToCrm).toHaveBeenCalledWith(['p1', 'p3']));
    expect(h.toast.success).toHaveBeenCalledWith('Moved to CRM leads');
    await waitFor(() => expect(screen.queryByText('Priya Nair')).toBeNull());
    expect(screen.queryByText('Dana Hart')).toBeNull();
    expect(screen.getByText('Elena Rossi')).toBeTruthy();
    expect(screen.queryByText(/selected/)).toBeNull();
  });

  it('keeps the person and says so in plain words when it could not be done', async () => {
    h.moveProspectsToCrm.mockRejectedValue({ message: 'new row violates row-level security policy for table "crm_contacts"' });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Move Priya Nair to CRM' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls[0][0])).not.toMatch(/row-level|crm_contacts/);
    expect(screen.getByText('Priya Nair')).toBeTruthy();
  });

  it('is not offered while prospects and leads are not kept apart yet', async () => {
    h.listProspects.mockResolvedValue([prospect('p1', 'Priya', 'Nair', false)]);
    await show();
    expect(screen.queryByRole('button', { name: /Move .* to CRM/ })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Priya Nair' }));
    expect(screen.queryByRole('button', { name: 'Move to CRM' })).toBeNull();
  });
});
