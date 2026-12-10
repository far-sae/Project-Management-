// My HR: a person's own hours, leave, payslips, documents and asks to fix a
// time. Every read names the person, and the database lets each person read
// their own only (row level security, and my_payslips in
// 251_hr_self_service.sql), so nothing here can show somebody else's.
import { supabase } from './config';
import type { StoredLine } from '@/lib/payLines';
import type { PayrollItem, PayrollRun, PayrollStatus } from './payroll';
import type { PayType } from './employees';
import type { DocumentCategory, EmployeeDocument } from './hrDocuments';

type Row = Record<string, unknown>;

const num = (v: unknown, fallback = 0): number => (v == null || v === '' ? fallback : Number(v));
const text = (v: unknown): string | null => (v == null ? null : String(v));
const date = (v: unknown): Date => (v ? new Date(String(v)) : new Date(0));

// ── Hours ───────────────────────────────────────────────────────────────────

export interface MyShift {
  entryId: string;
  projectName: string | null;
  notes: string | null;
  clockedInAt: Date;
  clockedOutAt: Date | null;
  durationSeconds: number | null;
  editedAt: Date | null;
}

/** The person's own shifts that started on or after `since`, newest first. */
export async function listMyShifts(organizationId: string, userId: string, since: Date): Promise<MyShift[]> {
  const { data, error } = await supabase
    .from('time_entries')
    .select('entry_id, project_name, notes, clocked_in_at, clocked_out_at, duration_seconds, edited_at')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .gte('clocked_in_at', since.toISOString())
    .order('clocked_in_at', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as Row[]).map((row) => ({
    entryId: String(row.entry_id),
    projectName: text(row.project_name),
    notes: text(row.notes),
    clockedInAt: date(row.clocked_in_at),
    clockedOutAt: row.clocked_out_at ? date(row.clocked_out_at) : null,
    durationSeconds: row.duration_seconds == null ? null : Number(row.duration_seconds),
    editedAt: row.edited_at ? date(row.edited_at) : null,
  }));
}

export interface TimeFixRequest {
  id: string;
  entryId: string | null;
  /** `yyyy-MM-dd` */
  workDate: string;
  note: string;
  status: 'open' | 'done';
  createdAt: Date;
}

/** The person's own asks to fix a time, newest first. */
export async function listMyTimeFixRequests(organizationId: string, userId: string): Promise<TimeFixRequest[]> {
  const { data, error } = await supabase
    .from('hr_time_fix_requests')
    .select('id, entry_id, work_date, note, status, created_at')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as Row[]).map((row) => ({
    id: String(row.id),
    entryId: text(row.entry_id),
    workDate: String(row.work_date),
    note: String(row.note ?? ''),
    status: row.status === 'done' ? 'done' : 'open',
    createdAt: date(row.created_at),
  }));
}

/** "Ask to fix": a note to the owner and HR about a time of the person's own. */
export async function askToFixTime(
  organizationId: string,
  userId: string,
  input: { entryId: string | null; workDate: string; note: string },
): Promise<void> {
  const note = input.note.trim();
  if (!note) throw new Error('Please write what is wrong.');
  const { error } = await supabase.from('hr_time_fix_requests').insert({
    organization_id: organizationId,
    user_id: userId,
    entry_id: input.entryId,
    work_date: input.workDate,
    note: note.slice(0, 1000),
  });
  if (error) throw error;
}

// ── Leave ───────────────────────────────────────────────────────────────────

/** Take back one's own leave request while it is still waiting. False when it was already decided. */
export async function cancelMyLeaveRequest(id: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('cancel_my_leave_request', { p_id: id });
  if (error) throw error;
  return Boolean(data);
}

// ── Payslips ────────────────────────────────────────────────────────────────

export interface MyPayslip {
  run: PayrollRun;
  item: PayrollItem;
  lines: StoredLine[];
}

export interface MyPayDetails {
  department: string | null;
  bankLast4: string | null;
  taxIdLast4: string | null;
}

const mapRun = (row: Row): PayrollRun => ({
  runId: String(row.run_id),
  organizationId: String(row.organization_id ?? ''),
  periodStart: date(row.period_start),
  periodEnd: date(row.period_end),
  payDate: row.pay_date ? date(row.pay_date) : null,
  status: (String(row.status ?? 'draft') as PayrollStatus),
  currency: String(row.currency || 'USD').toUpperCase(),
  // A member is not shown the run's notes or the totals of everybody's pay.
  notes: null,
  totalGross: 0,
  totalReimbursement: 0,
  totalDeduction: 0,
  totalNet: 0,
  finalizedAt: row.finalized_at ? date(row.finalized_at) : null,
  paidAt: row.paid_at ? date(row.paid_at) : null,
  createdAt: date(row.created_at),
  updatedAt: date(row.updated_at),
});

const mapItem = (row: Row): PayrollItem => ({
  itemId: String(row.item_id),
  runId: String(row.run_id),
  organizationId: String(row.organization_id ?? ''),
  userId: String(row.user_id),
  userName: text(row.user_name),
  jobTitle: text(row.job_title),
  payType: (String(row.pay_type || 'hourly') as PayType),
  hourlyRate: num(row.hourly_rate),
  salaryAmount: num(row.salary_amount),
  regularHours: num(row.regular_hours),
  overtimeHours: num(row.overtime_hours),
  overtimeMultiplier: num(row.overtime_multiplier, 1.5),
  grossPay: num(row.gross_pay),
  expenseReimbursementTotal: num(row.expense_reimbursement_total),
  bonus: num(row.bonus),
  deduction: num(row.deduction),
  taxWithholding: num(row.tax_withholding),
  netPay: num(row.net_pay),
  currency: String(row.currency || 'USD').toUpperCase(),
  notes: text(row.notes),
  createdAt: date(row.created_at),
  updatedAt: date(row.updated_at),
});

const mapLine = (row: Row): StoredLine => ({
  lineId: String(row.line_id),
  label: String(row.label ?? ''),
  kind: row.kind === 'employer' ? 'employer' : 'deduction',
  amount: num(row.amount),
  position: num(row.position),
});

/** The person's own payslips of finalised and paid runs, newest first. Never a draft. */
export async function listMyPayslips(organizationId: string): Promise<{ slips: MyPayslip[]; profile: MyPayDetails | null }> {
  const { data, error } = await supabase.rpc('my_payslips', { p_org: organizationId });
  if (error) throw error;
  const body = (data ?? {}) as { slips?: Row[]; profile?: Row | null };
  const slips = (body.slips ?? [])
    .map((s) => ({
      run: mapRun((s.run ?? {}) as Row),
      item: mapItem((s.item ?? {}) as Row),
      lines: ((s.lines ?? []) as Row[]).map(mapLine),
    }))
    .filter((s) => s.run.status === 'finalized' || s.run.status === 'paid');
  const p = body.profile;
  return {
    slips,
    profile: p ? { department: text(p.department), bankLast4: text(p.bank_last4), taxIdLast4: text(p.tax_id_last4) } : null,
  };
}

// ── Documents ───────────────────────────────────────────────────────────────

/** The person's own HR documents, newest first. The files are opened through short links (getEmployeeDocumentUrl). */
export async function listMyDocuments(organizationId: string, userId: string): Promise<EmployeeDocument[]> {
  const { data, error } = await supabase
    .from('employee_documents')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as Row[]).map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    userId: String(row.user_id),
    title: String(row.title ?? ''),
    category: (String(row.category ?? 'other') as DocumentCategory),
    fileName: String(row.file_name ?? ''),
    filePath: String(row.file_path ?? ''),
    fileSize: num(row.file_size),
    fileType: text(row.file_type),
    expiresOn: text(row.expires_on),
    uploadedBy: String(row.uploaded_by ?? ''),
    createdAt: date(row.created_at),
  }));
}

// ── For the owner and HR: the asks to fix a time ─────────────────────────────

export interface TeamTimeFixRequest extends TimeFixRequest {
  userId: string;
}

/** The asks to fix a time that are still open, oldest first (the owner, admins and HR can read them). */
export async function listOpenTimeFixRequests(organizationId: string): Promise<TeamTimeFixRequest[]> {
  const { data, error } = await supabase
    .from('hr_time_fix_requests')
    .select('id, user_id, entry_id, work_date, note, status, created_at')
    .eq('organization_id', organizationId)
    .eq('status', 'open')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as Row[]).map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    entryId: text(row.entry_id),
    workDate: String(row.work_date),
    note: String(row.note ?? ''),
    status: row.status === 'done' ? 'done' : 'open',
    createdAt: date(row.created_at),
  }));
}

export interface DoneTimeFixRequest extends TeamTimeFixRequest {
  /** Who marked it done, and when (the database writes both on "Mark done"). */
  resolvedBy: string | null;
  resolvedAt: Date;
}

/**
 * The asks to fix a time that were marked done, newest first (the owner,
 * admins and HR can read them): where an ask goes after "Mark done".
 */
export async function listDoneTimeFixRequests(organizationId: string): Promise<DoneTimeFixRequest[]> {
  const { data, error } = await supabase
    .from('hr_time_fix_requests')
    .select('id, user_id, entry_id, work_date, note, status, created_at, resolved_by, resolved_at')
    .eq('organization_id', organizationId)
    .eq('status', 'done')
    .order('resolved_at', { ascending: false });
  if (error) throw error;
  return ((data ?? []) as Row[]).map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    entryId: text(row.entry_id),
    workDate: String(row.work_date),
    note: String(row.note ?? ''),
    status: 'done' as const,
    createdAt: date(row.created_at),
    resolvedBy: text(row.resolved_by),
    // One closed before who-and-when were kept: the day it was asked.
    resolvedAt: row.resolved_at ? date(row.resolved_at) : date(row.created_at),
  }));
}

/** Close an ask to fix a time once the time has been put right. */
export async function markTimeFixDone(id: string): Promise<void> {
  const { error } = await supabase.from('hr_time_fix_requests').update({ status: 'done' }).eq('id', id);
  if (error) throw error;
}
