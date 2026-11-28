// UK payroll figures of payslips (payroll_uk_figures, migration 222): reading
// them for a run, saving one payslip's, and gathering the payslips of a tax
// year so the year-to-date can be added up.
import { supabase } from '@/services/supabase/config';
import { getPayrollRun, getPayrollRuns, type PayrollItem, type PayrollRun } from '@/services/supabase/payroll';
import { EMPTY_UK_FIGURES, taxYearOf, type UkFigures, type UkPayslip } from '@/lib/ukPayroll';

type Row = Record<string, unknown>;
const n = (value: unknown): number => Number(value) || 0;

const map = (row: Row): UkFigures => ({
  payrollId: String(row.payroll_id ?? ''), niCategory: String(row.ni_category ?? 'A') || 'A',
  taxablePay: n(row.taxable_pay), nicablePay: n(row.nicable_pay), employeeNi: n(row.employee_ni), employerNi: n(row.employer_ni),
  employeePension: n(row.employee_pension), employerPension: n(row.employer_pension), studentLoan: n(row.student_loan),
  postgraduateLoan: n(row.postgraduate_loan), mileageClaim: n(row.mileage_claim), smp: n(row.smp), ssp: n(row.ssp), ospp: n(row.ospp),
  aspp: n(row.aspp), sap: n(row.sap), sncp: n(row.sncp), spbp: n(row.spbp), spbpNire: n(row.spbp_nire),
  atLel: n(row.at_lel), lelToPt: n(row.lel_to_pt), ptToUel: n(row.pt_to_uel),
});

/** The table is not in the database yet: the SQL has not been run. */
const notSetUp = (error: { code?: string; message?: string }): boolean =>
  error.code === '42P01' || error.code === 'PGRST205' || /schema cache|does not exist/i.test(error.message ?? '');

export const UK_FIGURES_NOT_SET_UP_MESSAGE = 'This needs a newer database. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';

/**
 * The UK figures of the payslips of some runs, by payslip. `ready` is false
 * when the table is not there yet (and for an organisation kept in the
 * browser only): the page then says the figures are not switched on.
 */
export async function listUkFigures(organizationId: string, runIds: string[]): Promise<{ byItem: Map<string, UkFigures>; ready: boolean }> {
  const byItem = new Map<string, UkFigures>();
  if (organizationId.startsWith('local-')) return { byItem, ready: false };
  if (runIds.length === 0) return { byItem, ready: true };
  const { data, error } = await supabase.from('payroll_uk_figures').select('*').in('run_id', runIds);
  if (error) {
    if (notSetUp(error)) return { byItem, ready: false };
    throw error;
  }
  for (const row of (data ?? []) as Row[]) byItem.set(String(row.item_id), map(row));
  return { byItem, ready: true };
}

/** Saves the UK figures of one payslip (new, or over the ones it had). */
export async function saveUkFigures(item: Pick<PayrollItem, 'itemId' | 'runId' | 'organizationId' | 'userId'>, f: UkFigures): Promise<void> {
  const { error } = await supabase.from('payroll_uk_figures').upsert({
    item_id: item.itemId, run_id: item.runId, organization_id: item.organizationId, user_id: item.userId,
    payroll_id: f.payrollId.trim().slice(0, 40), ni_category: (f.niCategory || 'A').trim().toUpperCase().slice(0, 1) || 'A',
    taxable_pay: f.taxablePay, nicable_pay: f.nicablePay, employee_ni: f.employeeNi, employer_ni: f.employerNi,
    employee_pension: f.employeePension, employer_pension: f.employerPension, student_loan: f.studentLoan, postgraduate_loan: f.postgraduateLoan,
    mileage_claim: f.mileageClaim, smp: f.smp, ssp: f.ssp, ospp: f.ospp, aspp: f.aspp, sap: f.sap, sncp: f.sncp, spbp: f.spbp, spbp_nire: f.spbpNire,
    at_lel: f.atLel, lel_to_pt: f.lelToPt, pt_to_uel: f.ptToUel, updated_at: new Date().toISOString(),
  }, { onConflict: 'item_id' });
  if (error) {
    if (notSetUp(error)) throw new Error(UK_FIGURES_NOT_SET_UP_MESSAGE);
    throw error;
  }
}

const two = (value: number): string => String(value).padStart(2, '0');
const day = (date: Date): string => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

/** The day a run pays: its pay date, or the last day of its period when none is set. */
export const payDayOf = (run: Pick<PayrollRun, 'payDate' | 'periodEnd'>): string => day(run.payDate ?? run.periodEnd);

/** One payslip of a run with its figures, as the sums read it. */
export function ukPayslipOf(run: PayrollRun, item: PayrollItem, figures: UkFigures | undefined): UkPayslip {
  return {
    userId: item.userId, name: item.userName?.trim() || 'Unknown', payDate: payDayOf(run), periodStart: day(run.periodStart), periodEnd: day(run.periodEnd),
    grossPay: item.grossPay, taxPaid: item.taxWithholding, expensesClaim: item.expenseReimbursementTotal, figures: figures ?? { ...EMPTY_UK_FIGURES },
  };
}

/**
 * Every payslip that counts toward the year to date of `run`: the payslips of
 * the finalised and paid runs of the same tax year that pay on or before it,
 * and the run's own.
 */
export async function yearPayslips(organizationId: string, run: PayrollRun): Promise<UkPayslip[]> {
  const payDay = payDayOf(run);
  const year = taxYearOf(payDay);
  const runs = (await getPayrollRuns(organizationId)).filter((r) => {
    if (r.runId === run.runId) return true;
    const at = payDayOf(r);
    return r.status !== 'draft' && at >= year.start && at <= payDay;
  });
  const loaded = await Promise.all(runs.map((r) => getPayrollRun(organizationId, r.runId)));
  const { byItem } = await listUkFigures(organizationId, runs.map((r) => r.runId));
  const out: UkPayslip[] = [];
  for (const one of loaded) {
    if (!one.run) continue;
    for (const item of one.items) out.push(ukPayslipOf(one.run, item, byItem.get(item.itemId)));
  }
  return out;
}
