// The UK payroll figures of a pay run: typing a payslip's figures, taking the
// employee's part off the pay, and making the "Employee YTD" file.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setInternalsVisible } from '@/lib/publicError';
import { EMPTY_UK_FIGURES, type UkFigures } from '@/lib/ukPayroll';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';

const h = vi.hoisted(() => ({
  listUkFigures: vi.fn(), saveUkFigures: vi.fn(), yearPayslips: vi.fn(), saveTextFile: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/lib/signroom/billingCsv', () => ({ saveTextFile: h.saveTextFile }));
vi.mock('@/services/supabase/payrollUk', async (original) => ({
  ...(await original<typeof import('@/services/supabase/payrollUk')>()),
  listUkFigures: h.listUkFigures, saveUkFigures: h.saveUkFigures, yearPayslips: h.yearPayslips,
}));

import { UkPayrollPanel } from '@/components/payroll/UkPayrollPanel';

const run: PayrollRun = {
  runId: 'r1', organizationId: 'org-1', periodStart: new Date(2026, 4, 1), periodEnd: new Date(2026, 4, 31), payDate: new Date(2026, 4, 29),
  status: 'draft', currency: 'GBP', notes: null, totalGross: 0, totalReimbursement: 0, totalDeduction: 0, totalNet: 0,
  createdAt: new Date(2026, 4, 1), updatedAt: new Date(2026, 4, 1),
} as PayrollRun;
const item = (over: Partial<PayrollItem> = {}): PayrollItem => ({
  itemId: 'i1', runId: 'r1', organizationId: 'org-1', userId: 'u1', userName: 'Elena Rossi', jobTitle: null, payType: 'salary', hourlyRate: 0,
  salaryAmount: 3200, regularHours: 0, overtimeHours: 0, overtimeMultiplier: 1.5, grossPay: 3200, expenseReimbursementTotal: 60, bonus: 0,
  deduction: 0, taxWithholding: 440, netPay: 2820, currency: 'GBP', notes: null, createdAt: new Date(2026, 4, 1), updatedAt: new Date(2026, 4, 1), ...over,
});
const figures = (over: Partial<UkFigures> = {}): UkFigures => ({ ...EMPTY_UK_FIGURES, ...over });
const money = (amount: number) => `£${amount.toFixed(2)}`;
const onDeductions = vi.fn(async () => {});

const show = async (props: Partial<React.ComponentProps<typeof UkPayrollPanel>> = {}) => {
  render(<UkPayrollPanel run={run} items={[item(), item({ itemId: 'i2', userId: 'u2', userName: 'Tom Okafor', grossPay: 2000, taxWithholding: 200 })]} canEdit money={money} onDeductions={onDeductions} {...props} />);
  await waitFor(() => expect(screen.queryByLabelText('Loading UK payroll figures')).toBeNull());
};
const type = (dialog: HTMLElement, label: string, value: string) => fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  for (const fn of [h.listUkFigures, h.saveUkFigures, h.yearPayslips, h.saveTextFile, h.toast.success, h.toast.error, onDeductions]) fn.mockReset();
  h.listUkFigures.mockResolvedValue({ byItem: new Map([['i1', figures({ payrollId: '7', employeeNi: 216, employerNi: 410, employeePension: 160, employerPension: 96, studentLoan: 58 })]]), ready: true });
  h.saveUkFigures.mockResolvedValue(undefined);
  h.yearPayslips.mockResolvedValue([]);
  onDeductions.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); setInternalsVisible(true); });

describe('the UK figures of a pay run', () => {
  it('shows each payslip’s figures, and says which payslips have none yet', async () => {
    await show();
    expect(h.listUkFigures).toHaveBeenCalledWith('org-1', ['r1']);
    const elena = screen.getByRole('row', { name: 'Elena Rossi' });
    expect(within(elena).getAllByRole('cell').map((c) => c.textContent).slice(1, 8)).toEqual(['7', 'A', '£440.00', '£216.00', '£410.00', '£160.00 / £96.00', '£58.00']);
    expect(screen.getByRole('row', { name: 'Tom Okafor' }).textContent).toContain('No UK figures yet.');
    expect(screen.getByText(/tax year 2026\/27/)).toBeTruthy();
  });

  it('opens a payslip without figures on its own gross pay', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add the UK figures of Tom Okafor' }));
    const dialog = await screen.findByRole('dialog', { name: 'UK figures · Tom Okafor' });
    expect((within(dialog).getByLabelText('Taxable pay') as HTMLInputElement).value).toBe('2000');
    expect((within(dialog).getByLabelText('NIC-able pay') as HTMLInputElement).value).toBe('2000');
    expect((within(dialog).getByLabelText('NI category') as HTMLSelectElement).value).toBe('A');
  });

  it('saves what was typed, and takes the employee’s part off the pay', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add the UK figures of Tom Okafor' }));
    const dialog = await screen.findByRole('dialog');
    type(dialog, 'Payroll ID', ' 12 ');
    type(dialog, 'Employee NI', '110.4');
    type(dialog, 'Employer NI', '205');
    type(dialog, 'Employee pension', '100');
    type(dialog, 'Employer pension', '60');
    type(dialog, 'Student loan', '30');
    type(dialog, 'SSP', '118.75');
    // The employee's NI, pension and loan; never the employer's.
    expect(dialog.textContent).toContain("set this payslip's deductions to £240.40");
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveUkFigures).toHaveBeenCalledTimes(1));
    const [saved, typed] = h.saveUkFigures.mock.calls[0] as unknown as [PayrollItem, UkFigures];
    expect(saved.itemId).toBe('i2');
    expect(typed).toMatchObject({ payrollId: '12', niCategory: 'A', taxablePay: 2000, nicablePay: 2000, employeeNi: 110.4, employerNi: 205, employeePension: 100, employerPension: 60, studentLoan: 30, ssp: 118.75, smp: 0 });
    await waitFor(() => expect(onDeductions).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'i2' }), 240.4));
    expect(h.toast.success).toHaveBeenCalledWith('UK figures saved');
  });

  it('leaves the payslip’s deductions alone when the box is unticked', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the UK figures of Elena Rossi' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveUkFigures).toHaveBeenCalledTimes(1));
    expect(onDeductions).not.toHaveBeenCalled();
  });

  it('never keeps an amount below zero', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the UK figures of Elena Rossi' }));
    const dialog = await screen.findByRole('dialog');
    type(dialog, 'Employee NI', '-50');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveUkFigures).toHaveBeenCalledTimes(1));
    expect((h.saveUkFigures.mock.calls[0] as unknown as [PayrollItem, UkFigures])[1].employeeNi).toBe(0);
  });

  it('says it in plain words when the figures cannot be saved, and keeps the window open', async () => {
    h.saveUkFigures.mockRejectedValue({ message: 'new row violates row-level security policy for table "payroll_uk_figures"' });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit the UK figures of Elena Rossi' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(String(h.toast.error.mock.calls[0][0])).not.toMatch(/row-level|payroll_uk/);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(onDeductions).not.toHaveBeenCalled();
  });
});

describe('the Employee YTD file', () => {
  it('is made for the run’s payslips, added up over the tax year, and named after the pay day', async () => {
    h.yearPayslips.mockResolvedValue([
      { userId: 'u1', name: 'Elena Rossi', payDate: '2026-04-30', periodStart: '2026-04-01', periodEnd: '2026-04-30', grossPay: 3000, taxPaid: 400, expensesClaim: 0, figures: figures({ payrollId: '7', employeeNi: 200, employerNi: 380 }) },
    ]);
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Employee YTD file' }));
    await waitFor(() => expect(h.saveTextFile).toHaveBeenCalledTimes(1));
    const [name, text] = h.saveTextFile.mock.calls[0] as [string, string];
    expect(name).toBe('employee-ytd-2026-05-29-estimate.csv'); // nothing is filed with HMRC: the name says so
    const lines = text.split('\r\n');
    expect(lines[0].startsWith('Payroll ID,Employee Name,Current Gross Pay,Gross Pay YTD')).toBe(true);
    expect(lines).toHaveLength(3);
    // Elena: £3,200 now, £6,200 so far; tax £440 now, £840 so far; period 2; NI 416 and 790 so far.
    const elena = lines[1].split(',');
    expect(elena.slice(0, 8)).toEqual(['7', 'Elena Rossi', '3200.00', '6200.00', '0.00', '440.00', '840.00', '2']);
    expect(elena.slice(20, 22)).toEqual(['416.00', '790.00']);
    expect(lines[2].startsWith(',Tom Okafor,2000.00,2000.00')).toBe(true);
    expect(h.toast.success).toHaveBeenCalledWith('Employee YTD file made for 2 employees. Estimate — not filed with the tax office.');
  });

  it('is not offered while the figures are not switched on, and says so without set-up words', async () => {
    setInternalsVisible(false);
    h.listUkFigures.mockResolvedValue({ byItem: new Map(), ready: false });
    await show();
    expect((screen.getByRole('button', { name: 'Employee YTD file' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('UK payroll figures are not switched on yet.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/crm_setup|SQL/);
  });
});
