// One "HR" in the menu. The owner and the people the owner gave HR (Team ->
// Pages) open all of HR, with a "Me" tab for their own. Everybody else (a
// member, and an admin the owner did not give HR) opens only their own: their
// hours, leave, payslips, documents and expenses. Old /my-hr links still work.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const org = vi.hoisted(() => ({
  isOwner: false, isAdmin: false, loading: false, permissionsLoading: false,
  hrAccess: 'none' as string, canAccessPage: (_page: string) => true,
}));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => org }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'sam' } }) }));
vi.mock('@/lib/app-owner', () => ({ isAppOwner: () => false }));
vi.mock('@/pages/HR', () => ({ HR: () => <p>all of HR</p> }));
vi.mock('@/pages/MyHR', () => ({ MyHR: () => <p>only my own</p> }));

import { HrEntry, MyHrRedirect } from '@/pages/HrEntry';

const Where: React.FC = () => {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
};

const at = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <Routes>
      <Route path="/hr" element={<><HrEntry /><Where /></>} />
      <Route path="/my-hr" element={<MyHrRedirect />} />
    </Routes>
  </MemoryRouter>,
);

afterEach(() => {
  cleanup();
  Object.assign(org, { isOwner: false, isAdmin: false, loading: false, permissionsLoading: false, hrAccess: 'none', canAccessPage: () => true });
});

describe('the HR item', () => {
  it('opens all of HR for the owner', () => {
    org.isOwner = true;
    at('/hr');
    expect(screen.getByText('all of HR')).toBeTruthy();
  });

  it('opens all of HR for a member or an admin the owner gave HR, at either level', () => {
    for (const [isAdmin, level] of [[false, 'use'], [false, 'manage'], [true, 'use'], [true, 'manage']] as const) {
      Object.assign(org, { isAdmin, hrAccess: level });
      at('/hr');
      expect(screen.getByText('all of HR')).toBeTruthy();
      cleanup();
    }
  });

  it('opens only their own for a member, and for an admin without HR', () => {
    at('/hr');
    expect(screen.getByText('only my own')).toBeTruthy();
    expect(screen.queryByText('all of HR')).toBeNull();
    cleanup();
    org.isAdmin = true;
    at('/hr');
    expect(screen.getByText('only my own')).toBeTruthy();
  });

  it('opens only their own when the owner closed HR for the person', () => {
    Object.assign(org, { hrAccess: 'use', canAccessPage: (page: string) => page !== 'hr' });
    at('/hr');
    expect(screen.getByText('only my own')).toBeTruthy();
  });

  it('shows neither while what the person was given is still being read', () => {
    org.permissionsLoading = true;
    at('/hr');
    expect(screen.queryByText('only my own')).toBeNull();
    expect(screen.queryByText('all of HR')).toBeNull();
    expect(screen.getByLabelText('Loading')).toBeTruthy();
  });
});

describe('old My HR links', () => {
  it('go to the Me part of HR, on the same tab', () => {
    at('/my-hr?tab=leave');
    expect(screen.getByTestId('where').textContent).toBe('/hr?tab=me&me=leave');
    cleanup();
    at('/my-hr');
    expect(screen.getByTestId('where').textContent).toBe('/hr?tab=me');
  });
});
