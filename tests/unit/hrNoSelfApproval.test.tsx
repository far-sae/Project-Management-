// Nobody approves their own leave or expenses: the Approve button is not shown
// on a person's own request (the database refuses it too, see
// tests/sql/hrSelfService.test.ts). The owner's own is allowed and marked
// "Self-recorded by owner".
import React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({
  taskExpenses: [] as unknown[],
  canDecide: (id: string) => id !== 'tom',
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({ organization: { organizationId: 'o', settings: { currency: 'GBP' } } }),
}));
vi.mock('@/lib/fxRates', () => ({
  useFxRates: () => ({ rates: { GBP: 1 } }),
  convertAmount: (amount: number) => amount,
}));
vi.mock('@/hooks/useExpenses', () => ({
  useTaskExpenses: () => ({ loading: false, reload: vi.fn(), canManage: true, canDecide: h.canDecide, expenses: h.taskExpenses }),
  useExpenses: () => ({ update: vi.fn() }),
}));
vi.mock('@/components/expenses/AddExpenseDialog', () => ({ AddExpenseDialog: () => null }));

import { HrLeaveTab } from '@/components/hr/HrLeaveTab';
import { TaskExpensesPanel } from '@/components/expenses/TaskExpensesPanel';
import type { HrPerson } from '@/components/hr/types';
import type { UseLeave } from '@/hooks/useLeave';
import type { LeaveRequest } from '@/services/supabase/leave';

const people: HrPerson[] = [
  { userId: 'tom', displayName: 'Tom Okafor', email: 't@x.io', role: 'admin', profile: null },
  { userId: 'dana', displayName: 'Dana', email: 'd@x.io', role: 'member', profile: null },
];

const request = (o: Partial<LeaveRequest> & Pick<LeaveRequest, 'id' | 'userId'>): LeaveRequest => ({
  organizationId: 'o',
  leaveType: 'annual',
  startDate: '2026-12-14',
  endDate: '2026-12-14',
  days: 1,
  halfDay: false,
  reason: null,
  status: 'pending',
  decidedBy: null,
  decidedAt: null,
  decisionNote: null,
  createdBy: o.userId,
  createdAt: new Date('2026-12-01T09:00:00Z'),
  ...o,
});

const leaveOf = (requests: LeaveRequest[], canDecide = h.canDecide): UseLeave => ({
  requests,
  allowances: [],
  holidays: [],
  holidayDates: [],
  allowanceFor: (userId: string) => ({ userId, annualDays: 20, sickDays: 10 }),
  canDecide,
  me: 'tom',
  loading: false,
  setupMissing: false,
  error: null,
  refresh: vi.fn(),
  create: vi.fn().mockResolvedValue({}),
  decide: vi.fn(),
  remove: vi.fn(),
  saveAllowance: vi.fn(),
  addHoliday: vi.fn(),
  removeHoliday: vi.fn(),
}) as UseLeave;

const rowWith = (text: string) => screen.getAllByRole('row').find((r) => within(r).queryByText(text))!;

beforeAll(() => {
  const g = globalThis as unknown as { ResizeObserver?: unknown };
  g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});
afterEach(cleanup);

describe('leave', () => {
  it('shows no Approve or Reject on the person\'s own request, and keeps them on others\'', () => {
    render(<HrLeaveTab people={people} leave={leaveOf([request({ id: 'own', userId: 'tom' }), request({ id: 'other', userId: 'dana' })])} />);
    const own = rowWith('Tom Okafor');
    expect(within(own).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(own).queryByRole('button', { name: 'Reject' })).toBeNull();
    expect(within(own).getByText('Someone else must approve this.')).toBeTruthy();
    const other = rowWith('Dana');
    expect(within(other).getByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('marks the owner\'s own approved leave', () => {
    render(<HrLeaveTab people={people} leave={leaveOf([request({ id: 'own', userId: 'tom', status: 'approved', selfRecorded: true })], () => true)} />);
    expect(within(rowWith('Tom Okafor')).getByText('Self-recorded by owner')).toBeTruthy();
  });

  it('does not offer "Approve now" when adding leave for oneself', () => {
    render(<HrLeaveTab people={[people[0]]} leave={leaveOf([])} />);
    fireEvent.click(screen.getByRole('button', { name: /Add leave/ }));
    const toggle = screen.getByRole('switch', { name: 'Approve now' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Someone else must approve your own leave.')).toBeTruthy();
  });
});

describe('expenses on a task', () => {
  it('shows no Approve on the person\'s own expense, marks the owner\'s own', () => {
    h.taskExpenses = [
      { expenseId: 'e1', userId: 'tom', title: 'Fuel', status: 'pending', amount: 40, currency: 'GBP', incurredOn: new Date(2026, 11, 3), userName: 'Tom Okafor' },
      { expenseId: 'e2', userId: 'dana', title: 'Paint', status: 'pending', amount: 30, currency: 'GBP', incurredOn: new Date(2026, 11, 4), userName: 'Dana' },
      { expenseId: 'e3', userId: 'owner', title: 'Train', status: 'approved', selfRecorded: true, amount: 20, currency: 'GBP', incurredOn: new Date(2026, 11, 5), userName: 'Sam' },
    ];
    render(<TaskExpensesPanel taskId="t1" taskTitle="Paint the hall" />);
    const item = (title: string) => screen.getByText(title).closest('li') as HTMLElement;
    expect(within(item('Fuel')).queryByRole('button', { name: /Approve/ })).toBeNull();
    expect(within(item('Paint')).getByRole('button', { name: /Approve/ })).toBeTruthy();
    expect(within(item('Train')).getByText('Self-recorded by owner')).toBeTruthy();
  });
});
