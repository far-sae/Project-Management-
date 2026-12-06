// The CRM pages scroll with the app's page area. The boxes the CRM puts around them
// must not be scroll boxes of their own, or a part that should stay in view (the
// agreement preview) has nothing to stay against and slides away with the page.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => ({ partOpen: () => true }) }));
vi.mock('@/context/CrmCurrencyContext', () => ({ CrmCurrencyProvider: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const ws = { workspaceId: 'ws-1', name: 'Northwind' };
  const value = { selected: ws, isAll: false, isUnassigned: false, select: () => undefined, DEFAULT_WORKSPACE_ID: 'ws-1', workspaces: [ws], loading: false };
  return { useSelectedWorkspace: () => value };
});

import { CrmLayout } from '@/pages/crmHub/CrmLayout';

afterEach(cleanup);

describe('the CRM frame', () => {
  it('is not a scroll box around its pages', () => {
    render(
      <MemoryRouter initialEntries={['/crm/agreements']}>
        <Routes>
          <Route path="/crm" element={<CrmLayout />}>
            <Route path="agreements" element={<p>The agreements</p>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    let box: HTMLElement | null = screen.getByText('The agreements').parentElement;
    while (box) {
      expect(box.className || '').not.toMatch(/overflow-(y-)?(auto|scroll|hidden)/);
      box = box.parentElement;
    }
  });
});
