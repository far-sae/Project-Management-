// @vitest-environment node
// The Claude connector works through the Email area, so it writes to the Email
// page's prospects, not to the CRM's leads (migration 235). Before 235 is run
// it sees everybody, as it did.
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseStore } from '../../api/_mcp/store';

type Row = Record<string, unknown>;

const PEOPLE: Row[] = [
  { id: 'l1', first_name: 'Sam', email: 'sam@northwind.example', is_prospect: false, created_at: '2026-12-01' },
  { id: 'p1', first_name: 'Priya', email: 'priya@harbour.example', is_prospect: true, created_at: '2026-12-02' },
  { id: 'p2', first_name: 'Elena', email: 'elena@harbour.example', is_prospect: true, created_at: '2026-12-03' },
  // A CRM lead in an email group: the group still reaches them.
  { id: 'l2', first_name: 'Dana', email: 'dana@northwind.example', is_prospect: false, group_id: 'g1', created_at: '2026-12-04' },
];

function fakeDb(hasColumn: boolean) {
  const rows = hasColumn ? PEOPLE : PEOPLE.map(({ is_prospect: _drop, ...rest }) => rest);
  const sb = {
    from: () => {
      const filters: Array<(r: Row) => boolean> = [];
      let named = false;
      const answer = () => {
        if (!hasColumn && named) return { data: null, count: null, error: { code: '42703', message: 'column crm_contacts.is_prospect does not exist' } };
        const got = rows.filter((r) => filters.every((f) => f(r)));
        return { data: got, count: got.length, error: null };
      };
      const b: Record<string, unknown> = {
        select: () => b, order: () => b, range: () => b, not: () => b, neq: () => b, in: () => b,
        or: (expr: string) => {
          if (expr === 'is_prospect.eq.true,group_id.not.is.null') { named = true; filters.push((r) => r.is_prospect === true || r.group_id != null); }
          return b;
        },
        eq: (col: string, val: unknown) => {
          if (col === 'is_prospect') { named = true; filters.push((r) => r.is_prospect === val); }
          return b;
        },
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(answer()).then(ok, bad),
      };
      return b;
    },
  } as unknown as SupabaseClient;
  return supabaseStore(sb);
}

describe('the Claude connector writes to prospects', () => {
  it('finds and counts the prospects of a workspace (and members of its email groups), not its CRM leads', async () => {
    const store = fakeDb(true);
    expect((await store.contacts('org-1', 'ws-1', { limit: 25 })).map((c) => c.firstName)).toEqual(['Priya', 'Elena', 'Dana']);
    expect(await store.countContacts('org-1', 'ws-1', {})).toBe(3);
  });

  it('sees everybody, as before, while the database has no prospects column', async () => {
    const store = fakeDb(false);
    expect((await store.contacts('org-1', 'ws-1', { limit: 25 })).map((c) => c.firstName)).toEqual(['Sam', 'Priya', 'Elena', 'Dana']);
    expect(await store.countContacts('org-1', 'ws-1', {})).toBe(4);
  });
});
