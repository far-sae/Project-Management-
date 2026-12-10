// Who edited this lead or this company: the changes the database kept for
// one record (crm_changes), shown on its own page for the owner and admins:
// who, when, and what changed from what to what.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  isAdmin: true,
  list: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    isAdmin: h.isAdmin,
    organization: { organizationId: 'org1', members: [{ userId: 'sam', displayName: 'Sam' }, { userId: 'dana', displayName: 'Dana' }] },
  }),
}));
vi.mock('@/hooks/useCrmHub', () => ({
  useCrmDealStages: () => ({ items: [] }),
  useCrmCompanies: () => ({ items: [{ id: 'co-1', name: 'Northwind Studio' }, { id: 'co-2', name: 'Kestrel Gym' }] }),
  useCrmContacts: () => ({ items: [] }),
}));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => ({ selected: null }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/services/supabase/config', () => ({ supabase: { from: (...a: unknown[]) => h.from(...a), rpc: vi.fn() } }));
vi.mock('@/services/supabase/crmHub/history', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/services/supabase/crmHub/history')>();
  return { ...real, listRecordChanges: (...a: unknown[]) => h.list(...a) };
});

import { RecordEdits } from '@/components/crmHub/RecordEdits';

const change = (over: Record<string, unknown> = {}) => ({
  id: 'ch1', kind: 'lead', recordId: 'lead-1', name: 'Priya Nair',
  changes: { email: { from: 'priya@old.example', to: 'priya@northwind.example' }, owner_id: { from: 'sam', to: 'dana' } },
  changedBy: 'dana', changedAt: new Date(2026, 11, 9, 14, 5),
  ...over,
});

const show = (what: 'lead' | 'company' = 'lead') => render(<RecordEdits organizationId="org1" recordId="lead-1" what={what} />);
const rows = async () => within(await screen.findByRole('region', { name: 'Edits' })).getAllByRole('listitem').filter((li) => li.hasAttribute('data-edit'));

beforeEach(() => {
  h.isAdmin = true;
  h.list.mockReset().mockResolvedValue([change()]);
  h.from.mockReset();
});
afterEach(cleanup);

describe('who edited this lead or company', () => {
  it('says who changed it, when, and what changed from what to what', async () => {
    show();
    const [row] = await rows();
    expect(h.list).toHaveBeenCalledWith('org1', 'lead-1');
    expect(row.textContent).toContain('Edited by Dana');
    expect(row.textContent).toContain('9 Dec 2026, 14:05');
    expect(row.textContent).toContain('Email: priya@old.example → priya@northwind.example');
    // An id is shown as the name behind it.
    expect(row.textContent).toContain('Owner: Sam → Dana');
  });

  it('a change made by the app itself (an automation, an import) says so, and somebody who left is not named', async () => {
    h.list.mockResolvedValue([change({ changedBy: null }), change({ id: 'ch2', changedBy: 'gone' })]);
    show();
    const list = await rows();
    expect(list[0].textContent).toContain('Edited by The system');
    expect(list[1].textContent).toContain('Edited by Someone who has left');
  });

  it('leaves out a change that has nothing to read, and says so when nobody edited it', async () => {
    h.list.mockResolvedValue([change({ changes: {} })]);
    show('company');
    expect(await screen.findByText(/Nobody has changed this company yet/)).toBeTruthy();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });

  it('shows ten on a page, the newest first, with a day to choose', async () => {
    h.list.mockResolvedValue(Array.from({ length: 12 }, (_, i) => change({
      id: `ch${i}`, changedAt: new Date(2026, 11, 12 - i, 10, 0), changes: { phone: { from: `0${i}`, to: `1${i}` } },
    })));
    show();
    expect(await rows()).toHaveLength(10);
    const pages = screen.getByRole('navigation', { name: 'Pages of edits' });
    fireEvent.click(within(pages).getByRole('button', { name: /Next/ }));
    expect(await rows()).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-12-10' } });
    const onDay = await rows();
    expect(onDay).toHaveLength(1);
    expect(onDay[0].textContent).toContain('Phone: 02 → 12');
  });

  it('is for the owner and admins only: nobody else reads it, and nothing is asked of the database', async () => {
    h.isAdmin = false;
    show();
    expect(screen.queryByRole('region', { name: 'Edits' })).toBeNull();
    expect(h.list).not.toHaveBeenCalled();
  });

  it('never shows a raw error', async () => {
    h.list.mockRejectedValue(new Error('permission denied for table crm_changes'));
    show();
    expect((await screen.findByRole('alert')).textContent).toBe('The edits could not be loaded.');
    expect(document.body.textContent).not.toContain('permission denied');
  });
});

describe('reading the edits of one record', () => {
  it('asks for the changes of that record only, the newest first', async () => {
    const calls: Array<[string, unknown[]]> = [];
    const q: Record<string, unknown> = {};
    for (const name of ['select', 'eq', 'order', 'limit']) q[name] = (...args: unknown[]) => { calls.push([name, args]); return q; };
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({
      data: [{ id: 'ch1', kind: 'company', record_id: 'co-1', name: 'Northwind Studio', changes: { website: { from: null, to: 'northwind.example' } }, changed_by: 'sam', changed_at: '2026-12-09T14:05:00Z' }],
      error: null,
    }).then(resolve);
    h.from.mockReturnValue(q);
    const real = await vi.importActual<typeof import('@/services/supabase/crmHub/history')>('@/services/supabase/crmHub/history');
    const list = await real.listRecordChanges('org1', 'co-1');
    expect(h.from).toHaveBeenCalledWith('crm_changes');
    expect(calls).toContainEqual(['eq', ['organization_id', 'org1']]);
    expect(calls).toContainEqual(['eq', ['record_id', 'co-1']]);
    expect(calls).toContainEqual(['order', ['changed_at', { ascending: false }]]);
    expect(list).toEqual([{ id: 'ch1', kind: 'company', recordId: 'co-1', name: 'Northwind Studio', changes: { website: { from: null, to: 'northwind.example' } }, changedBy: 'sam', changedAt: new Date('2026-12-09T14:05:00Z') }]);
  });
});
