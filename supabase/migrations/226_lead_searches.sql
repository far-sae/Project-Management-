-- 226_lead_searches.sql
-- Saved searches of Find leads, and finding leads by itself.
--
-- A search on Find leads was gone as soon as the page was left: the same
-- titles, places and company sizes had to be typed again every time.
--
--   crm_lead_searches   one row for a search somebody saved in a workspace:
--                       its name and its filters (the same shape the page
--                       sends to the server), and the settings for running it
--                       by itself: on or off, how many new people a day at
--                       most, the category they are put in
--
-- Running a search by itself spends Apollo credits (1 for each person added),
-- so it is off unless switched on, and a day's number is small and capped.
-- What a run did last is written on the row.
--
-- Who can read and write it: the organisation's owner and admins, the same
-- people who can find leads at all. A row must name a workspace of the same
-- organisation.
--
-- Safe to run more than once. It changes nothing when the workspaces table
-- has not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.workspaces') is null or to_regprocedure('public.is_org_admin_or_owner(uuid)') is null then
    raise notice 'The workspaces are not there yet: run the earlier files first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.crm_lead_searches (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      workspace_id uuid not null,
      name text not null check (char_length(btrim(name)) between 1 and 80),
      filters jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object' and pg_column_size(filters) < 20000),
      -- Finding leads by itself. Off unless somebody switches it on.
      auto_enabled boolean not null default false,
      auto_daily_limit integer not null default 10 check (auto_daily_limit between 1 and 50),
      auto_category text not null default '' check (char_length(auto_category) <= 80),
      last_run_at timestamptz,
      last_run_added integer not null default 0 check (last_run_added >= 0),
      last_run_note text not null default '' check (char_length(last_run_note) <= 300),
      total_added integer not null default 0 check (total_added >= 0),
      created_by uuid default auth.uid(),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $q$;
  -- A workspace has a search of one name once, whatever the capitals.
  execute 'create unique index if not exists idx_crm_lead_searches_name on public.crm_lead_searches(workspace_id, lower(btrim(name)))';
  execute 'create index if not exists idx_crm_lead_searches_auto on public.crm_lead_searches(auto_enabled, last_run_at) where auto_enabled';

  execute 'alter table public.crm_lead_searches enable row level security';
  execute 'revoke all on public.crm_lead_searches from public, anon';
  execute 'grant select, insert, update, delete on public.crm_lead_searches to authenticated';
  execute 'grant all on public.crm_lead_searches to service_role';

  execute 'drop policy if exists crm_lead_searches_read on public.crm_lead_searches';
  execute $q$
    create policy crm_lead_searches_read on public.crm_lead_searches for select to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;

  execute 'drop policy if exists crm_lead_searches_add on public.crm_lead_searches';
  execute $q$
    create policy crm_lead_searches_add on public.crm_lead_searches for insert to authenticated
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (select 1 from public.workspaces w where w.workspace_id = crm_lead_searches.workspace_id and w.organization_id = crm_lead_searches.organization_id)
      )
  $q$;

  execute 'drop policy if exists crm_lead_searches_change on public.crm_lead_searches';
  execute $q$
    create policy crm_lead_searches_change on public.crm_lead_searches for update to authenticated
      using (public.is_org_admin_or_owner(organization_id))
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (select 1 from public.workspaces w where w.workspace_id = crm_lead_searches.workspace_id and w.organization_id = crm_lead_searches.organization_id)
      )
  $q$;

  execute 'drop policy if exists crm_lead_searches_remove on public.crm_lead_searches';
  execute $q$
    create policy crm_lead_searches_remove on public.crm_lead_searches for delete to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;
end
$do$;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';
