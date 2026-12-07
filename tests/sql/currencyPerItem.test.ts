// @vitest-environment node
// 252: every money item can have its own currency. Rows that had none get the
// company's currency (amounts never change), new rows without one get it too,
// and billing plans may be in any three-letter currency.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000 });

const FILE = '252_currency_per_item.sql';
const GBP_ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const INDIA_ORG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BARE_ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const WS = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PERSON = '11111111-1111-4111-8111-111111111111';

// The tables as the earlier files left them, as far as currency goes.
const TABLES = `
  alter table public.organizations add column settings jsonb not null default '{}'::jsonb, add column country text;
  create table public.crm_deals (id uuid primary key default gen_random_uuid(), organization_id uuid not null, value numeric not null default 0, currency text);
  create table public.crm_client_accounts (id uuid primary key default gen_random_uuid(), organization_id uuid not null, agreed_amount numeric(14,2) not null default 0, currency text);
  create table public.expenses (expense_id uuid primary key default gen_random_uuid(), organization_id uuid not null, amount numeric(12,2) not null default 0, currency text not null default 'USD');
  create table public.employee_profiles (user_id uuid not null, organization_id uuid not null, pay_rate numeric(12,2) not null default 0, currency text not null default 'USD', primary key (organization_id, user_id));
  create table public.payroll_runs (run_id uuid primary key default gen_random_uuid(), organization_id uuid not null, currency text not null default 'USD');
  create table public.payroll_items (item_id uuid primary key default gen_random_uuid(), run_id uuid not null, organization_id uuid not null, net_pay numeric(14,2) not null default 0, currency text not null default 'USD');
  create table public.sr_workspaces (id uuid primary key);
  create table public.sr_invoices (id uuid primary key default gen_random_uuid(), workspace_id uuid not null, total_minor bigint not null default 0, currency text);
  create table public.sr_projects (id uuid primary key default gen_random_uuid(), workspace_id uuid not null, monthly_fee_minor bigint not null default 0,
    currency text not null check (currency in ('GBP', 'USD', 'EUR', 'CAD', 'AUD', 'NZD', 'INR', 'AED')));
`;

async function company(): Promise<PGlite> {
  const db = await openDb();
  await db.exec(TABLES);
  await db.query(`insert into organizations (organization_id, name, settings, country) values
    ($1, 'Northwind Studio', '{"currency":"GBP"}', 'US'),
    ($2, 'Priya Nair Design', '{}', 'IN'),
    ($3, 'Dana Ltd', '{}', null)`, [GBP_ORG, INDIA_ORG, BARE_ORG]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Studio')`, [WS, GBP_ORG]);
  await db.query(`insert into sr_workspaces (id) values ($1)`, [WS]);
  // Rows from before: some without a currency, some with one of their own.
  await db.query(`insert into crm_deals (organization_id, value, currency) values ($1, 1200, null), ($1, 500, 'USD'), ($2, 900, ''), ($3, 10, null)`, [GBP_ORG, INDIA_ORG, BARE_ORG]);
  await db.query(`insert into crm_client_accounts (organization_id, agreed_amount, currency) values ($1, 300, null), ($1, 40, 'EUR')`, [GBP_ORG]);
  await db.query(`insert into sr_invoices (workspace_id, total_minor, currency) values ($1, 5000, null), ($1, 700, 'USD')`, [WS]);
  await db.query(`insert into sr_projects (workspace_id, monthly_fee_minor, currency) values ($1, 100, 'GBP')`, [WS]);
  await runFile(db, FILE);
  await runFile(db, FILE);
  return db;
}

const rows = (db: PGlite, sql: string, params: unknown[] = []) =>
  db.query<Record<string, unknown>>(sql, params).then((r) => r.rows);

describe('252 currency per item', () => {
  it('still fills in old deals that a check of the table would refuse to change', async () => {
    const db = await openDb();
    await db.exec(TABLES);
    await db.query(`insert into organizations (organization_id, name, settings) values ($1, 'Northwind Studio', '{"currency":"GBP"}')`, [GBP_ORG]);
    await db.query(`insert into crm_deals (organization_id, value, currency) values ($1, 1200, null)`, [GBP_ORG]);
    // Like crm_validate_related_workspace: a deal linked to a lead of another workspace may not be changed.
    await db.exec(`
      create function refuse_change() returns trigger language plpgsql as $$
      begin raise exception 'Related CRM records must belong to the same workspace' using errcode = '23514'; end $$;
      create trigger refuse_change before update on public.crm_deals for each row execute function refuse_change();
    `);
    await runFile(db, FILE);
    expect(await rows(db, `select currency from crm_deals`)).toEqual([{ currency: 'GBP' }]);
    // The check is back on afterwards.
    await expect(db.query(`update crm_deals set value = 1`)).rejects.toThrow(/same workspace/);
  });

  it('works out the company currency: its own setting, else its country, else dollars', async () => {
    const db = await company();
    expect(await one(db, `select public.company_currency($1)`, [GBP_ORG])).toBe('GBP');
    expect(await one(db, `select public.company_currency($1)`, [INDIA_ORG])).toBe('INR');
    expect(await one(db, `select public.company_currency($1)`, [BARE_ORG])).toBe('USD');
    expect(await one(db, `select public.company_currency($1)`, ['eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'])).toBe('USD');
  });

  it('gives old rows without a currency the company currency and never changes an amount', async () => {
    const db = await company();
    expect(await rows(db, `select value::int, currency from crm_deals order by value`)).toEqual([
      { value: 10, currency: 'USD' }, { value: 500, currency: 'USD' }, { value: 900, currency: 'INR' }, { value: 1200, currency: 'GBP' },
    ]);
    expect(await rows(db, `select agreed_amount::int as amount, currency from crm_client_accounts order by agreed_amount`)).toEqual([
      { amount: 40, currency: 'EUR' }, { amount: 300, currency: 'GBP' },
    ]);
    expect(await rows(db, `select total_minor::int as total, currency from sr_invoices order by total_minor`)).toEqual([
      { total: 700, currency: 'USD' }, { total: 5000, currency: 'GBP' },
    ]);
  });

  it('gives a new row without a currency the company currency, and keeps one that was chosen', async () => {
    const db = await company();
    await db.query(`insert into expenses (organization_id, amount) values ($1, 12)`, [GBP_ORG]);
    await db.query(`insert into expenses (organization_id, amount, currency) values ($1, 30, 'EUR')`, [GBP_ORG]);
    await db.query(`insert into employee_profiles (organization_id, user_id, pay_rate) values ($1, $2, 20)`, [INDIA_ORG, PERSON]);
    await db.query(`insert into payroll_runs (organization_id) values ($1)`, [GBP_ORG]);
    await db.query(`insert into payroll_items (run_id, organization_id, net_pay) values (gen_random_uuid(), $1, 100)`, [GBP_ORG]);
    await db.query(`insert into crm_deals (organization_id, value) values ($1, 77)`, [INDIA_ORG]);
    await db.query(`insert into crm_client_accounts (organization_id, agreed_amount, currency) values ($1, 5, '')`, [GBP_ORG]);
    expect(await rows(db, `select amount::int, currency from expenses order by amount`)).toEqual([
      { amount: 12, currency: 'GBP' }, { amount: 30, currency: 'EUR' },
    ]);
    expect(await one(db, `select currency from employee_profiles`)).toBe('INR');
    expect(await one(db, `select currency from payroll_runs`)).toBe('GBP');
    expect(await one(db, `select currency from payroll_items`)).toBe('GBP');
    expect(await one(db, `select currency from crm_deals where value = 77`)).toBe('INR');
    expect(await one(db, `select currency from crm_client_accounts where agreed_amount = 5`)).toBe('GBP');
  });

  it('lets a billing plan be in any three-letter currency, but nothing else', async () => {
    const db = await company();
    await db.query(`insert into sr_projects (workspace_id, currency) values ($1, 'CHF')`, [WS]);
    expect(await one(db, `select count(*)::int from sr_projects where currency = 'CHF'`)).toBe(1);
    await expect(db.query(`insert into sr_projects (workspace_id, currency) values ($1, 'swiss')`, [WS])).rejects.toThrow();
  });

  it('does not let the browser\'s anonymous role ask for a company currency', async () => {
    const db = await company();
    expect(await one(db, `select has_function_privilege('anon', 'public.company_currency(uuid)', 'execute')`)).toBe(false);
    expect(await one(db, `select has_function_privilege('authenticated', 'public.company_currency(uuid)', 'execute')`)).toBe(true);
  });
});
