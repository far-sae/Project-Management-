// The tax set-up of an employer (payroll_tax_employers, migration 278): one
// record for a workspace and a country, with the employer's legal numbers and
// the ticks of "What the law needs from you".
//
// Only the owner and people given "Payroll tax and filing" can read or write
// these rows: the database refuses everybody else. Every change is written to
// the audit log by the database itself (who, when, which fields; never the
// numbers).
import { supabase } from '@/services/supabase/config';
import {
  checkStateRow, checkTaxNumbers, checklistOf, cleanStateRow, cleanTaxNumber, fieldsOf, isTaxCountry, type TaxCountry, type UsStateRow,
} from '@/lib/payrollTaxNumbers';

/** One tick of the list: done or not, and the day it was done ("2026-12-11"). */
export interface StepTick {
  done: boolean;
  date: string | null;
}

export interface TaxEmployer {
  id: string;
  organizationId: string;
  workspaceId: string;
  country: TaxCountry;
  /** The legal numbers, by the field's key. */
  numbers: Record<string, string>;
  /** USA only: the states the employer has staff in. */
  states: UsStateRow[];
  checklist: Record<string, StepTick>;
  updatedAt: Date | null;
  updatedByName: string | null;
}

type Row = Record<string, unknown>;

/** The file that makes the tables, for the people who run the site. */
export const PAYROLL_TAX_MIGRATION = '278_payroll_tax.sql';
export const PAYROLL_TAX_NOT_SET_UP_MESSAGE = 'This needs a newer database. Run supabase/crm_setup.sql in the Supabase SQL editor, then reload.';

/** The table is not in the database yet: the SQL has not been run. */
export const notSetUp = (error: { code?: string; message?: string }): boolean =>
  error.code === '42P01' || error.code === 'PGRST205' || /schema cache|does not exist/i.test(error.message ?? '');

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const isDay = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

const map = (row: Row): TaxEmployer | null => {
  const country = row.country;
  if (!isTaxCountry(country)) return null;
  const numbers: Record<string, string> = {};
  const kept = (row.numbers && typeof row.numbers === 'object' ? row.numbers : {}) as Record<string, unknown>;
  for (const field of fieldsOf(country)) if (text(kept[field.key])) numbers[field.key] = text(kept[field.key]);
  const states = (Array.isArray(row.states) ? row.states : [])
    .map((s) => (s && typeof s === 'object' ? (s as Record<string, unknown>) : {}))
    .map((s) => ({ state: text(s.state), taxId: text(s.taxId), unemploymentId: text(s.unemploymentId) }))
    .filter((s) => s.state);
  const checklist: Record<string, StepTick> = {};
  const ticks = (row.checklist && typeof row.checklist === 'object' ? row.checklist : {}) as Record<string, unknown>;
  for (const step of checklistOf(country)) {
    const tick = (ticks[step.key] && typeof ticks[step.key] === 'object' ? ticks[step.key] : {}) as Record<string, unknown>;
    checklist[step.key] = { done: tick.done === true, date: isDay(tick.date) ? tick.date : null };
  }
  return {
    id: String(row.id), organizationId: String(row.organization_id), workspaceId: String(row.workspace_id), country, numbers, states, checklist,
    updatedAt: row.updated_at ? new Date(String(row.updated_at)) : null, updatedByName: text(row.updated_by_name) || null,
  };
};

/**
 * The employers of one workspace. `ready` is false when the tables are not
 * there yet (and for an organisation kept in the browser only).
 */
export async function listTaxEmployers(organizationId: string, workspaceId: string): Promise<{ employers: TaxEmployer[]; ready: boolean }> {
  if (organizationId.startsWith('local-')) return { employers: [], ready: false };
  const { data, error } = await supabase
    .from('payroll_tax_employers').select('*')
    .eq('organization_id', organizationId).eq('workspace_id', workspaceId).order('created_at', { ascending: true });
  if (error) {
    if (notSetUp(error)) return { employers: [], ready: false };
    throw error;
  }
  return { employers: ((data ?? []) as Row[]).map(map).filter((e): e is TaxEmployer => e !== null), ready: true };
}

export interface SaveTaxEmployer {
  organizationId: string;
  workspaceId: string;
  country: TaxCountry;
  numbers: Record<string, string>;
  states?: UsStateRow[];
  checklist?: Record<string, StepTick>;
  /** The name of the person saving, for the "last changed by" line. */
  byName?: string | null;
}

/**
 * Saves an employer's numbers (new, or over the ones it had). The numbers are
 * checked again here, so nothing with a wrong format is kept whichever screen
 * sends it.
 */
export async function saveTaxEmployer(input: SaveTaxEmployer): Promise<TaxEmployer> {
  const problems = checkTaxNumbers(input.country, input.numbers);
  const states = (input.states ?? []).map(cleanStateRow);
  if (Object.keys(problems).length > 0 || states.some((s) => Object.keys(checkStateRow(s)).length > 0)) {
    throw new Error('Some numbers do not have the right format. Check them and save again.');
  }
  const numbers: Record<string, string> = {};
  for (const field of fieldsOf(input.country)) {
    const value = cleanTaxNumber(input.country, field.key, input.numbers[field.key] ?? '');
    if (value) numbers[field.key] = value;
  }
  const row: Row = {
    organization_id: input.organizationId, workspace_id: input.workspaceId, country: input.country, numbers,
    states: input.country === 'US' ? states : [], updated_by_name: input.byName?.trim().slice(0, 200) || null,
  };
  if (input.checklist) row.checklist = ticksOf(input.country, input.checklist);
  const { data, error } = await supabase
    .from('payroll_tax_employers').upsert(row, { onConflict: 'organization_id,workspace_id,country' }).select('*').single();
  if (error) {
    if (notSetUp(error)) throw new Error(PAYROLL_TAX_NOT_SET_UP_MESSAGE);
    throw error;
  }
  const saved = map(data as Row);
  if (!saved) throw new Error('The tax set-up could not be saved. Please try again.');
  return saved;
}

const ticksOf = (country: TaxCountry, checklist: Record<string, StepTick>): Record<string, StepTick> => {
  const out: Record<string, StepTick> = {};
  for (const step of checklistOf(country)) {
    const tick = checklist[step.key];
    if (tick) out[step.key] = { done: tick.done === true, date: tick.done && isDay(tick.date) ? tick.date : null };
  }
  return out;
};

/** Saves the ticks of "What the law needs from you" of one employer. */
export async function saveTaxChecklist(employer: Pick<TaxEmployer, 'id' | 'country'>, checklist: Record<string, StepTick>, byName?: string | null): Promise<void> {
  const { error } = await supabase
    .from('payroll_tax_employers')
    .update({ checklist: ticksOf(employer.country, checklist), updated_by_name: byName?.trim().slice(0, 200) || null })
    .eq('id', employer.id);
  if (error) {
    if (notSetUp(error)) throw new Error(PAYROLL_TAX_NOT_SET_UP_MESSAGE);
    throw error;
  }
}

/** Removes the set-up of one country from a workspace. */
export async function removeTaxEmployer(id: string): Promise<void> {
  const { error } = await supabase.from('payroll_tax_employers').delete().eq('id', id);
  if (error) {
    if (notSetUp(error)) throw new Error(PAYROLL_TAX_NOT_SET_UP_MESSAGE);
    throw error;
  }
}
