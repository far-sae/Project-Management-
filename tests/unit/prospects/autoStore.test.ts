// @vitest-environment node
// A saved search that finds people by itself adds them as prospects of the
// Email page, not as CRM leads (migration 235). Before 235 is run the column is
// not there, and they are added as they were.
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAutoStore } from '../../../api/_prospect/autoStore';
import type { NewLead } from '../../../api/_prospect/auto';

const LEAD: NewLead = {
  organizationId: 'org-1', workspaceId: 'ws-1', ownerId: 'u1', companyId: null,
  firstName: 'Priya', lastName: 'Nair', email: 'priya@harbour.example', phone: null, jobTitle: 'Practice Manager',
  source: 'Lead search', category: 'Dentists', customFields: { 'PDL ID': 'p1' },
};

function fakeDb(hasColumn: boolean) {
  const inserted: Array<Record<string, unknown>> = [];
  const sb = {
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        if (!hasColumn && 'is_prospect' in row) return { error: { code: 'PGRST204', message: "Could not find the 'is_prospect' column of 'crm_contacts' in the schema cache" } };
        inserted.push(row);
        return { error: null };
      },
    }),
  } as unknown as SupabaseClient;
  return { sb, inserted };
}

describe('a person found by a saved search', () => {
  it('is added as a prospect of the Email page', async () => {
    const db = fakeDb(true);
    await supabaseAutoStore(db.sb).insertLead(LEAD);
    expect(db.inserted).toEqual([expect.objectContaining({ first_name: 'Priya', source: 'Lead search', is_prospect: true })]);
  });

  it('is added as before while the database has no prospects column', async () => {
    const db = fakeDb(false);
    await supabaseAutoStore(db.sb).insertLead(LEAD);
    expect(db.inserted).toHaveLength(1);
    expect(db.inserted[0]).not.toHaveProperty('is_prospect');
    expect(db.inserted[0]).toMatchObject({ first_name: 'Priya', email: 'priya@harbour.example' });
  });
});
