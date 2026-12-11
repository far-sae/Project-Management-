// The pay lines of a pay run, for any country: typing a payslip's lines,
// taking what is the employee's off the pay, and making the year-to-date file.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setInternalsVisible } from '@/lib/publicError';
import type { PayLine, StoredLine } from '@/lib/payLines';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';

const h = vi.hoisted(() => ({
  listPayLines: vi.fn(), savePayLines: vi.fn(), yearLinePayslips: vi.fn(), saveTextFile: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/lib/signroom/billingCsv', () => ({ saveTextFile: h.saveTextFile }));
vi.mock('@/services/supabase/payrollLines', async (original) => ({
  ...(await original<typeof import('@/services/supabase/payrollLines')>()),
  listPayLines: h.listPayLines, savePayLines: h.savePayLines, yearLinePayslips: h.yearLinePayslips,
}));

import { PayLinesPanel } from '@/components/payroll/PayLinesPanel';

const run: PayrollRun = {
  runId: 'r1', organizationId: 'org-1', periodStart: new Date(2026, 7, 1), periodEnd: new Date(2026, 7, 31), payDate: new Date(2026, 7, 31),
  status: 'draft', currency: 'PKR', notes: null, totalGross: 0, totalReimbursement: 0, totalDeduction: 0, totalNet: 0,
  createdAt: new Date(2026, 7, 1), updatedAt: new Date(2026, 7, 1),
} as PayrollRun;
const item = (over: Partial<PayrollItem> = {}): PayrollItem => ({
  itemId: 'i1', runId: 'r1', organizationId: 'org-1', userId: 'u1', userName: 'Elena Rossi', jobTitle: null, payType: 'salary', hourlyRate: 0,
  salaryAmount: 3200, regularHours: 0, overtimeHours: 0, overtimeMultiplier: 1.5, grossPay: 3200, expenseReimbursementTotal: 0, bonus: 0,
  deduction: 0, taxWithholding: 440, netPay: 2760, currency: 'PKR', notes: null, createdAt: new Date(2026, 7, 1), updatedAt: new Date(2026, 7, 1), ...over,
});
const kept = (lineId: string, label: string, kind: PayLine['kind'], amount: number, position: number): StoredLine => ({ lineId, label, kind, amount, position });
const elenaLines = [kept('a', 'EOBI (employee)', 'deduction', 10, 0), kept('b', 'EOBI (employer)', 'employer', 50, 1), kept('c', 'Provident fund (employee)', 'deduction', 160, 2)];
const money = (amount: number) => `Rs ${amount.toFixed(2)}`;
const onDeductions = vi.fn(async () => {});

const show = async (props: Partial<React.ComponentProps<typeof PayLinesPanel>> = {}) => {
  render(
    <PayLinesPanel
      run={run} items={[item(), item({ itemId: 'i2', userId: 'u2', userName: 'Tom Okafor', grossPay: 2000, taxWithholding: 200, netPay: 1800 })]}
      canEdit money={money} onDeductions={onDeductions} country="PK" yearStart="07-01" {...props}
    />,
  );
  await waitFor(() => expect(screen.queryByLabelText('Loading pay lines')).toBeNull());
};
const type = (dialog: HTMLElement, label: string, value: string) => fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
const names = (dialog: HTMLElement) => within(dialog).getAllByLabelText(/^Name of line \d+$/).map((el) => (el as HTMLInputElement).value);

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  for (const fn of [h.listPayLines, h.savePayLines, h.yearLinePayslips, h.saveTextFile, h.toast.success, h.toast.error, onDeductions]) fn.mockReset();
  h.listPayLines.mockResolvedValue({ byItem: new Map([['i1', elenaLines]]), ready: true });
  h.savePayLines.mockResolvedValue(undefined);
  h.yearLinePayslips.mockResolvedValue([]);
  onDeductions.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); setInternalsVisible(true); });

describe('the pay lines of a pay run', () => {
  it('shows what is taken off each payslip and what the employer pays, and says which payslips have no lines', async () => {
    await show();
    expect(h.listPayLines).toHaveBeenCalledWith('org-1', ['r1']);
    const elena = screen.getByRole('row', { name: 'Elena Rossi' });
    expect(within(elena).getAllByRole('cell').map((c) => c.textContent).slice(1, 5))
      .toEqual(['Rs 440.00', 'Rs 170.00', 'Rs 50.00', 'EOBI (employee), EOBI (employer), Provident fund (employee)']);
    expect(screen.getByRole('row', { name: 'Tom Okafor' }).textContent).toContain('No pay lines yet.');
    // Pakistan's pay year runs from 1 July.
    expect(screen.getByText(/pay year 2026\/27/)).toBeTruthy();
  });

  it('opens a payslip without lines on the lines the run already uses', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add the pay lines of Tom Okafor' }));
    const dialog = await screen.findByRole('dialog', { name: 'Pay lines · Tom Okafor' });
    expect(names(dialog)).toEqual(['EOBI (employee)', 'EOBI (employer)', 'Provident fund (employee)']);
    expect((within(dialog).getByLabelText('Amount of line 1') as HTMLInputElement).value).toBe('');
    expect((within(dialog).getByLabelText('Kind of line 2') as HTMLSelectElement).value).toBe('employer');
  });

  it('opens the first payslip of a run on the usual lines of the country', async () => {
    h.listPayLines.mockResolvedValue({ byItem: new Map(), ready: true });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add the pay lines of Tom Okafor' }));
    const dialog = await screen.findByRole('dialog');
    expect(names(dialog)).toEqual(['EOBI (employee)', 'EOBI (employer)', 'Provident fund (employee)', 'Provident fund (employer)', 'Social security (employer)']);
  });

  it('offers the general lines for a country it has no list for', async () => {
    h.listPayLines.mockResolvedValue({ byItem: new Map(), ready: true });
    await show({ country: 'BR', yearStart: '01-01' });
    fireEvent.click(screen.getByRole('button', { name: 'Add the pay lines of Tom Okafor' }));
    const dialog = await screen.findByRole('dialog');
    expect(names(dialog)).toContain('Social security (employee)');
    expect(screen.getByText(/pay year 2026\b/)).toBeTruthy();
  });

  it('saves the lines that have an amount, and takes the employee’s lines off the pay', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add the pay lines of Tom Okafor' }));
    const dialog = await screen.findByRole('dialog');
    type(dialog, 'Amount of line 1', '10');
    type(dialog, 'Amount of line 2', '50');
    // Line 3 (provident fund) is left empty: it is not kept.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add a line' }));
    type(dialog, 'Name of line 4', 'Health insurance');
    type(dialog, 'Amount of line 4', '25.5');
    // Only what is taken off the pay; never what the employer pays.
    expect(dialog.textContent).toContain("set this payslip's deductions to Rs 35.50");
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.savePayLines).toHaveBeenCalledTimes(1));
    const [saved, before, lines] = h.savePayLines.mock.calls[0] as unknown as [PayrollItem, StoredLine[], PayLine[]];
    expect(saved.itemId).toBe('i2');
    expect(before).toEqual([]);
    expect(lines).toEqual([
      { label: 'EOBI (employee)', kind: 'deduction', amount: 10 }, { label: 'EOBI (employer)', kind: 'employer', amount: 50 },
      { label: 'Health insurance', kind: 'deduction', amount: 25.5 },
    ]);
    await waitFor(() => expect(onDeductions).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'i2' }), 35.5));
    expect(h.toast.success).toHaveBeenCalledWith('Pay lines saved');
  });

  it('changes and removes lines a payslip already has', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the pay lines of Elena Rossi' }));
    const dialog = await screen.findByRole('dialog');
    expect((within(dialog).getByLabelText('Amount of line 3') as HTMLInputElement).value).toBe('160');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove line 3' }));
    type(dialog, 'Amount of line 1', '12');
    fireEvent.change(within(dialog).getByLabelText('Kind of line 2'), { target: { value: 'deduction' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.savePayLines).toHaveBeenCalledTimes(1));
    const [, before, lines] = h.savePayLines.mock.calls[0] as unknown as [PayrollItem, StoredLine[], PayLine[]];
    expect(before).toEqual(elenaLines);
    expect(lines).toEqual([{ label: 'EOBI (employee)', kind: 'deduction', amount: 12 }, { label: 'EOBI (employer)', kind: 'deduction', amount: 50 }]);
    await waitFor(() => expect(onDeductions).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'i1' }), 62));
  });

  it('adds the usual lines of the country that are not there yet', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the pay lines of Elena Rossi' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add the usual lines of Pakistan' }));
    expect(names(dialog)).toEqual(['EOBI (employee)', 'EOBI (employer)', 'Provident fund (employee)', 'Provident fund (employer)', 'Social security (employer)']);
  });

  it('leaves the payslip’s deductions alone when the box is unticked', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the pay lines of Elena Rossi' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.savePayLines).toHaveBeenCalledTimes(1));
    expect(onDeductions).not.toHaveBeenCalled();
  });

  it('says it in plain words when the lines cannot be saved, and keeps the window open', async () => {
    h.savePayLines.mockRejectedValue({ message: 'new row violates row-level security policy for table "payroll_lines"' });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the pay lines of Elena Rossi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls[0][0])).not.toMatch(/row-level|payroll_lines/);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onDeductions).not.toHaveBeenCalled();
  });
});

describe('the year-to-date file', () => {
  it('is made for the run’s payslips, added up over the pay year, and named after the pay day', async () => {
    h.yearLinePayslips.mockResolvedValue([
      { userId: 'u1', name: 'Elena Rossi', payDate: '2026-07-31', grossPay: 3000, taxPaid: 400, netPay: 2590, lines: [{ label: 'EOBI (employee)', kind: 'deduction', amount: 10 }] },
    ]);
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Year to date file' }));
    await waitFor(() => expect(h.saveTextFile).toHaveBeenCalledTimes(1));
    expect(h.yearLinePayslips).toHaveBeenCalledWith('org-1', run, '07-01');
    const [name, text] = h.saveTextFile.mock.calls[0] as [string, string];
    expect(name).toBe('pay-year-to-date-2026-08-31-estimate.csv'); // nothing is filed with the tax office: the name says so
    const lines = text.split('\r\n');
    expect(lines[0]).toBe('Employee,Pay date,Pay year,Gross pay,Gross pay YTD,Tax,Tax YTD,Net pay,EOBI (employee),EOBI (employee) YTD,Provident fund (employee),Provident fund (employee) YTD,EOBI (employer),EOBI (employer) YTD');
    expect(lines[1]).toBe('Elena Rossi,2026-08-31,2026/27,3200.00,6200.00,440.00,840.00,2760.00,10.00,20.00,160.00,160.00,50.00,50.00');
    expect(lines[2].startsWith('Tom Okafor,2026-08-31,2026/27,2000.00,2000.00,200.00,200.00,1800.00,0.00,0.00')).toBe(true);
    expect(h.toast.success).toHaveBeenCalledWith('Year to date file made for 2 employees. Estimate — not filed with the tax office.');
  });

  it('is not offered while the lines are not switched on, and says so without set-up words', async () => {
    setInternalsVisible(false);
    h.listPayLines.mockResolvedValue({ byItem: new Map(), ready: false });
    await show();
    expect((screen.getByRole('button', { name: 'Year to date file' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Pay lines are not switched on yet.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/crm_setup|SQL/);
  });
});
