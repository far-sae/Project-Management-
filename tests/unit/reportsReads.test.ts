// What the Reports page reads: every comment and every contract, past the
// database's 1,000 rows a reply; contracts of the person's own organisation
// only; and a read that fails says so (for the Reports page), while the
// screens that always had an empty list on failure keep it.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  ranges: {} as Record<string, Array<[number, number]>>,
  eqs: {} as Record<string, Array<[string, unknown]>>,
  fail: {} as Record<string, boolean>,
}));

vi.mock('@/services/supabase/config', () => {
  const query = (table: string) => {
    const q: Record<string, unknown> = {};
    let range: [number, number] | null = null;
    q.select = () => q;
    q.eq = (col: string, val: unknown) => { (h.eqs[table] ??= []).push([col, val]); return q; };
    q.order = () => q;
    q.range = (from: number, to: number) => { range = [from, to]; (h.ranges[table] ??= []).push([from, to]); return q; };
    q.then = (resolve: (v: unknown) => unknown) => {
      if (h.fail[table]) return Promise.resolve({ data: null, error: { message: 'permission denied for table x' } }).then(resolve);
      const all = h.rows[table] ?? [];
      const data = range ? all.slice(range[0], range[1] + 1) : all;
      return Promise.resolve({ data, error: null }).then(resolve);
    };
    return q;
  };
  const channel = { on: () => channel, subscribe: () => channel, unsubscribe: () => undefined };
  return { supabase: { from: (table: string) => query(table), channel: () => channel } };
});

import { getUserComments } from '@/services/supabase/database';
import { getOrganizationContracts, subscribeToContracts } from '@/services/supabase/contracts';
import { getOrganizationTimeEntries } from '@/services/supabase/timeEntries';

const comment = (i: number) => ({
  comment_id: `c${i}`, task_id: 't1', project_id: 'p1', user_id: 'u-sam', user_name: 'Sam',
  text: 'Done', time_spent: 5, organization_id: 'org1', created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z',
});
const contract = (i: number) => ({
  contract_id: `k${i}`, organization_id: 'org1', title: 'Care plan', client: 'Harbour Dental', status: 'accepted',
  currency: 'GBP', value: 100, created_by: 'u-sam', created_at: '2026-12-01T09:00:00Z', updated_at: '2026-12-01T09:00:00Z',
});

beforeEach(() => {
  h.rows = {};
  h.ranges = {};
  h.eqs = {};
  h.fail = {};
});

describe('comments', () => {
  it('are read page by page past 1,000', async () => {
    h.rows.global_comments = Array.from({ length: 1500 }, (_, i) => comment(i));
    const list = await getUserComments('u-sam', 'org1');
    expect(list).toHaveLength(1500);
    expect(h.ranges.global_comments).toEqual([[0, 999], [1000, 1999]]);
    expect(h.eqs.global_comments).toContainEqual(['organization_id', 'org1']);
  });

  it('a failed read is an empty list, as before; asked to, it says so', async () => {
    h.fail.global_comments = true;
    expect(await getUserComments('u-sam', 'org1')).toEqual([]);
    await expect(getUserComments('u-sam', 'org1', { throwOnError: true })).rejects.toBeTruthy();
  });
});

describe('contracts', () => {
  it('are of the organisation asked for, read page by page past 1,000', async () => {
    h.rows.contracts = Array.from({ length: 1200 }, (_, i) => contract(i));
    const list = await getOrganizationContracts('org1');
    expect(list).toHaveLength(1200);
    expect(h.eqs.contracts).toContainEqual(['organization_id', 'org1']);
    expect(h.ranges.contracts).toEqual([[0, 999], [1000, 1999]]);
  });

  it('a failed read is said, not an empty list', async () => {
    h.fail.contracts = true;
    await expect(getOrganizationContracts('org1')).rejects.toBeTruthy();
  });

  it('the Contracts page still gets an empty list when the read fails', async () => {
    h.fail.contracts = true;
    const got = await new Promise((resolve) => { subscribeToContracts('org1', resolve); });
    expect(got).toEqual([]);
  });
});

describe('time entries', () => {
  it('a failed read is an empty list, as before; asked to, it says so', async () => {
    h.fail.time_entries = true;
    expect(await getOrganizationTimeEntries('org1')).toEqual([]);
    await expect(getOrganizationTimeEntries('org1', { throwOnError: true })).rejects.toBeTruthy();
  });
});
