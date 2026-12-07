// Each person's pay is in their own currency, picked right beside the pay rate.
// A new person starts in the company currency.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => ({
  setupMissing: false,
  upsert: vi.fn(async () => undefined),
  profiles: new Map<string, Record<string, unknown>>(),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'ana', displayName: 'Ana' } }),
}));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    organization: {
      organizationId: 'o1',
      members: [
        { userId: 'ana', displayName: 'Ana', email: 'a@x.io', status: 'active', role: 'owner' },
        { userId: 'bob', displayName: 'Bob', email: 'b@x.io', status: 'active', role: 'member' },
      ],
    },
  }),
}));
// HR follows the workspace picked in the sidebar (see hrPageWorkspace.test.tsx).
// Here "All workspaces" is selected and the assignments table is not set up
// yet, so the page shows the whole company as it always did.
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const scope = {
    selectedId: '__ALL_WORKSPACES__', selected: null, isAll: true, isUnassigned: false, workspaces: [],
  };
  return { useSelectedWorkspace: () => scope };
});
vi.mock('@/services/supabase/hrWorkspaces', () => ({
  subscribeToPersonWorkspaces: (
    _org: string,
    cb: (r: { available: boolean; assignments: unknown[] }) => void,
  ) => {
    cb({ available: false, assignments: [] });
    return () => {};
  },
  setPersonWorkspace: vi.fn(),
  assignPeopleToWorkspace: vi.fn(),
}));
vi.mock('@/hooks/useEmployees', () => ({
  useEmployees: () => ({
    profilesByUserId: h.profiles,
    loading: false,
    upsert: h.upsert,
    remove: vi.fn(),
    canManage: true,
    canView: true,
  }),
}));
vi.mock('@/hooks/useLeave', () => ({
  useLeave: () => ({
    requests: [],
    allowances: [],
    holidays: [],
    holidayDates: [],
    allowanceFor: (userId: string) => ({ userId, annualDays: 20, sickDays: 10 }),
    loading: false,
    setupMissing: h.setupMissing,
    error: null,
    refresh: vi.fn(),
    create: vi.fn(),
    decide: vi.fn(),
    remove: vi.fn(),
    saveAllowance: vi.fn(),
    addHoliday: vi.fn(),
    removeHoliday: vi.fn(),
  }),
}));
vi.mock('@/hooks/useEmployeeDocuments', () => ({
  useEmployeeDocuments: () => ({
    documents: [],
    loading: false,
    setupMissing: h.setupMissing,
    error: null,
    refresh: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    open: vi.fn(),
  }),
}));
vi.mock('@/hooks/useOrgCurrency', () => ({ useOrgCurrency: () => 'GBP' }));
// The real picker is a pop-up list; a plain list is enough to choose from here.
vi.mock('@/components/ui/currency-select', () => ({
  CurrencySelect: (p: { id?: string; value: string; onValueChange: (v: string) => void }) => (
    <select id={p.id} value={p.value} onChange={(e) => p.onValueChange(e.target.value)}>
      {['USD', 'EUR', 'GBP'].map((c) => <option key={c} value={c}>{c}</option>)}
    </select>
  ),
}));
vi.mock('@/components/myHr/MyHrPanel', () => ({ MyHrPanel: () => <p>my-own-hr</p> }));
vi.mock('@/services/supabase/hrLeavers', () => ({ listHrLeavers: vi.fn().mockResolvedValue([]), markAsLeft: vi.fn() }));
vi.mock('@/pages/TimeTracking', () => ({ TimeTracking: () => <p>time-tracking-screen</p> }));
vi.mock('@/pages/Payroll', () => ({ Payroll: () => <p>payroll-screen</p> }));
vi.mock('@/pages/Expenses', () => ({ Expenses: () => <p>expenses-screen</p> }));
vi.mock('@/pages/Income', () => ({ Income: () => <p>income-screen</p> }));
vi.mock('@/services/supabase/timeEntries', async (orig) => {
  const actual = await orig<typeof import('@/services/supabase/timeEntries')>();
  return {
    ...actual,
    subscribeToTimeEntries: (_org: string, cb: (e: unknown[]) => void) => {
      cb([]);
      return () => {};
    },
  };
});

import { HR } from '@/pages/HR';

const bob = {
  userId: 'bob', organizationId: 'o1', displayName: 'Bob', email: 'b@x.io', jobTitle: 'Designer', department: null,
  employmentType: 'employee', status: 'active', hireDate: null, terminationDate: null, payType: 'salary',
  payRate: 3000, currency: 'EUR', payPeriod: 'monthly', overtimeMultiplier: 1.5, defaultWeeklyHours: 40,
  bankLast4: null, taxIdLast4: null, notes: null, createdAt: new Date(), updatedAt: new Date(),
};

const showPeople = () =>
  render(
    <MemoryRouter initialEntries={['/hr?tab=people']}>
      <HR />
    </MemoryRouter>,
  );

beforeEach(() => {
  h.setupMissing = false;
  h.upsert.mockClear();
  h.profiles = new Map([['bob', bob]]);
});
afterEach(cleanup);

describe('pay in each person\'s own currency', () => {
  it('shows a person\'s pay in their own currency, not the company one', () => {
    showPeople();
    expect(screen.getByText(/€3,000\.00/)).toBeTruthy();
  });

  it('puts the currency right beside the pay rate, starting in the company currency for someone new', async () => {
    showPeople();
    fireEvent.click(screen.getByRole('button', { name: "Edit Ana's profile" }));
    const dialog = await screen.findByRole('dialog');
    const picker = within(dialog).getByLabelText('Currency') as HTMLSelectElement;
    expect(picker.value).toBe('GBP');
    // Same row as the rate.
    expect(picker.closest('.grid')).toBe(within(dialog).getByLabelText('Rate per hour').closest('.grid'));
    fireEvent.change(within(dialog).getByLabelText('Rate per hour'), { target: { value: '25' } });
    fireEvent.change(picker, { target: { value: 'USD' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /save/i }));
    await waitFor(() => expect(h.upsert).toHaveBeenCalledTimes(1));
    expect(h.upsert.mock.calls[0]![0]).toMatchObject({ userId: 'ana', payRate: 25, currency: 'USD' });
  });

  it('keeps the currency a person already has', async () => {
    showPeople();
    fireEvent.click(screen.getByRole('button', { name: "Edit Bob's profile" }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText('Currency') as HTMLSelectElement).value).toBe('EUR');
  });
});
