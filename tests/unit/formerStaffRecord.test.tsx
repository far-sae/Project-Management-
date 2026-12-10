// HR → People → Former staff: a name to search for, and one former member's
// record (payslips, hours, documents) a page at a time, with a day to choose.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const h = vi.hoisted(() => ({ listPayslipsOf: vi.fn(), listMyShifts: vi.fn(), listMyDocuments: vi.fn() }));
vi.mock('@/services/supabase/hrLeavers', () => ({ listPayslipsOf: h.listPayslipsOf }));
vi.mock('@/services/supabase/myHr', () => ({ listMyShifts: h.listMyShifts, listMyDocuments: h.listMyDocuments }));
vi.mock('@/services/supabase/hrDocuments', () => ({ getEmployeeDocumentUrl: vi.fn() }));
vi.mock('@/hooks/useFormatMoney', () => ({ useFormatMoney: () => (n: number, c = 'GBP') => `${c} ${n.toFixed(2)}` }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { FormerStaffList, FormerStaffRecord } from '@/components/hr/leavers/FormerStaff';
import type { HrLeaver } from '@/services/supabase/hrLeavers';

const leaver = (over: Partial<HrLeaver> = {}): HrLeaver => ({
  id: 'l1', organizationId: 'org1', userId: 'priya', displayName: 'Priya Nair', email: 'priya@example.com',
  jobTitle: 'Designer', leftOn: '2026-11-30', note: null, ...over,
} as HrLeaver);

const shift = (i: number) => ({
  entryId: `e${i}`, clockedInAt: new Date(Date.UTC(2026, 9, 1 + i, 9, 0)), clockedOutAt: new Date(Date.UTC(2026, 9, 1 + i, 17, 0)),
});
const payslip = (i: number) => ({
  itemId: `p${i}`, periodStart: `2025-${String((i % 12) + 1).padStart(2, '0')}-01`, periodEnd: `2025-${String((i % 12) + 1).padStart(2, '0')}-28`,
  status: 'paid', netPay: 1000 + i, currency: 'GBP',
});
const doc = (i: number) => ({ id: `d${i}`, title: `Paper ${i}`, fileName: `paper-${i}.pdf`, filePath: `x/${i}`, createdAt: new Date(Date.UTC(2026, 8, 1 + i, 10, 0)) });

const record = (withPay = true) =>
  render(<FormerStaffRecord leaver={leaver()} organizationId="org1" withPay={withPay} onOpenChange={() => {}} />);
const rowsOf = () => within(screen.getByRole('dialog')).getAllByRole('row').slice(1);

beforeAll(() => {
  const g = globalThis as unknown as { ResizeObserver?: unknown };
  g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  h.listPayslipsOf.mockReset().mockResolvedValue([]);
  h.listMyShifts.mockReset().mockResolvedValue([]);
  h.listMyDocuments.mockReset().mockResolvedValue([]);
});
afterEach(cleanup);

describe('one former member’s record', () => {
  it('hours: twenty to a page, newest first, a day to choose, the total of every shift', async () => {
    h.listMyShifts.mockResolvedValue(Array.from({ length: 23 }, (_, i) => shift(i)));
    record(false);
    await within(screen.getByRole('dialog')).findByText('184h in total');
    expect(rowsOf()).toHaveLength(20);
    expect(rowsOf()[0].textContent).toContain('Fri 23 Oct 2026');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Next/ }));
    expect(rowsOf()).toHaveLength(3);
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Show a day'), { target: { value: '2026-10-05' } });
    expect(rowsOf()).toHaveLength(1);
  });

  it('payslips: a page at a time, newest period first', async () => {
    h.listPayslipsOf.mockResolvedValue(Array.from({ length: 12 }, (_, i) => payslip(i)).concat(Array.from({ length: 12 }, (_, i) => ({ ...payslip(i), itemId: `q${i}`, periodStart: payslip(i).periodStart.replace('2025', '2024'), periodEnd: payslip(i).periodEnd.replace('2025', '2024') }))));
    record(true);
    await within(screen.getByRole('dialog')).findAllByText(/GBP/);
    expect(rowsOf()).toHaveLength(20);
    expect(rowsOf()[0].textContent).toContain('2025');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Next/ }));
    expect(rowsOf()).toHaveLength(4);
  });

  it('documents: a page at a time, newest first, a day to choose', async () => {
    h.listMyDocuments.mockResolvedValue(Array.from({ length: 22 }, (_, i) => doc(i)));
    record(false);
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Documents' }), { button: 0 });
    await within(screen.getByRole('dialog')).findByText('Paper 21');
    expect(rowsOf()).toHaveLength(20);
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Show a day'), { target: { value: '2026-09-03' } });
    expect(rowsOf()).toHaveLength(1);
    expect(rowsOf()[0].textContent).toContain('Paper 2');
  });
});

describe('the list of former staff', () => {
  it('finds people by name or email, then pages what it found', () => {
    const leavers = [
      leaver({ id: 'a', userId: 'priya', displayName: 'Priya Nair', email: 'priya@example.com' }),
      leaver({ id: 'b', userId: 'sam', displayName: 'Sam', email: 'sam@example.com', leftOn: '2026-10-01' }),
      leaver({ id: 'c', userId: 'tom', displayName: 'Tom Okafor', email: 'tom@northwind.example', leftOn: '2026-09-01' }),
    ];
    render(<FormerStaffList leavers={leavers} loading={false} onOpen={() => {}} />);
    const table = () => screen.getByRole('table', { name: 'Former staff' });
    expect(within(table()).getAllByRole('row')).toHaveLength(4);
    fireEvent.change(screen.getByLabelText('Search by name'), { target: { value: 'oka' } });
    expect(within(table()).getAllByRole('row').slice(1).map((r) => r.textContent)).toEqual([expect.stringContaining('Tom Okafor')]);
    fireEvent.change(screen.getByLabelText('Search by name'), { target: { value: 'northwind' } });
    expect(within(table()).getAllByRole('row')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Search by name'), { target: { value: 'nobody' } });
    expect(screen.getByText('Nobody with that name.')).toBeTruthy();
  });
});
