// @vitest-environment node
// 236: answers to emails written on a lead's page. They are read like every
// other CRM table: only by people who can open that workspace's CRM (165),
// never by every member of the organisation.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_SALES = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const WS_OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const SAM = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01'; // can open the Sales workspace
const DANA = 'cccccccc-cccc-4ccc-8ccc-cccccccccc02'; // in the organisation, but only in the other workspace
const LEAD = 'dddddddd-dddd-4ddd-8ddd-dddddddddd01';
const BOX = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01';

/** The parts of the CRM (144, 165) and its access rules that 236 leans on, cut down. */
const CRM = `
  create table public.workspace_access (user_id uuid, workspace_id uuid);
  create function public.is_org_member(p_org uuid) returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.organizations o, jsonb_array_elements(o.members) m
                   where o.organization_id = p_org and (m->>'userId')::uuid = auth.uid());
  $$;
  create function public.can_access_crm_scope(p_org uuid, p_workspace uuid) returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.workspace_access a where a.workspace_id = p_workspace and a.user_id = auth.uid());
  $$;
  create table public.crm_contacts (
    id uuid primary key, organization_id uuid not null, workspace_id uuid, owner_id uuid,
    first_name text, lead_status text not null default 'new'
  );
  create table public.crm_activities (
    id uuid primary key default gen_random_uuid(), organization_id uuid, workspace_id uuid, user_id uuid, type text,
    description text, contact_id uuid, metadata jsonb not null default '{}'::jsonb
  );
`;

async function setUp(): Promise<PGlite> {
  const db = await openDb();
  await db.exec(CRM);
  await runFile(db, '236_crm_email_replies.sql');
  await runFile(db, '236_crm_email_replies.sql');
  await db.query(`insert into auth.users (id) values ($1), ($2)`, [SAM, DANA]);
  await db.query(`insert into organizations (organization_id, members) values ($1, $2::jsonb)`, [ORG, JSON.stringify([{ userId: SAM }, { userId: DANA }])]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $3, 'Sales'), ($2, $3, 'Other')`, [WS_SALES, WS_OTHER, ORG]);
  await db.query(`insert into workspace_access values ($1, $2), ($3, $4)`, [SAM, WS_SALES, DANA, WS_OTHER]);
  await db.query(`insert into crm_contacts (id, organization_id, workspace_id, first_name) values ($1, $2, $3, 'Elena')`, [LEAD, ORG, WS_SALES]);
  await db.query(`insert into email_accounts (id, organization_id, label) values ($1, $2, 'Sales')`, [BOX, ORG]);
  await asService(db, async () => {
    await db.query(
      `insert into crm_lead_emails (organization_id, workspace_id, contact_id, user_id, to_email, subject, body_text, sent_at)
       values ($1, $2, $3, $4, 'elena@northwind.example', 'Your website', 'Hello Elena', now() - interval '1 hour')`,
      [ORG, WS_SALES, LEAD, SAM],
    );
    await db.query(`select public.record_crm_reply($1, 'Elena@Northwind.example', now(), 'Re: Your website', 'Tuesday works')`, [BOX]);
  });
  return db;
}

const count = (db: PGlite, table: string) => one<number>(db, `select count(*)::int from public.${table}`);

describe('236: answers to lead emails', () => {
  it('records the first answer and puts it on the lead timeline', async () => {
    const db = await setUp();
    expect(await count(db, 'crm_email_replies')).toBe(1);
    expect(await one(db, `select description from crm_activities`)).toBe('Replied to “Your website”\n\nTuesday works');
    expect(await one(db, `select lead_status from crm_contacts`)).toBe('connected');
    // A second sight of the same answer changes nothing.
    await asService(db, () => db.query(`select public.record_crm_reply($1, 'elena@northwind.example', now(), 'Re: Your website', 'again')`, [BOX]));
    expect(await count(db, 'crm_email_replies')).toBe(1);
  });

  it('is read by a person who can open that workspace', async () => {
    const db = await setUp();
    expect(await asUser(db, SAM, () => count(db, 'crm_lead_emails'))).toBe(1);
    expect(await asUser(db, SAM, () => count(db, 'crm_email_replies'))).toBe(1);
  });

  it('is not read by a member of the organisation without access to that workspace', async () => {
    const db = await setUp();
    expect(await asUser(db, DANA, () => count(db, 'crm_lead_emails'))).toBe(0);
    expect(await asUser(db, DANA, () => count(db, 'crm_email_replies'))).toBe(0);
  });

  it('cannot be written from a browser', async () => {
    const db = await setUp();
    await expect(asUser(db, SAM, () => db.query(`delete from crm_email_replies`))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, SAM, () => db.query(`select public.record_crm_reply($1, 'x@y.example', now(), '', '')`, [BOX]))).rejects.toThrow(/permission denied/);
  });
});
