/**
 * The browser's side of buying signals and of "delete this person everywhere".
 *
 *  - The switch and its limits, the window that says what an erase removes, the
 *    erase itself and the do-not-contact list go through the server
 *    (/api/voice/signals and /api/voice/privacy): it checks who asks.
 *  - The signals themselves are read with the person's own sign-in: the
 *    database shows a signal to whoever can see the lead it is about.
 *
 * Nothing here sends an email or changes a lead.
 */
import { publicMessage } from '@/lib/publicError';
import { supabase } from '@/services/supabase/config';
import { createTask } from '@/services/supabase/crmHub/tasks';
import type { CrmTask } from '@/types/crmHub';
import type {
  DoNotContactList, EraseDone, ErasePreview, SignalKind, SignalSettings, SignalSetup, SignalStatus,
} from '../../../api/_prospect/shared/signals';

const BASE = '/api/voice/';

export const REQUEST_FAILED_MESSAGE = 'The request could not be completed. Please try again.';
export const SIGNED_OUT_MESSAGE = 'Please sign in again.';

/** A failed request to the server. `message` is the server's own sentence when it sent one. */
export class SignalsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'SignalsError';
  }
}

export const errorSentence = (err: unknown, fallback: string = REQUEST_FAILED_MESSAGE): string =>
  publicMessage(err instanceof Error ? err : null, fallback);

async function json<T>(path: string, body?: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new SignalsError(SIGNED_OUT_MESSAGE, 401);
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(BASE + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new SignalsError(REQUEST_FAILED_MESSAGE, 0);
  }
  const isJson = response.headers.get('content-type')?.includes('json');
  if (!response.ok) {
    let sentence: string | null = null;
    try {
      const reply = isJson ? await response.json() : null;
      if (typeof reply?.error === 'string' && reply.error.trim()) sentence = reply.error;
    } catch {
      sentence = null;
    }
    throw new SignalsError(sentence || REQUEST_FAILED_MESSAGE, response.status);
  }
  if (!isJson) throw new SignalsError(REQUEST_FAILED_MESSAGE, response.status);
  return (await response.json()) as T;
}

const q = (params: Record<string, string>): string => new URLSearchParams(params).toString();

// ── the switch ──────────────────────────────────────────────────────────────

export const signalSetup = (workspaceId: string): Promise<SignalSetup> => json<SignalSetup>(`signals/settings?${q({ workspaceId })}`);

export const saveSignalSettings = (workspaceId: string, settings: SignalSettings): Promise<SignalSetup> =>
  json<SignalSetup>('signals/settings', { workspaceId, ...settings });

// ── the signals ─────────────────────────────────────────────────────────────

export type Signal = {
  id: string;
  organizationId: string;
  workspaceId: string;
  kind: SignalKind;
  contactId: string | null;
  companyId: string | null;
  summary: string;
  /** Where the job posting is, for a hiring signal that has one. */
  url: string | null;
  status: SignalStatus;
  taskId: string | null;
  foundAt: string;
};

type Row = Record<string, unknown>;

/** The table is not in the database yet (the SQL was not run): there are simply no signals. */
const notSetUp = (error: { code?: string; message?: string }): boolean =>
  error.code === '42P01' || error.code === 'PGRST205' || /schema cache|does not exist|could not find/i.test(error.message ?? '');

const signalOf = (row: Row): Signal => {
  const detail = row.detail && typeof row.detail === 'object' ? (row.detail as Row) : {};
  const url = typeof detail.url === 'string' && /^https:\/\//i.test(detail.url) ? detail.url : null;
  return {
    id: String(row.id), organizationId: String(row.organization_id), workspaceId: String(row.workspace_id),
    kind: row.kind === 'hiring' ? 'hiring' : 'job_change',
    contactId: row.contact_id ? String(row.contact_id) : null, companyId: row.company_id ? String(row.company_id) : null,
    summary: String(row.summary ?? ''), url,
    status: row.status === 'task' || row.status === 'dismissed' ? row.status : 'new',
    taskId: row.task_id ? String(row.task_id) : null, foundAt: String(row.found_at ?? ''),
  };
};

export type SignalFilter = { status?: SignalStatus; contactId?: string; companyId?: string; limit?: number };

/** The signals of a workspace, newest first. An empty list before the SQL is run. */
export async function listSignals(workspaceId: string, filter: SignalFilter = {}): Promise<Signal[]> {
  let query = supabase.from('crm_signals').select('*').eq('workspace_id', workspaceId);
  if (filter.status) query = query.eq('status', filter.status);
  if (filter.contactId) query = query.eq('contact_id', filter.contactId);
  if (filter.companyId) query = query.eq('company_id', filter.companyId);
  const { data, error } = await query.order('found_at', { ascending: false }).limit(filter.limit ?? 50);
  if (error) {
    if (notSetUp(error)) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map(signalOf);
}

async function mark(id: string, patch: { status: SignalStatus; task_id?: string }, userId: string): Promise<void> {
  const { error } = await supabase.from('crm_signals').update({ ...patch, acted_by: userId, acted_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

export const dismissSignal = (id: string, userId: string): Promise<void> => mark(id, { status: 'dismissed' }, userId);

/** Tomorrow at nine in the morning, the person's own time: when a follow-up from a signal is due. */
export function followUpDue(now: Date = new Date()): string {
  const due = new Date(now);
  due.setDate(due.getDate() + 1);
  due.setHours(9, 0, 0, 0);
  return due.toISOString();
}

/**
 * "Make a task": an ordinary follow-up (CRM, Follow-ups) for the person who
 * pressed, about the lead or the company of the signal. Nothing is sent.
 */
export async function makeTaskFromSignal(signal: Signal, userId: string): Promise<CrmTask> {
  const task = await createTask({
    organizationId: signal.organizationId, workspaceId: signal.workspaceId, projectId: null,
    title: signal.summary.slice(0, 200), description: 'From buying signals. Nothing was sent to this person.',
    dueDate: followUpDue(), priority: 'medium', assignedTo: userId, contactId: signal.contactId, companyId: signal.companyId,
  }, userId, { actorId: userId });
  await mark(signal.id, { status: 'task', task_id: task.id }, userId);
  return task;
}

// ── delete this person everywhere ───────────────────────────────────────────

export const erasePreview = (workspaceId: string, contactId: string): Promise<ErasePreview> =>
  json<ErasePreview>(`privacy/preview?${q({ workspaceId, contactId })}`);

export const erasePersonEverywhere = (workspaceId: string, contactId: string, confirm: string): Promise<EraseDone> =>
  json<EraseDone>('privacy/erase', { workspaceId, contactId, confirm });

export const doNotContactList = (workspaceId: string): Promise<DoNotContactList> => json<DoNotContactList>(`privacy/list?${q({ workspaceId })}`);
