// A part of the CRM the owner closed for one person: it leaves the CRM menu,
// and its address shows that it is not open instead of the page.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const h = vi.hoisted(() => ({ closed: new Set<string>() }));

vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({ partOpen: (key: string) => !h.closed.has(key) }),
}));
vi.mock('@/context/CrmCurrencyContext', () => ({ CrmCurrencyProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const ws = { workspaceId: 'ws-1', name: 'Northwind' };
  const value = { selected: ws, isAll: false, isUnassigned: false, select: () => undefined, DEFAULT_WORKSPACE_ID: 'ws-1', workspaces: [ws], loading: false };
  return { useSelectedWorkspace: () => value };
});

import { CrmLayout } from '@/pages/crmHub/CrmLayout';

const show = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/crm" element={<CrmLayout />}>
          <Route path="invoices" element={<p>The invoices</p>} />
          <Route path="deals" element={<p>The deals</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => { cleanup(); h.closed = new Set(); });

describe('a closed part of the CRM', () => {
  it('is not in the menu, and its page says it is not open', () => {
    h.closed = new Set(['crm_invoices']);
    show('/crm/invoices');
    const menu = screen.getByRole('navigation', { name: 'CRM sections' });
    expect(within(menu).queryByRole('link', { name: 'Invoices' })).toBeNull();
    expect(within(menu).getByRole('link', { name: 'Deals' })).toBeTruthy();
    expect(screen.queryByText('The invoices')).toBeNull();
    expect(screen.getByText('This part of the CRM is not open for you.')).toBeTruthy();
  });

  it('leaves the other parts as they were', () => {
    h.closed = new Set(['crm_invoices']);
    show('/crm/deals');
    expect(screen.getByText('The deals')).toBeTruthy();
  });
});
