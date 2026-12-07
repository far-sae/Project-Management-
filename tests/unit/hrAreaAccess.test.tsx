// HR for one team member: the owner gives it on the Team page at one of two
// levels. "HR without pay" is the HR work with nobody's pay in it; "everything"
// is all of HR except finalising and paying a pay run.
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HR_TABS, hrTabsFor } from '@/components/hr/types';
import { ACCESS_AREAS, ACCESS_PAGES, hrGiven, hrRights, pagesFor } from '@/lib/memberAccess';
import { resolvePagePermissions } from '@/lib/pagePermissions';

const org = vi.hoisted(() => ({ isOwner: false, loading: false, permissionsLoading: false, hrAccess: 'none' as string }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => org }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'u1' } }) }));
vi.mock('@/lib/app-owner', () => ({ isAppOwner: () => false }));

import { OwnerOnlyGate } from '@/components/auth/OwnerOnlyGate';

afterEach(() => { cleanup(); Object.assign(org, { isOwner: false, loading: false, permissionsLoading: false, hrAccess: 'none' }); });

describe('HR among the pages the owner gives', () => {
  it('is one of them, with two levels, and off until it is given', () => {
    expect(ACCESS_AREAS).toContain('hr');
    const page = ACCESS_PAGES.find((p) => p.area === 'hr');
    expect(page?.label).toBe('HR');
    expect(page?.manage).toEqual({ use: 'HR without pay', manage: 'Everything, with pay, payroll, expenses and income' });
    expect(page?.standard).toBeFalsy();
    expect(pagesFor(undefined).hr).toBe('off');
    expect(pagesFor({ hr: 'manage' }).hr).toBe('manage');
  });

  it('opens the HR pages for a member who was given it, and for nobody else who is a member', () => {
    const page = (access?: Record<string, 'off' | 'use' | 'manage'>) => resolvePagePermissions({ isOwner: false, builtinRole: 'member', customRole: null, access }).hr;
    expect(page()).toBe('none');
    expect(page({ crm: 'manage' })).toBe('none');
    expect(page({ hr: 'off' })).toBe('none');
    expect(page({ hr: 'use' })).toBe('edit');
    expect(page({ hr: 'manage' })).toBe('edit');
  });

  it('opens the HR pages for an admin only when the owner gave HR, and starts off on the Team page', () => {
    const page = (access?: Record<string, 'off' | 'use' | 'manage'>) => resolvePagePermissions({ isOwner: false, builtinRole: 'admin', customRole: null, access }).hr;
    expect(page()).toBe('none');
    expect(page({ hr: 'off' })).toBe('none');
    expect(page({ hr: 'use' })).toBe('edit');
    expect(page({ hr: 'manage' })).toBe('edit');
    // Every other page of an admin stays open until the owner closes it.
    expect(resolvePagePermissions({ isOwner: false, builtinRole: 'admin', customRole: null }).reports).toBe('edit');
    expect(pagesFor(undefined, { admin: true }).hr).toBe('off');
    expect(pagesFor({ hr: 'use' }, { admin: true }).hr).toBe('use');
    expect(pagesFor({ hr: 'manage' }, { admin: true }).hr).toBe('manage');
    expect(pagesFor(undefined, { admin: true }).reports).toBe('manage');
  });
});

describe('what a level lets somebody do', () => {
  it('is nothing without a level', () => {
    expect(hrGiven(undefined)).toEqual({ use: false, manage: false });
    expect(hrGiven('none')).toEqual({ use: false, manage: false });
    expect(hrGiven('use')).toEqual({ use: true, manage: false });
    expect(hrGiven('manage')).toEqual({ use: true, manage: true });
  });

  it('gives the owner everything', () => {
    expect(hrRights({ isOwner: true, isAdmin: true, hrAccess: 'manage' })).toEqual({
      seePeople: true, editPeople: true, assignWorkspaces: true, seeAllTime: true, editTime: true,
      payroll: true, payrollDraftsOnly: false, manageExpenses: true, seeIncome: true,
    });
  });

  // HR is the owner's (254): an admin is like a member there, unless the owner gave them HR.
  it('gives an admin without HR nothing of anybody else’s', () => {
    expect(Object.values(hrRights({ isAdmin: true, hrAccess: 'none' })).some(Boolean)).toBe(false);
  });

  it('gives an admin with HR what the level gives, like a member', () => {
    expect(hrRights({ isAdmin: true, hrAccess: 'use' })).toEqual(hrRights({ hrAccess: 'use' }));
    expect(hrRights({ isAdmin: true, hrAccess: 'manage' })).toEqual(hrRights({ hrAccess: 'manage' }));
  });

  it('gives "HR without pay" the people, their time and workspaces, and nothing about pay', () => {
    expect(hrRights({ hrAccess: 'use' })).toEqual({
      seePeople: true, editPeople: false, assignWorkspaces: true, seeAllTime: true, editTime: false,
      payroll: false, payrollDraftsOnly: false, manageExpenses: false, seeIncome: false,
    });
  });

  it('gives "everything" all of it, with payroll on draft runs only', () => {
    expect(hrRights({ hrAccess: 'manage' })).toEqual({
      seePeople: true, editPeople: true, assignWorkspaces: true, seeAllTime: true, editTime: true,
      payroll: true, payrollDraftsOnly: true, manageExpenses: true, seeIncome: true,
    });
  });

  it('gives a plain member nothing', () => {
    expect(Object.values(hrRights({ hrAccess: 'none' })).some(Boolean)).toBe(false);
    expect(Object.values(hrRights({})).some(Boolean)).toBe(false);
  });
});

describe('the tabs of the HR page', () => {
  const names = (who: { isOwner?: boolean; hrAccess?: string }) => hrTabsFor(who).map((t) => t.label);

  it('are all there for the owner and for a member with everything', () => {
    expect(names({ isOwner: true })).toEqual(HR_TABS.map((t) => t.label));
    expect(names({ hrAccess: 'manage' })).toEqual(HR_TABS.map((t) => t.label));
  });

  it('leave out pay for "HR without pay"', () => {
    expect(names({ hrAccess: 'use' })).toEqual(['Overview', 'People', 'Attendance', 'Leave', 'Time tracking', 'Documents']);
  });
});

describe('the door of the HR page', () => {
  const at = (orHr: boolean) => render(
    <MemoryRouter initialEntries={['/hr']}>
      <Routes>
        <Route path="/hr" element={<OwnerOnlyGate orHr={orHr}><p>HR page</p></OwnerOnlyGate>} />
        <Route path="/tasks" element={<p>My tasks</p>} />
      </Routes>
    </MemoryRouter>,
  );

  it('opens for a member who was given HR, at either level', () => {
    for (const level of ['use', 'manage']) {
      org.hrAccess = level;
      at(true);
      expect(screen.getByText('HR page')).toBeTruthy();
      cleanup();
    }
  });

  it('stays shut for a member without it, and for an admin', () => {
    at(true);
    expect(screen.queryByText('HR page')).toBeNull();
    expect(screen.getByText('My tasks')).toBeTruthy();
  });

  it('sends nobody away while what they were given is still being read', () => {
    org.permissionsLoading = true;
    at(true);
    expect(screen.queryByText('My tasks')).toBeNull();
    expect(screen.getByLabelText('Loading')).toBeTruthy();
  });

  it('is the owner’s only where a page does not say HR people may come in', () => {
    org.hrAccess = 'manage';
    at(false);
    expect(screen.queryByText('HR page')).toBeNull();
    expect(screen.getByText('My tasks')).toBeTruthy();
  });
});
