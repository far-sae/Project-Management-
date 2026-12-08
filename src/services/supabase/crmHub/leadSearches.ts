// Saved searches of Find leads (crm_lead_searches, migration 226): a name and
// the filters, kept for a workspace, with the settings for running a search by
// itself. Only the owner and admins can read or write them (the database says
// so too).
import { supabase } from '@/services/supabase/config';
import type { ProspectFilters } from '../../../../api/_prospect/shared/types';

export const SEARCH_NAME_MAX = 80;
/** The most new people a day one search can add by itself (the database's limit too). */
export const AUTO_DAILY_MAX = 50;

export interface LeadSearch {
  id: string;
  name: string;
  /** As it was saved. Read it through filtersToForm(): an old one may lack newer filters. */
  filters: ProspectFilters;
  autoEnabled: boolean;
  autoDailyLimit: number;
  autoCategory: string;
  /** The daily run checks the new people's phone numbers too (1 credit each). Migration 256; off before it. */
  autoCheckPhones: boolean;
  lastRunAt: Date | null;
  lastRunAdded: number;
  lastRunNote: string;
  totalAdded: number;
}

type Row = Record<string, unknown>;

const map = (row: Row): LeadSearch => ({
  id: String(row.id), name: String(row.name ?? ''), filters: (row.filters ?? {}) as ProspectFilters,
  autoEnabled: row.auto_enabled === true, autoDailyLimit: Number(row.auto_daily_limit) || 10, autoCategory: String(row.auto_category ?? ''),
  autoCheckPhones: row.auto_check_phones === true,
  lastRunAt: row.last_run_at ? new Date(String(row.last_run_at)) : null, lastRunAdded: Number(row.last_run_added) || 0,
  lastRunNote: String(row.last_run_note ?? ''), totalAdded: Number(row.total_added) || 0,
});

/** The table is not in the database yet: the SQL has not been run. */
const notSetUp = (error: { code?: string; message?: string }): boolean =>
  error.code === '42P01' || error.code === 'PGRST205' || /schema cache|does not exist/i.test(error.message ?? '');

export const SEARCHES_NOT_SET_UP_MESSAGE = 'Saving searches needs a newer database. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';
export const SEARCH_NAME_TAKEN_MESSAGE = 'There is already a saved search with that name. Choose another name.';

/** The workspace's saved searches, A to Z. `ready` is false when the table is not there yet. */
export async function listLeadSearches(workspaceId: string): Promise<{ searches: LeadSearch[]; ready: boolean }> {
  const { data, error } = await supabase.from('crm_lead_searches').select('*').eq('workspace_id', workspaceId).order('name', { ascending: true });
  if (error) {
    if (notSetUp(error)) return { searches: [], ready: false };
    throw error;
  }
  return { searches: ((data ?? []) as Row[]).map(map), ready: true };
}

const fail = (error: { code?: string; message?: string }): never => {
  if (notSetUp(error)) throw new Error(SEARCHES_NOT_SET_UP_MESSAGE);
  // 23505: the name is taken in this workspace.
  if (error.code === '23505') throw new Error(SEARCH_NAME_TAKEN_MESSAGE);
  throw error;
};

/** Saves a search under a new name. */
export async function createLeadSearch(organizationId: string, workspaceId: string, name: string, filters: ProspectFilters): Promise<LeadSearch> {
  const { data, error } = await supabase
    .from('crm_lead_searches')
    .insert({ organization_id: organizationId, workspace_id: workspaceId, name: name.trim().slice(0, SEARCH_NAME_MAX), filters })
    .select('*').single();
  if (error) fail(error);
  return map(data as Row);
}

/** Changes a saved search: its filters, its name, or how it runs by itself. Only what is given is changed. */
export async function updateLeadSearch(
  id: string,
  patch: { name?: string; filters?: ProspectFilters; autoEnabled?: boolean; autoDailyLimit?: number; autoCategory?: string; autoCheckPhones?: boolean },
): Promise<LeadSearch> {
  const row: Row = { updated_at: new Date().toISOString() };
  if (patch.name !== undefined) row.name = patch.name.trim().slice(0, SEARCH_NAME_MAX);
  if (patch.filters !== undefined) row.filters = patch.filters;
  if (patch.autoEnabled !== undefined) row.auto_enabled = patch.autoEnabled;
  if (patch.autoDailyLimit !== undefined) row.auto_daily_limit = Math.min(AUTO_DAILY_MAX, Math.max(1, Math.round(patch.autoDailyLimit) || 1));
  if (patch.autoCategory !== undefined) row.auto_category = patch.autoCategory.trim().slice(0, 80);
  if (patch.autoCheckPhones !== undefined) row.auto_check_phones = patch.autoCheckPhones;
  const { data, error } = await supabase.from('crm_lead_searches').update(row).eq('id', id).select('*').single();
  if (error) fail(error);
  return map(data as Row);
}

export async function deleteLeadSearch(id: string): Promise<void> {
  const { error } = await supabase.from('crm_lead_searches').delete().eq('id', id);
  if (error) fail(error);
}
