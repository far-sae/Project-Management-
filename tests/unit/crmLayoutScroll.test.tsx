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

// The CRM pages scroll under the row of tabs: the row itself stays at the top,
// whole. (It used to move up with the page, and a small scroll cut the top off
// the credits, the workspace and the clock in it.)
describe('the row of CRM tabs', () => {
  const show = () => render(
    <MemoryRouter initialEntries={['/crm/agreements']}>
      <Routes>
        <Route path="/crm" element={<CrmLayout />}>
          <Route path="agreements" element={<p>The agreements</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

  it('stays at the top while the page scrolls under it, on its own background', () => {
    show();
    const row = screen.getByRole('navigation', { name: 'CRM sections' }).parentElement as HTMLElement;
    expect(row.className).toMatch(/\bsticky\b/);
    expect(row.className).toMatch(/\btop-0\b/);
    expect(row.className).toMatch(/\bbg-background\b/);
    // Above what sticks under it (a toolbar, a preview).
    expect(row.className).toMatch(/\bz-20\b/);
  });

  it('tells the pages how tall it is, so what they keep in view starts under it and not behind it', async () => {
    show();
    const row = screen.getByRole('navigation', { name: 'CRM sections' }).parentElement as HTMLElement;
    const frame = row.parentElement as HTMLElement;
    expect(frame.className).toContain('[--crm-bar:2.5rem]');
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
    // Everything in the CRM that stays in view while its page scrolls.
    for (const [file, was] of [
      ['src/components/signroom/agreements/AgreementTextEditor.tsx', 'sticky top-0 z-10'],
      ['src/components/signroom/agreements/EditorDocumentStep.tsx', 'xl:top-4'],
      ['src/components/signroom/agreements/EditorFieldsStep.tsx', 'xl:top-4'],
      ['src/pages/signroom/DocumentSettings.tsx', 'xl:top-0'],
      ['src/components/crmHub/findLeads/PdlLeads.tsx', 'lg:top-0'],
    ] as const) {
      expect(read(file), file).not.toContain(was);
      expect(read(file), file).toContain('var(--crm-bar,0px)');
    }
  });
});
