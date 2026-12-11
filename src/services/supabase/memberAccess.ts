// Reading and changing which pages people see (table org_member_access).
// The database lets a person read their own rows, and the owner and admins
// read all rows of their organisation. Only the owner changes them
// (supabase/migrations/242_owner_controls_access.sql), except the AI switches
// of a member or a viewer, and the parts that are given (buyer groups, payroll
// tax), which an admin who has them may set too (262_ai_access_by_admins.sql,
// 275_buyer_groups.sql).
import { supabase } from '@/services/supabase/config';
import {
  ACCESS_AREAS, ACCESS_NOT_SET_UP_MESSAGE, ADMIN_GIVABLE_KEYS, OLD_BOOKING_PART, isAccessKey, isAccessLevel, isPartKey, withBookingCarriedOver,
  type AccessArea, type AccessLevel, type MemberAccess,
} from '@/lib/memberAccess';

type Row = Record<string, unknown>;
type DbError = { code?: string; message?: string } | null;

/** The table is not there, or does not know "off" yet: the SQL of the latest update has not been run. */
const notSetUp = (error: DbError): boolean =>
  Boolean(error && (error.code === '42P01' || error.code === 'PGRST205' || error.code === '23514' || /does not exist|schema cache|level_check/i.test(error.message ?? '')));

/**
 * The rows of one person as the app uses them: only pages and parts it knows.
 * Booking was a part of the CRM once: somebody whose rows are from then has
 * Booking as they had it (withBookingCarriedOver), so nothing changes for them
 * before the database has copied it too (migration 284).
 */
const accessOf = (rows: Row[]): MemberAccess => {
  const read: Record<string, AccessLevel> = {};
  for (const r of rows) if (typeof r.area === 'string' && isAccessLevel(r.level)) read[r.area] = r.level;
  const out: MemberAccess = {};
  for (const [area, level] of Object.entries(withBookingCarriedOver(read))) if (isAccessKey(area)) out[area as AccessArea] = level;
  return out;
};

/** The pages chosen for one person in this organisation. Nothing when the table is not there yet, or on any failure. */
export async function loadMyAccess(organizationId: string, userId: string): Promise<MemberAccess> {
  const { data, error } = await supabase.from('org_member_access').select('area, level').eq('organization_id', organizationId).eq('user_id', userId);
  return error ? {} : accessOf((data ?? []) as Row[]);
}

export type OrgAccess = {
  /** False when the database cannot keep pages for one person yet. */
  ready: boolean;
  /** By the person's id. */
  byUser: Record<string, MemberAccess>;
};

/** The pages chosen for every person of the organisation. For the owner and admins. */
export async function loadOrgAccess(organizationId: string): Promise<OrgAccess> {
  const { data, error } = await supabase.from('org_member_access').select('user_id, area, level').eq('organization_id', organizationId);
  if (error) {
    if (notSetUp(error)) return { ready: false, byUser: {} };
    throw new Error('The pages of your people could not be read. Please try again.');
  }
  const rowsOf: Record<string, Row[]> = {};
  for (const r of (data ?? []) as Row[]) {
    const id = typeof r.user_id === 'string' ? r.user_id : '';
    if (id) (rowsOf[id] ??= []).push(r);
  }
  const byUser: Record<string, MemberAccess> = {};
  for (const [id, rows] of Object.entries(rowsOf)) {
    const access = accessOf(rows);
    if (Object.keys(access).length) byUser[id] = access;
  }
  return { ready: true, byUser };
}

const failure = (error: DbError): Error => {
  if (notSetUp(error)) return new Error(ACCESS_NOT_SET_UP_MESSAGE);
  return new Error(error?.code === '42501' ? 'Only the owner can change what a person sees.' : 'The pages could not be saved. Please try again.');
};

/**
 * Keeps the pages of one member: a row for every page, on or off, so what the
 * owner chose is exactly what the person gets. Only the owner is let through.
 */
export async function saveMemberPages(
  organizationId: string, userId: string, pages: Record<AccessArea, AccessLevel>, grantedBy?: string,
  /** The parts of pages (tabs and windows) by key: 'off' closes one, 'use' opens it again. */
  parts?: Record<string, AccessLevel>,
): Promise<void> {
  const now = new Date().toISOString();
  const row = (area: string, level: AccessLevel) => ({ organization_id: organizationId, user_id: userId, area, level, granted_by: grantedBy ?? null, updated_at: now });
  const rows = [
    ...ACCESS_AREAS.map((area) => row(area, isAccessLevel(pages[area]) ? pages[area] : 'off')),
    ...Object.entries(parts ?? {}).filter(([key, level]) => isPartKey(key) && isAccessLevel(level)).map(([key, level]) => row(key, level)),
  ];
  const { error } = await supabase.from('org_member_access').upsert(rows, { onConflict: 'organization_id,user_id,area' });
  if (error) throw failure(error);
}

/** Takes away everything that was chosen for one person: they are a standard member again. */
export async function clearMemberPages(organizationId: string, userId: string): Promise<void> {
  const { error } = await supabase.from('org_member_access').delete().eq('organization_id', organizationId).eq('user_id', userId);
  if (error) throw failure(error);
}

/**
 * Keeps what the owner closed for one admin. An admin has every page and part
 * until one is closed, so only the closed ones get a row ('off'); the rows of
 * those that are open again are taken away. HR is the other way round, and so
 * is payroll tax: an admin has it only with a row that gives it (`given`),
 * like a member. Only the owner is let through.
 */
export async function saveAdminPages(
  organizationId: string, userId: string, closed: string[], open: string[], grantedBy?: string,
  given: Partial<Record<string, AccessLevel>> = {},
): Promise<void> {
  const now = new Date().toISOString();
  const shut = [...new Set(closed.filter(isAccessKey))];
  const giving = Object.entries(given).filter(([key, level]) => isAccessKey(key) && (level === 'use' || level === 'manage') && !shut.includes(key)) as Array<[string, AccessLevel]>;
  if (shut.length || giving.length) {
    const rows = [
      ...shut.map((area) => ({ organization_id: organizationId, user_id: userId, area, level: 'off' as AccessLevel, granted_by: grantedBy ?? null, updated_at: now })),
      ...giving.map(([area, level]) => ({ organization_id: organizationId, user_id: userId, area, level, granted_by: grantedBy ?? null, updated_at: now })),
    ];
    const { error } = await supabase.from('org_member_access').upsert(rows, { onConflict: 'organization_id,user_id,area' });
    if (error) throw failure(error);
  }
  const opened = [...new Set(open.filter((key) => isAccessKey(key) && !shut.includes(key) && !giving.some(([g]) => g === key)))];
  // Booking opened again: a row from when it was a part of the CRM must not close it again.
  if (opened.includes('booking')) opened.push(OLD_BOOKING_PART);
  if (opened.length) {
    const { error } = await supabase.from('org_member_access').delete().eq('organization_id', organizationId).eq('user_id', userId).in('area', opened);
    if (error) throw failure(error);
  }
}

/**
 * The switches of one member or viewer that are off until given, as an admin
 * (or the owner) sets them on Team -> Pages: the AI page and each agent, buyer
 * groups and lookalikes, and payroll tax. A switch turned on gets a row 'use',
 * one turned off loses its row. Only these keys are written: the database lets
 * an admin write nothing else, and only what the admin has themselves
 * (262_ai_access_by_admins.sql, 275_buyer_groups.sql).
 */
export async function saveGivenParts(organizationId: string, userId: string, give: string[], take: string[], grantedBy?: string): Promise<void> {
  const now = new Date().toISOString();
  const giving = [...new Set(give.filter((k) => ADMIN_GIVABLE_KEYS.includes(k)))];
  const taking = [...new Set(take.filter((k) => ADMIN_GIVABLE_KEYS.includes(k) && !giving.includes(k)))];
  if (giving.length) {
    const rows = giving.map((area) => ({ organization_id: organizationId, user_id: userId, area, level: 'use' as AccessLevel, granted_by: grantedBy ?? null, updated_at: now }));
    const { error } = await supabase.from('org_member_access').upsert(rows, { onConflict: 'organization_id,user_id,area' });
    if (error) throw failure(error);
  }
  if (taking.length) {
    const { error } = await supabase.from('org_member_access').delete().eq('organization_id', organizationId).eq('user_id', userId).in('area', taking);
    if (error) throw failure(error);
  }
}

/** The name it had while an admin could set only the AI switches. */
export const saveAiParts = saveGivenParts;
