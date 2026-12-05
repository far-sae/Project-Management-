// @vitest-environment node
// A prospect of the Email page starts no CRM automation and no CRM rule (237).
// Moved to the CRM, it is a new lead: the automation and the rules for a new
// lead start then, once. Before 235 is run (no is_prospect column) everything
// works as it did.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** The parts of 144, 187 and 201 the triggers lean on; crm_run_rules writes down what it was asked. */
const CRM = (withColumn: boolean) => `
  create table public.crm_contacts (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid,
    owner_id uuid, first_name text not null, last_name text, source text,
    lifecycle_stage text not null default 'lead', lead_status text not null default 'new'
    ${withColumn ? ', is_prospect boolean not null default false' : ''}
  );
  create table public.auto_rules (workspace_id uuid primary key, enabled boolean not null default true);
  create table public.auto_marks (entity_id uuid, expires_at timestamptz);
  create table public.auto_events (
    id bigserial primary key, workspace_id uuid, type text, contact_id uuid, deal_id uuid,
    payload jsonb, own boolean not null default false, processed_at timestamptz
  );
  create table public.crm_rules (id uuid primary key default gen_random_uuid());
  create table public.rules_asked (event text, contact_id uuid);
  create function public.crm_run_rules(p_event text, p_org uuid, p_workspace uuid, p_contact uuid, p_deal uuid, p_name text, p_owner uuid, p_stage uuid, p_source text)
  returns void language sql as $$ insert into public.rules_asked values (p_event, p_contact) $$;
  insert into public.auto_rules values ('${WS}', true);
`;

async function crm(withColumn = true): Promise<PGlite> {
  const db = await openDb();
  await db.exec(CRM(withColumn));
  await runFile(db, '237_prospect_triggers.sql');
  await runFile(db, '237_prospect_triggers.sql');
  return db;
}

const add = async (db: PGlite, name: string, prospect: boolean | null): Promise<string> =>
  one<string>(
    db,
    prospect === null
      ? `insert into crm_contacts (organization_id, workspace_id, first_name) values ($1, $2, $3) returning id`
      : `insert into crm_contacts (organization_id, workspace_id, first_name, is_prospect) values ($1, $2, $3, $4) returning id`,
    prospect === null ? [ORG, WS, name] : [ORG, WS, name, prospect],
  );
const events = async (db: PGlite, id: string): Promise<string[]> =>
  (await db.query<{ type: string }>(`select type from auto_events where contact_id = $1 order by id`, [id])).rows.map((r) => r.type);
const rules = async (db: PGlite, id: string): Promise<string[]> =>
  (await db.query<{ event: string }>(`select event from rules_asked where contact_id = $1`, [id])).rows.map((r) => r.event);

describe('237: prospects and the CRM triggers', () => {
  it('a new CRM lead starts the automation and the rules, as before', async () => {
    const db = await crm();
    const sam = await add(db, 'Sam', false);
    expect(await events(db, sam)).toEqual(['lead_created']);
    expect(await rules(db, sam)).toEqual(['lead_created']);
    await db.query(`update crm_contacts set lead_status = 'contacted' where id = $1`, [sam]);
    expect(await events(db, sam)).toEqual(['lead_created', 'lead_status_changed']);
    expect(await rules(db, sam)).toEqual(['lead_created']);
  });

  it('a prospect starts nothing, also when its status changes', async () => {
    const db = await crm();
    const priya = await add(db, 'Priya', true);
    await db.query(`update crm_contacts set lead_status = 'contacted' where id = $1`, [priya]);
    expect(await events(db, priya)).toEqual([]);
    expect(await rules(db, priya)).toEqual([]);
  });

  it('a prospect moved to the CRM starts what a new lead starts, once', async () => {
    const db = await crm();
    const elena = await add(db, 'Elena', true);
    await db.query(`update crm_contacts set is_prospect = false where id = $1`, [elena]);
    expect(await events(db, elena)).toEqual(['lead_created']);
    expect(await rules(db, elena)).toEqual(['lead_created']);
    // Later changes are those of any lead: nothing starts again.
    await db.query(`update crm_contacts set first_name = 'Elena R.', is_prospect = false where id = $1`, [elena]);
    await db.query(`update crm_contacts set lead_status = 'contacted' where id = $1`, [elena]);
    expect(await events(db, elena)).toEqual(['lead_created', 'lead_status_changed']);
    expect(await rules(db, elena)).toEqual(['lead_created']);
  });

  it('a lead a rule gives to somebody does not start the rules again', async () => {
    const db = await crm();
    const sam = await add(db, 'Sam', false);
    await db.query(`update crm_contacts set owner_id = $2 where id = $1`, [sam, ORG]);
    expect(await rules(db, sam)).toEqual(['lead_created']);
    expect(await events(db, sam)).toEqual(['lead_created']);
  });

  it('works as before while the database has no prospects column', async () => {
    const db = await crm(false);
    const dana = await add(db, 'Dana', null);
    await db.query(`update crm_contacts set lead_status = 'contacted' where id = $1`, [dana]);
    expect(await events(db, dana)).toEqual(['lead_created', 'lead_status_changed']);
    expect(await rules(db, dana)).toEqual(['lead_created']);
  });

  it('starts nothing without automation rules switched on, as before', async () => {
    const db = await crm();
    await db.exec(`update auto_rules set enabled = false`);
    const sam = await add(db, 'Sam', false);
    expect(await events(db, sam)).toEqual([]);
    expect(await rules(db, sam)).toEqual(['lead_created']);
  });

  it('changes nothing when the CRM, its automation or its rules are not there yet', async () => {
    const db = await openDb();
    await expect(runFile(db, '237_prospect_triggers.sql')).resolves.toBeDefined();
    await db.exec(`create table public.crm_contacts (id uuid primary key default gen_random_uuid(), organization_id uuid, workspace_id uuid, first_name text)`);
    await runFile(db, '237_prospect_triggers.sql');
    expect(await one(db, `select count(*)::int from pg_trigger where tgrelid = 'public.crm_contacts'::regclass and not tgisinternal`)).toBe(0);
  });
});
