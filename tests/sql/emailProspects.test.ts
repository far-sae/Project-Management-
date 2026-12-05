// @vitest-environment node
// Prospects (Email page) and leads (CRM) are told apart by crm_contacts.is_prospect
// (235). People found with Find leads that nobody worked on in the CRM become
// prospects the first time it runs; everybody else stays a lead, and a second
// run moves nobody.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OWNER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const GROUP = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

/** The parts of the CRM (144, 188) this file looks at. */
const CRM = `
  create table public.crm_contacts (
    id text primary key, organization_id uuid not null, workspace_id uuid, first_name text not null,
    source text, lifecycle_stage text not null default 'lead', lead_status text not null default 'new',
    owner_id uuid, pain_point text, group_id uuid
  );
  create table public.crm_deals (id text primary key, contact_id text);
  create table public.crm_tasks (id text primary key, contact_id text);
  create table public.crm_notes (id text primary key, contact_id text);
  create table public.crm_calls (id text primary key, contact_id text);
  create table public.crm_activities (id text primary key, contact_id text, type text not null, metadata jsonb not null default '{}'::jsonb);
`;

async function crm(): Promise<PGlite> {
  const db = await openDb();
  await db.exec(CRM);
  const person = (id: string, source: string | null, stage = 'lead', status = 'new') =>
    db.query(`insert into crm_contacts (id, organization_id, workspace_id, first_name, source, lifecycle_stage, lead_status) values ($1, $2, $3, $1, $4, $5, $6)`, [id, ORG, WS, source, stage, status]);
  await person('found', 'Lead search');
  await person('found-old', 'People Data Labs');
  await person('found-apollo', 'Apollo');
  await person('mailed', 'Lead search');
  await person('by-hand', 'Website');
  await person('no-source', null);
  // Added on the Email page: no source, no owner, no "added" line on a timeline.
  await person('email-page', null);
  await person('email-page-blank', '  ');
  await person('in-group', null);
  await person('pain-point', null);
  await person('in-group-with-deal', null);
  await person('website-in-group', 'Website');
  await person('crm-in-group', null);
  await db.exec(`
    update crm_contacts set owner_id = '${OWNER}' where id in ('no-source', 'in-group', 'crm-in-group');
    update crm_contacts set group_id = '${GROUP}' where id in ('in-group', 'in-group-with-deal', 'website-in-group', 'crm-in-group');
    update crm_contacts set pain_point = 'Rebooks by phone' where id = 'pain-point';
    update crm_contacts set lead_status = 'contacted' where id = 'crm-in-group';
  `);
  await person('with-deal', 'Lead search');
  await person('with-task', 'Lead search');
  await person('with-note', 'Lead search');
  await person('with-call', 'Lead search');
  await person('replied', 'Lead search');
  await person('met', 'Lead search');
  await person('qualified', 'Lead search', 'sales_qualified_lead');
  await person('contacted', 'Lead search', 'lead', 'contacted');
  await person('subscriber', 'Lead search', 'subscriber');
  await db.exec(`
    insert into crm_deals values ('d1', 'with-deal'), ('d2', 'in-group-with-deal');
    insert into crm_tasks values ('t1', 'with-task');
    insert into crm_notes values ('n1', 'with-note');
    insert into crm_calls values ('k1', 'with-call');
    insert into crm_activities values
      ('a1', 'found', 'contact_created', '{}'),
      ('a2', 'mailed', 'contact_created', '{}'),
      ('a3', 'mailed', 'email', '{"source":"email","direction":"out","automation":"true"}'),
      ('a4', 'mailed', 'email', '{"source":"email","direction":"bounce","automation":"true"}'),
      ('a5', 'replied', 'email', '{"source":"email","direction":"in"}'),
      ('a6', 'met', 'meeting', '{}'),
      ('a7', 'no-source', 'contact_created', '{}'),
      ('a8', 'in-group', 'contact_created', '{}');
  `);
  return db;
}

const prospects = async (db: PGlite): Promise<string[]> =>
  (await db.query<{ id: string }>(`select id from crm_contacts where is_prospect order by id`)).rows.map((r) => r.id);

describe('235: prospects on the Email page', () => {
  it('makes found people and people of the Email page nobody worked on into prospects, and keeps everybody else a lead', async () => {
    const db = await crm();
    await runFile(db, '235_email_prospects.sql');
    // Email page: in a group or with a pain point (only the Email page writes those), or added
    // there (no source, no owner, never added in the CRM). A deal or a status change keeps a lead.
    expect(await prospects(db)).toEqual([
      'email-page', 'email-page-blank', 'found', 'found-apollo', 'found-old', 'in-group', 'mailed', 'pain-point', 'subscriber',
    ]);
    // A new person is a CRM lead unless told otherwise.
    await db.query(`insert into crm_contacts (id, organization_id, first_name) values ('new', $1, 'Sam')`, [ORG]);
    expect(await one(db, `select is_prospect from crm_contacts where id = 'new'`)).toBe(false);
  });

  it('moves nobody when it runs again, so a prospect moved to the CRM stays there', async () => {
    const db = await crm();
    await runFile(db, '235_email_prospects.sql');
    await db.exec(`update crm_contacts set is_prospect = false where id = 'found'`);
    await runFile(db, '235_email_prospects.sql');
    expect(await prospects(db)).toEqual(['email-page', 'email-page-blank', 'found-apollo', 'found-old', 'in-group', 'mailed', 'pain-point', 'subscriber']);
  });

  it('adds an index for the lists of one workspace', async () => {
    const db = await crm();
    await runFile(db, '235_email_prospects.sql');
    expect(await one(db, `select count(*)::int from pg_indexes where indexname = 'idx_crm_contacts_prospect'`)).toBe(1);
  });

  it('works when the CRM has no calls, follow-ups or notes yet', async () => {
    const db = await openDb();
    await db.exec(`
      create table public.crm_contacts (id text primary key, organization_id uuid not null, workspace_id uuid, first_name text not null, source text, lifecycle_stage text not null default 'lead', lead_status text not null default 'new');
      insert into crm_contacts (id, organization_id, first_name, source) values ('found', '${ORG}', 'Dana', 'Lead search');
    `);
    await runFile(db, '235_email_prospects.sql');
    expect(await prospects(db)).toEqual(['found']);
  });

  it('changes nothing when the CRM is not there yet', async () => {
    const db = await openDb();
    await expect(runFile(db, '235_email_prospects.sql')).resolves.toBeDefined();
    expect(await one(db, `select to_regclass('public.crm_contacts')::text`)).toBeNull();
  });
});
