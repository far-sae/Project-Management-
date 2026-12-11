-- Buying signals, and "delete this person everywhere".
--
-- A. Buying signals
--   A workspace can switch on "Watch for buying signals" (off by default). Once
--   a day the server then looks, for the leads and companies that are in the CRM
--   already, for two things: a lead who changed job, and a company that is
--   hiring. Each one becomes a row of crm_signals: a line a person reads, with
--   "Make a task" and "Dismiss". Nothing is emailed and no lead is changed.
--
--     crm_signal_settings  the switch, the limits and where the last run stopped
--                          (one row for each workspace; the server only)
--     crm_signals          what was found. Read by everybody who can open the
--                          workspace's CRM and can see the lead; they may only
--                          mark one as a task or as dismissed.
--     crm_signal_usage     how many were found each day (the server only), so
--                          the limits hold also after a signal is deleted
--
-- B. Delete this person everywhere
--   public.crm_erase_person_everywhere(lead, who) removes a person from the
--   organisation in one step, or nothing: every lead with the same email, the
--   notes, follow-ups, emails, replies, sequence places, meetings, calls,
--   automation history and signals. Deals, invoices and signed agreements are
--   kept (the law asks for them); no sr_ table of a document is touched.
--
--   What stays of the person is one row of crm_do_not_contact: a salted hash of
--   the email and of the phone number, who erased and when. A lead with that
--   email or number is never added again: the database leaves it out, whoever
--   adds it (Find leads, an import, a form, a saved search).
--
-- Only the server calls these (the service key), after it checked who asks.
-- The function checks again.
--
-- Safe to run more than once.

-- ── A. Buying signals ───────────────────────────────────────────────────────

create table if not exists public.crm_signal_settings (
  workspace_id uuid primary key references public.workspaces(workspace_id) on delete cascade,
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  enabled boolean not null default false,
  job_changes boolean not null default true,
  hiring boolean not null default true,
  -- The words a job title must have for a hiring signal ("sales", "marketing manager"). None: every title.
  hiring_titles text[] not null default '{}',
  -- Make the follow-up without being asked (for the lead's owner). Still nothing is sent.
  auto_tasks boolean not null default false,
  daily_cap integer not null default 10 check (daily_cap between 1 and 50),
  monthly_cap integer not null default 100 check (monthly_cap between 1 and 1000),
  -- Where the last run stopped: the data version looked at, and the people still to look up.
  job_version text,
  job_pending text[] not null default '{}',
  hiring_since date,
  -- Whether the lead search account may ask for job postings ('no': it has to be switched on there).
  hiring_access text not null default 'unknown' check (hiring_access in ('unknown', 'yes', 'no')),
  last_run_at timestamptz,
  last_run_found integer not null default 0,
  last_run_note text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create index if not exists crm_signal_settings_due on public.crm_signal_settings (last_run_at) where enabled;

alter table public.crm_signal_settings enable row level security;
revoke all on public.crm_signal_settings from public, anon, authenticated;
grant all on public.crm_signal_settings to service_role;

create table if not exists public.crm_signal_usage (
  workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
  day date not null,
  found integer not null default 0,
  primary key (workspace_id, day)
);
alter table public.crm_signal_usage enable row level security;
revoke all on public.crm_signal_usage from public, anon, authenticated;
grant all on public.crm_signal_usage to service_role;

create table if not exists public.crm_signals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
  kind text not null check (kind in ('job_change', 'hiring')),
  contact_id uuid references public.crm_contacts(id) on delete cascade,
  company_id uuid references public.crm_companies(id) on delete cascade,
  summary text not null check (char_length(summary) between 1 and 300),
  detail jsonb not null default '{}'::jsonb,
  -- The same thing found twice is one signal.
  dedupe_key text not null,
  status text not null default 'new' check (status in ('new', 'task', 'dismissed')),
  task_id uuid references public.crm_tasks(id) on delete set null,
  acted_by uuid,
  acted_at timestamptz,
  found_at timestamptz not null default now(),
  check (contact_id is not null or company_id is not null)
);
create unique index if not exists crm_signals_once on public.crm_signals (workspace_id, dedupe_key);
create index if not exists crm_signals_list on public.crm_signals (workspace_id, status, found_at desc);
create index if not exists crm_signals_contact on public.crm_signals (contact_id) where contact_id is not null;
create index if not exists crm_signals_company on public.crm_signals (company_id) where company_id is not null;

alter table public.crm_signals enable row level security;
revoke all on public.crm_signals from public, anon, authenticated;
grant select on public.crm_signals to authenticated;
-- A person only says what they did with a signal. What it says is the server's.
grant update (status, task_id, acted_by, acted_at) on public.crm_signals to authenticated;
grant all on public.crm_signals to service_role;

-- Seen by whoever can open the workspace's CRM and can see the lead (or the
-- company) it is about: the lead's own rules decide, also "own leads only".
drop policy if exists crm_signals_read on public.crm_signals;
create policy crm_signals_read on public.crm_signals for select to authenticated
  using (
    public.can_access_crm_scope(organization_id, workspace_id)
    and (contact_id is null or exists (select 1 from public.crm_contacts c where c.id = crm_signals.contact_id))
    and (company_id is null or exists (select 1 from public.crm_companies k where k.id = crm_signals.company_id))
  );

drop policy if exists crm_signals_change on public.crm_signals;
create policy crm_signals_change on public.crm_signals for update to authenticated
  using (
    public.can_access_crm_scope(organization_id, workspace_id)
    and not public.is_org_viewer(organization_id)
    and (contact_id is null or exists (select 1 from public.crm_contacts c where c.id = crm_signals.contact_id))
    and (company_id is null or exists (select 1 from public.crm_companies k where k.id = crm_signals.company_id))
  )
  with check (
    public.can_access_crm_scope(organization_id, workspace_id)
    and not public.is_org_viewer(organization_id)
  );

-- One more signal found today, for the limits.
create or replace function public.crm_signal_count(p_workspace uuid, p_day date, p_found integer)
returns void
language sql
security definer
set search_path = public, pg_catalog
as $$
  insert into public.crm_signal_usage (workspace_id, day, found) values (p_workspace, p_day, greatest(p_found, 0))
  on conflict (workspace_id, day) do update set found = public.crm_signal_usage.found + greatest(p_found, 0);
$$;
revoke all on function public.crm_signal_count(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.crm_signal_count(uuid, date, integer) to service_role;

-- ── B. The do-not-contact list ──────────────────────────────────────────────

-- One secret for each organisation. Nobody reads it but the functions below.
create table if not exists public.crm_privacy_salts (
  organization_id uuid primary key references public.organizations(organization_id) on delete cascade,
  salt text not null
);
alter table public.crm_privacy_salts enable row level security;
revoke all on public.crm_privacy_salts from public, anon, authenticated, service_role;

create table if not exists public.crm_do_not_contact (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  email_hash text,
  phone_hash text,
  erased_by uuid,
  erased_at timestamptz not null default now(),
  check (email_hash is not null or phone_hash is not null)
);
create unique index if not exists crm_do_not_contact_email on public.crm_do_not_contact (organization_id, email_hash) where email_hash is not null;
create index if not exists crm_do_not_contact_phone on public.crm_do_not_contact (organization_id, phone_hash) where phone_hash is not null;

alter table public.crm_do_not_contact enable row level security;
revoke all on public.crm_do_not_contact from public, anon, authenticated;
grant all on public.crm_do_not_contact to service_role;

-- An email as it is compared: small letters, no spaces around it.
create or replace function public.crm_dnc_email(p text)
returns text language sql immutable
as $$ select nullif(lower(btrim(coalesce(p, ''))), '') $$;

-- A phone number as it is compared: its last nine digits, so "+44 7700 900123"
-- and "07700 900123" are the same number. Fewer than seven digits is no number.
create or replace function public.crm_dnc_phone(p text)
returns text language sql immutable
as $$
  select case when length(d) >= 7 then right(d, 9) end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- The salted hash of an email or a number, for one organisation.
create or replace function public.crm_dnc_hash(p_org uuid, p_kind text, p_value text)
returns text
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_salt text;
begin
  if p_org is null or p_value is null then
    return null;
  end if;
  select s.salt into v_salt from public.crm_privacy_salts s where s.organization_id = p_org;
  if v_salt is null then
    insert into public.crm_privacy_salts (organization_id, salt)
    values (p_org, encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'))
    on conflict (organization_id) do nothing;
    select s.salt into v_salt from public.crm_privacy_salts s where s.organization_id = p_org;
  end if;
  return encode(sha256(convert_to(v_salt || ':' || p_kind || ':' || p_value, 'UTF8')), 'hex');
end;
$$;
revoke all on function public.crm_dnc_hash(uuid, text, text) from public, anon, authenticated;
grant execute on function public.crm_dnc_hash(uuid, text, text) to service_role;

-- True when this email or this number is on the organisation's list.
create or replace function public.crm_dnc_blocked(p_org uuid, p_email text, p_phone text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_email text := public.crm_dnc_email(p_email);
  v_phone text := public.crm_dnc_phone(p_phone);
begin
  -- An organisation that erased nobody: nothing to look up, and no secret is made.
  if p_org is null or not exists (select 1 from public.crm_do_not_contact d where d.organization_id = p_org) then
    return false;
  end if;
  if v_email is not null and exists (
    select 1 from public.crm_do_not_contact d
    where d.organization_id = p_org and d.email_hash = public.crm_dnc_hash(p_org, 'email', v_email)
  ) then
    return true;
  end if;
  return v_phone is not null and exists (
    select 1 from public.crm_do_not_contact d
    where d.organization_id = p_org and d.phone_hash = public.crm_dnc_hash(p_org, 'phone', v_phone)
  );
end;
$$;
revoke all on function public.crm_dnc_blocked(uuid, text, text) from public, anon, authenticated;
grant execute on function public.crm_dnc_blocked(uuid, text, text) to service_role;

-- Which of these emails and numbers are on the list: for a page that wants to
-- say so before it adds somebody. For people of the organisation and the server.
create or replace function public.crm_do_not_contact_check(p_org uuid, p_emails text[], p_phones text[])
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if auth.uid() is not null and not public.is_org_member(p_org) then
    raise exception 'You do not have permission to do this.' using errcode = '42501';
  end if;
  if coalesce(array_length(p_emails, 1), 0) > 2000 or coalesce(array_length(p_phones, 1), 0) > 2000 then
    raise exception 'Check fewer people at a time.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'emails', coalesce((select jsonb_agg(distinct e) from unnest(coalesce(p_emails, '{}')) e where public.crm_dnc_blocked(p_org, e, null)), '[]'::jsonb),
    'phones', coalesce((select jsonb_agg(distinct p) from unnest(coalesce(p_phones, '{}')) p where public.crm_dnc_blocked(p_org, null, p)), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.crm_do_not_contact_check(uuid, text[], text[]) from public, anon;
grant execute on function public.crm_do_not_contact_check(uuid, text[], text[]) to authenticated, service_role;

-- The rule itself, where no page and no server can go around it: a lead whose
-- email or number is on the list is left out when it is added (without an
-- error, so an import or a search goes on with the other people), and an
-- existing lead cannot be given such an email or number.
create or replace function public.crm_contacts_do_not_contact()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if tg_op = 'UPDATE' then
    if new.email is not distinct from old.email and new.phone is not distinct from old.phone then
      return new;
    end if;
    if public.crm_dnc_blocked(
      new.organization_id,
      case when new.email is distinct from old.email then new.email end,
      case when new.phone is distinct from old.phone then new.phone end
    ) then
      raise exception 'This person asked to be deleted. They are on your do-not-contact list and cannot be added again.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if public.crm_dnc_blocked(new.organization_id, new.email, new.phone) then
    return null;
  end if;
  return new;
end;
$$;
revoke all on function public.crm_contacts_do_not_contact() from public, anon, authenticated;

drop trigger if exists trg_crm_contacts_do_not_contact on public.crm_contacts;
create trigger trg_crm_contacts_do_not_contact
  before insert or update of email, phone on public.crm_contacts
  for each row execute function public.crm_contacts_do_not_contact();

-- ── B. Who a person is in the organisation, and what would be deleted ───────

-- Every lead of the organisation that is this person: the lead itself, and the
-- leads with the same email (the same person added twice, or in two workspaces).
create or replace function public.crm_erase_ids(p_contact uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select coalesce(array_agg(x.id), '{}')
  from public.crm_contacts c
  join public.crm_contacts x
    on x.organization_id = c.organization_id
   and (x.id = c.id or (public.crm_dnc_email(c.email) is not null and public.crm_dnc_email(x.email) = public.crm_dnc_email(c.email)))
  where c.id = p_contact;
$$;
revoke all on function public.crm_erase_ids(uuid) from public, anon, authenticated;
grant execute on function public.crm_erase_ids(uuid) to service_role;

-- The number of this person, when it is theirs alone: a number another lead or
-- a company has too is a shared line, and is not put on the list.
create or replace function public.crm_erase_own_phone(p_contact uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select case
    when public.crm_dnc_phone(c.phone) is null then null
    when exists (
      select 1 from public.crm_contacts x
      where x.organization_id = c.organization_id
        and not (x.id = any(public.crm_erase_ids(p_contact)))
        and public.crm_dnc_phone(x.phone) = public.crm_dnc_phone(c.phone)
    ) then null
    when exists (
      select 1 from public.crm_companies k
      where k.organization_id = c.organization_id and public.crm_dnc_phone(k.phone) = public.crm_dnc_phone(c.phone)
    ) then null
    else public.crm_dnc_phone(c.phone)
  end
  from public.crm_contacts c where c.id = p_contact;
$$;
revoke all on function public.crm_erase_own_phone(uuid) from public, anon, authenticated;
grant execute on function public.crm_erase_own_phone(uuid) to service_role;

-- What erasing this person would delete and keep, in numbers, for the window
-- that asks "are you sure". Also the call recordings and the note files, which
-- live outside the database: the server deletes those first.
create or replace function public.crm_erase_preview(p_contact uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  c public.crm_contacts%rowtype;
  v_ids uuid[];
  v_email text;
  v_phone text;
  n bigint;
  v_out jsonb;
  v_sids jsonb := '[]'::jsonb;
  v_files jsonb := '[]'::jsonb;
begin
  select * into c from public.crm_contacts where id = p_contact;
  if not found then
    return null;
  end if;
  v_ids := public.crm_erase_ids(p_contact);
  v_email := public.crm_dnc_email(c.email);
  v_phone := public.crm_erase_own_phone(p_contact);
  v_out := jsonb_build_object('leads', coalesce(array_length(v_ids, 1), 0), 'hasEmail', v_email is not null, 'hasPhone', v_phone is not null);

  select count(*) into n from public.crm_notes where contact_id = any(v_ids);
  v_out := v_out || jsonb_build_object('notes', n);
  select count(*) into n from public.crm_tasks where contact_id = any(v_ids);
  v_out := v_out || jsonb_build_object('followUps', n);
  select count(*) into n from public.crm_deals where contact_id = any(v_ids);
  v_out := v_out || jsonb_build_object('deals', n);
  select count(*) into n from public.crm_signals where contact_id = any(v_ids);
  v_out := v_out || jsonb_build_object('signals', n);

  if to_regclass('public.crm_note_attachments') is not null then
    execute 'select coalesce(jsonb_agg(a.storage_path), ''[]''::jsonb) from public.crm_note_attachments a join public.crm_notes n on n.id = a.note_id where n.contact_id = any($1)'
      into v_files using v_ids;
  end if;
  if to_regclass('public.email_messages') is not null then
    execute 'select count(*) from public.email_messages where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      into n using v_ids, c.organization_id, v_email;
    v_out := v_out || jsonb_build_object('emails', n);
  end if;
  if to_regclass('public.crm_lead_emails') is not null then
    execute 'select count(*) from public.crm_lead_emails where contact_id = any($1)' into n using v_ids;
    v_out := v_out || jsonb_build_object('emails', coalesce((v_out->>'emails')::bigint, 0) + n);
  end if;
  if to_regclass('public.email_sequence_enrollments') is not null then
    execute 'select count(*) from public.email_sequence_enrollments where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      into n using v_ids, c.organization_id, v_email;
    v_out := v_out || jsonb_build_object('sequences', n);
  end if;
  if to_regclass('public.crm_meetings') is not null then
    execute 'select count(*) from public.crm_meetings where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(invited_email) = $3)'
      into n using v_ids, c.organization_id, v_email;
    v_out := v_out || jsonb_build_object('meetings', n);
  end if;
  if to_regclass('public.crm_calls') is not null then
    execute 'select count(*), coalesce(jsonb_agg(recording_sid) filter (where recording_sid is not null), ''[]''::jsonb)
             from public.crm_calls
             where contact_id = any($1)
                or (organization_id = $2 and contact_id is null and $3::text is not null
                    and (public.crm_dnc_phone(to_number) = $3 or public.crm_dnc_phone(from_number) = $3))'
      into n, v_sids using v_ids, c.organization_id, v_phone;
    v_out := v_out || jsonb_build_object('calls', n);
  end if;
  if to_regclass('public.crm_client_accounts') is not null then
    execute 'select count(*) from public.crm_client_accounts where contact_id = any($1)' into n using v_ids;
    v_out := v_out || jsonb_build_object('accounts', n);
  end if;

  return v_out || jsonb_build_object(
    'firstName', c.first_name, 'lastName', c.last_name,
    'organizationId', c.organization_id, 'workspaceId', c.workspace_id, 'ownerId', c.owner_id,
    'recordings', v_sids, 'files', v_files
  );
end;
$$;
revoke all on function public.crm_erase_preview(uuid) from public, anon, authenticated;
grant execute on function public.crm_erase_preview(uuid) to service_role;

-- ── B. Delete this person everywhere ────────────────────────────────────────

create or replace function public.crm_erase_person_everywhere(p_contact uuid, p_by uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  c public.crm_contacts%rowtype;
  v_org uuid;
  v_role text;
  v_closed boolean := false;
  v_crm_off boolean := false;
  v_crm_given boolean := true;
  v_ids uuid[];
  v_id_texts text[];
  v_email text;
  v_phone text;
  v_email_hash text;
  v_phone_hash text;
  v_dnc uuid;
  n bigint;
  v_done jsonb := '{}'::jsonb;
begin
  if p_contact is null then
    raise exception 'Choose a lead.' using errcode = '22023';
  end if;

  select * into c from public.crm_contacts where id = p_contact for update;
  -- Already gone: asking twice is not a mistake.
  if not found then
    return jsonb_build_object('gone', true);
  end if;
  v_org := c.organization_id;

  -- Who asks: a person of this organisation who has the CRM and may delete.
  select case
    when o.owner_id = p_by then 'owner'
    else (
      select m->>'role' from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
      where coalesce(m->>'userId', m->>'user_id') = p_by::text and coalesce(m->>'status', 'active') = 'active'
      limit 1
    )
  end into v_role
  from public.organizations o where o.organization_id = v_org;
  if p_by is null or v_role is null or v_role = 'viewer' then
    raise exception 'You do not have permission to delete this person.' using errcode = '42501';
  end if;
  if v_role <> 'owner' and to_regclass('public.org_member_access') is not null then
    execute 'select
        exists (select 1 from public.org_member_access a where a.organization_id = $1 and a.user_id = $2 and a.area in (''action_delete'', ''crm_leads'') and a.level = ''off''),
        exists (select 1 from public.org_member_access a where a.organization_id = $1 and a.user_id = $2 and a.area = ''crm'' and a.level = ''off''),
        exists (select 1 from public.org_member_access a where a.organization_id = $1 and a.user_id = $2 and a.area = ''crm'' and a.level in (''use'', ''manage''))'
      into v_closed, v_crm_off, v_crm_given using v_org, p_by;
    if v_closed or v_crm_off or (v_role <> 'admin' and not v_crm_given) then
      raise exception 'You do not have permission to delete this person.' using errcode = '42501';
    end if;
  end if;

  v_ids := public.crm_erase_ids(p_contact);
  v_id_texts := array(select x::text from unnest(v_ids) x);
  v_email := public.crm_dnc_email(c.email);
  v_phone := public.crm_erase_own_phone(p_contact);
  perform 1 from public.crm_contacts where id = any(v_ids) for update;

  -- Nothing of this person goes to the recycle bin (197): erased means no copy is kept.
  perform set_config('crm.skip_trash', 'on', true);

  -- 1. The do-not-contact record: hashes only, who and when.
  v_email_hash := public.crm_dnc_hash(v_org, 'email', v_email);
  v_phone_hash := public.crm_dnc_hash(v_org, 'phone', v_phone);
  if v_email_hash is not null then
    select d.id into v_dnc from public.crm_do_not_contact d where d.organization_id = v_org and d.email_hash = v_email_hash;
  elsif v_phone_hash is not null then
    select d.id into v_dnc from public.crm_do_not_contact d where d.organization_id = v_org and d.email_hash is null and d.phone_hash = v_phone_hash limit 1;
  end if;
  if v_dnc is not null then
    update public.crm_do_not_contact set phone_hash = coalesce(phone_hash, v_phone_hash) where id = v_dnc;
  elsif v_email_hash is not null or v_phone_hash is not null then
    insert into public.crm_do_not_contact (organization_id, email_hash, phone_hash, erased_by)
    values (v_org, v_email_hash, v_phone_hash, p_by) returning id into v_dnc;
  end if;

  -- 2. Calls, with their line on the timeline. The recordings are at the phone
  --    company: the server deleted them before it called this.
  if to_regclass('public.crm_calls') is not null then
    execute 'delete from public.crm_activities a using public.crm_calls k
             where a.id = k.id and a.type::text = ''call''
               and (k.contact_id = any($1) or (k.organization_id = $2 and k.contact_id is null and $3::text is not null
                    and (public.crm_dnc_phone(k.to_number) = $3 or public.crm_dnc_phone(k.from_number) = $3)))'
      using v_ids, v_org, v_phone;
    execute 'delete from public.crm_calls k
             where k.contact_id = any($1) or (k.organization_id = $2 and k.contact_id is null and $3::text is not null
                    and (public.crm_dnc_phone(k.to_number) = $3 or public.crm_dnc_phone(k.from_number) = $3))'
      using v_ids, v_org, v_phone;
    get diagnostics n = row_count;
    v_done := v_done || jsonb_build_object('calls', n);
  end if;

  -- 3. Follow-ups and signals.
  delete from public.crm_tasks where contact_id = any(v_ids);
  get diagnostics n = row_count;
  v_done := v_done || jsonb_build_object('followUps', n);
  delete from public.crm_signals where contact_id = any(v_ids);
  get diagnostics n = row_count;
  v_done := v_done || jsonb_build_object('signals', n);

  -- 4. Email: an email written for this one person, the place in every
  --    sequence (so no step waits to be sent), what was sent, and what came back.
  if to_regclass('public.email_messages') is not null then
    -- Counted first: an email written for one person takes its message with it.
    execute 'select count(*) from public.email_messages where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      into n using v_ids, v_org, v_email;
    v_done := v_done || jsonb_build_object('emails', n);
    if to_regclass('public.email_campaigns') is not null then
      execute 'delete from public.email_campaigns g
               where g.organization_id = $2 and g.kind = ''single''
                 and exists (select 1 from public.email_messages m where m.campaign_id = g.id
                             and (m.contact_id = any($1) or ($3::text is not null and lower(m.to_email) = $3)))
                 and not exists (select 1 from public.email_messages m where m.campaign_id = g.id
                             and not (coalesce(m.contact_id = any($1), false) or ($3::text is not null and lower(m.to_email) = $3)))'
        using v_ids, v_org, v_email;
    end if;
    if to_regclass('public.email_sequence_enrollments') is not null then
      execute 'delete from public.email_sequence_enrollments where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
        using v_ids, v_org, v_email;
      get diagnostics n = row_count;
      v_done := v_done || jsonb_build_object('sequences', n);
    end if;
    execute 'delete from public.email_messages where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      using v_ids, v_org, v_email;
  end if;
  if v_email is not null and to_regclass('public.email_inbox_events') is not null then
    execute 'delete from public.email_inbox_events where organization_id = $1 and lower(address) = $2' using v_org, v_email;
  end if;
  -- Kept on purpose: the address alone on the do-not-email list, which the mail worker reads.
  if v_email is not null and to_regclass('public.email_suppressions') is not null then
    execute 'insert into public.email_suppressions (organization_id, email, reason) values ($1, $2, ''manual'') on conflict (organization_id, email) do nothing'
      using v_org, v_email;
  end if;
  -- The delivery log of emails written from a lead's page, of meeting invitations and of the
  -- agents. Never the log of an invoice or an agreement: those rows name a document, and stay.
  if v_email is not null and to_regclass('public.sr_deliveries') is not null then
    execute 'delete from public.sr_deliveries d
             where d.invoice_id is null and d.agreement_id is null
               and d.purpose in (''lead-email'', ''meeting-invite'', ''automation'')
               and lower(d.recipient) = $2
               and d.workspace_id in (select w.workspace_id from public.workspaces w where w.organization_id = $1)'
      using v_org, v_email;
  end if;

  -- 5. Meetings and bookings made for this person, with their notes.
  if to_regclass('public.crm_meetings') is not null then
    execute 'delete from public.crm_meetings where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(invited_email) = $3)'
      using v_ids, v_org, v_email;
    get diagnostics n = row_count;
    v_done := v_done || jsonb_build_object('meetings', n);
  end if;

  -- 6. What the forms, the agents and the bell kept about this lead.
  if to_regclass('public.crm_lead_form_submissions') is not null then
    execute 'delete from public.crm_lead_form_submissions where contact_id = any($1)' using v_ids;
  end if;
  if to_regclass('public.auto_approvals') is not null then
    execute 'delete from public.auto_approvals where contact_id = any($1)' using v_ids;
  end if;
  if to_regclass('public.auto_events') is not null then
    execute 'delete from public.auto_events where contact_id = any($1)' using v_ids;
  end if;
  if to_regclass('public.auto_marks') is not null then
    execute 'delete from public.auto_marks where entity_id::text = any($1)' using v_id_texts;
  end if;
  if to_regclass('public.notifications') is not null then
    execute 'delete from public.notifications x where exists (select 1 from unnest($1::text[]) i where position(''/crm/contacts/'' || i in coalesce(x.link, '''')) > 0)'
      using v_id_texts;
  end if;
  if to_regclass('public.ai_chat_messages') is not null and to_regclass('public.ai_chats') is not null then
    execute 'delete from public.ai_chat_messages m
             where m.chat_id in (select h.id from public.ai_chats h where h.organization_id = $1)
               and (exists (select 1 from unnest($2::text[]) i where position(i in m.content) > 0 or position(i in m.payload::text) > 0)
                    or ($3::text is not null and (position($3 in lower(m.content)) > 0 or position($3 in lower(m.payload::text)) > 0)))'
      using v_org, v_id_texts, v_email;
  end if;

  -- 7. The change log and the recycle bin hold the person's details too (also
  --    a copy made when two leads of this person were merged).
  if to_regclass('public.crm_changes') is not null then
    execute 'delete from public.crm_changes where record_id = any($1)' using v_ids;
  end if;
  if to_regclass('public.crm_trash') is not null then
    execute 'delete from public.crm_trash where record_id = any($1) or (organization_id = $2 and $3::text is not null and lower(btrim(record->>''email'')) = $3)'
      using v_ids, v_org, v_email;
  end if;

  -- Kept: deals. They are business records and only lose their link to the person.
  select count(*) into n from public.crm_deals where contact_id = any(v_ids);
  v_done := v_done || jsonb_build_object('dealsKept', n);

  -- 8. Last: the leads. Notes, their files' rows, the timeline, tags, emails
  --    written on the lead's page and the agents' runs go with them.
  delete from public.crm_contacts where id = any(v_ids);
  get diagnostics n = row_count;
  v_done := v_done || jsonb_build_object('leads', n, 'doNotContact', v_dnc is not null);

  -- 9. One line for the audit log: who and when, and the numbers. No name, no address.
  if to_regclass('public.security_audit_log') is not null then
    execute 'insert into public.security_audit_log (organization_id, actor_user_id, action, target_type, target_id, metadata)
             values ($1, $2, ''person_erased'', ''do_not_contact'', $3, $4)'
      using v_org, p_by, v_dnc::text, v_done;
  end if;

  return v_done;
end;
$$;
revoke all on function public.crm_erase_person_everywhere(uuid, uuid) from public, anon, authenticated;
grant execute on function public.crm_erase_person_everywhere(uuid, uuid) to service_role;

comment on function public.crm_erase_person_everywhere(uuid, uuid) is
  'Deletes one person from the organisation: every lead with their email, notes, follow-ups, emails, sequences, meetings, calls, signals. Keeps deals, invoices and agreements, and a hashed do-not-contact record. Server only.';

notify pgrst, 'reload schema';
