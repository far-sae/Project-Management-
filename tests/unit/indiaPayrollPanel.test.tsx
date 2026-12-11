// The India figures of a pay run: who sees them, the suggested amounts, and
// the two files for the government portals. People and numbers are made up.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as XLSX from 'xlsx';
import { setInternalsVisible } from '@/lib/publicError';
import { EMPTY_INDIA_FIGURES, type IndiaFigures, type IndiaStaff } from '@/lib/indiaPayroll';
import type { PayrollItem, PayrollRun } from '@/services/supabase/payroll';

const h = vi.hoisted(() => ({
  org: {} as Record<string, unknown>,
  workspace: {} as Record<string, unknown>,
  listTaxEmployers: vi.fn(), listIndiaRun: vi.fn(), saveIndiaStaff: vi.fn(), saveIndiaFigures: vi.fn(), saveTextFile: vi.fn(), saveFile: vi.fn(),
  esiXls: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/context/OrganizationContext', () => ({ useOrganization: () => h.org }));
vi.mock('@/hooks/useSelectedWorkspace', () => ({ useSelectedWorkspace: () => h.workspace }));
vi.mock('@/lib/signroom/billingCsv', () => ({ saveTextFile: h.saveTextFile, saveFile: h.saveFile }));
// The real maker of the Excel file, with a way for one test to make it fail or wait.
vi.mock('@/lib/indiaPayroll', async (original) => {
  const real = await original<typeof import('@/lib/indiaPayroll')>();
  h.esiXls.mockImplementation(real.esiContributionXls);
  return { ...real, esiContributionXls: (...args: Parameters<typeof real.esiContributionXls>) => h.esiXls(...args) };
});
vi.mock('@/services/supabase/payrollTax', async (original) => ({
  ...(await original<typeof import('@/services/supabase/payrollTax')>()), listTaxEmployers: h.listTaxEmployers,
}));
vi.mock('@/services/supabase/payrollIndia', () => ({ listIndiaRun: h.listIndiaRun, saveIndiaStaff: h.saveIndiaStaff, saveIndiaFigures: h.saveIndiaFigures }));

import { IndiaPayrollPanel } from '@/components/payroll/IndiaPayrollPanel';

const gym = { workspaceId: 'w-gym', name: 'Kestrel Gym', organizationId: 'org-1' };
const cafe = { workspaceId: 'w-cafe', name: 'Harbour Café', organizationId: 'org-1' };
const owner = (country = 'GB') => ({ organization: { organizationId: 'org-1', name: 'Kestrel Gym', country, settings: {} }, isOwner: true, isAdmin: true, hrAccess: 'manage', partOpen: () => true });
const scope = (selected: typeof gym | null, workspaces = [gym, cafe]) => ({ selected, workspaces, workspacesKnown: true });
const indiaEmployer = { id: 'e1', organizationId: 'org-1', workspaceId: 'w-gym', country: 'IN', numbers: {}, states: [], checklist: {}, updatedAt: null, updatedByName: null };

const run: PayrollRun = {
  runId: 'r1', organizationId: 'org-1', periodStart: new Date('2026-11-01T00:00:00Z'), periodEnd: new Date('2026-11-30T00:00:00Z'), payDate: new Date('2026-11-30T00:00:00Z'),
  status: 'draft', currency: 'INR', notes: null, totalGross: 0, totalReimbursement: 0, totalDeduction: 0, totalNet: 0,
  createdAt: new Date('2026-11-01T00:00:00Z'), updatedAt: new Date('2026-11-01T00:00:00Z'),
} as PayrollRun;
const item = (over: Partial<PayrollItem> = {}): PayrollItem => ({
  itemId: 'i1', runId: 'r1', organizationId: 'org-1', userId: 'u1', userName: 'Priya Nair', jobTitle: null, payType: 'salary', hourlyRate: 0,
  salaryAmount: 28000, regularHours: 0, overtimeHours: 0, overtimeMultiplier: 1.5, grossPay: 28000, expenseReimbursementTotal: 0, bonus: 0,
  deduction: 0, taxWithholding: 0, netPay: 28000, currency: 'INR', notes: null, createdAt: new Date('2026-11-01T00:00:00Z'), updatedAt: new Date('2026-11-01T00:00:00Z'), ...over,
});
const arjun = () => item({ itemId: 'i2', userId: 'u2', userName: 'Arjun Mehta', salaryAmount: 18000, grossPay: 18000, netPay: 18000 });
const staff = (over: Partial<IndiaStaff> = {}): IndiaStaff => ({ uan: '100234567890', pfMemberId: '', esicIpNumber: '', pfApplicable: true, epsMember: true, esiApplicable: false, ...over });
const figures = (over: Partial<IndiaFigures> = {}): IndiaFigures => ({ ...EMPTY_INDIA_FIGURES, ...over });
const priyaFigures = () => figures({ grossWages: 28000, epfWages: 25000, epsWages: 25000, edliWages: 25000, epfEe: 3000, epsEr: 2083, epfErDiff: 917 });

const show = async (props: Partial<React.ComponentProps<typeof IndiaPayrollPanel>> = {}) => {
  const view = render(<IndiaPayrollPanel run={run} items={[item(), arjun()]} {...props} />);
  await waitFor(() => expect(h.listTaxEmployers.mock.results.length + (h.workspace.selected ? 0 : 1)).toBeGreaterThan(0));
  await waitFor(() => expect(screen.queryByLabelText('Loading India figures')).toBeNull());
  return view;
};
const type = (box: HTMLElement, label: string | RegExp, value: string) => fireEvent.change(within(box).getByLabelText(label), { target: { value } });
const value = (box: HTMLElement, label: string | RegExp) => (within(box).getByLabelText(label) as HTMLInputElement).value;

beforeAll(() => {
  if (!('ResizeObserver' in globalThis)) (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => {
  for (const fn of [h.listTaxEmployers, h.listIndiaRun, h.saveIndiaStaff, h.saveIndiaFigures, h.saveTextFile, h.saveFile, h.toast.success, h.toast.error]) fn.mockReset();
  h.esiXls.mockClear();
  h.org = owner();
  h.workspace = scope(gym);
  h.listTaxEmployers.mockResolvedValue({ employers: [indiaEmployer], ready: true });
  h.listIndiaRun.mockResolvedValue({
    staff: new Map([['u1', staff()], ['u2', staff({ uan: '100234567891', esicIpNumber: '5112345678', esiApplicable: true })]]),
    figures: new Map([['i1', priyaFigures()]]),
    ready: true,
  });
  h.saveIndiaStaff.mockResolvedValue(undefined);
  h.saveIndiaFigures.mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); setInternalsVisible(true); });

describe('who sees the India figures', () => {
  it('the owner, for a workspace whose employer is in India', async () => {
    await show();
    expect(screen.getByRole('region', { name: 'India figures' })).toBeTruthy();
    expect(h.listTaxEmployers).toHaveBeenCalledWith('org-1', 'w-gym');
    expect(h.listIndiaRun).toHaveBeenCalledWith('org-1', 'r1', ['u1', 'u2']);
    const priya = screen.getByRole('row', { name: 'Priya Nair' });
    expect(within(priya).getAllByRole('cell').map((c) => c.textContent).slice(1, 9)).toEqual(['100234567890', '₹28,000', '₹25,000', '₹3,000', '₹2,083 / ₹917', '0', '—', '—']);
    expect(screen.getByRole('row', { name: 'Arjun Mehta' }).textContent).toContain('No India figures yet.');
  });

  it('nobody for an employer that is not in India', async () => {
    h.listTaxEmployers.mockResolvedValue({ employers: [{ ...indiaEmployer, country: 'GB' }], ready: true });
    const view = await show();
    await new Promise((done) => setTimeout(done, 20)); // let the read of the employers finish
    expect(view.container.textContent).toBe('');
    expect(h.listIndiaRun).not.toHaveBeenCalled();
  });

  it('nobody who was not given Payroll tax and filing, an admin too: nothing is even read', async () => {
    h.org = { ...owner('IN'), isOwner: false, isAdmin: true, hrAccess: 'manage', partOpen: (key: string) => key !== 'hr_payroll_tax' };
    const view = render(<IndiaPayrollPanel run={run} items={[item()]} />);
    await Promise.resolve();
    expect(view.container.textContent).toBe('');
    expect(h.listTaxEmployers).not.toHaveBeenCalled();
    expect(h.listIndiaRun).not.toHaveBeenCalled();
  });

  it('with All workspaces and several of them, asks for one: the files are for one employer', async () => {
    h.org = owner('IN');
    h.workspace = scope(null);
    await show();
    expect(screen.getByText(/Choose a workspace in the menu/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'PF ECR file' })).toBeNull();
  });

  it('before the database update: a customer reads that it is not switched on', async () => {
    h.org = owner('IN');
    h.listTaxEmployers.mockResolvedValue({ employers: [], ready: false });
    h.listIndiaRun.mockResolvedValue({ staff: new Map(), figures: new Map(), ready: false });
    setInternalsVisible(false);
    const view = await show();
    expect(view.container.textContent).toContain('India figures are not switched on yet.');
    expect(view.container.textContent).not.toMatch(/supabase|crm_setup/);
    expect(screen.queryByRole('button', { name: 'PF ECR file' })).toBeNull();
  });
});

describe('typing a payslip’s India figures', () => {
  it('starts from the payslip’s gross pay and suggests the PF and ESI amounts, marked as suggested', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add the India figures of Arjun Mehta' }));
    const dialog = await screen.findByRole('dialog', { name: 'India figures · Arjun Mehta' });
    expect(value(dialog, 'Gross wages')).toBe('18000');
    expect(value(dialog, 'Employee PF (EE)')).toBe('');
    expect(within(dialog).getByText('Suggested — check before filing.')).toBeTruthy();
    // The rule in plain words, next to the button: the limit, since when, and the day the rules were checked.
    const rule = within(dialog).getByRole('note', { name: 'The rules the suggestion uses' });
    expect(rule.textContent).toContain('PF is worked out on wages up to ₹25,000 a month (the limit since 17 September 2026)');
    expect(rule.textContent).toContain('12% from the employee and 12% from the employer, of which 8.33% goes to pension.');
    expect(rule.textContent).toContain('ESI is 0.75% of wages from the employee, rounded up to the next rupee.');
    expect(rule.textContent).toContain('Check with your accountant before filing.');
    expect(rule.textContent).toContain('Rules last checked on 11 December 2026.');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Use suggested amounts' }));
    expect(value(dialog, 'EPF wages')).toBe('18000');
    expect(value(dialog, 'EPS wages')).toBe('18000');
    expect(value(dialog, 'EDLI wages')).toBe('18000');
    expect(value(dialog, 'Employee PF (EE)')).toBe('2160');
    expect(value(dialog, 'Pension EPS (ER)')).toBe('1499');
    expect(value(dialog, 'EPF difference (ER)')).toBe('661');
    expect(value(dialog, 'Total monthly wages')).toBe('18000');
    expect(value(dialog, 'IP contribution')).toBe('135');

    // Every figure stays editable, and what is typed is what is saved.
    type(dialog, 'Employee PF (EE)', '2200');
    type(dialog, 'Days worked', '26');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.saveIndiaFigures).toHaveBeenCalledTimes(1));
    expect(h.saveIndiaStaff).toHaveBeenCalledWith('org-1', 'u2', expect.objectContaining({ uan: '100234567891', esicIpNumber: '5112345678', esiApplicable: true }));
    expect(h.saveIndiaFigures.mock.calls[0]![1]).toMatchObject({ grossWages: 18000, epfWages: 18000, epfEe: 2200, epsEr: 1499, epfErDiff: 661, esiDays: 26, esiWages: 18000, esiIpContribution: 135 });
  });

  it('offers no suggestion for a pay period before the rules it knows', async () => {
    await show({ run: { ...run, periodStart: new Date('2026-08-01T00:00:00Z'), periodEnd: new Date('2026-08-31T00:00:00Z') } as PayrollRun });
    fireEvent.click(screen.getByRole('button', { name: 'Add the India figures of Arjun Mehta' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Use suggested amounts' })).toBeNull();
    // One line that says why.
    expect(within(dialog).getByRole('note', { name: 'The rules the suggestion uses' }).textContent).toBe(
      'No suggested amounts for a pay period before October 2026: the PF wage limit was ₹15,000 a month until 16 September 2026, and September 2026 is split between the old limit and the new one. Type the figures from your own calculation.',
    );
  });

  it('offers none for September 2026 either: that month is split between the two limits', async () => {
    await show({ run: { ...run, periodStart: new Date('2026-09-01T00:00:00Z'), periodEnd: new Date('2026-09-30T00:00:00Z') } as PayrollRun });
    fireEvent.click(screen.getByRole('button', { name: 'Add the India figures of Arjun Mehta' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('button', { name: 'Use suggested amounts' })).toBeNull();
    expect(dialog.textContent).toContain('September 2026 is split between the old limit and the new one');
  });

  it('checks the UAN and the ESIC number before saving', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Add the India figures of Arjun Mehta' }));
    const dialog = await screen.findByRole('dialog');
    type(dialog, 'UAN', '12345');
    expect(within(dialog).getByRole('alert').textContent).toBe('A UAN is 12 numbers.');
    expect((within(dialog).getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the two files', () => {
  it('makes the PF ECR text file for the members with PF figures', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'PF ECR file' }));
    // Arjun has PF on but no figures yet: he is left out, and the file is made for Priya.
    expect(h.saveTextFile).toHaveBeenCalledWith('pf-ecr-2026-11.txt', '100234567890#~#PRIYA NAIR#~#28000#~#25000#~#25000#~#25000#~#3000#~#2083#~#917#~#0#~#0', expect.stringContaining('text/plain'));
  });

  const withEsi = () => h.listIndiaRun.mockResolvedValue({
    staff: new Map([['u1', staff()], ['u2', staff({ uan: '100234567891', esicIpNumber: '0112345678', esiApplicable: true })]]),
    figures: new Map([['i1', priyaFigures()], ['i2', figures({ grossWages: 18000, esiDays: 26, esiWages: 18000, esiIpContribution: 135 })]]),
    ready: true,
  });

  it('makes the ESI contribution file for the insured people: a real Excel 97-2003 (.xls) file, every cell as text', async () => {
    withEsi();
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'ESI contribution file' }));
    await waitFor(() => expect(h.saveFile).toHaveBeenCalledTimes(1));
    expect(h.saveTextFile).not.toHaveBeenCalled();
    const [name, bytes, type] = h.saveFile.mock.calls[0] as [string, Uint8Array, string];
    expect(name).toBe('esi-contribution-2026-11.xls');
    expect(type).toBe('application/vnd.ms-excel');
    const book = XLSX.read(bytes, { type: 'array', cellNF: true });
    expect(book.SheetNames).toHaveLength(1);
    const sheet = book.Sheets[book.SheetNames[0]!]!;
    // Priya has no ESI: only Arjun is in it, under the headings.
    expect(XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, raw: true, defval: '' }).slice(1)).toEqual([['0112345678', 'Arjun Mehta', '26', '18000', '0', '']]);
    expect(sheet.A2).toMatchObject({ t: 's', v: '0112345678', z: '@' });
    expect(h.toast.success).toHaveBeenCalledWith('ESI contribution file made for 1 person.');
    expect((await screen.findByRole('button', { name: 'ESI contribution file' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('says so while the Excel file is being made, and cannot be pressed twice', async () => {
    withEsi();
    let done: (bytes: Uint8Array) => void = () => undefined;
    h.esiXls.mockImplementationOnce(() => new Promise<Uint8Array>((resolve) => { done = resolve; }));
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'ESI contribution file' }));
    const busy = await screen.findByRole('button', { name: 'Making the file…' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busy);
    expect(h.esiXls).toHaveBeenCalledTimes(1);
    done(new Uint8Array([1, 2, 3]));
    await waitFor(() => expect(h.saveFile).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('button', { name: 'ESI contribution file' })).toBeTruthy();
  });

  it('says in plain words when the Excel file could not be made, never the raw error', async () => {
    withEsi();
    h.esiXls.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://app.example/assets/xlsx-abc123.js')));
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'ESI contribution file' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledTimes(1));
    const said = String(h.toast.error.mock.calls[0]![0]);
    expect(said).not.toMatch(/xlsx|dynamically|assets|TypeError/);
    expect(h.saveFile).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'ESI contribution file' })).toBeTruthy();
  });

  it('says what is wrong instead of making a file a portal would refuse', async () => {
    h.listIndiaRun.mockResolvedValue({ staff: new Map([['u1', staff({ uan: '' })]]), figures: new Map([['i1', priyaFigures()]]), ready: true });
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'PF ECR file' }));
    expect(h.saveTextFile).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Priya Nair: the UAN must be 12 digits.');
    fireEvent.click(screen.getByRole('button', { name: 'ESI contribution file' }));
    expect(screen.getByRole('alert').textContent).toContain('Nobody on this run has ESI figures.');
  });

  it('says what to do with each file, and that the app does not file them', async () => {
    await show();
    const panel = screen.getByRole('region', { name: 'India figures' });
    expect(panel.textContent).toContain('The app does not file them');
    expect(panel.textContent).toContain('unifiedportal-emp.epfindia.gov.in');
    // The ESI file is ready for the portal as it is: nothing to copy into a template any more.
    expect(panel.textContent).toContain('Excel 97-2003 (.xls)');
    expect(panel.textContent).toContain('Upload this file on the ESIC employer portal');
    expect(panel.textContent).not.toMatch(/copy these rows|ESIC’s own template|save it as/i);
  });

  it('has no download for somebody the owner closed Export and download for', async () => {
    h.org = { ...owner(), isOwner: false, isAdmin: true, hrAccess: 'manage', partOpen: (key: string) => key !== 'action_export' };
    await show();
    expect(screen.getByRole('region', { name: 'India figures' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'PF ECR file' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'ESI contribution file' })).toBeNull();
  });
});
