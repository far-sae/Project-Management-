// Prospects (the Email page) and leads (the CRM) are both rows of
// crm_contacts, told apart by is_prospect (migration 235). The CRM reads
// leads only, the Email page reads prospects only, the duplicate check reads
// both. Until 235 is run the column is not there, and every read and write
// works as it did before.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const h = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as Array<{ table: string; op: string; row: Row; filters: string[] }>,
  /** Set while the database has not run 235: anything naming is_prospect fails. */
  noColumn: false,
}));

vi.mock('@/services/supabase/config', () => ({ supabase: { from: (table: string) => builder(table) } }));
vi.mock('@/services/supabase/crmHub/activities', () => ({ tryLogActivity: vi.fn() }));

const MISSING = { code: '42703', message: 'column crm_contacts.is_prospect does not exist' };

function builder(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const said: string[] = [];
  let op: { kind: string; row: Row } | null = null;
  let range: [number, number] | null = null;
  const touchesColumn = () => said.some((s) => s.includes('is_prospect')) || (op !== null && 'is_prospect' in op.row);
  const result = () => {
    if (h.noColumn && touchesColumn()) return { data: null, error: MISSING, count: null };
    if (op?.kind === 'update') {
      const hit = (h.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
      h.writes.push({ table, op: 'update', row: op.row, filters: said });
      for (const r of hit) Object.assign(r, op.row);
      return { data: hit, error: null, count: hit.length };
    }
    if (op) {
      h.writes.push({ table, op: op.kind, row: op.row, filters: said });
      (h.tables[table] ??= []).push({ id: `new-${h.writes.length}`, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', custom_fields: {}, ...op.row });
      return { data: (h.tables[table] ?? []).at(-1), error: null, count: 1 };
    }
    let rows = (h.tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
    if (range) rows = rows.slice(range[0], range[1] + 1);
    return { data: rows, error: null, count: rows.length };
  };
  const b: Record<string, unknown> = {
    select: () => b,
    order: () => b,
    limit: () => b,
    range: (from: number, to: number) => { range = [from, to]; return b; },
    eq: (col: string, val: unknown) => { said.push(`${col}=${String(val)}`); filters.push((r) => (r[col] ?? (col === 'is_prospect' ? false : undefined)) === val); return b; },
    neq: () => b,
    is: (col: string) => { filters.push((r) => r[col] == null); return b; },
    // Only the one "or" the Email page uses: prospects, and the members of its groups.
    or: (expr: string) => {
      said.push(`or:${expr}`);
      if (expr !== 'is_prospect.eq.true,group_id.not.is.null') throw new Error(`unexpected or: ${expr}`);
      filters.push((r) => r.is_prospect === true || r.group_id != null);
      return b;
    },
    in: (col: string, vals: unknown[]) => { said.push(`${col} in`); filters.push((r) => vals.includes(r[col])); return b; },
    not: (col: string) => { filters.push((r) => r[col] != null); return b; },
    insert: (row: Row) => { op = { kind: 'insert', row }; return b; },
    upsert: (row: Row) => { op = { kind: 'upsert', row }; return b; },
    update: (row: Row) => { op = { kind: 'update', row }; return b; },
    delete: () => b,
    single: async () => result(),
    maybeSingle: async () => result(),
    then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, bad),
  };
  return b;
}

import { createContact, leadCategoryCounts, listContacts, listLeadCategories, listLeadEmails, putCategoryInGroup, setLeadCategory } from '@/services/supabase/crmHub/contacts';
import { listProspects, moveProspectsToCrm, saveProspect } from '@/services/supabase/emailAudience';
import { contactsForCampaign } from '@/services/supabase/email';

const person = (id: string, isProspect: boolean | undefined, over: Row = {}): Row => ({
  id, organization_id: 'org-1', workspace_id: 'ws-1', first_name: id, last_name: null, email: `${id.toLowerCase()}@harbour.example`,
  job_title: null, lifecycle_stage: 'lead', lead_status: 'new', custom_fields: {}, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
  last_contacted_at: null, ...(isProspect === undefined ? {} : { is_prospect: isProspect }), ...over,
});

beforeEach(() => {
  for (const key of Object.keys(h.tables)) delete h.tables[key];
  h.writes.length = 0;
  h.noColumn = false;
  h.tables.crm_contacts = [person('Sam', false, { category: 'Dentists' }), person('Priya', true, { category: 'Dentists' }), person('Dana', true)];
});

/** The same people, on a database that has not run 235 (no is_prospect on any row). */
const beforeMigration = () => {
  h.noColumn = true;
  h.tables.crm_contacts = h.tables.crm_contacts.map(({ is_prospect: _drop, ...rest }) => rest);
};

describe('the CRM reads leads only', () => {
  it('lists leads, not prospects', async () => {
    expect((await listContacts('org-1', { workspaceId: 'ws-1' })).map((c) => c.firstName)).toEqual(['Sam']);
  });

  it('lists everybody when asked for all, and prospects when asked for them', async () => {
    expect((await listContacts('org-1', { workspaceId: 'ws-1', kind: 'all' })).map((c) => c.firstName)).toEqual(['Sam', 'Priya', 'Dana']);
    expect((await listContacts('org-1', { workspaceId: 'ws-1', kind: 'prospects' })).map((c) => c.firstName)).toEqual(['Priya', 'Dana']);
  });

  it('says on each person whether they are a prospect', async () => {
    const [sam] = await listContacts('org-1', { workspaceId: 'ws-1' });
    expect(sam.isProspect).toBe(false);
  });

  it('lists everybody, as before, while the database has no prospects column', async () => {
    beforeMigration();
    const all = await listContacts('org-1', { workspaceId: 'ws-1' });
    expect(all.map((c) => c.firstName)).toEqual(['Sam', 'Priya', 'Dana']);
    expect(all[0].isProspect).toBe(false);
  });

  it('keeps categories apart: the CRM sees the categories of leads, the Email page those of prospects', async () => {
    h.tables.crm_contacts.push(person('Elena', true, { category: 'Opticians' }));
    expect(await listLeadCategories('org-1', 'ws-1')).toEqual(['Dentists']);
    expect((await leadCategoryCounts('org-1', 'ws-1', 'prospects')).map((c) => [c.name, c.count])).toEqual([['Dentists', 1], ['Opticians', 1]]);
    await setLeadCategory('org-1', 'ws-1', ['Dentists'], 'Dental');
    expect(h.writes.at(-1)?.filters).toContain('is_prospect=false');
    await putCategoryInGroup('org-1', 'ws-1', ['Dentists'], 'grp-1', 'prospects');
    expect(h.writes.at(-1)?.filters).toContain('is_prospect=true');
    expect(h.tables.crm_contacts.find((r) => r.id === 'Sam')?.group_id).toBeUndefined();
  });

  it('category reads and changes work as before without the column', async () => {
    beforeMigration();
    expect(await listLeadCategories('org-1', 'ws-1')).toEqual(['Dentists']);
    expect(await setLeadCategory('org-1', 'ws-1', ['Dentists'], 'Dental')).toBe(2);
    expect(await putCategoryInGroup('org-1', 'ws-1', ['Dental'], 'grp-1', 'prospects')).toBe(2);
  });
});

describe('the duplicate check sees everybody', () => {
  it('reads the emails of leads and prospects alike', async () => {
    expect((await listLeadEmails('org-1', 'ws-1')).sort()).toEqual(['dana@harbour.example', 'priya@harbour.example', 'sam@harbour.example']);
  });
});

describe('adding a person', () => {
  it('adds a prospect when told to, and a lead otherwise', async () => {
    const made = await createContact({ organizationId: 'org-1', workspaceId: 'ws-1', firstName: 'Elena', isProspect: true }, 'u1');
    expect(h.writes.at(-1)?.row).toMatchObject({ first_name: 'Elena', is_prospect: true });
    expect(made.isProspect).toBe(true);
    await createContact({ organizationId: 'org-1', workspaceId: 'ws-1', firstName: 'Northwind' }, 'u1');
    expect(h.writes.at(-1)?.row).not.toHaveProperty('is_prospect');
  });

  it('adds the person anyway while the database has no prospects column', async () => {
    beforeMigration();
    const made = await createContact({ organizationId: 'org-1', workspaceId: 'ws-1', firstName: 'Elena', isProspect: true }, 'u1');
    expect(made.firstName).toBe('Elena');
    expect(h.tables.crm_contacts.some((r) => r.first_name === 'Elena')).toBe(true);
  });
});

describe('the Email page reads prospects only', () => {
  it('lists prospects, not CRM leads', async () => {
    const list = await listProspects('org-1', 'ws-1');
    expect(list.map((p) => p.firstName)).toEqual(['Priya', 'Dana']);
    expect(list.every((p) => p.isProspect)).toBe(true);
  });

  it('lists everybody, as before, while the database has no prospects column, and none of them can be moved', async () => {
    beforeMigration();
    const list = await listProspects('org-1', 'ws-1');
    expect(list.map((p) => p.firstName)).toEqual(['Sam', 'Priya', 'Dana']);
    expect(list.some((p) => p.isProspect)).toBe(false);
  });

  it('a campaign is written to prospects only', async () => {
    expect((await contactsForCampaign('org-1', 'ws-1')).map((r) => r.name)).toEqual(['Priya', 'Dana']);
    beforeMigration();
    expect((await contactsForCampaign('org-1', 'ws-1')).map((r) => r.name)).toEqual(['Sam', 'Priya', 'Dana']);
  });

  it('a person added on the Email page is a prospect, and says it came from there; an edit leaves both alone', async () => {
    await saveProspect({ organizationId: 'org-1', workspaceId: 'ws-1', firstName: 'Elena', lastName: 'Rossi', email: 'elena@northwind.example', jobTitle: '', painPoint: '', groupId: null });
    expect(h.writes.at(-1)?.row).toMatchObject({ first_name: 'Elena', is_prospect: true, source: 'Email page' });
    await saveProspect({ id: 'Priya', organizationId: 'org-1', workspaceId: 'ws-1', firstName: 'Priya', lastName: 'Nair', email: 'priya@harbour.example', jobTitle: '', painPoint: '', groupId: null });
    expect(h.writes.at(-1)?.row).not.toHaveProperty('is_prospect');
    expect(h.writes.at(-1)?.row).not.toHaveProperty('source');
  });

  it('keeps a CRM lead that is in an email group on the Email page, so the group still reaches them', async () => {
    h.tables.crm_contacts.push(person('Northwind', false, { group_id: 'grp-1' }));
    const list = await listProspects('org-1', 'ws-1');
    expect(list.map((p) => p.firstName)).toEqual(['Priya', 'Dana', 'Northwind']);
    // Already a CRM lead: nothing to move.
    expect(list.find((p) => p.firstName === 'Northwind')?.isProspect).toBe(false);
    expect((await contactsForCampaign('org-1', 'ws-1')).map((r) => r.name)).toEqual(['Priya', 'Dana', 'Northwind']);
    // And it is still a CRM lead.
    expect((await listContacts('org-1', { workspaceId: 'ws-1' })).map((c) => c.firstName)).toEqual(['Sam', 'Northwind']);
  });

  it('adds the person anyway while the database has no prospects column', async () => {
    beforeMigration();
    await saveProspect({ organizationId: 'org-1', workspaceId: 'ws-1', firstName: 'Elena', lastName: '', email: '', jobTitle: '', painPoint: '', groupId: null });
    expect(h.tables.crm_contacts.some((r) => r.first_name === 'Elena')).toBe(true);
  });

  it('moves prospects to the CRM', async () => {
    h.tables.crm_contacts.find((r) => r.id === 'Priya')!.group_id = 'grp-1';
    await moveProspectsToCrm(['Priya']);
    // Out of its email group too: a person moved to the CRM leaves the Email page.
    expect(h.writes.at(-1)).toMatchObject({ op: 'update', row: { is_prospect: false, group_id: null } });
    expect((await listProspects('org-1', 'ws-1')).map((p) => p.firstName)).toEqual(['Dana']);
    expect((await listContacts('org-1', { workspaceId: 'ws-1' })).map((c) => c.firstName)).toEqual(['Sam', 'Priya']);
  });
});
