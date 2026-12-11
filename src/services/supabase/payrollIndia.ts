// India payroll (payroll_india_staff and payroll_india_figures, migration
// 278): a person's UAN, ESIC number and what applies to them, and the PF and
// ESI figures of a payslip. Only the owner and people given "Payroll tax and
// filing" can read or write them: the database refuses everybody else.
import { supabase } from '@/services/supabase/config';
import type { PayrollItem } from '@/services/supabase/payroll';
import { EMPTY_INDIA_STAFF, indiaStaffProblems, type IndiaFigures, type IndiaStaff } from '@/lib/indiaPayroll';
import { PAYROLL_TAX_NOT_SET_UP_MESSAGE, notSetUp } from '@/services/supabase/payrollTax';

type Row = Record<string, unknown>;
const n = (value: unknown): number => Number(value) || 0;
const whole = (value: number): number => Math.max(0, Math.round(Number(value) || 0));

const staffOf = (row: Row): IndiaStaff => ({
  uan: String(row.uan ?? ''), pfMemberId: String(row.pf_member_id ?? ''), esicIpNumber: String(row.esic_ip_number ?? ''),
  pfApplicable: row.pf_applicable !== false, epsMember: row.eps_member !== false, esiApplicable: row.esi_applicable === true,
});

const figuresOf = (row: Row): IndiaFigures => ({
  grossWages: n(row.gross_wages), epfWages: n(row.epf_wages), epsWages: n(row.eps_wages), edliWages: n(row.edli_wages),
  epfEe: n(row.epf_ee), epsEr: n(row.eps_er), epfErDiff: n(row.epf_er_diff), ncpDays: n(row.ncp_days), refundOfAdvances: n(row.refund_of_advances),
  esiDays: n(row.esi_days), esiWages: n(row.esi_wages), esiReasonCode: n(row.esi_reason_code),
  esiLastWorkingDay: typeof row.esi_last_working_day === 'string' ? row.esi_last_working_day.slice(0, 10) : null,
  esiIpContribution: n(row.esi_ip_contribution),
});

export interface IndiaRunData {
  /** By person. */
  staff: Map<string, IndiaStaff>;
  /** By payslip. */
  figures: Map<string, IndiaFigures>;
  /** False when the tables are not there yet (and for an organisation kept in the browser only). */
  ready: boolean;
}

/** The India details of the people on a run and the figures of its payslips. */
export async function listIndiaRun(organizationId: string, runId: string, userIds: string[]): Promise<IndiaRunData> {
  const out: IndiaRunData = { staff: new Map(), figures: new Map(), ready: true };
  if (organizationId.startsWith('local-')) return { ...out, ready: false };
  const figures = await supabase.from('payroll_india_figures').select('*').eq('organization_id', organizationId).eq('run_id', runId);
  if (figures.error) {
    if (notSetUp(figures.error)) return { ...out, ready: false };
    throw figures.error;
  }
  for (const row of (figures.data ?? []) as Row[]) out.figures.set(String(row.item_id), figuresOf(row));
  if (userIds.length === 0) return out;
  const staff = await supabase.from('payroll_india_staff').select('*').eq('organization_id', organizationId).in('user_id', userIds);
  if (staff.error) {
    if (notSetUp(staff.error)) return { ...out, ready: false };
    throw staff.error;
  }
  for (const row of (staff.data ?? []) as Row[]) out.staff.set(String(row.user_id), staffOf(row));
  return out;
}

/** Saves one person's India details (kept with the person, for every run). */
export async function saveIndiaStaff(organizationId: string, userId: string, staff: IndiaStaff): Promise<void> {
  const clean: IndiaStaff = {
    ...EMPTY_INDIA_STAFF, ...staff,
    uan: staff.uan.replace(/\s+/g, ''), pfMemberId: staff.pfMemberId.trim(), esicIpNumber: staff.esicIpNumber.replace(/\s+/g, ''),
  };
  if (Object.keys(indiaStaffProblems(clean)).length > 0) throw new Error('Some numbers do not have the right format. Check them and save again.');
  const { error } = await supabase.from('payroll_india_staff').upsert({
    organization_id: organizationId, user_id: userId, uan: clean.uan, pf_member_id: clean.pfMemberId, esic_ip_number: clean.esicIpNumber,
    pf_applicable: clean.pfApplicable, eps_member: clean.epsMember, esi_applicable: clean.esiApplicable,
  }, { onConflict: 'organization_id,user_id' });
  if (error) {
    if (notSetUp(error)) throw new Error(PAYROLL_TAX_NOT_SET_UP_MESSAGE);
    throw error;
  }
}

/** Saves the India figures of one payslip (new, or over the ones it had). */
export async function saveIndiaFigures(item: Pick<PayrollItem, 'itemId' | 'runId' | 'organizationId' | 'userId'>, f: IndiaFigures): Promise<void> {
  const { error } = await supabase.from('payroll_india_figures').upsert({
    item_id: item.itemId, run_id: item.runId, organization_id: item.organizationId, user_id: item.userId,
    gross_wages: whole(f.grossWages), epf_wages: whole(f.epfWages), eps_wages: whole(f.epsWages), edli_wages: whole(f.edliWages),
    epf_ee: whole(f.epfEe), eps_er: whole(f.epsEr), epf_er_diff: whole(f.epfErDiff), ncp_days: Math.min(31, whole(f.ncpDays)),
    refund_of_advances: whole(f.refundOfAdvances), esi_days: Math.min(31, Math.max(0, Math.ceil((Number(f.esiDays) || 0) - 1e-9))),
    esi_wages: Math.max(0, Math.round((Number(f.esiWages) || 0) * 100) / 100),
    esi_reason_code: Math.min(13, whole(f.esiReasonCode)),
    esi_last_working_day: f.esiLastWorkingDay && /^\d{4}-\d{2}-\d{2}$/.test(f.esiLastWorkingDay) ? f.esiLastWorkingDay : null,
    esi_ip_contribution: whole(f.esiIpContribution),
  }, { onConflict: 'item_id' });
  if (error) {
    if (notSetUp(error)) throw new Error(PAYROLL_TAX_NOT_SET_UP_MESSAGE);
    throw error;
  }
}
