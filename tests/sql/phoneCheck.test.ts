// @vitest-environment node
// 256: a lead keeps what the check of its phone number found, a saved search
// can be told to check phone numbers, and checking one costs 1 credit. Safe to
// run again (the harness runs it twice), also before credits (228) are there.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, one, openDb, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000 });

const FILE = '256_phone_check.sql';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

// The two tables as the earlier files left them, as far as this file goes.
const TABLES = `
  create table public.crm_contacts (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid,
    first_name text not null, phone text, created_at timestamptz not null default now()
  );
  create table public.crm_lead_searches (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid not null,
    name text not null, auto_enabled boolean not null default false
  );
`;

async function db(...more: string[]): Promise<PGlite> {
  const d = await openDbWith(TABLES, ...more, FILE);
  await d.query(`insert into crm_contacts (organization_id, workspace_id, first_name, phone) values ($1, $2, 'Priya', '+44 20 7946 0958')`, [ORG, WS]);
  await d.query(`insert into crm_lead_searches (organization_id, workspace_id, name) values ($1, $2, 'UK dentists')`, [ORG, WS]);
  return d;
}

describe('256_phone_check.sql', () => {
  it('gives a lead the columns of its phone check, empty until it is checked', async () => {
    const d = await db();
    expect(await one(d, `select phone_status from crm_contacts`)).toBeNull();
    await d.query(`update crm_contacts set phone_status = 'valid', phone_line_type = 'landline', phone_carrier = 'BT',
      phone_checked_at = now(), phone_checked_e164 = '+442079460958'`);
    expect(await one(d, `select phone_line_type from crm_contacts`)).toBe('landline');
  });

  it('takes only the known words for what a check found', async () => {
    const d = await db();
    for (const status of ['valid', 'invalid', 'unknown']) await d.query(`update crm_contacts set phone_status = $1`, [status]);
    for (const type of ['mobile', 'landline', 'voip', 'toll-free', 'unknown']) await d.query(`update crm_contacts set phone_line_type = $1`, [type]);
    await expect(d.query(`update crm_contacts set phone_status = 'maybe'`)).rejects.toThrow();
    await expect(d.query(`update crm_contacts set phone_line_type = 'pager'`)).rejects.toThrow();
    await expect(d.query(`update crm_contacts set phone_carrier = repeat('x', 121)`)).rejects.toThrow();
  });

  it('a saved search checks no phone numbers until it is told to', async () => {
    const d = await db();
    expect(await one(d, `select auto_check_phones from crm_lead_searches`)).toBe(false);
    await d.query(`update crm_lead_searches set auto_check_phones = true`);
    expect(await one(d, `select auto_check_phones from crm_lead_searches`)).toBe(true);
  });

  it('prices a phone check at 1 credit, and leaves a price the owner changed as it is', async () => {
    const d = await db('228_credits.sql');
    expect(Number(await asService(d, () => one(d, `select credits from credit_costs where action = 'phone_check'`)))).toBe(1);
    await asService(d, () => d.query(`update credit_costs set credits = 2 where action = 'phone_check'`));
    await runFile(d, FILE);
    expect(Number(await asService(d, () => one(d, `select credits from credit_costs where action = 'phone_check'`)))).toBe(2);
  });

  it('runs again without harm, keeping what is there', async () => {
    const d = await db();
    await d.query(`update crm_contacts set phone_status = 'invalid'`);
    await d.query(`update crm_lead_searches set auto_check_phones = true`);
    await runFile(d, FILE);
    await runFile(d, FILE);
    expect(await one(d, `select phone_status from crm_contacts`)).toBe('invalid');
    expect(await one(d, `select auto_check_phones from crm_lead_searches`)).toBe(true);
  });

  it('does nothing and fails nowhere when the CRM tables and credits are not there yet', async () => {
    const d = await openDb(FILE);
    expect(await one(d, `select to_regclass('public.crm_contacts')::text`)).toBeNull();
  });
});
