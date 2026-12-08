-- 257_number_requests.sql
-- Every phone number is checked by the people who run the site before a team
-- gets it.
--
--   org_number_requests   a team asked for a number. 'waiting': not bought,
--                         nothing held, no credits taken. 'buying': the site
--                         owner said yes and it is being bought (the usual
--                         purchase of 232). 'approved': bought; 'refused':
--                         with a short reason the team sees; 'cancelled'.
--                         `details` keeps the business details as they were
--                         when the team asked.
--   org_phone_addresses   (232) now the business details a number of either
--                         country needs, once per organisation and country of
--                         the number (number_country): legal name, contact
--                         name, email, phone, website, type of business,
--                         address, country of the business, and what the
--                         number is for. An address given before is the
--                         United Kingdom one it always was.
--
-- Both hold personal data. The server writes them with the service key, and
-- only the server decides on a request (the people who run the site, checked
-- by their user id in api/_voice/numbers.ts). In the browser a team's owner
-- and admins may read their own requests; nobody may write them, and nobody
-- reads the details.
--
-- Safe to run more than once. It changes nothing when 232 is not there yet.

set search_path = public;

do $do$
declare
  v_pkey text;
  v_cols integer;
begin
  if to_regclass('public.org_phone_numbers') is null or to_regclass('public.org_phone_addresses') is null then
    raise notice 'Phone numbers (232) are not there yet: number requests were not set up. Run 232_phone_numbers.sql first, then this file again.';
    return;
  end if;

  -- ── The business details, once per organisation and country of the number ──
  execute $q$alter table public.org_phone_addresses add column if not exists number_country text not null default 'GB'$q$;
  execute 'alter table public.org_phone_addresses add column if not exists contact_name text';
  execute 'alter table public.org_phone_addresses add column if not exists email text';
  execute 'alter table public.org_phone_addresses add column if not exists phone text';
  execute 'alter table public.org_phone_addresses add column if not exists website text';
  execute 'alter table public.org_phone_addresses add column if not exists business_type text';
  execute 'alter table public.org_phone_addresses add column if not exists country text';
  execute 'alter table public.org_phone_addresses add column if not exists use_case text';
  -- Every address given before was for a United Kingdom number, of a business there.
  execute $q$update public.org_phone_addresses set country = 'GB' where country is null and number_country = 'GB'$q$;

  execute 'alter table public.org_phone_addresses drop constraint if exists org_phone_addresses_number_country_check';
  execute $q$alter table public.org_phone_addresses add constraint org_phone_addresses_number_country_check
    check (number_country in ('US', 'GB')) not valid$q$;
  execute 'alter table public.org_phone_addresses drop constraint if exists org_phone_addresses_business_type_check';
  execute $q$alter table public.org_phone_addresses add constraint org_phone_addresses_business_type_check
    check (business_type is null or business_type in ('sole_trader', 'company', 'charity', 'other')) not valid$q$;

  -- The key was the organisation alone (232): it becomes the organisation and the country of the number.
  select c.conname, array_length(c.conkey, 1) into v_pkey, v_cols
    from pg_constraint c where c.conrelid = 'public.org_phone_addresses'::regclass and c.contype = 'p';
  if v_pkey is null or v_cols = 1 then
    if v_pkey is not null then
      execute format('alter table public.org_phone_addresses drop constraint %I', v_pkey);
    end if;
    execute 'alter table public.org_phone_addresses add constraint org_phone_addresses_pkey primary key (organization_id, number_country)';
  end if;

  -- ── The requests ──
  execute $q$
    create table if not exists public.org_number_requests (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      requested_by uuid,
      number text not null check (number ~ '^\+[1-9][0-9]{7,14}$'),
      country text not null,
      area text,
      place text,
      details jsonb not null default '{}'::jsonb,
      status text not null default 'waiting',
      reason text,
      claimed_at timestamptz,
      phone_number_id uuid,
      bought_number text,
      decided_by uuid,
      decided_at timestamptz,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'alter table public.org_number_requests drop constraint if exists org_number_requests_status_check';
  execute $q$alter table public.org_number_requests add constraint org_number_requests_status_check
    check (status in ('waiting', 'buying', 'approved', 'refused', 'cancelled')) not valid$q$;
  execute 'alter table public.org_number_requests drop constraint if exists org_number_requests_country_check';
  execute $q$alter table public.org_number_requests add constraint org_number_requests_country_check
    check (country in ('US', 'GB')) not valid$q$;
  -- One open request for a number in a team. One that was refused may be asked again.
  execute $q$create unique index if not exists org_number_requests_open
    on public.org_number_requests (organization_id, number) where status in ('waiting', 'buying')$q$;
  execute 'create index if not exists org_number_requests_org on public.org_number_requests (organization_id, created_at desc)';
  execute 'create index if not exists org_number_requests_status on public.org_number_requests (status, created_at desc)';

  execute 'alter table public.org_number_requests enable row level security';
  execute 'alter table public.org_phone_addresses enable row level security';
  execute 'revoke all on public.org_number_requests, public.org_phone_addresses from public, anon, authenticated';
  execute 'grant all on public.org_number_requests, public.org_phone_addresses to service_role';
  -- The browser reads (never writes) a team's own requests, through the rule below.
  execute 'grant select on public.org_number_requests to authenticated';
end
$do$;

-- Whether the signed-in person is the owner or an admin of this organisation.
-- Answers only about the person asking; used by the read rule of the requests.
create or replace function public.number_requests_readable(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1 from public.organizations o
    where o.organization_id::text = p_org::text
      and (
        o.owner_id::text = auth.uid()::text
        or exists (
          select 1 from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
          where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text and m->>'role' in ('owner', 'admin')
        )
      )
  )
$$;

revoke all on function public.number_requests_readable(uuid) from public, anon;
grant execute on function public.number_requests_readable(uuid) to authenticated, service_role;

do $do$
begin
  if to_regclass('public.org_number_requests') is null then return; end if;
  execute 'drop policy if exists "Owner and admins read their number requests" on public.org_number_requests';
  execute $q$create policy "Owner and admins read their number requests" on public.org_number_requests
    for select to authenticated using (public.number_requests_readable(organization_id))$q$;
end
$do$;

notify pgrst, 'reload schema';
