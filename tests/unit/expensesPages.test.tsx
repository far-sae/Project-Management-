// Expenses: a long list shows ten at a time, newest first (by the day the money
// was spent), with a day to choose. The totals still add up every expense the
// filters let through, not only the page on screen.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const h = vi.hoisted(() => {
  const noop = () => {};
  const expense = (n: number, userId: string, userName: string) => ({
    expenseId: `x${n}`,
    organizationId: 'org1',
    userId,
    userName,
    title: `Expense ${String(n).padStart(2, '0')}`,
    amount: 10,
    currency: 'GBP',
    status: 'approved',
    // Spent on n November 2026 (the person's own day), entered in another order.
    incurredOn: new Date(2026, 10, n, 12, 0),
    createdAt: new Date(2026, 11, 1, 31 - n),
    updatedAt: new Date(2026, 11, 1),
  });
  return {
    auth: { user: { userId: 'sam', displayName: 'Sam' } },
    expenses: {
      organizationId: 'org1',
      // Twelve of Sam's, then one of Dana's on 3 November.
      expenses: [
        ...Array.from({ length: 12 }, (_, i) => expense(i + 1, 'sam', 'Sam')),
        { ...expense(13, 'dana', 'Dana'), incurredOn: new Date(2026, 10, 3, 12, 0) },
      ],
      loading: false,
      create: noop,
      update: noop,
      remove: noop,
      canManage: true,
      canDecide: () => true,
    },
    scope: {
      inScope: () => true, scopedUserIds: null, unassigned: [], assign: noop, assignAllUnassignedToSelected: noop,
      available: false, loading: false, waiting: false, workspaceOf: () => null, canAssign: true, label: null,
      figureNote: null, error: null,
    },
  };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useHrWorkspacePeople', () => ({ useHrWorkspacePeople: () => h.scope }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/hooks/useExpenses', () => ({ useExpenses: () => h.expenses }));
vi.mock('@/hooks/useProjects', () => {
  const projects = { projects: [] };
  return { useProjects: () => projects };
});
vi.mock('@/hooks/useAllTasks', () => {
  const tasks = { tasks: [] };
  return { useAllTasks: () => tasks };
});
vi.mock('@/hooks/useOrgCurrency', () => ({ useOrgCurrency: () => 'GBP' }));
vi.mock('@/hooks/useFormatMoney', () => {
  const money = (amount: number) => `£${amount}`;
  return { useFormatMoney: () => money };
});

import { Expenses } from '@/pages/Expenses';

const figure = (label: string) =>
  screen.getAllByText(label).find((el) => el.tagName === 'DT')?.nextElementSibling?.textContent;
const titles = () => screen.queryAllByRole('heading', { level: 3 }).map((el) => el.textContent);
const show = (embedded = false) =>
  render(
    <MemoryRouter>
      <Expenses embedded={embedded} />
    </MemoryRouter>,
  );

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(cleanup);

describe('Expenses a page at a time', () => {
  it('shows ten, newest first, and Next shows the rest; the total counts all twelve', () => {
    show();
    expect(titles()).toHaveLength(10);
    expect(titles()[0]).toBe('Expense 12');
    expect(titles()[9]).toBe('Expense 03');
    expect(figure('GBP total')).toBe('£120');
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(titles()).toEqual(['Expense 02', 'Expense 01']);
    expect(figure('GBP total')).toBe('£120');
  });

  it('"Show a day" shows only what was spent that day, and the total stays for all', () => {
    show(true);
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-11-05' } });
    expect(titles()).toEqual(['Expense 05']);
    expect(screen.queryByRole('navigation', { name: 'Pages of expenses' })).toBeNull();
    expect(figure('GBP total')).toBe('£120');
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-11-20' } });
    expect(screen.getByText('No expense on 20 Nov 2026.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show all days' }));
    expect(titles()).toHaveLength(10);
  });

  it('"All expenses" has its own pages, starting again at the first', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'All expenses' }));
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    expect(figure('GBP total')).toBe('£130');
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-11-03' } });
    expect(titles().sort()).toEqual(['Expense 03', 'Expense 13']);
    const dana = screen.getByText('Expense 13').closest('.overflow-hidden') as HTMLElement;
    expect(within(dana).getByText('Dana')).toBeTruthy();
  });
});
