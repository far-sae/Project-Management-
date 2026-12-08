// The part of the email outbox (152-157) and the CRM (144, 221) that the
// sequence files lean on, shaped as the hosted database has it, so 158, 159,
// 161 and 255 can be run for real and tested for what they do.
//
// Made-up people only: Sam, Dana, Priya Nair, Tom Okafor, Northwind Studio.
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDbWith, runFile } from './harness';

export const OWNER = '11111111-1111-4111-8111-111111111111';
export const MEMBER = '22222222-2222-4222-8222-222222222222';
export const STRANGER = '33333333-3333-4333-8333-333333333333';
export const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const MAILBOX = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const PRELUDE = `
  create table public.crm_contacts (
    id uuid primary key default gen_random_uuid(), organization_id uuid, workspace_id uuid,
    first_name text, last_name text, email text, phone text, linkedin_url text,
    lead_status text not null default 'new'
  );
  create table public.crm_meetings (
    id uuid primary key default gen_random_uuid(), organization_id uuid, workspace_id uuid,
    contact_id uuid, title text default 'Intro', starts_at timestamptz default now(), cancelled_at timestamptz
  );
  alter table public.email_accounts
    add column workspace_id uuid, add column from_email text,
    add column is_active boolean not null default true, add column status text not null default 'active',
    add column consecutive_failures integer not null default 0, add column last_sent_at timestamptz,
    add column last_error text;
  alter table public.email_accounts add constraint email_accounts_id_org_key unique (id, organization_id);
  create table public.email_campaigns (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid,
    kind text not null default 'bulk', name text, subject text not null default '', body_html text not null default '',
    status text not null default 'draft', replied_count integer not null default 0, bounced_count integer not null default 0,
    sent_count integer not null default 0, failed_count integer not null default 0, suppressed_count integer not null default 0,
    created_at timestamptz not null default now(), updated_at timestamptz not null default now()
  );
  create table public.email_messages (
    id uuid primary key default gen_random_uuid(),
    campaign_id uuid not null references public.email_campaigns(id) on delete cascade,
    organization_id uuid not null, contact_id uuid, to_email text not null, to_name text,
    merge_data jsonb not null default '{}'::jsonb, status text not null default 'queued',
    send_after timestamptz default now(), sent_at timestamptz, attempts integer not null default 0,
    claimed_at timestamptz, last_error text, replied_at timestamptz, bounced_at timestamptz,
    sent_account_id uuid, provider_message_id text, created_at timestamptz not null default now()
  );
  create table public.email_suppressions (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, email text not null,
    reason text, campaign_id uuid, created_at timestamptz default now(), unique (organization_id, email)
  );
  create table public.email_settings (organization_id uuid primary key);
  create table public.email_inbox_events (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, account_id uuid,
    kind text not null check (kind in ('reply','bounce')), address text, message_id uuid, detail text,
    created_at timestamptz default now()
  );
  create function public.is_org_member(p_org uuid) returns boolean language sql stable as $$
    select exists (select 1 from public.organizations o where o.organization_id = p_org and (
      o.owner_id = auth.uid() or o.members @> jsonb_build_array(jsonb_build_object('userId', auth.uid()::text))))
  $$;
  create function public.can_access_email_scope(p_org uuid, p_workspace uuid) returns boolean language sql stable as $$
    select public.is_org_member(p_org)
  $$;
  create function public.is_org_viewer(p_org uuid) returns boolean language sql stable as $$ select false $$;
  create function public.record_mailbox_failure(p_account uuid, p_error text) returns void language sql as $$ select $$;
  create function public.email_safe_timezone(p_name text) returns text language plpgsql stable as $$
  begin
    if p_name is null or p_name = '' then return 'UTC'; end if;
    perform now() at time zone p_name;
    return p_name;
  exception when others then return 'UTC';
  end $$;
`;

export const FILES = ['158_email_sequences.sql', '159_sequence_engine.sql', '161_email_open_tracking.sql', '255_sequences_like_apollo.sql'];

/** A fresh database with every sequence file run twice, and Northwind Studio in it. */
export async function sequenceDb(): Promise<PGlite> {
  const db = await openDbWith(PRELUDE, ...FILES);
  await db.query(`insert into auth.users (id, email) values ($1, 'sam@northwind.example'), ($2, 'dana@northwind.example'), ($3, 'tom@elsewhere.example')`, [OWNER, MEMBER, STRANGER]);
  await db.query(
    `insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`,
    [ORG, OWNER, JSON.stringify([{ userId: MEMBER, role: 'member' }])],
  );
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Sales')`, [WS, ORG]);
  await db.query(`insert into email_accounts (id, organization_id, label, from_email) values ($1, $2, 'Sales', 'sam@northwind.example')`, [MAILBOX, ORG]);
  return db;
}

export const again = (db: PGlite) => runFile(db, '255_sequences_like_apollo.sql');

export interface StepSpec {
  delayHours?: number;
  subject?: string;
  body?: string;
  kind?: string;
  /** False for a step saved without its hidden campaign. */
  campaign?: boolean;
}

/** A sequence with its steps, each with its own hidden campaign, the way saveStep leaves them. */
export async function makeSequence(
  db: PGlite,
  steps: StepSpec[],
  opts: { status?: string; createdBy?: string } = {},
): Promise<{ id: string; steps: Array<{ id: string; campaignId: string | null }> }> {
  const id = await one<string>(
    db,
    `insert into email_sequences (organization_id, workspace_id, created_by, name, status) values ($1, $2, $3, 'Autumn outreach', $4) returning id`,
    [ORG, WS, opts.createdBy ?? OWNER, opts.status ?? 'active'],
  );
  const made: Array<{ id: string; campaignId: string | null }> = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    let campaignId: string | null = null;
    if (s.campaign !== false && (s.kind ?? 'auto_email').endsWith('email')) {
      campaignId = await one<string>(
        db,
        `insert into email_campaigns (organization_id, workspace_id, kind, name, subject, body_html, status) values ($1, $2, 'sequence', $3, $4, $5, 'sending') returning id`,
        [ORG, WS, `Autumn outreach — step ${i + 1}`, s.subject ?? (i === 0 ? 'Hello from Northwind' : 'Re: Hello from Northwind'), s.body ?? '<p>Hi {{first_name}}</p>'],
      );
    }
    const stepId = await one<string>(
      db,
      s.kind
        ? `insert into email_sequence_steps (sequence_id, step_index, delay_hours, subject, body_html, campaign_id, kind) values ($1, $2, $3, $4, $5, $6, $7) returning id`
        : `insert into email_sequence_steps (sequence_id, step_index, delay_hours, subject, body_html, campaign_id) values ($1, $2, $3, $4, $5, $6) returning id`,
      [id, i, s.delayHours ?? (i === 0 ? 0 : 72), i === 0 ? (s.subject ?? 'Hello from Northwind') : (s.subject ?? ''), s.body ?? '<p>Hi {{first_name}}</p>', campaignId, ...(s.kind ? [s.kind] : [])],
    );
    made.push({ id: stepId, campaignId });
  }
  return { id, steps: made };
}

export async function enroll(db: PGlite, sequenceId: string, email: string, extra: { contactId?: string; name?: string } = {}): Promise<string> {
  return one<string>(
    db,
    `insert into email_sequence_enrollments (sequence_id, organization_id, contact_id, to_email, to_name, merge_data) values ($1, $2, $3, $4, $5, $6::jsonb) returning id`,
    [sequenceId, ORG, extra.contactId ?? null, email, extra.name ?? null, JSON.stringify({ first_name: extra.name ?? 'Sam' })],
  );
}

/** One pass of the materializer. */
export const claim = (db: PGlite) =>
  asService(db, async () => (await db.query<{ enrollment_id: string; message_id: string; step_index: number }>(`select * from claim_sequence_enrollments(50)`)).rows);

/** The mail server took this message. */
export const sent = (db: PGlite, messageId: string) =>
  asService(db, () => db.query(`select record_send_result($1, $2, 'sent')`, [messageId, MAILBOX]));

/** Makes an enrollment's next step due now. */
export const dueNow = (db: PGlite, enrollmentId: string) =>
  db.query(`update email_sequence_enrollments set next_due_at = now() - interval '1 minute' where id = $1`, [enrollmentId]);

export const enrollment = async (db: PGlite, id: string) =>
  (await db.query<Record<string, unknown>>(`select * from email_sequence_enrollments where id = $1`, [id])).rows[0];

export { asService, asUser, one };
