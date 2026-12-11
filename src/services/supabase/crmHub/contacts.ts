import { supabase } from '../config';
import type {
  CrmContact,
  CreateContactInput,
  UpdateContactInput,
  LifecycleStage,
  LeadStatus,
} from '@/types/crmHub';
import { tryLogActivity } from './activities';
import { applyWorkspaceFilter } from './workspaceFilter';
import { allRows } from './allRows';
import { isProspectColumnMissing, onlyKind, withProspectColumn, type PersonKind } from '../prospectColumn';
import { isPhoneCheckColumnMissing, phoneCheckColumns, storedCheckOf } from '../../../../api/_prospect/shared/phone';
import { storedEmailCheckOf } from '../../../../api/_prospect/shared/emailCheck';

interface ContactRow {
  id: string;
  organization_id: string;
  workspace_id: string | null;
  owner_id: string | null;
  company_id: string | null;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  job_title: string | null;
  lifecycle_stage: LifecycleStage;
  lead_status: LeadStatus;
  source: string | null;
  notes: string | null;
  category: string | null;
  custom_fields: Record<string, string> | null;
  /** Migration 235. Absent until it is run. */
  is_prospect?: boolean | null;
  /** Migration 256: the last check of the phone number. Absent until it is run. */
  phone_status?: string | null;
  phone_line_type?: string | null;
  phone_carrier?: string | null;
  phone_checked_at?: string | null;
  phone_checked_e164?: string | null;
  /** Migration 264: the last check of the email. Absent until it is run. */
  email_status?: string | null;
  email_checked_at?: string | null;
  email_checked_address?: string | null;
  last_contacted_at: string | null;
  created_at: string;
  updated_at: string;
}

const mapContact = (r: ContactRow): CrmContact => ({
  id: r.id,
  organizationId: r.organization_id,
  workspaceId: r.workspace_id ?? null,
  ownerId: r.owner_id,
  companyId: r.company_id,
  firstName: r.first_name,
  lastName: r.last_name,
  email: r.email,
  phone: r.phone,
  jobTitle: r.job_title,
  lifecycleStage: r.lifecycle_stage,
  leadStatus: r.lead_status,
  source: r.source,
  notes: r.notes,
  category: r.category ?? null,
  customFields: r.custom_fields ?? {},
  isProspect: r.is_prospect === true,
  phoneCheck: storedCheckOf(r as unknown as Record<string, unknown>),
  emailCheck: storedEmailCheckOf(r as unknown as Record<string, unknown>),
  lastContactedAt: r.last_contacted_at ? new Date(r.last_contacted_at) : null,
  createdAt: new Date(r.created_at),
  updatedAt: new Date(r.updated_at),
});

/**
 * The people of an organisation (or one workspace). The CRM's leads by
 * default; `kind` 'prospects' for the Email page's prospects, 'all' for both
 * (the duplicate checks). Everybody while the database has no prospects
 * column yet.
 */
export const listContacts = async (
  organizationId: string,
  opts: { companyId?: string; workspaceId?: string | null; kind?: PersonKind } = {},
): Promise<CrmContact[]> => {
  const read = (useColumn: boolean) => allRows<ContactRow>((from, to) => {
    let q = supabase
      .from('crm_contacts')
      .select('*')
      .eq('organization_id', organizationId)
      .order('first_name', { ascending: true })
      .order('id', { ascending: true });
    if (opts.companyId) q = q.eq('company_id', opts.companyId);
    q = onlyKind(q, opts.kind ?? 'leads', useColumn);
    return applyWorkspaceFilter(q, opts.workspaceId).range(from, to);
  });
  let rows: ContactRow[];
  try {
    rows = await read(true);
  } catch (error) {
    if (!isProspectColumnMissing(error)) throw error;
    rows = await read(false);
  }
  return rows.map(mapContact);
};

export const getContact = async (id: string): Promise<CrmContact | null> => {
  const { data, error } = await supabase.from('crm_contacts').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? mapContact(data) : null;
};

/** The database does not have the column that says which saved search found a person yet (migration 275). */
const isSearchColumnMissing = (error: { code?: string; message?: string } | null | undefined): boolean => {
  const msg = error?.message ?? '';
  return (error?.code === 'PGRST204' || error?.code === '42703' || /column/i.test(msg)) && /lead_search_id/.test(msg);
};
/** What a person reads when they add somebody who asked to be deleted from this organisation. */
export const DO_NOT_CONTACT_MESSAGE = 'This person asked to be deleted. They are on your do-not-contact list and cannot be added again.';

export const createContact = async (input: CreateContactInput, ownerId: string | null): Promise<CrmContact> => {
  const row = {
    organization_id: input.organizationId,
    workspace_id: input.workspaceId ?? null,
    owner_id: ownerId,
    company_id: input.companyId ?? null,
    first_name: input.firstName,
    last_name: input.lastName ?? null,
    email: input.email ?? null,
    phone: input.phone ?? null,
    job_title: input.jobTitle ?? null,
    lifecycle_stage: input.lifecycleStage ?? 'lead',
    lead_status: input.leadStatus ?? 'new',
    source: input.source ?? null,
    notes: input.notes ?? null,
    category: input.category?.trim() || null,
    custom_fields: input.customFields ?? {},
  };
  const insertOnce = (values: Record<string, unknown>) => supabase.from('crm_contacts').insert(values).select().single();
  // Named only for a prospect: a lead is what the column's default says.
  const insert = (values: Record<string, unknown>) => (input.isProspect
    ? withProspectColumn((useColumn) => insertOnce(useColumn ? { ...values, is_prospect: true } : values))
    : insertOnce(values));
  // A phone check is kept with the person from migration 256 on; before that the person is added without it.
  const checked = input.phoneCheck?.checkedAt ? { ...row, ...phoneCheckColumns(input.phoneCheck) } : null;
  // Which saved search found the person is kept from migration 275 on; before that the person is added without it.
  const found = input.leadSearchId ? { lead_search_id: input.leadSearchId } : null;
  let { data, error } = await insert({ ...(checked ?? row), ...found });
  if (error && found && isSearchColumnMissing(error)) ({ data, error } = await insert(checked ?? row));
  if (error && checked && isPhoneCheckColumnMissing(error)) ({ data, error } = await insert(row));
  // No row came back and nothing failed: the database left the person out, because they asked to be deleted (migration 279).
  if (error?.code === 'PGRST116') throw new Error(DO_NOT_CONTACT_MESSAGE);
  if (error) throw error;
  const contact = mapContact(data);
  tryLogActivity(
    {
      organizationId: contact.organizationId,
      workspaceId: contact.workspaceId,
      type: 'contact_created',
      contactId: contact.id,
      description: `${contact.firstName} ${contact.lastName ?? ''}`.trim(),
    },
    ownerId,
  );
  return contact;
};

export const updateContact = async (id: string, input: UpdateContactInput): Promise<CrmContact> => {
  const patch: Record<string, unknown> = {};
  if (input.firstName !== undefined) patch.first_name = input.firstName;
  if (input.lastName !== undefined) patch.last_name = input.lastName;
  if (input.email !== undefined) patch.email = input.email;
  if (input.phone !== undefined) patch.phone = input.phone;
  if (input.jobTitle !== undefined) patch.job_title = input.jobTitle;
  if (input.companyId !== undefined) patch.company_id = input.companyId;
  if (input.lifecycleStage !== undefined) patch.lifecycle_stage = input.lifecycleStage;
  if (input.leadStatus !== undefined) patch.lead_status = input.leadStatus;
  if (input.source !== undefined) patch.source = input.source;
  if (input.notes !== undefined) patch.notes = input.notes;
  if (input.category !== undefined) patch.category = input.category?.trim() || null;
  if (input.customFields !== undefined) patch.custom_fields = input.customFields ?? {};
  if (input.ownerId !== undefined) patch.owner_id = input.ownerId || null;

  const { data, error } = await supabase
    .from('crm_contacts')
    .update(patch)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return mapContact(data);
};

export const deleteContact = async (id: string): Promise<void> => {
  const { error } = await supabase.from('crm_contacts').delete().eq('id', id);
  if (error) throw error;
};

/**
 * Distinct non-null lead categories in an org, sorted alphabetically. Used
 * to populate suggestion dropdowns in the create dialog and the CSV import
 * wizard's category step.
 */
/** How many rows one request may return; the list is read in pages of this size. */
const EMAIL_PAGE = 1000;

/**
 * Every email address the people of a workspace already have (CRM leads and
 * Email prospects alike), for the duplicate check of an import or of Find
 * leads: nobody is added twice, whichever side they are on. Read page by page, so a long list is not cut
 * off at the first thousand.
 */
export const listLeadEmails = async (organizationId: string, workspaceId?: string | null): Promise<string[]> => {
  const out: string[] = [];
  for (let from = 0; ; from += EMAIL_PAGE) {
    let q = supabase
      .from('crm_contacts')
      .select('email')
      .eq('organization_id', organizationId)
      .not('email', 'is', null);
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    const { data, error } = await q.order('id', { ascending: true }).range(from, from + EMAIL_PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as Array<{ email: string | null }>;
    for (const row of rows) if (row.email) out.push(row.email);
    if (rows.length < EMAIL_PAGE) return out;
  }
};

export const listLeadCategories = async (
  organizationId: string,
  workspaceId?: string | null,
  kind: PersonKind = 'leads',
): Promise<string[]> => {
  const { data, error } = await withProspectColumn((useColumn) => {
    let q = supabase
      .from('crm_contacts')
      .select('category')
      .eq('organization_id', organizationId)
      .not('category', 'is', null);
    // Each workspace has its own categories.
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    return onlyKind(q, kind, useColumn);
  });
  if (error) throw error;
  const set = new Set<string>();
  for (const row of data ?? []) {
    const v = (row as { category: string | null }).category?.trim();
    if (v) set.add(v);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
};

/**
 * Rename a category, or (with `to` null) take it off: one change on every lead
 * of the workspace that carries it, in any of the ways it was typed. The
 * database's own rules still decide which leads this person may change.
 * Returns how many leads were changed.
 */
export const setLeadCategory = async (
  organizationId: string,
  workspaceId: string | null | undefined,
  spellings: string[],
  to: string | null,
  kind: PersonKind = 'leads',
): Promise<number> => {
  if (spellings.length === 0) return 0;
  const { error, count } = await withProspectColumn((useColumn) => {
    let q = supabase
      .from('crm_contacts')
      .update({ category: to }, { count: 'exact' })
      .eq('organization_id', organizationId)
      .in('category', spellings);
    // Each workspace has its own categories.
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    return onlyKind(q, kind, useColumn);
  });
  if (error) throw error;
  return count ?? 0;
};

/** A category of a workspace's leads: its name, how many leads carry it, and every way it was typed. */
export interface LeadCategory {
  name: string;
  count: number;
  spellings: string[];
}

/** The categories of a workspace's leads, A to Z, with how many leads are in each. */
export const leadCategoryCounts = async (
  organizationId: string,
  workspaceId: string | null | undefined,
  kind: PersonKind = 'leads',
): Promise<LeadCategory[]> => {
  const { data, error } = await withProspectColumn((useColumn) => {
    let q = supabase.from('crm_contacts').select('category').eq('organization_id', organizationId).not('category', 'is', null).limit(20000);
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    return onlyKind(q, kind, useColumn);
  });
  if (error) throw error;
  const found = new Map<string, { count: number; spellings: Set<string> }>();
  for (const row of (data ?? []) as Array<{ category: string | null }>) {
    const name = (row.category ?? '').trim();
    if (!name) continue;
    const entry = found.get(name) ?? { count: 0, spellings: new Set<string>() };
    entry.count += 1;
    entry.spellings.add(row.category as string);
    found.set(name, entry);
  }
  return [...found.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, entry]) => ({ name, count: entry.count, spellings: [...entry.spellings] }));
};

/**
 * Puts every lead of a category into one email group (a lead is in one group
 * at a time, so it leaves the group it was in). One change on the database,
 * for the leads this person may change. Returns how many leads were moved.
 */
export const putCategoryInGroup = async (
  organizationId: string,
  workspaceId: string | null | undefined,
  spellings: string[],
  groupId: string,
  kind: PersonKind = 'leads',
): Promise<number> => {
  if (spellings.length === 0) return 0;
  const { error, count } = await withProspectColumn((useColumn) => {
    let q = supabase.from('crm_contacts').update({ group_id: groupId }, { count: 'exact' }).eq('organization_id', organizationId).in('category', spellings);
    if (workspaceId) q = q.eq('workspace_id', workspaceId);
    return onlyKind(q, kind, useColumn);
  });
  if (error) throw error;
  return count ?? 0;
};

export const MERGE_NOT_SET_UP_MESSAGE = 'Merging is not set up yet: run supabase/migrations/193_crm_merge_leads.sql in the Supabase SQL editor.';

/**
 * Makes one lead out of two: everything of `dropId` (deals, follow-ups, notes,
 * timeline, calls, emails, tags) moves to `keepId`, whose empty fields are
 * filled from the other, and `dropId` is deleted. Done by one database
 * function, so it happens completely or not at all.
 */
export const mergeContacts = async (keepId: string, dropId: string): Promise<void> => {
  const { error } = await supabase.rpc('crm_merge_contacts', { p_keep: keepId, p_drop: dropId });
  if (!error) return;
  // The function is not there until migration 193 has been run.
  const missing = error.code === 'PGRST202' || error.code === '42883' || /crm_merge_contacts/.test(error.message ?? '') && /not find|does not exist|schema cache/i.test(error.message ?? '');
  throw new Error(missing ? MERGE_NOT_SET_UP_MESSAGE : error.message || 'The leads could not be merged.');
};

