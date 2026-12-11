// My HR: every person's own hours, leave, payslips, documents and expenses on
// one page. What the database lets each person read is tested in
// tests/sql/hrSelfService.test.ts; here, that the page shows only the
// person's own and that its buttons do what they say.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const SAM = 'sam';
const h = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  listMyShifts: vi.fn(),
  listMyTimeFixRequests: vi.fn(),
  askToFixTime: vi.fn(),
  cancelMyLeaveRequest: vi.fn(),
  listMyPayslips: vi.fn(),
  listMyDocuments: vi.fn(),
  openDoc: vi.fn(),
  payslipPdf: vi.fn(),
  leave: null as unknown,
  expenses: [] as unknown[],
}));

vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { userId: 'sam', displayName: 'Sam' } }) }));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({ organization: { organizationId: 'org-1', name: 'Northwind Studio', country: 'GB', settings: {} }, isOwner: false }),
}));
vi.mock('@/components/layout/AppHeader', () => ({ AppHeader: () => null }));
vi.mock('@/hooks/useLeave', () => ({ useLeave: () => h.leave }));
vi.mock('@/hooks/useExpenses', () => ({
  useExpenses: () => ({ expenses: h.expenses, loading: false, organizationId: 'org-1', canDecide: () => false }),
}));
vi.mock('@/hooks/useFormatMoney', () => ({ useFormatMoney: () => (n: number, c = 'GBP') => `${c} ${n.toFixed(2)}` }));
vi.mock('@/components/expenses/AddExpenseDialog', () => ({
  AddExpenseDialog: ({ open }: { open: boolean }) => (open ? <p>add-expense-dialog</p> : null),
}));
vi.mock('@/services/supabase/myHr', () => ({
  listMyShifts: h.listMyShifts,
  listMyTimeFixRequests: h.listMyTimeFixRequests,
  askToFixTime: h.askToFixTime,
  cancelMyLeaveRequest: h.cancelMyLeaveRequest,
  listMyPayslips: h.listMyPayslips,
  listMyDocuments: h.listMyDocuments,
}));
vi.mock('@/services/supabase/hrDocuments', async (real) => ({
  ...(await real<typeof import('@/services/supabase/hrDocuments')>()),
  getEmployeeDocumentUrl: h.openDoc,
}));
vi.mock('@/lib/payslipPdf', () => ({ payslipPdf: h.payslipPdf }));

import { MyHR } from '@/pages/MyHR';

const leaveRequest = (o: Record<string, unknown>) => ({
  organizationId: 'org-1', leaveType: 'annual', days: 1, halfDay: false, reason: null, decidedBy: null, decidedAt: null,
  decisionNote: null, createdBy: o.userId, createdAt: new Date('2026-11-01T09:00:00Z'), status: 'pending',
  startDate: '2026-12-14', endDate: '2026-12-14', ...o,
});

const makeLeave = (requests: unknown[]) => ({
  requests,
  allowances: [],
  holidays: [{ id: 'h1', date: '2026-12-25', name: 'Christmas Day' }],
  holidayDates: ['2026-12-25'],
  allowanceFor: (userId: string) => ({ userId, annualDays: 20, sickDays: 10 }),
  canDecide: () => false,
  me: SAM,
  loading: false,
  setupMissing: false,
  error: null,
  refresh: vi.fn().mockResolvedValue(undefined),
  create: vi.fn().mockResolvedValue({}),
  decide: vi.fn(),
  remove: vi.fn(),
  saveAllowance: vi.fn(),
  addHoliday: vi.fn(),
  removeHoliday: vi.fn(),
});

const showTab = async (name: string) => {
  const tab = await screen.findByRole('tab', { name });
  fireEvent.mouseDown(tab);
  fireEvent.click(tab);
};
const renderPage = (path = '/my-hr') => render(<MemoryRouter initialEntries={[path]}><MyHR /></MemoryRouter>);

beforeAll(() => {
  const g = globalThis as unknown as { ResizeObserver?: unknown };
  g.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const proto = Element.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.releasePointerCapture ??= () => {};
  proto.scrollIntoView ??= () => {};
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 9, 12, 0)); // Wednesday 9 December 2026
  for (const f of [h.toast.success, h.toast.error, h.listMyShifts, h.listMyTimeFixRequests, h.askToFixTime, h.cancelMyLeaveRequest, h.listMyPayslips, h.listMyDocuments, h.openDoc, h.payslipPdf]) f.mockReset();
  h.listMyShifts.mockResolvedValue([
    { entryId: 'e1', projectName: 'Website', notes: null, clockedInAt: new Date(2026, 11, 7, 9, 0), clockedOutAt: new Date(2026, 11, 7, 17, 0), durationSeconds: 8 * 3600, editedAt: null },
    { entryId: 'e2', projectName: null, notes: null, clockedInAt: new Date(2026, 11, 1, 9, 0), clockedOutAt: new Date(2026, 11, 1, 12, 30), durationSeconds: 3.5 * 3600, editedAt: null },
  ]);
  h.listMyTimeFixRequests.mockResolvedValue([]);
  h.askToFixTime.mockResolvedValue(undefined);
  h.cancelMyLeaveRequest.mockResolvedValue(true);
  h.listMyPayslips.mockResolvedValue({ slips: [], profile: null });
  h.listMyDocuments.mockResolvedValue([]);
  h.payslipPdf.mockResolvedValue(new Uint8Array([1, 2, 3]));
  h.leave = makeLeave([]);
  h.expenses = [];
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('My HR', () => {
  it('has the five tabs and opens on My hours', async () => {
    renderPage();
    expect(screen.getByRole('heading', { level: 1, name: 'My HR' })).toBeTruthy();
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs).toEqual(['My hours', 'My leave', 'My payslips', 'My documents', 'My expenses']);
    expect(await screen.findByText('7 Dec – 13 Dec 2026')).toBeTruthy();
  });

  it('shows the hours by week with totals, and sends "Ask to fix" for one shift', async () => {
    renderPage();
    expect(h.listMyShifts).toHaveBeenCalledWith('org-1', SAM, expect.any(Date));
    const week = (await screen.findByText('7 Dec – 13 Dec 2026')).closest('section') as HTMLElement;
    expect(within(week).getByText('8h in total')).toBeTruthy();
    expect(screen.getByText('3h 30m in total')).toBeTruthy();

    fireEvent.click(within(week).getByRole('button', { name: /Ask to fix/ }));
    fireEvent.change(screen.getByLabelText('What is wrong?'), { target: { value: 'I left at 18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(h.askToFixTime).toHaveBeenCalledWith('org-1', SAM, { entryId: 'e1', workDate: '2026-12-07', note: 'I left at 18:00' }));
    expect(h.toast.success).toHaveBeenCalled();
  });

  it('shows only the person\'s own leave with the balance, asks for leave and cancels a waiting request', async () => {
    h.leave = makeLeave([
      leaveRequest({ id: 'mine', userId: SAM, startDate: '2026-12-14', endDate: '2026-12-15', days: 2 }),
      leaveRequest({ id: 'taken', userId: SAM, status: 'approved', startDate: '2026-08-03', endDate: '2026-08-05', days: 3 }),
      leaveRequest({ id: 'dana', userId: 'dana', reason: 'Dana trip', startDate: '2026-12-21', endDate: '2026-12-22', days: 2 }),
    ]);
    renderPage('/my-hr?tab=leave');
    expect(await screen.findByText('Annual leave left')).toBeTruthy();
    // 20 days, 3 taken: 17 left (2 more are waiting for a decision).
    expect(screen.getByText('Annual leave left').parentElement!.querySelector('dd')!.textContent).toBe('17');
    expect(screen.getByText('2 days waiting')).toBeTruthy();
    expect(screen.queryByText('Dana trip')).toBeNull();
    expect(screen.getAllByRole('row')).toHaveLength(3); // header + Sam's two

    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(h.cancelMyLeaveRequest).toHaveBeenCalledWith('mine'));

    fireEvent.click(screen.getByRole('button', { name: /Ask for leave/ }));
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-12-28' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }));
    const leave = h.leave as ReturnType<typeof makeLeave>;
    await waitFor(() => expect(leave.create).toHaveBeenCalledWith(expect.objectContaining({ userId: SAM, startDate: '2026-12-28', endDate: '2026-12-28', status: 'pending', days: 1 })));
  });

  it('lists own payslips and downloads one as a PDF', async () => {
    const run = { runId: 'r1', organizationId: 'org-1', periodStart: new Date('2026-11-01'), periodEnd: new Date('2026-11-30'), payDate: new Date('2026-11-30'), status: 'paid', currency: 'GBP', totalGross: 0, totalReimbursement: 0, totalDeduction: 0, totalNet: 0, createdAt: new Date(), updatedAt: new Date() };
    const item = { itemId: 'i1', runId: 'r1', organizationId: 'org-1', userId: SAM, userName: 'Sam', payType: 'salary', hourlyRate: 0, salaryAmount: 3000, regularHours: 0, overtimeHours: 0, overtimeMultiplier: 1.5, grossPay: 3000, expenseReimbursementTotal: 0, bonus: 0, deduction: 0, taxWithholding: 600, netPay: 2400, currency: 'GBP', createdAt: new Date(), updatedAt: new Date() };
    h.listMyPayslips.mockResolvedValue({ slips: [{ run, item, lines: [] }], profile: { department: 'Field', bankLast4: '4321', taxIdLast4: null } });
    const create = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    renderPage('/my-hr?tab=payslips');
    expect(await screen.findByText('£2,400.00')).toBeTruthy();
    expect(screen.getByText('Paid')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Download/ }));
    await waitFor(() => expect(h.payslipPdf).toHaveBeenCalled());
    const [slips] = h.payslipPdf.mock.calls[0] as [Array<{ title: string; company: string; netPay: number }>];
    expect(slips).toHaveLength(1);
    expect(slips[0]).toMatchObject({ title: 'PAYSLIP', company: 'Northwind Studio', netPay: 2400 });
    // Nobody files these payslips with the tax office yet: the person reads that on the screen and on the PDF.
    const notice = screen.getByRole('note', { name: 'Filing status' });
    expect(notice.textContent).toContain('Estimate — not filed with the tax office.');
    expect(notice.textContent).toContain('has not been sent to the tax office');
    expect((slips[0] as { filing?: { label: string } }).filing?.label).toBe('Estimate — not filed with the tax office');
  });

  it('opens the tab named in the address under HR (/hr?me=payslips), and the old one too (?tab=payslips)', async () => {
    renderPage('/hr?me=payslips');
    expect(await screen.findByText('No payslips yet.')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'My payslips' }).getAttribute('aria-selected')).toBe('true');
    cleanup();
    renderPage('/hr?tab=payslips');
    expect(await screen.findByText('No payslips yet.')).toBeTruthy();
  });

  it('says so when there are no payslips yet', async () => {
    renderPage('/my-hr?tab=payslips');
    expect(await screen.findByText('No payslips yet.')).toBeTruthy();
  });

  it('lists own documents and opens one through a short link', async () => {
    h.listMyDocuments.mockResolvedValue([
      { id: 'd1', organizationId: 'org-1', userId: SAM, title: 'Contract', category: 'contract', fileName: 'c.pdf', filePath: 'org-1/sam/x-c.pdf', fileSize: 1000, fileType: 'application/pdf', expiresOn: null, uploadedBy: 'owner', createdAt: new Date('2026-10-01') },
    ]);
    h.openDoc.mockResolvedValue('https://files.example.test/signed');
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    renderPage('/my-hr?tab=documents');
    expect(h.listMyDocuments).toHaveBeenCalledWith('org-1', SAM);
    fireEvent.click(await screen.findByRole('button', { name: /Open Contract/ }));
    await waitFor(() => expect(tab.location.href).toBe('https://files.example.test/signed'));
    expect(h.openDoc).toHaveBeenCalledWith('org-1/sam/x-c.pdf');
  });

  it('shows only the person\'s own expenses and adds one', async () => {
    h.expenses = [
      { expenseId: 'x1', userId: SAM, title: 'Fuel', status: 'approved', amount: 40, currency: 'GBP', incurredOn: new Date(2026, 11, 3), invoiceUrl: null, invoicePath: null },
      { expenseId: 'x2', userId: 'dana', title: 'Dana paint', status: 'pending', amount: 30, currency: 'GBP', incurredOn: new Date(2026, 11, 4), invoiceUrl: null, invoicePath: null },
    ];
    renderPage('/my-hr?tab=expenses');
    expect(await screen.findByText('Fuel')).toBeTruthy();
    expect(screen.queryByText('Dana paint')).toBeNull();
    expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Add expense/ }));
    expect(screen.getByText('add-expense-dialog')).toBeTruthy();
  });
});
