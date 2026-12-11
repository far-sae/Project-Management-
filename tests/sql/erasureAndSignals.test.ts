// @vitest-environment node
// 279: "delete this person everywhere", the do-not-contact list that keeps an
// erased person out for good, and who may read and change a buying signal.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const FILE = '279_buying_signals_and_erasure.sql';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
const WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const WS_TWO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const OTHER_WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3';
const OWNER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01';
const TOM = 'cccccccc-cccc-4ccc-8ccc-cccccccccc02'; // a member with the CRM
const VIEWER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03';
const NO_DELETE = 'cccccccc-cccc-4ccc-8ccc-cccccccccc04'; // a member whose Delete was switched off
const OUTSIDER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc05';
const ELENA = 'dddddddd-dddd-4ddd-8ddd-dddddddddd01';
const ELENA_TWICE = 'dddddddd-dddd-4ddd-8ddd-dddddddddd02'; // the same email, in the other workspace
const COLLEAGUE = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03';
const FAR = 'dddddddd-dddd-4ddd-8ddd-dddddddddd04'; // the same email in another organisation
const COMPANY = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee01';
const DEAL = 'ffffffff-ffff-4fff-8fff-ffffffffff01';

/** The parts of the CRM, of email and of documents that 279 looks at, cut down. */
const CRM = `
  create function public.is_org_member(p_org uuid) returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.organizations o where o.organization_id = p_org and (o.owner_id = auth.uid() or exists (
      select 1 from jsonb_array_elements(o.members) m where (m->>'userId')::uuid = auth.uid())));
  $$;
  create function public.is_org_viewer(p_org uuid) returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.organizations o, jsonb_array_elements(o.members) m
                   where o.organization_id = p_org and (m->>'userId')::uuid = auth.uid() and m->>'role' = 'viewer');
  $$;
  create function public.can_access_crm_scope(p_org uuid, p_workspace uuid) returns boolean language sql stable security definer set search_path = public as $$
    select public.is_org_member(p_org);
  $$;
  create table public.org_member_access (organization_id uuid, user_id uuid, area text, level text);
  create table public.crm_companies (id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid, name text not null, phone text);
  create table public.crm_contacts (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid, owner_id uuid,
    company_id uuid references public.crm_companies(id) on delete set null,
    first_name text not null, last_name text, email text, phone text
  );
  alter table public.crm_contacts enable row level security;
  create policy crm_contacts_read on public.crm_contacts for select to authenticated using (public.is_org_member(organization_id));
  -- "Own leads only" (198): Tom sees the leads he owns.
  create policy crm_contacts_own on public.crm_contacts as restrictive for select to authenticated
    using (auth.uid() <> '${TOM}'::uuid or owner_id = auth.uid());
  create policy crm_contacts_write on public.crm_contacts for all to authenticated using (public.is_org_member(organization_id)) with check (public.is_org_member(organization_id));
  create table public.crm_deals (id uuid primary key, organization_id uuid, contact_id uuid references public.crm_contacts(id) on delete set null, name text);
  create table public.crm_tasks (id uuid primary key default gen_random_uuid(), organization_id uuid, contact_id uuid references public.crm_contacts(id) on delete set null, title text);
  create table public.crm_notes (id uuid primary key default gen_random_uuid(), contact_id uuid references public.crm_contacts(id) on delete cascade, body text);
  create table public.crm_note_attachments (id uuid primary key default gen_random_uuid(), note_id uuid references public.crm_notes(id) on delete cascade, storage_path text);
  create table public.crm_activities (id uuid primary key default gen_random_uuid(), contact_id uuid references public.crm_contacts(id) on delete cascade, type text, description text);
  create table public.crm_calls (
    id uuid primary key default gen_random_uuid(), organization_id uuid, contact_id uuid references public.crm_contacts(id) on delete set null,
    to_number text, from_number text, recording_sid text
  );
  create table public.crm_meetings (id uuid primary key default gen_random_uuid(), organization_id uuid, contact_id uuid references public.crm_contacts(id) on delete set null, invited_email text, call_notes jsonb);
  create table public.crm_client_accounts (id uuid primary key default gen_random_uuid(), contact_id uuid not null references public.crm_contacts(id) on delete cascade);
  create table public.crm_changes (id uuid primary key default gen_random_uuid(), record_id uuid, changes jsonb);
  create table public.crm_trash (id uuid primary key default gen_random_uuid(), organization_id uuid, record_id uuid, record jsonb);
  create table public.email_campaigns (id uuid primary key default gen_random_uuid(), organization_id uuid, kind text, subject text);
  create table public.email_messages (
    id uuid primary key default gen_random_uuid(), organization_id uuid, campaign_id uuid references public.email_campaigns(id) on delete cascade,
    contact_id uuid references public.crm_contacts(id) on delete set null, to_email text, status text
  );
  create table public.email_sequence_enrollments (id uuid primary key default gen_random_uuid(), organization_id uuid, contact_id uuid references public.crm_contacts(id) on delete set null, to_email text);
  create table public.email_inbox_events (id uuid primary key default gen_random_uuid(), organization_id uuid, address text);
  create table public.email_suppressions (id uuid primary key default gen_random_uuid(), organization_id uuid, email text not null, reason text, unique (organization_id, email));
  create table public.security_audit_log (
    event_id uuid primary key default gen_random_uuid(), organization_id uuid, actor_user_id uuid, action text not null,
    target_type text, target_id text, target_label text, metadata jsonb, occurred_at timestamptz default now()
  );
  create table public.sr_agreements (id uuid primary key default gen_random_uuid(), workspace_id uuid, participants jsonb);
  create table public.sr_invoices (id uuid primary key default gen_random_uuid(), workspace_id uuid, customer jsonb);
  create table public.sr_deliveries (
    id uuid primary key default gen_random_uuid(), workspace_id uuid, invoice_id uuid, agreement_id uuid, recipient text, subject text, purpose text
  );
`;

const count = (db: PGlite, table: string, where = 'true') => one<number>(db, `select count(*)::int from public.${table} where ${where}`);
const erase = (db: PGlite, contact: string, by: string) =>
  asService(db, () => one<Record<string, unknown>>(db, `select public.crm_erase_person_everywhere($1, $2)`, [contact, by]));

async function setUp(): Promise<PGlite> {
  const db = await openDbWith(CRM, FILE);
  await db.query(`insert into auth.users (id) values ($1), ($2), ($3), ($4), ($5)`, [OWNER, TOM, VIEWER, NO_DELETE, OUTSIDER]);
  await db.query(`insert into organizations (organization_id, owner_id, members) values ($1, $2, $3::jsonb), ($4, $5, '[]'::jsonb)`, [
    ORG, OWNER, JSON.stringify([{ userId: TOM, role: 'member' }, { userId: VIEWER, role: 'viewer' }, { userId: NO_DELETE, role: 'member' }]), OTHER_ORG, OUTSIDER,
  ]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $4, 'Sales'), ($2, $4, 'Support'), ($3, $5, 'Elsewhere')`, [WS, WS_TWO, OTHER_WS, ORG, OTHER_ORG]);
  await db.query(`insert into org_member_access values ($1, $2, 'crm', 'use'), ($1, $3, 'crm', 'use'), ($1, $3, 'action_delete', 'off')`, [ORG, TOM, NO_DELETE]);
  await db.query(`insert into crm_companies (id, organization_id, workspace_id, name, phone) values ($1, $2, $3, 'Northwind Studio', '+44 20 7946 0000')`, [COMPANY, ORG, WS]);
  await db.query(
    `insert into crm_contacts (id, organization_id, workspace_id, owner_id, company_id, first_name, last_name, email, phone) values
       ($1, $5, $6, $9, $10, 'Elena', 'Rossi', 'Elena.Rossi@northwind.example', '+44 7700 900123'),
       ($2, $5, $7, null, null, 'Elena', 'R', 'elena.rossi@northwind.example ', null),
       ($3, $5, $6, null, $10, 'Tom', 'Okafor', 'tom@northwind.example', '020 7946 0000'),
       ($4, $8, $11, null, null, 'Elena', 'Rossi', 'elena.rossi@northwind.example', '+44 7700 900123')`,
    [ELENA, ELENA_TWICE, COLLEAGUE, FAR, ORG, WS, WS_TWO, OTHER_ORG, TOM, COMPANY, OTHER_WS],
  );
  await db.query(`insert into crm_deals values ($1, $2, $3, 'Website for Northwind')`, [DEAL, ORG, ELENA]);
  await db.query(`insert into crm_tasks (organization_id, contact_id, title) values ($1, $2, 'Call Elena'), ($1, $3, 'Call Tom')`, [ORG, ELENA, COLLEAGUE]);
  await db.query(`insert into crm_notes (id, contact_id, body) values ('99999999-9999-4999-8999-999999999901', $1, 'Likes a call on Tuesdays')`, [ELENA]);
  await db.query(`insert into crm_note_attachments (note_id, storage_path) values ('99999999-9999-4999-8999-999999999901', $1)`, [`${ORG}/note/brief.pdf`]);
  await db.query(`insert into crm_activities (contact_id, type, description) values ($1, 'note', 'Met at the fair')`, [ELENA]);
  await db.query(
    `insert into crm_calls (id, organization_id, contact_id, to_number, from_number, recording_sid) values
       ('88888888-8888-4888-8888-888888888801', $1, $2, '+447700900123', '+442079460999', 'RE0123456789abcdef0123456789abcdef'),
       ('88888888-8888-4888-8888-888888888802', $1, null, '+442079460999', '07700 900123', null),
       ('88888888-8888-4888-8888-888888888803', $1, $3, '+442079460000', '+442079460999', null)`,
    [ORG, ELENA, COLLEAGUE],
  );
  await db.query(`insert into crm_activities (id, contact_id, type) values ('88888888-8888-4888-8888-888888888802', null, 'call')`);
  await db.query(`insert into crm_meetings (organization_id, contact_id, invited_email, call_notes) values ($1, $2, null, '{"summary":"Elena wants a new site"}'), ($1, null, 'elena.rossi@northwind.example', null), ($1, $3, 'tom@northwind.example', null)`, [ORG, ELENA, COLLEAGUE]);
  await db.query(`insert into crm_client_accounts (contact_id) values ($1)`, [ELENA]);
  await db.query(`insert into crm_changes (record_id, changes) values ($1, '{"email":{"from":"old@northwind.example"}}')`, [ELENA]);
  await db.query(`insert into crm_trash (organization_id, record_id, record) values ($1, gen_random_uuid(), '{"email":"Elena.Rossi@northwind.example"}'), ($1, gen_random_uuid(), '{"email":"tom@northwind.example"}')`, [ORG]);
  await db.query(`insert into email_campaigns (id, organization_id, kind, subject) values ('77777777-7777-4777-8777-777777777701', $1, 'single', 'Hello Elena'), ('77777777-7777-4777-8777-777777777702', $1, 'bulk', 'News')`, [ORG]);
  await db.query(
    `insert into email_messages (organization_id, campaign_id, contact_id, to_email, status) values
       ($1, '77777777-7777-4777-8777-777777777701', $2, 'elena.rossi@northwind.example', 'sent'),
       ($1, '77777777-7777-4777-8777-777777777702', null, 'Elena.Rossi@northwind.example', 'queued'),
       ($1, '77777777-7777-4777-8777-777777777702', $3, 'tom@northwind.example', 'queued')`,
    [ORG, ELENA, COLLEAGUE],
  );
  await db.query(`insert into email_sequence_enrollments (organization_id, contact_id, to_email) values ($1, $2, 'elena.rossi@northwind.example'), ($1, $3, 'tom@northwind.example')`, [ORG, ELENA, COLLEAGUE]);
  await db.query(`insert into email_inbox_events (organization_id, address) values ($1, 'elena.rossi@northwind.example'), ($1, 'tom@northwind.example')`, [ORG]);
  await db.query(`insert into notifications (user_id, title, link) values ($1, 'New lead', $2), ($1, 'Other', '/crm/tasks')`, [OWNER, `/crm/contacts/${ELENA}`]);
  await db.query(`insert into sr_agreements (workspace_id, participants) values ($1, '[{"email":"elena.rossi@northwind.example"}]')`, [WS]);
  await db.query(`insert into sr_invoices (workspace_id, customer) values ($1, '{"email":"elena.rossi@northwind.example"}')`, [WS]);
  await db.query(
    `insert into sr_deliveries (workspace_id, invoice_id, recipient, subject, purpose) values
       ($1, null, 'elena.rossi@northwind.example', 'Hello', 'lead-email'),
       ($1, gen_random_uuid(), 'elena.rossi@northwind.example', 'Invoice 12', 'invoice'),
       ($1, null, 'tom@northwind.example', 'Hello', 'lead-email')`,
    [WS],
  );
  await asService(db, () => db.query(
    `insert into crm_signals (organization_id, workspace_id, kind, contact_id, company_id, summary, dedupe_key) values
       ($1, $2, 'job_change', $3, null, 'Elena Rossi moved to Kestrel Gym as Head of Sales', 'job:1'),
       ($1, $2, 'hiring', null, $4, 'Northwind Studio is hiring a Marketing Manager', 'hire:1')`,
    [ORG, WS, ELENA, COMPANY],
  ));
  return db;
}

describe('279: delete this person everywhere', () => {
  let db: PGlite;
  let done: Record<string, unknown>;
  beforeAll(async () => {
    db = await setUp();
    done = await erase(db, ELENA, TOM);
  });

  it('says what would go before anything is deleted', async () => {
    const fresh = await setUp();
    const preview = await asService(fresh, () => one<Record<string, unknown>>(fresh, `select public.crm_erase_preview($1)`, [ELENA]));
    expect(preview).toMatchObject({ leads: 2, notes: 1, followUps: 1, deals: 1, emails: 2, sequences: 1, meetings: 2, calls: 2, accounts: 1, signals: 1, hasEmail: true, hasPhone: true });
    expect(preview.recordings).toEqual(['RE0123456789abcdef0123456789abcdef']);
    expect(preview.files).toEqual([`${ORG}/note/brief.pdf`]);
    expect(await count(fresh, 'crm_contacts')).toBe(4);
  });

  it('removes every lead of the organisation with that email, and nobody else', async () => {
    expect(await count(db, 'crm_contacts', `organization_id = '${ORG}'`)).toBe(1);
    expect(await one(db, `select first_name from crm_contacts where organization_id = '${ORG}'`)).toBe('Tom');
    // The same person in another organisation is that organisation's own lead.
    expect(await count(db, 'crm_contacts', `id = '${FAR}'`)).toBe(1);
    expect(done).toMatchObject({ leads: 2, followUps: 1, calls: 2, meetings: 2, emails: 2, sequences: 1, signals: 1, dealsKept: 1, doNotContact: true });
  });

  it('removes notes, follow-ups, calls, meetings, emails, sequence places and signals of the person only', async () => {
    expect(await count(db, 'crm_notes')).toBe(0);
    expect(await count(db, 'crm_note_attachments')).toBe(0);
    expect(await one(db, `select string_agg(title, ',') from crm_tasks`)).toBe('Call Tom');
    // The call to the lead, and the call-back from their own number that had no lead on it.
    expect(await count(db, 'crm_calls')).toBe(1);
    expect(await count(db, 'crm_activities')).toBe(0);
    expect(await one(db, `select string_agg(invited_email, ',') from crm_meetings`)).toBe('tom@northwind.example');
    expect(await one(db, `select string_agg(to_email, ',') from email_messages`)).toBe('tom@northwind.example');
    expect(await one(db, `select string_agg(to_email, ',') from email_sequence_enrollments`)).toBe('tom@northwind.example');
    expect(await one(db, `select string_agg(address, ',') from email_inbox_events`)).toBe('tom@northwind.example');
    // The email written for this one person goes; the newsletter stays.
    expect(await one(db, `select string_agg(kind, ',') from email_campaigns`)).toBe('bulk');
    expect(await one(db, `select string_agg(summary, ',') from crm_signals`)).toBe('Northwind Studio is hiring a Marketing Manager');
    expect(await count(db, 'crm_changes')).toBe(0);
    expect(await one(db, `select string_agg(record->>'email', ',') from crm_trash`)).toBe('tom@northwind.example');
    expect(await one(db, `select string_agg(title, ',') from notifications`)).toBe('Other');
  });

  it('keeps deals, invoices and agreements, and the delivery log of documents', async () => {
    expect(await one(db, `select contact_id from crm_deals where id = '${DEAL}'`)).toBeNull();
    expect(await count(db, 'crm_deals')).toBe(1);
    expect(await count(db, 'sr_agreements')).toBe(1);
    expect(await count(db, 'sr_invoices')).toBe(1);
    expect(await one(db, `select string_agg(purpose || ':' || recipient, ',' order by purpose) from sr_deliveries`)).toBe('invoice:elena.rossi@northwind.example,lead-email:tom@northwind.example');
  });

  it('keeps one do-not-contact record of hashes, the address on the do-not-email list, and an audit line without the person', async () => {
    const row = (await db.query<Record<string, string>>(`select * from crm_do_not_contact`)).rows;
    expect(row).toHaveLength(1);
    expect(row[0].organization_id).toBe(ORG);
    expect(row[0].erased_by).toBe(TOM);
    expect(row[0].email_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row[0].phone_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toMatch(/elena|rossi|7700/i);
    expect(await one(db, `select reason from email_suppressions where email = 'elena.rossi@northwind.example'`)).toBe('manual');
    const audit = (await db.query<Record<string, unknown>>(`select * from security_audit_log`)).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: 'person_erased', actor_user_id: TOM, target_type: 'do_not_contact', target_id: row[0].id });
    expect(JSON.stringify(audit)).not.toMatch(/elena|rossi|northwind|7700/i);
  });

  it('does nothing the second time', async () => {
    expect(await erase(db, ELENA, TOM)).toEqual({ gone: true });
    expect(await count(db, 'crm_do_not_contact')).toBe(1);
    expect(await count(db, 'security_audit_log')).toBe(1);
  });

  it('never adds that person again, whoever adds them, and says nothing of it', async () => {
    await asUser(db, OWNER, () => db.query(
      `insert into crm_contacts (organization_id, workspace_id, first_name, email) values
         ($1, $2, 'Elena', ' ELENA.ROSSI@northwind.example'), ($1, $2, 'Harbour', 'hello@harbourdental.example')`,
      [ORG, WS],
    ));
    await asService(db, () => db.query(`insert into crm_contacts (organization_id, workspace_id, first_name, phone) values ($1, $2, 'E. Rossi', '07700 900123')`, [ORG, WS]));
    expect(await one(db, `select string_agg(first_name, ',' order by first_name) from crm_contacts where organization_id = '${ORG}'`)).toBe('Harbour,Tom');
    // Another organisation has its own list.
    await db.query(`insert into crm_contacts (organization_id, workspace_id, first_name, email) values ($1, $2, 'Elena again', 'elena.rossi@northwind.example')`, [OTHER_ORG, OTHER_WS]);
    expect(await count(db, 'crm_contacts', `organization_id = '${OTHER_ORG}'`)).toBe(2);
  });

  it('does not let an existing lead take the erased email', async () => {
    await expect(db.query(`update crm_contacts set email = 'elena.rossi@northwind.example' where id = $1`, [COLLEAGUE])).rejects.toThrow(/asked to be deleted/);
    // Other changes to a lead go through.
    await db.query(`update crm_contacts set last_name = 'Okafor-Reid' where id = $1`, [COLLEAGUE]);
  });

  it('tells a person of the organisation which addresses are on the list, and nobody else', async () => {
    const answer = await asUser(db, TOM, () => one<{ emails: string[]; phones: string[] }>(
      db, `select public.crm_do_not_contact_check($1, $2, $3)`, [ORG, ['Elena.Rossi@northwind.example', 'tom@northwind.example'], ['+44 7700 900123', '+44 20 7946 0000']],
    ));
    expect(answer).toEqual({ emails: ['Elena.Rossi@northwind.example'], phones: ['+44 7700 900123'] });
    await expect(asUser(db, OUTSIDER, () => db.query(`select public.crm_do_not_contact_check($1, $2, $3)`, [ORG, ['a@b.example'], []]))).rejects.toThrow(/permission/);
  });

  it('keeps the list, the secret and the erase itself away from the browser', async () => {
    await expect(asUser(db, OWNER, () => db.query(`select * from crm_do_not_contact`))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, OWNER, () => db.query(`select * from crm_privacy_salts`))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, OWNER, () => db.query(`select public.crm_erase_person_everywhere($1, $2)`, [COLLEAGUE, OWNER]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, OWNER, () => db.query(`select public.crm_dnc_hash($1, 'email', 'a@b.example')`, [ORG]))).rejects.toThrow(/permission denied/);
  });
});

describe('279: who may erase, and a shared phone line', () => {
  it('refuses a viewer, an outsider and a member whose Delete is off, and changes nothing', async () => {
    const db = await setUp();
    for (const who of [VIEWER, OUTSIDER, NO_DELETE]) await expect(erase(db, ELENA, who)).rejects.toThrow(/permission/);
    expect(await count(db, 'crm_contacts')).toBe(4);
    expect(await count(db, 'crm_do_not_contact')).toBe(0);
  });

  it('does not put a number on the list that a company or another lead has too', async () => {
    const db = await setUp();
    // Tom's number is his company's line.
    await erase(db, COLLEAGUE, OWNER);
    expect(await one(db, `select phone_hash from crm_do_not_contact`)).toBeNull();
    await db.query(`insert into crm_contacts (organization_id, workspace_id, first_name, phone) values ($1, $2, 'Front desk', '+44 20 7946 0000')`, [ORG, WS]);
    expect(await count(db, 'crm_contacts', `first_name = 'Front desk'`)).toBe(1);
  });

  it('a second run of the file changes nothing', async () => {
    const db = await setUp();
    await erase(db, ELENA, OWNER);
    const before = await one<string>(db, `select email_hash from crm_do_not_contact`);
    await runFile(db, FILE);
    expect(await one(db, `select email_hash from crm_do_not_contact`)).toBe(before);
    await db.query(`insert into crm_contacts (organization_id, workspace_id, first_name, email) values ($1, $2, 'Elena', 'elena.rossi@northwind.example')`, [ORG, WS]);
    expect(await count(db, 'crm_contacts', `first_name = 'Elena' and organization_id = '${ORG}'`)).toBe(0);
  });
});

describe('279: buying signals', () => {
  let db: PGlite;
  beforeAll(async () => { db = await setUp(); });
  const summaries = (who: string) => asUser(db, who, () => one<string>(db, `select string_agg(summary, ' | ' order by kind) from crm_signals`));

  it('shows a signal to whoever can see the lead it is about', async () => {
    expect(await summaries(OWNER)).toBe('Northwind Studio is hiring a Marketing Manager | Elena Rossi moved to Kestrel Gym as Head of Sales');
    // Tom owns Elena, so he sees her signal too.
    expect(await summaries(TOM)).toContain('Elena Rossi moved');
    await db.query(`update crm_contacts set owner_id = null where id = $1`, [ELENA]);
    expect(await summaries(TOM)).toBe('Northwind Studio is hiring a Marketing Manager');
    expect(await summaries(OUTSIDER)).toBeNull();
    await db.query(`update crm_contacts set owner_id = $2 where id = $1`, [ELENA, TOM]);
  });

  it('lets a person mark a signal, but not write one or change what it says', async () => {
    await asUser(db, TOM, () => db.query(`update crm_signals set status = 'dismissed', acted_by = $1, acted_at = now() where kind = 'hiring'`, [TOM]));
    expect(await one(db, `select status from crm_signals where kind = 'hiring'`)).toBe('dismissed');
    await expect(asUser(db, TOM, () => db.query(`update crm_signals set summary = 'Buy now' where kind = 'hiring'`))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, TOM, () => db.query(
      `insert into crm_signals (organization_id, workspace_id, kind, company_id, summary, dedupe_key) values ($1, $2, 'hiring', $3, 'x', 'k')`, [ORG, WS, COMPANY],
    ))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, TOM, () => db.query(`delete from crm_signals`))).rejects.toThrow(/permission denied/);
    // A viewer only looks.
    await asUser(db, VIEWER, () => db.query(`update crm_signals set status = 'new' where kind = 'hiring'`));
    expect(await one(db, `select status from crm_signals where kind = 'hiring'`)).toBe('dismissed');
  });

  it('keeps the settings and the daily count for the server, and counts up', async () => {
    await expect(asUser(db, OWNER, () => db.query(`select * from crm_signal_settings`))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, OWNER, () => db.query(`select * from crm_signal_usage`))).rejects.toThrow(/permission denied/);
    await asService(db, async () => {
      await db.query(`select public.crm_signal_count($1, '2026-12-11', 2)`, [WS]);
      await db.query(`select public.crm_signal_count($1, '2026-12-11', 3)`, [WS]);
    });
    expect(await one(db, `select found from crm_signal_usage`)).toBe(5);
    // Off until somebody switches it on.
    await asService(db, () => db.query(`insert into crm_signal_settings (workspace_id, organization_id) values ($1, $2)`, [WS, ORG]));
    expect(await one(db, `select enabled from crm_signal_settings`)).toBe(false);
  });
});
