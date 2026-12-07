// "Has left": the people who no longer work in the team, kept for HR. The
// owner writes a row (record_hr_leaver in 254_hr_leavers.sql) and then the
// person is taken out of the team the way the Team page does it
// (removeOrganizationMember). Their payslips, hours, leave and documents are
// never deleted: the law asks a company to keep payroll records.
import { supabase } from './config';
import { removeOrganizationMember, type RemoveOrganizationMemberSummary } from './organizations';
import { fixTimeEntry } from './timeEntries';
import { LEFT_REASON } from '@/lib/formerStaff';

type Row = Record<string, unknown>;

export interface HrLeaver {
  id: string;
  organizationId: string;
  userId: string;
  displayName: string;
  email: string | null;
  /** The job title they had when they left. */
  jobTitle: string | null;
  /** The last working day, `yyyy-MM-dd`. */
  leftOn: string;
  note: string | null;
  recordedAt: Date;
}

const text = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

/** The table is not there yet (254 not run): there is simply nobody to list. */
const notThereYet = (error: { code?: string; message?: string } | null): boolean =>
  Boolean(error && (error.code === '42P01' || error.code === 'PGRST205' || /could not find the table|does not exist/i.test(error.message ?? '')));

/** The people who left, the most recent last day first. The owner and the people with HR can read them. */
export async function listHrLeavers(organizationId: string): Promise<HrLeaver[]> {
  const { data, error } = await supabase
    .from('hr_leavers')
    .select('id, organization_id, user_id, display_name, email, job_title, left_on, note, recorded_at')
    .eq('organization_id', organizationId)
    .order('left_on', { ascending: false });
  if (error) {
    if (notThereYet(error)) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    displayName: String(row.display_name ?? '') || String(row.email ?? '') || 'Former staff',
    email: text(row.email),
    jobTitle: text(row.job_title),
    leftOn: String(row.left_on ?? ''),
    note: text(row.note),
    recordedAt: row.recorded_at ? new Date(String(row.recorded_at)) : new Date(0),
  }));
}

/** A shift of a person with no clock-out yet. */
export interface OpenShiftOf {
  entryId: string;
  clockedInAt: Date;
}

/**
 * The person's shift in this team that has no clock-out, the latest if there
 * are more; null when there is none. Throws when it cannot be read, so the
 * owner is never told "no open shift" by mistake.
 */
export async function findOpenShift(organizationId: string, userId: string): Promise<OpenShiftOf | null> {
  const { data, error } = await supabase
    .from('time_entries')
    .select('entry_id, clocked_in_at')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .is('clocked_out_at', null)
    .order('clocked_in_at', { ascending: false })
    .limit(1);
  if (error) throw error;
  const row = ((data ?? []) as Row[])[0];
  return row ? { entryId: String(row.entry_id), clockedInAt: new Date(String(row.clocked_in_at)) } : null;
}

/**
 * The owner says a person has left. When they are still on the clock, their
 * shift is closed first at the time the owner chose (hr_fix_time_entry, the
 * reason "Left the company"; nothing is ever closed by itself). Then their row
 * is kept (so their name is kept while they are still in the team), then they
 * are taken out of the team with the same call as "Remove from organization"
 * on the Team page. When a step fails, nothing after it happens.
 */
export async function markAsLeft(
  organizationId: string,
  userId: string,
  input: { leftOn: string; note: string; openShift?: { entryId: string; clockedInAt: Date; clockedOutAt: Date } },
): Promise<RemoveOrganizationMemberSummary> {
  if (input.openShift) {
    await fixTimeEntry(organizationId, input.openShift.entryId, {
      clockedInAt: input.openShift.clockedInAt,
      clockedOutAt: input.openShift.clockedOutAt,
      reason: LEFT_REASON,
    });
  }
  const { error } = await supabase.rpc('record_hr_leaver', {
    p_org: organizationId,
    p_user: userId,
    p_left_on: input.leftOn || null,
    p_note: input.note.trim() || null,
  });
  if (error) throw new Error(error.message || 'Could not save that this person has left.');
  return removeOrganizationMember(organizationId, userId);
}

/** One payslip of a person, as the list of a former member shows it. */
export interface PastPayslip {
  itemId: string;
  runId: string;
  /** `yyyy-MM-dd` */
  periodStart: string;
  periodEnd: string;
  payDate: string | null;
  status: string;
  grossPay: number;
  netPay: number;
  currency: string;
}

/**
 * The payslips of one person from pay runs that were finalised or paid, the
 * newest first. Only somebody who may see pay gets any (the database says so).
 */
export async function listPayslipsOf(organizationId: string, userId: string): Promise<PastPayslip[]> {
  const { data: items, error } = await supabase
    .from('payroll_items')
    .select('item_id, run_id, gross_pay, net_pay, currency')
    .eq('organization_id', organizationId)
    .eq('user_id', userId);
  if (error) throw error;
  const list = (items ?? []) as Row[];
  if (list.length === 0) return [];
  const { data: runs, error: runError } = await supabase
    .from('payroll_runs')
    .select('run_id, period_start, period_end, pay_date, status, currency')
    .eq('organization_id', organizationId)
    .in('run_id', [...new Set(list.map((i) => String(i.run_id)))]);
  if (runError) throw runError;
  const byId = new Map(((runs ?? []) as Row[]).map((r) => [String(r.run_id), r]));
  return list
    .map((item) => ({ item, run: byId.get(String(item.run_id)) }))
    .filter(({ run }) => run && (run.status === 'finalized' || run.status === 'paid'))
    .map(({ item, run }) => ({
      itemId: String(item.item_id),
      runId: String(item.run_id),
      periodStart: String(run!.period_start ?? ''),
      periodEnd: String(run!.period_end ?? ''),
      payDate: text(run!.pay_date),
      status: String(run!.status),
      grossPay: Number(item.gross_pay ?? 0),
      netPay: Number(item.net_pay ?? 0),
      currency: String(item.currency || run!.currency || 'USD').toUpperCase(),
    }))
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart));
}
