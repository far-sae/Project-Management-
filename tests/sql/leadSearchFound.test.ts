// @vitest-environment node
// 275, part 1: a person says which saved search found them, so the results
// board of Find leads can say what became of each search's people. Safe to run
// again (the harness runs it twice), also before the leads are there.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { one, openDb, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000 });

const FILE = '275_buyer_groups.sql';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

// The two tables as the earlier files left them, as far as this file goes.
const TABLES = `
  create table public.crm_contacts (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid,
    first_name text not null, created_at timestamptz not null default now()
  );
  create table public.crm_lead_searches (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid not null,
    name text not null, auto_enabled boolean not null default false
  );
`;

async function db(): Promise<PGlite> {
  const d = await openDbWith(TABLES, FILE);
  await d.query(`insert into crm_lead_searches (organization_id, workspace_id, name) values ($1, $2, 'Dental clinics in the UK')`, [ORG, WS]);
  return d;
}

describe('275_buyer_groups.sql, which saved search found a lead', () => {
  it('a person has no search until one finds them, and then names it', async () => {
    const d = await db();
    await d.query(`insert into crm_contacts (organization_id, workspace_id, first_name) values ($1, $2, 'Dana')`, [ORG, WS]);
    expect(await one(d, `select lead_search_id from crm_contacts where first_name = 'Dana'`)).toBeNull();
    await d.query(`insert into crm_contacts (organization_id, workspace_id, first_name, lead_search_id) select $1, $2, 'Priya', id from crm_lead_searches`, [ORG, WS]);
    expect(await one(d, `select s.name from crm_contacts c join crm_lead_searches s on s.id = c.lead_search_id where c.first_name = 'Priya'`)).toBe('Dental clinics in the UK');
  });

  it('keeps the person when the search is deleted', async () => {
    const d = await db();
    await d.query(`insert into crm_contacts (organization_id, workspace_id, first_name, lead_search_id) select $1, $2, 'Priya', id from crm_lead_searches`, [ORG, WS]);
    await d.query(`delete from crm_lead_searches`);
    expect(await one(d, `select count(*)::int from crm_contacts`)).toBe(1);
    expect(await one(d, `select lead_search_id from crm_contacts`)).toBeNull();
  });

  it('takes only a search that exists', async () => {
    const d = await db();
    await expect(d.query(`insert into crm_contacts (organization_id, workspace_id, first_name, lead_search_id) values ($1, $2, 'Sam', gen_random_uuid())`, [ORG, WS])).rejects.toThrow();
  });

  it('can be run again, and does nothing before the leads are there', async () => {
    const d = await db();
    await runFile(d, FILE);
    expect(await one(d, `select count(*)::int from pg_indexes where indexname = 'idx_crm_contacts_lead_search'`)).toBe(1);
    const empty = await openDb(FILE);
    expect(await one(empty, `select to_regclass('public.crm_contacts') is null`)).toBe(true);
  });
});
