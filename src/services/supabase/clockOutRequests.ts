/**
 * Forgot to clock out: the requests (supabase/migrations/265_clock_out_requests.sql).
 *
 * The person sends "I stopped at ..., because ..." for a shift they left open.
 * The database ends the shift at that time and keeps the request for the owner
 * and HR, who approve it, change the time, or decline it. Nothing here ends a
 * shift by itself, and nothing is written straight to the table.
 *
 * While 265 has not been run the lists are empty and nothing is asked of
 * anybody: the clock works as it did before.
 */
import { supabase } from './config';
import { logger } from '@/lib/logger';
import { allRows } from './crmHub/allRows';
import type { ClockOutRequestStatus, HeldStatus } from '@/lib/clockOutRequest';

export interface ClockOutRequest {
  id: string;
  organizationId: string;
  userId: string;
  userName: string | null;
  entryId: string;
  clockedInAt: Date;
  /** The time the person said they stopped. */
  statedOutAt: Date;
  reason: string;
  status: ClockOutRequestStatus;
  decidedBy: string | null;
  decidedByName: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  /** The end of the shift as it was approved. */
  finalOutAt: Date | null;
  createdAt: Date;
}

type Row = Record<string, unknown>;
type DbError = { code?: string; message?: string } | null | undefined;

const TABLE = 'hr_clock_out_requests';
const COLUMNS =
  'id, organization_id, user_id, user_name, entry_id, clocked_in_at, stated_out_at, reason, status, decided_by, decided_by_name, decided_at, decision_note, final_out_at, created_at';

const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const date = (v: unknown): Date | null => (v ? new Date(String(v)) : null);
const statusOf = (v: unknown): ClockOutRequestStatus => (v === 'approved' || v === 'declined' ? v : 'pending');

const mapRequest = (row: Row): ClockOutRequest => ({
  id: String(row.id),
  organizationId: String(row.organization_id),
  userId: String(row.user_id),
  userName: text(row.user_name),
  entryId: String(row.entry_id),
  clockedInAt: new Date(String(row.clocked_in_at)),
  statedOutAt: new Date(String(row.stated_out_at)),
  reason: String(row.reason ?? ''),
  status: statusOf(row.status),
  decidedBy: text(row.decided_by),
  decidedByName: text(row.decided_by_name),
  decidedAt: date(row.decided_at),
  decisionNote: text(row.decision_note),
  finalOutAt: date(row.final_out_at),
  createdAt: new Date(String(row.created_at)),
});

/** True when the table or the functions of 265 are not in the database yet. */
export function isClockOutRequestsMissing(error: DbError): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const message = error.message ?? '';
  if (!/hr_clock_out_requests|hr_request_clock_out|hr_decide_clock_out/.test(message)) return false;
  return ['PGRST205', 'PGRST202', '42P01', '42883'].includes(code) || /schema cache|does not exist/i.test(message);
}

const isLocalOrg = (organizationId: string) => organizationId.startsWith('local-');

/** What was found out about 265, kept for the visit: the table is asked once. */
let ready: boolean | null = null;

/** True once the database said the table of 265 is not there (the file has not been run). */
export const clockOutRequestsMissing = (): boolean => ready === false;

/** For tests: ask the database again. */
export const forgetClockOutRequestsReady = (): void => {
  ready = null;
};

/**
 * Whether a forgotten clock-out can be sent for approval here. False on this
 * device only (no team), and while 265 has not been run: then the clock works
 * as before and nobody is asked anything.
 */
export async function clockOutRequestsReady(organizationId: string): Promise<boolean> {
  if (isLocalOrg(organizationId)) return false;
  if (ready !== null) return ready;
  const { error } = await supabase.from(TABLE).select('id').eq('organization_id', organizationId).limit(1);
  if (!error) {
    ready = true;
    return true;
  }
  if (isClockOutRequestsMissing(error)) {
    ready = false;
    return false;
  }
  // Not known (the network, say): not asked of the person now, and looked at again next time.
  logger.warn('Clock-out requests: could not be checked', error);
  return false;
}

/**
 * "I stopped at ..., because ...": ends the person's own open shift at that
 * time and sends it to the owner and HR. The database checks the time and the
 * reason again and answers with its own sentence when it refuses.
 */
export async function sendClockOutRequest(entryId: string, stoppedAt: Date, reason: string): Promise<ClockOutRequest> {
  const { data, error } = await supabase.rpc('hr_request_clock_out', {
    p_entry: entryId,
    p_stopped_at: stoppedAt.toISOString(),
    p_reason: reason.trim(),
  });
  if (error) {
    logger.error('Failed to send a clock-out request:', error);
    throw error;
  }
  const request = (data as { request?: Row } | null)?.request;
  if (!request) throw new Error('Could not send it. Please try again.');
  ready = true;
  return mapRequest(request);
}

/** The person's own requests, newest first. Empty while 265 has not been run. */
export async function listMyClockOutRequests(organizationId: string, userId: string): Promise<ClockOutRequest[]> {
  if (isLocalOrg(organizationId)) return [];
  const { data, error } = await supabase
    .from(TABLE)
    .select(COLUMNS)
    .eq('organization_id', organizationId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    if (isClockOutRequestsMissing(error)) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map(mapRequest);
}

/**
 * The requests the owner and HR still have to look at: the ones waiting, and
 * the declined ones (their hours are not paid until somebody puts them right).
 * Oldest first. Empty while 265 has not been run.
 */
export async function listOpenClockOutRequests(organizationId: string): Promise<ClockOutRequest[]> {
  if (isLocalOrg(organizationId)) return [];
  const { data, error } = await supabase
    .from(TABLE)
    .select(COLUMNS)
    .eq('organization_id', organizationId)
    .in('status', ['pending', 'declined'])
    .order('created_at', { ascending: true })
    .limit(500);
  if (error) {
    if (isClockOutRequestsMissing(error)) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map(mapRequest);
}

/**
 * The requests that were decided, for the owner and HR to read back: who
 * approved or declined each one, and when. The newest decision first. Empty
 * while 265 has not been run.
 */
export async function listDecidedClockOutRequests(organizationId: string): Promise<ClockOutRequest[]> {
  if (isLocalOrg(organizationId)) return [];
  const { data, error } = await supabase
    .from(TABLE)
    .select(COLUMNS)
    .eq('organization_id', organizationId)
    .in('status', ['approved', 'declined'])
    .order('decided_at', { ascending: false })
    .limit(500);
  if (error) {
    if (isClockOutRequestsMissing(error)) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map(mapRequest);
}

/**
 * The shifts whose hours wait: the request is not approved yet, or was
 * declined. Shift id to state. The person sees their own; the owner and HR see
 * the team's. Empty while 265 has not been run; any other failure is thrown,
 * so pay is never worked out as if nothing waited.
 */
export async function heldShifts(organizationId: string): Promise<Map<string, HeldStatus>> {
  const held = new Map<string, HeldStatus>();
  if (isLocalOrg(organizationId)) return held;
  let rows: Row[];
  try {
    // Every page, not only the first 1,000 rows: a shift left out here would be paid.
    rows = await allRows<Row>((from, to) =>
      supabase
        .from(TABLE)
        .select('entry_id, status')
        .eq('organization_id', organizationId)
        .in('status', ['pending', 'declined'])
        .order('entry_id', { ascending: true })
        .range(from, to),
    );
  } catch (error) {
    if (isClockOutRequestsMissing(error as DbError)) return held;
    throw error;
  }
  for (const row of rows) held.set(String(row.entry_id), row.status === 'declined' ? 'declined' : 'pending');
  return held;
}

export interface ClockOutDecision {
  decision: 'approved' | 'declined';
  /** "Change the time": the right end of the shift. Left out, the time on the shift is approved. */
  finalOutAt?: Date | null;
  note?: string | null;
}

/** The owner or HR decides a request. The database checks who may, and answers with its own sentence. */
export async function decideClockOutRequest(id: string, input: ClockOutDecision): Promise<ClockOutRequest> {
  const { data, error } = await supabase.rpc('hr_decide_clock_out', {
    p_request: id,
    p_decision: input.decision,
    p_final_out: input.finalOutAt ? input.finalOutAt.toISOString() : null,
    p_note: input.note?.trim() || null,
  });
  if (error) {
    logger.error('Failed to decide a clock-out request:', error);
    throw error;
  }
  return mapRequest(data as Row);
}
