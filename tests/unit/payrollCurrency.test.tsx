// Payroll where people are paid in different currencies: each person's pay is
// in their own currency and the run's totals keep each currency apart.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const run = (runId: string, status: string, end: string, net: number) => ({
  runId,
  organizationId: 'org1',
  periodStart: new Date(`${end}T00:00:00`),
  periodEnd: new Date(`${end}T00:00:00`),
  status,
  currency: 'USD',
  totalGross: net + 50,
  totalReimbursement: 10,
  totalDeduction: 60,
  totalNet: net,
  createdByName: 'Mia',
  createdAt: new Date(`${end}T00:00:00`),
  updatedAt: new Date(`${end}T00:00:00`),
});

const alice = () => ({
  itemId: 'i1', runId: 'r1', userId: 'u1', userName: 'Alice', jobTitle: 'Designer', payType: 'hourly',
  regularHours: 40, overtimeHours: 2, hourlyRate: 20, overtimeMultiplier: 1.5, salaryAmount: 0, bonus: 0,
  deduction: 5, taxWithholding: 5, expenseReimbursementTotal: 10, grossPay: 860,
  netPay: 860, currency: 'USD', notes: null,
});

const h = vi.hoisted(() => ({
  canView: true,
  runs: [] as Array<Record<string, unknown>>,
  detail: null as Record<string, unknown> | null,
  items: [] as Array<Record<string, unknown>>,
  previousItems: null as Array<Record<string, unknown>> | null,
  lines: new Map<string, Array<{ kind: string; label: string; amount: number }>>(),
  updateRun: vi.fn(),
  payslipPdf: vi.fn(),
  downloadCSV: vi.fn(),
  loadYearToDate: vi.fn(),
  profiles: [] as Array<Record<string, unknown>>,
  getPayrollRun: vi.fn(),
}));
// The clock in the top bar has its own tests (hrClockMenu.test.tsx).
vi.mock('@/components/time/HeaderClock', () => ({ HeaderClock: () => null }));
vi.mock('@/hooks/usePayRunExtras', () => ({
  usePayRunExtras: () => ({ previousRun: null, previousItems: h.previousItems, linesByItem: h.lines, loadYearToDate: h.loadYearToDate }),
}));
vi.mock('@/lib/payslipPdf', () => ({ payslipPdf: h.payslipPdf }));
vi.mock('@/lib/csv', async (orig) => ({ ...(await orig<typeof import('@/lib/csv')>()), downloadCSV: h.downloadCSV }));
vi.mock('@/context/OrganizationContext', () => {
  const org = { organization: { name: 'Fieldway Logistics Ltd', country: 'GB', settings: {} } };
  return { useOrganization: () => org };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/usePayroll', () => ({
  usePayrollRuns: () => ({
    organizationId: 'org1',
    runs: h.runs,
    loading: false,
    canView: h.canView,
    canCreate: true,
    create: vi.fn(),
    updateRun: h.updateRun,
    remove: vi.fn(),
  }),
  usePayrollRunDetail: () => ({
    run: h.detail,
    items: h.items,
    loading: false,
    reload: vi.fn(),
    updateItem: vi.fn(),
    canEdit: true,
    canFinalize: true,
    canMarkPaid: false,
    canUnmarkPaid: false,
    isOwner: true,
  }),
}));
vi.mock('@/hooks/useEmployees', () => ({ useEmployees: () => ({ profiles: h.profiles }) }));
vi.mock('@/services/supabase/payroll', async (orig) => {
  const actual = await orig<typeof import('@/services/supabase/payroll')>();
  return { ...actual, getPayrollRun: h.getPayrollRun };
});
// Payroll follows the workspace picked in the sidebar (see
// hrPagesWorkspace.test.tsx). Here "All workspaces" is selected, so every
// payslip and the run's own totals show. Both objects are made once: a mock
// that returns a new object on every call makes effects re-run forever.
vi.mock('@/hooks/useSelectedWorkspace', () => {
  const scope = {
    selectedId: '__ALL_WORKSPACES__', selected: null, isAll: true, isUnassigned: false, workspaces: [],
  };
  return { useSelectedWorkspace: () => scope };
});
vi.mock('@/hooks/useHrWorkspacePeople', () => {
  const everyone = {
    inScope: () => true,
    scopedUserIds: null,
    unassigned: [],
    assign: async () => {},
    assignAllUnassignedToSelected: async () => 0,
    available: false,
    loading: false,
    waiting: false,
    workspaceOf: () => null,
    canAssign: true,
    label: null,
    figureNote: null,
    error: null,
  };
  return { useHrWorkspacePeople: () => everyone };
});
vi.mock('@/hooks/useFormatMoney', () => ({
  useFormatMoney: () => (amount: number, currency?: string) => `${currency ?? '?'} ${amount}`,
}));
// The payroll figures have their own tests; here only what the page hands them.
vi.mock('@/components/payroll/PayrollFigures', () => ({
  PayrollFigures: (props: { run: { runId: string }; items: unknown[]; canEdit: boolean }) => (
    <div data-testid="payroll-figures">{props.run.runId} {props.items.length} {String(props.canEdit)}</div>
  ),
}));

import { Payroll } from '@/pages/Payroll';

const dana = () => ({
  ...alice(), itemId: 'i2', userId: 'u2', userName: 'Dana', currency: 'EUR',
  grossPay: 3000, expenseReimbursementTotal: 0, deduction: 100, taxWithholding: 400, netPay: 2500,
});

beforeEach(() => {
  h.runs = [run('r1', 'draft', '2026-11-14', 3360)];
  h.detail = { ...run('r1', 'draft', '2026-11-14', 3360), payDate: new Date('2099-11-20T00:00:00Z') };
  h.items = [alice(), dana()];
  h.previousItems = null;
  h.lines = new Map();
  h.profiles = [];
  h.getPayrollRun.mockReset().mockResolvedValue({ run: h.detail, items: h.items });
  window.history.replaceState(null, '', '/payroll');
});
afterEach(cleanup);

const figure = (label: string) =>
  screen.getAllByText(label).find((el) => el.tagName === 'DT')?.nextElementSibling?.textContent;
const openRun = () => fireEvent.click(within(screen.getAllByRole('listitem')[0]!).getByRole('button'));

describe('a pay run in more than one currency', () => {
  it('keeps each currency apart in the totals, the run currency first', () => {
    render(<Payroll />);
    openRun();
    expect(figure('Net pay')).toBe('USD 860 + EUR 2500');
    expect(figure('Gross')).toBe('USD 860 + EUR 3000');
    expect(figure('Deductions')).toBe('USD 10 + EUR 500');
    expect(figure('Reimbursements')).toBe('USD 10');
  });

  it("shows each payslip in the person's own currency", () => {
    render(<Payroll />);
    openRun();
    const row = screen.getAllByRole('row').find((r) => within(r).queryByText('Dana'))!;
    expect(within(row).getByText('EUR 2500')).toBeTruthy();
  });

  it('keeps the saved totals of a run in one currency', () => {
    h.items = [alice()];
    render(<Payroll />);
    openRun();
    expect(figure('Net pay')).toBe('USD 3360');
  });

  it('works out the net pay in the list from the payslips when people are paid in more than one currency', async () => {
    h.profiles = [{ userId: 'u1', currency: 'USD' }, { userId: 'u2', currency: 'EUR' }];
    render(<Payroll />);
    const row = screen.getAllByRole('listitem')[0]!;
    await waitFor(() => expect(within(row).getByText('USD 860 + EUR 2500')).toBeTruthy());
    expect(within(row).queryByText('USD 3360')).toBeNull();
  });

  it('loads nothing extra when everyone is paid in one currency', () => {
    h.profiles = [{ userId: 'u1', currency: 'USD' }];
    render(<Payroll />);
    expect(within(screen.getAllByRole('listitem')[0]!).getByText('USD 3360')).toBeTruthy();
    expect(h.getPayrollRun).not.toHaveBeenCalled();
  });
});
