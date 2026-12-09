// The timeline service can be asked for what is older than a moment, and for
// what happened between two moments (one chosen day).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ calls: [] as Array<[string, ...unknown[]]> }));

vi.mock('@/services/supabase/config', () => {
  const query: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'order', 'limit', 'lte', 'gte', 'lt', 'is', 'in', 'or']) {
    query[name] = (...args: unknown[]) => { h.calls.push([name, ...args]); return query; };
  }
  query.then = (done: (v: { data: unknown[]; error: null }) => unknown) => Promise.resolve({ data: [], error: null }).then(done);
  return { supabase: { from: (table: string) => { h.calls.push(['from', table]); return query; } } };
});

import { listActivities } from '@/services/supabase/crmHub/activities';

const called = (name: string) => h.calls.filter(([n]) => n === name).map(([, ...args]) => args);

beforeEach(() => { h.calls.length = 0; });

describe('listActivities', () => {
  it('asks for nothing about time when no time is given', async () => {
    await listActivities('org-1', { contactId: 'lead-1', limit: 100 });
    expect(called('lte')).toEqual([]);
    expect(called('gte')).toEqual([]);
    expect(called('lt')).toEqual([]);
    expect(called('limit')).toEqual([[100]]);
  });

  it('brings what is older than a moment, that moment included', async () => {
    const before = new Date('2026-12-03T10:00:00.000Z');
    await listActivities('org-1', { contactId: 'lead-1', before, limit: 100 });
    expect(called('lte')).toEqual([['created_at', '2026-12-03T10:00:00.000Z']]);
    expect(called('eq')).toContainEqual(['contact_id', 'lead-1']);
  });

  it('brings one day: from its start up to, and not with, the next', async () => {
    const from = new Date('2026-12-03T00:00:00.000Z');
    const to = new Date('2026-12-04T00:00:00.000Z');
    await listActivities('org-1', { companyId: 'co-1', from, to });
    expect(called('gte')).toEqual([['created_at', '2026-12-03T00:00:00.000Z']]);
    expect(called('lt')).toEqual([['created_at', '2026-12-04T00:00:00.000Z']]);
    expect(called('limit')).toEqual([]);
  });
});
