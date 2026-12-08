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

describe('the phone check of a person found by a saved search (migration 256)', () => {
  const CHECK = {
    number: '+447700900123', e164: '+447700900123', status: 'valid' as const, lineType: 'mobile' as const,
    carrier: 'Vodafone UK', country: 'GB', checkedAt: '2026-12-07T09:00:00.000Z',
  };

  function fakePhoneDb(hasColumns: boolean) {
    const inserted: Array<Record<string, unknown>> = [];
    const sb = {
      from: () => ({
        insert: async (row: Record<string, unknown>) => {
          if (!hasColumns && 'phone_status' in row) return { error: { code: 'PGRST204', message: "Could not find the 'phone_status' column of 'crm_contacts' in the schema cache" } };
          inserted.push(row);
          return { error: null };
        },
      }),
    } as unknown as SupabaseClient;
    return { sb, inserted };
  }

  it('is kept on the lead', async () => {
    const db = fakePhoneDb(true);
    await supabaseAutoStore(db.sb).insertLead({ ...LEAD, phone: '+447700900123', phoneCheck: CHECK });
    expect(db.inserted[0]).toMatchObject({
      phone: '+447700900123', phone_status: 'valid', phone_line_type: 'mobile', phone_carrier: 'Vodafone UK',
      phone_checked_at: '2026-12-07T09:00:00.000Z', phone_checked_e164: '+447700900123', is_prospect: true,
    });
  });

  it('is left out while the database has no columns for it; the person is still added', async () => {
    const db = fakePhoneDb(false);
    await supabaseAutoStore(db.sb).insertLead({ ...LEAD, phone: '+447700900123', phoneCheck: CHECK });
    expect(db.inserted).toHaveLength(1);
    expect(db.inserted[0]).not.toHaveProperty('phone_status');
    expect(db.inserted[0]).toMatchObject({ phone: '+447700900123', is_prospect: true });
  });
});

describe('the searches that are due', () => {
  function fakeSearchDb(hasColumn: boolean) {
    const selects: string[] = [];
    const row = { id: 's1', organization_id: 'org-1', workspace_id: 'ws-1', name: 'UK dentists', filters: {}, auto_daily_limit: 5, auto_category: '', created_by: 'u1', total_added: 0, auto_check_phones: true };
    const chain = (cols: string) => {
      const q = {
        eq: () => q, or: () => q, order: () => q,
        limit: async () => (!hasColumn && cols.includes('auto_check_phones')
          ? { data: null, error: { code: '42703', message: 'column crm_lead_searches.auto_check_phones does not exist' } }
          : { data: [hasColumn ? row : { ...row, auto_check_phones: undefined }], error: null }),
      };
      return q;
    };
    const sb = { from: () => ({ select: (cols: string) => { selects.push(cols); return chain(cols); } }) } as unknown as SupabaseClient;
    return { sb, selects };
  }

  it('say whether they check phone numbers', async () => {
    const db = fakeSearchDb(true);
    const [search] = await supabaseAutoStore(db.sb).dueSearches('2026-12-07T00:00:00Z', 1);
    expect(search!.checkPhones).toBe(true);
  });

  it('are read without that setting (off) while the database has no column for it', async () => {
    const db = fakeSearchDb(false);
    const [search] = await supabaseAutoStore(db.sb).dueSearches('2026-12-07T00:00:00Z', 1);
    expect(search!.checkPhones).toBe(false);
    expect(db.selects).toHaveLength(2);
  });
});
