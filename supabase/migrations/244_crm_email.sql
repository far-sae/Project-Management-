-- 244_crm_email.sql
-- CRM email, kept apart from the Email page: its own mailboxes, its own
-- replies, sending hours, a signature and a daily limit.
--
-- The owner decided that email sent from the CRM (invoices, receipts,
-- agreements, emails to leads, AI agent emails, meeting invites) must never go
-- through, or be answered in, a mailbox of the Email page. Its settings live in
-- CRM Settings -> Email. This file gives them a place in the database.
--
--   sr_crm_mailboxes        More mailboxes (SMTP, with a password) for one
--                           workspace. The workspace's first mailbox stays where
--                           it always was (sr_mailboxes, one per workspace, 186),
--                           and so does its Google or Microsoft connection
--                           (sr_email_oauth, 186). Nothing in those tables
--                           changes: a workspace that has one of them keeps
--                           sending from it exactly as before.
--
--   sr_crm_email_settings   One row per workspace:
--                             default_mailbox  the mailbox CRM email goes from
--                                              ("Sends from"): 'oauth' (the
--                                              Google or Microsoft connection),
--                                              'main' (the sr_mailboxes row), or
--                                              the id of an sr_crm_mailboxes row.
--                                              Empty: the rule of before (the
--                                              Google or Microsoft connection,
--                                              else the first mailbox), so the
--                                              mailbox a workspace already has
--                                              is its default.
--                             signature        plain text, put under every CRM
--                                              email (never under a code).
--                             daily_limit      emails to leads a day (emails from
--                                              a lead's page, agent emails and
--                                              meeting invites). Over it they
--                                              wait for the next day. Documents
--                                              and codes are never held by it.
--                             hours_on, time_zone, days, start_hour, end_hour
--                                              when emails to leads may go out.
--                                              Outside them an email waits for
--                                              the next allowed time. Off: any
--                                              time, as before.
--
--   sr_crm_mailbox_reading  How the answers to CRM email are read, per mailbox:
--                           for an SMTP mailbox its IMAP server, user and
--                           password (encrypted by the server like the SMTP
--                           password; empty means "the same password"); for
--                           every mailbox when it was last read and what went
--                           wrong, in a plain sentence.
--
--   crm_email_queue         Emails to leads (from a lead's page, and meeting
--                           invites) that wait for the sending hours or for
--                           tomorrow's limit. The automation server sends them
--                           when they are due (its scheduled run) through the
--                           very same steps as "send now". AI agent emails keep
--                           waiting where they always did (auto_approvals).
--
--   crm_lead_emails.from_mailbox
--                           The CRM mailbox a lead email went from. The answer
--                           is read from that mailbox, and only for addresses
--                           the CRM wrote to. Empty on older rows: those were
--                           answered in a mailbox of the Email page, and the
--                           mail worker still records those answers.
--
--   crm_email_replies.crm_mailbox
--                           The CRM mailbox an answer was read in.
--
--   record_crm_mailbox_reply()
--                           How the documents server records one answer read in
--                           a CRM mailbox: like record_crm_reply() (236), for
--                           the newest lead email of that workspace to that
--                           address sent from that mailbox before the answer.
--
--   record_crm_reply() (236) is made again: it now leaves alone a lead email
--   that went from a CRM mailbox, so the Email page's inbox can never take its
--   answer.
--
-- Who can do what
--   The sr_ tables are like every documents table (184, 186): row level
--   security ON, no policy, no grant to anon or authenticated; only the server
--   (service role) reads and writes them, and it checks the person's role.
--   crm_email_queue can be read by the people who can open that workspace's
--   CRM (can_access_crm_scope, 165), so the lead page can show what waits;
--   nobody writes to it from a browser.
--
-- Safe to run more than once: tables, columns and indexes are "if not exists",
-- functions are "create or replace", policies are dropped and made again. A
-- part whose tables are not there yet (documents 184/186, the CRM, 236) is
-- skipped with a notice: run those first, then this file again.

set search_path = public;

do $do$
begin
  if to_regclass('public.sr_workspaces') is null or to_regclass('public.sr_mailboxes') is null then
    raise notice 'The documents tables are not there yet: run 184_signroom.sql and 186_signroom_more.sql first, then this file again.';
    return;
  end if;

  -- ================================================ more mailboxes for one workspace
  execute $q$
    create table if not exists public.sr_crm_mailboxes (
      id uuid primary key default gen_random_uuid(),
      workspace_id uuid not null references public.sr_workspaces (id) on delete cascade,
      provider text not null check (provider in ('gmail', 'outlook', 'ionos', 'yahoo', 'zoho', 'godaddy', 'hostinger', 'custom')),
      host text not null check (char_length(host) between 1 and 253 and host ~ '^[a-z0-9.-]+$'),
      port int not null check (port in (465, 587, 2525)),
      security text not null check (security in ('tls', 'starttls')),
      username text not null check (char_length(username) between 1 and 254),
      from_email text not null check (char_length(from_email) <= 254 and from_email ~ '^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$'),
      password_enc text not null check (password_enc ~ '^v1:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$'),
      verified_at timestamptz,
      last_error text check (last_error is null or char_length(last_error) <= 300),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists sr_crm_mailboxes_workspace on public.sr_crm_mailboxes (workspace_id, created_at)';

  -- ================================================ the CRM's email settings
  execute $q$
    create table if not exists public.sr_crm_email_settings (
      workspace_id uuid primary key references public.sr_workspaces (id) on delete cascade,
      default_mailbox text check (
        default_mailbox is null or default_mailbox in ('oauth', 'main')
        or default_mailbox ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ),
      signature text not null default '' check (char_length(signature) <= 2000),
      daily_limit int not null default 200 check (daily_limit between 1 and 2000),
      hours_on boolean not null default false,
      time_zone text not null default 'Europe/London' check (char_length(time_zone) between 1 and 64),
      days int[] not null default '{1,2,3,4,5}' check (cardinality(days) between 1 and 7 and days <@ array[1, 2, 3, 4, 5, 6, 7]),
      start_hour int not null default 9 check (start_hour between 0 and 23),
      end_hour int not null default 17 check (end_hour between 1 and 24 and end_hour > start_hour),
      updated_at timestamptz not null default now()
    )
  $q$;

  -- ================================================ reading the answers
  execute $q$
    create table if not exists public.sr_crm_mailbox_reading (
      workspace_id uuid not null references public.sr_workspaces (id) on delete cascade,
      mailbox text not null check (
        mailbox in ('oauth', 'main')
        or mailbox ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ),
      imap_host text check (imap_host is null or (char_length(imap_host) between 1 and 253 and imap_host ~ '^[a-z0-9.-]+$')),
      imap_port int check (imap_port is null or imap_port in (993, 143)),
      imap_username text check (imap_username is null or char_length(imap_username) between 1 and 254),
      imap_password_enc text check (imap_password_enc is null or imap_password_enc ~ '^v1:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$'),
      checked_at timestamptz,
      last_error text check (last_error is null or char_length(last_error) <= 300),
      updated_at timestamptz not null default now(),
      primary key (workspace_id, mailbox)
    )
  $q$;

  execute 'alter table public.sr_crm_mailboxes enable row level security';
  execute 'alter table public.sr_crm_email_settings enable row level security';
  execute 'alter table public.sr_crm_mailbox_reading enable row level security';
  execute 'revoke all on public.sr_crm_mailboxes from public, anon, authenticated';
  execute 'revoke all on public.sr_crm_email_settings from public, anon, authenticated';
  execute 'revoke all on public.sr_crm_mailbox_reading from public, anon, authenticated';
  execute 'grant all on public.sr_crm_mailboxes to service_role';
  execute 'grant all on public.sr_crm_email_settings to service_role';
  execute 'grant all on public.sr_crm_mailbox_reading to service_role';
end
$do$;

do $do$
begin
  if to_regclass('public.crm_lead_emails') is null
     or to_regclass('public.crm_email_replies') is null
     or to_regclass('public.crm_contacts') is null
     or to_regprocedure('public.can_access_crm_scope(uuid, uuid)') is null then
    raise notice 'The CRM email tables are not there yet: run 236_crm_email_replies.sql first, then this file again.';
    return;
  end if;

  -- ================================================ which CRM mailbox a lead email went from
  execute 'alter table public.crm_lead_emails add column if not exists from_mailbox text';
  execute 'alter table public.crm_email_replies add column if not exists crm_mailbox text';
  execute $q$
    create index if not exists idx_crm_lead_emails_mailbox_open
      on public.crm_lead_emails (workspace_id, from_mailbox, sent_at desc)
      where replied_at is null and from_mailbox is not null
  $q$;

  -- ================================================ emails to leads that wait
  execute $q$
    create table if not exists public.crm_email_queue (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      contact_id uuid not null references public.crm_contacts(id) on delete cascade,
      -- The person who wrote it, and in whose name it goes.
      user_id uuid references auth.users(id) on delete set null,
      kind text not null check (kind in ('lead-email', 'meeting-invite')),
      meeting_id uuid,
      subject text not null default '' check (char_length(subject) <= 500),
      body_text text not null default '' check (char_length(body_text) <= 20000),
      -- Meeting invites: the time zone and the message of the invite.
      details jsonb not null default '{}'::jsonb,
      -- The mailbox chosen in "From"; empty: the default one.
      from_mailbox text check (from_mailbox is null or char_length(from_mailbox) <= 40),
      due_at timestamptz not null,
      state text not null default 'queued' check (state in ('queued', 'sending', 'sent', 'failed', 'cancelled')),
      error text check (error is null or char_length(error) <= 300),
      attempts int not null default 0,
      created_at timestamptz not null default now(),
      sent_at timestamptz
    )
  $q$;
  execute 'create index if not exists idx_crm_email_queue_due on public.crm_email_queue (due_at) where state = ''queued''';
  execute 'create index if not exists idx_crm_email_queue_contact on public.crm_email_queue (contact_id)';

  execute 'alter table public.crm_email_queue enable row level security';
  execute 'revoke all on public.crm_email_queue from public, anon, authenticated';
  execute 'grant select on public.crm_email_queue to authenticated';
  execute 'grant all on public.crm_email_queue to service_role';
  execute 'drop policy if exists crm_email_queue_read on public.crm_email_queue';
  execute $q$
    create policy crm_email_queue_read on public.crm_email_queue for select to authenticated
      using (public.can_access_crm_scope(organization_id, workspace_id))
  $q$;
end
$do$;

-- Records one answer read in a CRM mailbox (p_mailbox: 'oauth', 'main' or the
-- id of an sr_crm_mailboxes row) of workspace p_workspace. Returns the
-- answer's id; null when there is no lead email of that workspace to that
-- address, sent from that mailbox before the answer, in the last thirty days,
-- or when it was answered already (a read sees the same answer again).
create or replace function public.record_crm_mailbox_reply(
  p_workspace uuid,
  p_mailbox text,
  p_address text,
  p_at timestamptz,
  p_subject text,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_org uuid;
  v_email_id uuid;
  v_contact uuid;
  v_subject text;
  v_reply uuid;
  v_words text;
begin
  if p_workspace is null or nullif(btrim(coalesce(p_mailbox, '')), '') is null
     or nullif(btrim(coalesce(p_address, '')), '') is null or p_at is null then
    return null;
  end if;

  select e.id, e.organization_id, e.contact_id, e.subject
    into v_email_id, v_org, v_contact, v_subject
    from public.crm_lead_emails e
   where e.workspace_id = p_workspace
     and e.from_mailbox = p_mailbox
     and lower(e.to_email) = lower(btrim(p_address))
     and e.sent_at > now() - interval '30 days'
     and e.sent_at <= p_at
   order by e.sent_at desc limit 1;
  if v_email_id is null then
    return null;
  end if;

  -- The first answer wins, and only the call that makes the change goes on.
  update public.crm_lead_emails e set replied_at = p_at where e.id = v_email_id and e.replied_at is null;
  if not found then return null; end if;

  insert into public.crm_email_replies
    (organization_id, workspace_id, contact_id, lead_email_id, account_id, crm_mailbox, address, subject, body_text, received_at)
  values
    (v_org, p_workspace, v_contact, v_email_id, null, p_mailbox, lower(btrim(p_address)),
     left(coalesce(p_subject, ''), 500), left(coalesce(p_body, ''), 60000), p_at)
  on conflict (lead_email_id) do nothing
  returning id into v_reply;
  if v_reply is null then
    return null;
  end if;

  -- On the lead's timeline, as record_crm_reply() does. A failure here never loses the answer itself.
  begin
    v_subject := coalesce(nullif(btrim(v_subject), ''), 'your email');
    v_words := left(btrim(coalesce(p_body, '')), 1000);
    insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)
    values (
      v_org, p_workspace, null, 'email',
      'Replied to “' || v_subject || '”' || case when v_words <> '' then E'\n\n' || v_words else '' end,
      v_contact,
      jsonb_build_object('source', 'lead-email', 'direction', 'in', 'leadEmailId', v_email_id::text, 'replyId', v_reply::text)
    );
    update public.crm_contacts
       set lead_status = 'connected'
     where id = v_contact and lead_status in ('new', 'open', 'attempted_to_contact');
  exception
    when others then
      null;
  end;

  -- Somebody who wrote back has engaged: no sequence goes on writing to them.
  if to_regprocedure('public.stop_enrollments_for_address(uuid, text, text)') is not null then
    begin
      perform public.stop_enrollments_for_address(v_org, p_address, 'replied');
    exception
      when others then
        null;
    end;
  end if;

  return v_reply;
end;
$$;

revoke all on function public.record_crm_mailbox_reply(uuid, text, text, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.record_crm_mailbox_reply(uuid, text, text, timestamptz, text, text) to service_role;

-- 236's record_crm_reply(), made again with one change: a lead email that went
-- from a CRM mailbox (from_mailbox set) is answered in that mailbox, never in
-- a mailbox of the Email page.
do $do$
begin
  if to_regclass('public.crm_lead_emails') is null or to_regclass('public.email_accounts') is null then
    return;
  end if;
  execute $f$
create or replace function public.record_crm_reply(
  p_account uuid,
  p_address text,
  p_at timestamptz,
  p_subject text,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_org uuid;
  v_email_id uuid;
  v_workspace uuid;
  v_contact uuid;
  v_subject text;
  v_reply uuid;
  v_words text;
begin
  if p_account is null or nullif(btrim(coalesce(p_address, '')), '') is null then
    return null;
  end if;

  select a.organization_id into v_org from public.email_accounts a where a.id = p_account;
  if v_org is null then
    raise exception 'record_crm_reply: unknown account %', p_account;
  end if;

  select e.id, e.workspace_id, e.contact_id, e.subject
    into v_email_id, v_workspace, v_contact, v_subject
    from public.crm_lead_emails e
   where e.organization_id = v_org
     and e.from_mailbox is null
     and lower(e.to_email) = lower(btrim(p_address))
     and e.sent_at > now() - interval '30 days'
   order by e.sent_at desc limit 1;
  if v_email_id is null then
    return null;
  end if;

  update public.crm_lead_emails e set replied_at = p_at where e.id = v_email_id and e.replied_at is null;
  if not found then return null; end if;

  insert into public.crm_email_replies
    (organization_id, workspace_id, contact_id, lead_email_id, account_id, address, subject, body_text, received_at)
  values
    (v_org, v_workspace, v_contact, v_email_id, p_account, lower(btrim(p_address)),
     left(coalesce(p_subject, ''), 500), left(coalesce(p_body, ''), 60000), p_at)
  on conflict (lead_email_id) do nothing
  returning id into v_reply;
  if v_reply is null then
    return null;
  end if;

  begin
    v_subject := coalesce(nullif(btrim(v_subject), ''), 'your email');
    v_words := left(btrim(coalesce(p_body, '')), 1000);
    insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)
    values (
      v_org, v_workspace, null, 'email',
      'Replied to “' || v_subject || '”' || case when v_words <> '' then E'\n\n' || v_words else '' end,
      v_contact,
      jsonb_build_object('source', 'lead-email', 'direction', 'in', 'leadEmailId', v_email_id::text, 'replyId', v_reply::text)
    );
    update public.crm_contacts
       set lead_status = 'connected'
     where id = v_contact and lead_status in ('new', 'open', 'attempted_to_contact');
  exception
    when others then
      null;
  end;

  if to_regprocedure('public.stop_enrollments_for_address(uuid, text, text)') is not null then
    begin
      perform public.stop_enrollments_for_address(v_org, p_address, 'replied');
    exception
      when others then
        null;
    end;
  end if;

  return v_reply;
end;
$fn$
  $f$;
  execute 'revoke all on function public.record_crm_reply(uuid, text, timestamptz, text, text) from public, anon, authenticated';
  execute 'grant execute on function public.record_crm_reply(uuid, text, timestamptz, text, text) to service_role';
end
$do$;

-- Tell the API about the new tables straight away.
notify pgrst, 'reload schema';
