// Pay lines of payslips (payroll_lines, migration 223): reading them for a
// run, saving one payslip's, and gathering the payslips of a pay year so the
// year-to-date can be added up. For any country: see src/lib/payLines.ts.
import { supabase } from '@/services/supabase/config';
import { getPayrollRun, getPayrollRuns, type PayrollItem, type PayrollRun } from '@/services/supabase/payroll';
import { payDayOf } from '@/services/supabase/payrollUk';
import { lineChanges, payYearOf, type LinePayslip, type PayLine, type StoredLine } from '@/lib/payLines';

type Row = Record<string, unknown>;

/** The table is not in the database yet: the SQL has not been run. */
const notSetUp = (error: { code?: string; message?: string }): boolean =>
  error.code === '42P01' || error.code === 'PGRST205' || /schema cache|does not exist/i.test(error.message ?? '');

export const PAY_LINES_NOT_SET_UP_MESSAGE = 'This needs a newer database. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';

const map = (row: Row): StoredLine => ({
  lineId: String(row.line_id), label: String(row.label ?? ''), kind: row.kind === 'employer' ? 'employer' : 'deduction',
  amount: Number(row.amount) || 0, position: Number(row.position) || 0,
});

/**
 * The lines of the payslips of some runs, by payslip, in the order they were
 * typed. `ready` is false when the table is not there yet (and for an
 * organisation kept in the browser only): the page then says the lines are
 * not switched on.
 */
export async function listPayLines(organizationId: string, runIds: string[]): Promise<{ byItem: Map<string, StoredLine[]>; ready: boolean }> {
  const byItem = new Map<string, StoredLine[]>();
  if (organizationId.startsWith('local-')) return { byItem, ready: false };
  if (runIds.length === 0) return { byItem, ready: true };
  const { data, error } = await supabase.from('payroll_lines').select('*').in('run_id', runIds).order('position', { ascending: true });
  if (error) {
    if (notSetUp(error)) return { byItem, ready: false };
    throw error;
  }
  for (const row of (data ?? []) as Row[]) {
    const key = String(row.item_id);
    byItem.set(key, [...(byItem.get(key) ?? []), map(row)]);
  }
  return { byItem, ready: true };
}

/**
 * Makes the kept lines of one payslip the ones given: a changed line is
 * changed, a new one added, one that is gone removed. `stored` is what the
 * payslip had when the window was opened.
 */
export async function savePayLines(
  item: Pick<PayrollItem, 'itemId' | 'runId' | 'organizationId' | 'userId'>, stored: StoredLine[], lines: PayLine[],
): Promise<void> {
  const changes = lineChanges(stored, lines);
  const stop = (error: { code?: string; message?: string } | null): void => {
    if (!error) return;
    if (notSetUp(error)) throw new Error(PAY_LINES_NOT_SET_UP_MESSAGE);
    throw error;
  };
  const now = new Date().toISOString();
  // Removing comes first: a line that changed its kind is a removal and an addition of the same name.
  if (changes.remove.length > 0) stop((await supabase.from('payroll_lines').delete().in('line_id', changes.remove)).error);
  for (const line of changes.change) {
    stop((await supabase.from('payroll_lines').update({ label: line.label, amount: line.amount, position: line.position, updated_at: now }).eq('line_id', line.lineId)).error);
  }
  if (changes.add.length > 0) {
    stop((await supabase.from('payroll_lines').insert(changes.add.map((line) => ({
      item_id: item.itemId, run_id: item.runId, organization_id: item.organizationId, user_id: item.userId,
      label: line.label, kind: line.kind, amount: line.amount, position: line.position,
    })))).error);
  }
}

/** One payslip of a run with its lines, as the sums read it. */
export function linePayslipOf(run: PayrollRun, item: PayrollItem, lines: PayLine[] | undefined): LinePayslip {
  return {
    userId: item.userId, name: item.userName?.trim() || 'Unknown', payDate: payDayOf(run),
    grossPay: item.grossPay, taxPaid: item.taxWithholding, netPay: item.netPay, lines: lines ?? [],
  };
}

/**
 * Every payslip that counts toward the year to date of `run`: the payslips of
 * the finalised and paid runs of the same pay year that pay on or before it,
 * and the run's own. `start` is the day the pay year starts on ("07-01").
 */
export async function yearLinePayslips(organizationId: string, run: PayrollRun, start: string): Promise<LinePayslip[]> {
  const payDay = payDayOf(run);
  const year = payYearOf(payDay, start);
  const runs = (await getPayrollRuns(organizationId)).filter((r) => {
    if (r.runId === run.runId) return true;
    const at = payDayOf(r);
    return r.status !== 'draft' && at >= year.start && at <= payDay;
  });
  const loaded = await Promise.all(runs.map((r) => getPayrollRun(organizationId, r.runId)));
  const { byItem } = await listPayLines(organizationId, runs.map((r) => r.runId));
  const out: LinePayslip[] = [];
  for (const one of loaded) {
    if (!one.run) continue;
    for (const item of one.items) out.push(linePayslipOf(one.run, item, byItem.get(item.itemId)));
  }
  return out;
}
