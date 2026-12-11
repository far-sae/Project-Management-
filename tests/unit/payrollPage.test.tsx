// Payroll page: the list of runs with their status, and one run's payslips.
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
  openShifts: [] as Array<{ entryId: string; userId: string; userName: string | null; clockedInAt: Date }>,
  pullHours: vi.fn(),
  findOpenShifts: vi.fn(),
  /** Who is using the page, for "Payroll tax and filing": nobody known, the owner, or an admin the owner gave nothing. */
  who: 'unknown' as 'unknown' | 'owner' | 'admin',
}));
// The clock in the top bar has its own tests (hrClockMenu.test.tsx).
vi.mock('@/components/time/HeaderClock', () => ({ HeaderClock: () => null }));
// The tax set-up and the India figures have their own tests; here only whether the page shows them.
vi.mock('@/components/payroll/tax/TaxFilingSection', () => ({ TaxFilingSection: () => <div data-testid="tax-filing">tax set-up</div> }));
vi.mock('@/components/payroll/IndiaPayrollPanel', () => ({
  IndiaPayrollPanel: (props: { run: { runId: string }; items: unknown[] }) => <div data-testid="india-figures">{props.run.runId} {props.items.length}</div>,
}));
vi.mock('@/hooks/usePayRunExtras', () => ({
  usePayRunExtras: () => ({ previousRun: null, previousItems: h.previousItems, linesByItem: h.lines, loadYearToDate: h.loadYearToDate }),
}));
vi.mock('@/lib/payslipPdf', () => ({ payslipPdf: h.payslipPdf }));
vi.mock('@/lib/csv', async (orig) => ({ ...(await orig<typeof import('@/lib/csv')>()), downloadCSV: h.downloadCSV }));
vi.mock('@/context/OrganizationContext', () => {
  const organization = { name: 'Fieldway Logistics Ltd', country: 'GB', settings: { companyTimeZone: 'UTC' } };
  // Each made once: a mock that returns a new object on every call makes effects re-run forever.
  const people = {
    unknown: { organization },
    owner: { organization, isOwner: true, isAdmin: true, hrAccess: 'manage', partOpen: () => true },
    // An admin with all of HR: every part is open for an admin until closed, except the ones that must be given.
    admin: { organization, isOwner: false, isAdmin: true, hrAccess: 'manage', partOpen: (key: string) => key !== 'hr_payroll_tax' },
  };
  return { useOrganization: () => people[h.who] };
});

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/usePayroll', () => ({
  usePayrollRuns: () => ({
    runs: h.runs,
    loading: false,
    canView: h.canView,
    canCreate: true,
    create: vi.fn(),
    updateRun: h.updateRun,
    remove: vi.fn(),
    findOpenShifts: h.findOpenShifts,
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
    openShifts: h.openShifts,
    pullHours: h.pullHours,
  }),
}));
vi.mock('@/hooks/useEmployees', () => ({ useEmployees: () => ({ profiles: [] }) }));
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
  useFormatMoney: () => (amount: number) => `$${amount.toFixed(2)}`,
}));
// The payroll figures have their own tests; here only what the page hands them.
vi.mock('@/components/payroll/PayrollFigures', () => ({
  PayrollFigures: (props: { run: { runId: string }; items: unknown[]; canEdit: boolean }) => (
    <div data-testid="payroll-figures">{props.run.runId} {props.items.length} {String(props.canEdit)}</div>
  ),
}));

import { Payroll } from '@/pages/Payroll';

beforeEach(() => {
  h.canView = true;
  h.who = 'unknown';
  h.runs = [
    run('r1', 'draft', '2026-11-14', 800),
    run('r2', 'finalized', '2026-10-31', 700),
    run('r3', 'paid', '2026-10-17', 600),
  ];
  h.detail = { ...run('r1', 'draft', '2026-11-14', 800), payDate: new Date('2099-11-20T00:00:00Z') };
  h.items = [alice()];
  h.previousItems = null;
  h.lines = new Map();
  for (const f of [h.updateRun, h.payslipPdf, h.downloadCSV, h.loadYearToDate, h.pullHours, h.findOpenShifts]) f.mockReset();
  h.openShifts = [];
  h.pullHours.mockResolvedValue(undefined);
  h.findOpenShifts.mockResolvedValue([]);
  h.payslipPdf.mockResolvedValue(new Uint8Array([37, 80, 68, 70]));
  h.loadYearToDate.mockResolvedValue(new Map([['u1', { gross: 2000, tax: 50, net: 1900 }]]));
  h.updateRun.mockResolvedValue(undefined);
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  window.history.replaceState(null, '', '/payroll');
});
afterEach(cleanup);

describe('Payroll page', () => {
  it('lists the runs, newest first, each with its status', () => {
    render(<Payroll />);
    expect(screen.getByRole('heading', { level: 1, name: 'Payroll' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /new payroll/i })).toBeTruthy();
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Draft').getAttribute('data-tone')).toBe('warning');
    expect(within(rows[1]).getByText('Finalized').getAttribute('data-tone')).toBe('info');
    expect(within(rows[2]).getByText('Paid').getAttribute('data-tone')).toBe('success');
    expect(within(rows[0]).getByText('$800.00')).toBeTruthy();
  });

  it('opening a run shows its totals, payslips and actions', () => {
    render(<Payroll />);
    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button'));
    expect(screen.getByRole('button', { name: /runs/i })).toBeTruthy();
    const figure = (label: string) =>
      screen.getAllByText(label).find((el) => el.tagName === 'DT')?.nextElementSibling?.textContent;
    expect(figure('Net pay')).toBe('$800.00');
    expect(figure('Gross')).toBe('$850.00');
    const alice = screen.getAllByRole('row').find((r) => within(r).queryByText('Alice'))!;
    expect(within(alice).getByText('40.00 + 2.00 OT')).toBeTruthy();
    expect(within(alice).getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Finalize' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /delete/i })).toBeTruthy();
    // The run's payslips are handed to the payroll figures of the organisation's country.
    expect(screen.getByTestId('payroll-figures').textContent).toMatch(/^r1 \d+ true$/);
    fireEvent.click(screen.getByRole('button', { name: /runs/i }));
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('tells people without access that payroll is owner and admin only', () => {
    h.canView = false;
    render(<Payroll />);
    expect(screen.getByText('Payroll is visible to organization owners and admins only.')).toBeTruthy();
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('inside the HR tabs it has no header bar of its own', () => {
    render(<Payroll embedded />);
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Payroll' })).toBeTruthy();
  });
});

// Long lists: the runs ten to a page with a day to choose (the day a run's
// period ends), and a run's payslips 25 to a page. Totals and the files made
// from a run still take every payslip, not only the page on screen.
describe('Payroll: long lists a page at a time', () => {
  const figure = (label: string) =>
    screen.getAllByText(label).find((el) => el.tagName === 'DT')?.nextElementSibling?.textContent;
  // Plain days are kept as midnight UTC.
  const plainRun = (n: number, end: string) => ({
    ...run(`r${n}`, 'paid', end, 100 * n),
    periodStart: new Date(`${end}T00:00:00Z`), periodEnd: new Date(`${end}T00:00:00Z`), createdAt: new Date(`${end}T00:00:00Z`),
  });
  const person = (n: number) => ({
    ...alice(), itemId: `i${n}`, userId: `u${n}`, userName: `Person ${String(n).padStart(2, '0')}`, jobTitle: null, netPay: 100,
  });

  it('shows ten runs, newest first, and Next shows the rest', () => {
    // Twelve runs, one ending on each of 1 to 12 October.
    h.runs = Array.from({ length: 12 }, (_, i) => plainRun(i + 1, `2026-10-${String(i + 1).padStart(2, '0')}`));
    render(<Payroll />);
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    expect(screen.getAllByRole('listitem')[0].textContent).toContain('Oct 12, 2026');
    expect(within(screen.getAllByRole('listitem')[0]).getByText('$1200.00')).toBeTruthy();
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getAllByRole('listitem')[1].textContent).toContain('Oct 1, 2026');
  });

  it('"Show a day" shows the runs whose period ends that day', () => {
    h.runs = Array.from({ length: 12 }, (_, i) => plainRun(i + 1, `2026-10-${String(i + 1).padStart(2, '0')}`));
    render(<Payroll />);
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-10-03' } });
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Oct 3, 2026');
    expect(within(rows[0]).getByText('$300.00')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Show a day'), { target: { value: '2026-10-20' } });
    expect(screen.getByText('No pay run ends on 20 Oct 2026.')).toBeTruthy();
  });

  it("a run's payslips show 25 to a page, and its totals and files still take everyone", async () => {
    h.items = Array.from({ length: 30 }, (_, i) => person(i + 1));
    render(<Payroll />);
    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button'));
    const payslipRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(payslipRows()).toHaveLength(25);
    // A list of people has no day to choose.
    expect(screen.queryByLabelText('Show a day')).toBeNull();
    expect(screen.getByText('Page 1 of 2')).toBeTruthy();
    expect(figure('People paid')).toBe('30');
    expect(screen.getByTestId('payroll-figures').textContent).toBe('r1 30 true');
    fireEvent.click(screen.getByRole('button', { name: /Next/ }));
    expect(payslipRows()).toHaveLength(5);
    expect(within(payslipRows()[4]).getByText('Person 30')).toBeTruthy();
    expect(figure('People paid')).toBe('30');
    fireEvent.click(screen.getByRole('button', { name: 'All payslips' }));
    await waitFor(() => expect(h.payslipPdf).toHaveBeenCalledTimes(1));
    expect(h.payslipPdf.mock.calls[0]![0]).toHaveLength(30);
  });
});

describe('A pay run, run like payroll tools run it', () => {
  const openRun = () => {
    render(<Payroll />);
    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button'));
  };
  const figure = (label: string) =>
    screen.getAllByText(label).find((el) => el.tagName === 'DT')?.nextElementSibling?.textContent;

  it('checks the run before it is finalised and shows the change against the last run', () => {
    h.previousItems = [{ ...alice(), itemId: 'p1', runId: 'r0', netPay: 600 }];
    openRun();
    const checks = screen.getByRole('region', { name: 'Checks before finalizing' });
    expect(within(checks).getByText('Alice: net pay is up 43% on the last run.')).toBeTruthy();
    const row = screen.getAllByRole('row').find((r) => within(r).queryByText('Alice'))!;
    expect(within(row).getByText('▲ 43%')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Finalize' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('cannot be finalised while a check finds an error', () => {
    h.items = [{ ...alice(), netPay: -20 }];
    openRun();
    const checks = screen.getByRole('region', { name: 'Checks before finalizing' });
    expect(within(checks).getByText('Alice: net pay is below zero ($-20.00). Lower the deductions or add pay.')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Finalize' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Fix the errors above before you finalize.')).toBeTruthy();
  });

  it('says so when every check passes', () => {
    openRun();
    expect(within(screen.getByRole('region', { name: 'Checks before finalizing' })).getByText('All checks passed.')).toBeTruthy();
  });

  it('asks before finalising, with the totals', async () => {
    openRun();
    fireEvent.click(screen.getByRole('button', { name: 'Finalize' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Finalize pay for 1 person?')).toBeTruthy();
    expect(dialog.textContent).toContain('$800.00 net pay');
    expect(dialog.textContent).toContain('20 Nov 2099');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Finalize pay' }));
    await waitFor(() => expect(h.updateRun).toHaveBeenCalledWith('r1', { status: 'finalized' }));
  });

  it('shows how many people are paid and what the run costs the company', () => {
    h.lines = new Map([['i1', [{ kind: 'employer', label: 'Employer pension', amount: 40 }]]]);
    openRun();
    expect(figure('People paid')).toBe('1');
    expect(figure('Employer cost')).toBe('$910.00');
  });

  it('makes a payslip PDF for one person, with the year to date', async () => {
    h.lines = new Map([['i1', [{ kind: 'deduction', label: 'Pension', amount: 5 }]]]);
    openRun();
    fireEvent.click(screen.getByRole('button', { name: 'Payslip for Alice' }));
    await waitFor(() => expect(h.payslipPdf).toHaveBeenCalledTimes(1));
    const [slips] = h.payslipPdf.mock.calls[0]!;
    expect(slips).toHaveLength(1);
    expect(slips[0]).toMatchObject({ company: 'Fieldway Logistics Ltd', netPay: 860, draft: true, ytd: { gross: 2000, tax: 50, net: 1900 } });
    expect(slips[0].deductions).toContainEqual({ label: 'Pension', amount: 5 });
  });

  it('makes every payslip in one PDF, and the payment list for the bank', async () => {
    openRun();
    fireEvent.click(screen.getByRole('button', { name: 'All payslips' }));
    await waitFor(() => expect(h.payslipPdf).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Payment list' }));
    expect(h.downloadCSV).toHaveBeenCalledWith(expect.stringMatching(/^payment-list-.*\.csv$/), expect.stringContaining('Alice,860.00,USD'));
  });
});

describe('Hours on a pay run', () => {
  const openRun = () => {
    render(<Payroll />);
    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button'));
  };
  const priya = { entryId: 't9', userId: 'u2', userName: 'Priya Nair', clockedInAt: new Date('2026-12-01T09:00:00Z') };

  it('warns about a shift with no clock-out on a draft, with a link to fix it', () => {
    h.openShifts = [priya];
    openRun();
    const box = screen.getByRole('region', { name: 'Shifts with no clock-out' });
    expect(
      within(box).getByText('Priya Nair has a shift with no clock-out (Tue 1 Dec). Fix it first or it will not be paid.'),
    ).toBeTruthy();
    const link = within(box).getByRole('link', { name: /fix it/i });
    expect(link.getAttribute('href')).toBe('/hr?tab=time-tracking&fix=t9');
  });

  it('warns about a clock-out that waits for approval, or was declined, with a link to the requests', () => {
    h.openShifts = [
      { ...priya, waiting: 'pending' },
      { entryId: 't10', userId: 'u3', userName: 'Tom Okafor', clockedInAt: new Date('2026-12-02T09:00:00Z'), waiting: 'declined' },
    ];
    openRun();
    const box = screen.getByRole('region', { name: 'Shifts with no clock-out' });
    expect(within(box).getByText('Priya Nair has a clock-out waiting for approval (Tue 1 Dec). Approve it first or it will not be paid.')).toBeTruthy();
    expect(within(box).getByText('Tom Okafor has a declined clock-out (Wed 2 Dec). Approve it first or it will not be paid.')).toBeTruthy();
    const links = within(box).getAllByRole('link', { name: 'Review' });
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/hr?tab=attendance', '/hr?tab=attendance']);
    expect(within(box).queryByRole('link', { name: /fix it/i })).toBeNull();
  });

  it('shows no warning when every shift has a clock-out', () => {
    openRun();
    expect(screen.queryByRole('region', { name: 'Shifts with no clock-out' })).toBeNull();
  });

  it('"Pull hours again" reads the hours again on a draft, after asking', async () => {
    openRun();
    fireEvent.click(screen.getByRole('button', { name: 'Pull hours again' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/hours you typed in by hand/i)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pull hours again' }));
    await waitFor(() => expect(h.pullHours).toHaveBeenCalledTimes(1));
  });

  it('has no "Pull hours again" on a finalised or paid run', () => {
    h.detail = { ...run('r1', 'finalized', '2026-11-14', 800) };
    openRun();
    expect(screen.queryByRole('button', { name: 'Pull hours again' })).toBeNull();
    cleanup();
    h.detail = { ...run('r1', 'paid', '2026-11-14', 800) };
    openRun();
    expect(screen.queryByRole('button', { name: 'Pull hours again' })).toBeNull();
  });

  it('warns about shifts with no clock-out before a new run is made', async () => {
    h.findOpenShifts.mockResolvedValue([priya]);
    render(<Payroll />);
    fireEvent.click(screen.getByRole('button', { name: /new payroll/i }));
    expect(
      await screen.findByText('Priya Nair has a shift with no clock-out (Tue 1 Dec). Fix it first or it will not be paid.'),
    ).toBeTruthy();
    expect(h.findOpenShifts).toHaveBeenCalled();
  });
});

describe('Estimate — not filed with the tax office', () => {
  const openRun = () => {
    render(<Payroll />);
    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button'));
  };

  it('is said on the list of pay runs and on every pay run, with one line on what it means', () => {
    render(<Payroll />);
    const onList = screen.getByRole('note', { name: 'Filing status' });
    expect(onList.textContent).toContain('Estimate — not filed with the tax office.');
    expect(onList.textContent).toContain('Nothing has been sent to the tax office');
    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button'));
    expect(screen.getByRole('note', { name: 'Filing status' }).textContent).toContain('Estimate — not filed with the tax office.');
  });

  it('changes no figure of the run', () => {
    openRun();
    const figure = (label: string) => screen.getAllByText(label).find((el) => el.tagName === 'DT')?.nextElementSibling?.textContent;
    expect(figure('Net pay')).toBe('$800.00');
    expect(figure('Gross')).toBe('$850.00');
    expect(figure('Deductions')).toBe('$60.00');
  });

  it('is in the payment list and its file name, and never on a payslip (an employee reads that)', async () => {
    openRun();
    fireEvent.click(screen.getByRole('button', { name: 'Payslip for Alice' }));
    await waitFor(() => expect(h.payslipPdf).toHaveBeenCalledTimes(1));
    expect('filing' in h.payslipPdf.mock.calls[0]![0][0]).toBe(false);
    // The payslip names the company.
    expect(h.payslipPdf.mock.calls[0]![0][0].company).toBe('Fieldway Logistics Ltd');
    expect(h.payslipPdf.mock.calls[0]![0][0].netPay).toBe(860);
    fireEvent.click(screen.getByRole('button', { name: 'Payment list' }));
    const [name, csv] = h.downloadCSV.mock.calls[0] as [string, string];
    expect(name).toBe('payment-list-2026-11-estimate.csv');
    expect(csv.split('\r\n')[0]).toBe('Name,Amount,Currency,Reference,Pay date,Bank account,Filing status');
    expect(csv.split('\r\n')[1]).toMatch(/^Alice,860\.00,USD,.*,Estimate — not filed with the tax office$/);
  });
});

describe('Payroll → Tax and filing', () => {
  it('is there for the owner, next to the pay runs', () => {
    h.who = 'owner';
    render(<Payroll />);
    const sections = screen.getByRole('group', { name: 'Payroll sections' });
    expect(within(sections).getByRole('button', { name: 'Pay runs' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('tax-filing')).toBeNull();
    fireEvent.click(within(sections).getByRole('button', { name: 'Tax and filing' }));
    expect(screen.getByTestId('tax-filing')).toBeTruthy();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Pay runs' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('is not there for an admin the owner did not give it to, nor where nothing is known', () => {
    for (const who of ['admin', 'unknown'] as const) {
      h.who = who;
      const view = render(<Payroll />);
      expect(screen.queryByRole('group', { name: 'Payroll sections' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Tax and filing' })).toBeNull();
      expect(screen.queryByTestId('tax-filing')).toBeNull();
      view.unmount();
    }
  });

  it('the India figures of a run are only handed to somebody with the part', () => {
    h.who = 'admin';
    const view = render(<Payroll />);
    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button'));
    expect(screen.queryByTestId('india-figures')).toBeNull();
    view.unmount();
    h.who = 'owner';
    render(<Payroll />);
    fireEvent.click(within(screen.getAllByRole('listitem')[0]).getByRole('button'));
    expect(screen.getByTestId('india-figures').textContent).toBe('r1 1');
  });
});
