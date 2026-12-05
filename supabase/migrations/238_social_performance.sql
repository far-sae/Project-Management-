-- 238_social_performance.sql
-- More of each post's numbers, for the Analytics tab of the Social page, and
-- the numbers read for every connected page (also with the autopilot off).
--
--   social_feed_posts      also: impressions, watch time (all views together
--                          and one view on average, in seconds), new
--                          followers, the kind of post (reel, short, story,
--                          video, carousel, image) and the platform's own
--                          numbers as they came (metrics).
--   social_feed_snapshots  also: impressions, watch time and new followers of
--                          each day.
--   social_accounts        feed_state: how the last read of the account's
--                          posts went ('ok', 'permission': it must be
--                          connected again, 'failed'); feed_read_at.
--   social_feed_reads      one row for each workspace: when its pages were
--                          read last, and whether a read has it now.
--   claim_social_feed_reads(limit, due_before, workspace)
--                          the server takes the workspaces whose numbers are
--                          due (read before due_before, or never) and marks
--                          them busy, so two reads never take one workspace.
--                          With a workspace: only that one ("Refresh
--                          numbers", at most once every fifteen minutes).
--
-- The browser may read social_feed_reads for its own workspaces; only the
-- server (service key) writes, and only the server may call the function.
--
-- Safe to run more than once. It changes nothing when the autopilot's tables
-- (207) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.social_feed_posts') is null or to_regclass('public.social_feed_snapshots') is null then
    raise notice 'The autopilot tables (207) are not there yet: nothing was changed. Run 207_social_autopilot.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.social_feed_posts add column if not exists impressions bigint not null default 0';
  execute 'alter table public.social_feed_posts add column if not exists watch_seconds numeric not null default 0';
  execute 'alter table public.social_feed_posts add column if not exists avg_watch_seconds numeric not null default 0';
  execute 'alter table public.social_feed_posts add column if not exists follows bigint not null default 0';
  execute $q$alter table public.social_feed_posts add column if not exists post_type text not null default ''$q$;
  execute $q$alter table public.social_feed_posts add column if not exists metrics jsonb not null default '{}'::jsonb$q$;
  execute 'alter table public.social_feed_posts drop constraint if exists social_feed_posts_post_type_check';
  execute $q$alter table public.social_feed_posts add constraint social_feed_posts_post_type_check
    check (post_type in ('', 'reel', 'short', 'story', 'video', 'carousel', 'image'))$q$;

  execute 'alter table public.social_feed_snapshots add column if not exists impressions bigint not null default 0';
  execute 'alter table public.social_feed_snapshots add column if not exists watch_seconds numeric not null default 0';
  execute 'alter table public.social_feed_snapshots add column if not exists follows bigint not null default 0';

  execute $q$alter table public.social_accounts add column if not exists feed_state text not null default ''$q$;
  execute 'alter table public.social_accounts add column if not exists feed_read_at timestamptz';
  execute 'alter table public.social_accounts drop constraint if exists social_accounts_feed_state_check';
  execute $q$alter table public.social_accounts add constraint social_accounts_feed_state_check
    check (feed_state in ('', 'ok', 'permission', 'failed'))$q$;

  execute $q$
    create table if not exists public.social_feed_reads (
      workspace_id uuid primary key references public.workspaces(workspace_id) on delete cascade,
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      read_at timestamptz,
      busy_since timestamptz,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists social_feed_reads_due_idx on public.social_feed_reads(read_at nulls first)';

  execute 'alter table public.social_feed_reads enable row level security';
  execute 'drop policy if exists social_feed_reads_select on public.social_feed_reads';
  execute 'create policy social_feed_reads_select on public.social_feed_reads for select to authenticated using (public.can_access_workspace(workspace_id))';
  execute 'revoke all on public.social_feed_reads from anon';
  execute 'grant select on public.social_feed_reads to authenticated';
  execute 'grant all on public.social_feed_reads to service_role';
end
$do$;

-- A read that stopped half-way leaves its workspace busy: after ten minutes another may take it.
create or replace function public.claim_social_feed_reads(p_limit integer, p_due_before timestamptz, p_workspace_id uuid default null)
returns table (workspace_id uuid, organization_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_free_after timestamptz := now() - interval '10 minutes';
begin
  -- Every workspace with an account that can be read gets its row (or just the one asked for).
  insert into public.social_feed_reads (workspace_id, organization_id)
    select distinct a.workspace_id, a.organization_id
    from public.social_accounts a
    where a.status <> 'disconnected' and a.credential_ref like 'postforme:%'
      and (p_workspace_id is null or a.workspace_id = p_workspace_id)
  on conflict on constraint social_feed_reads_pkey do nothing;
  if p_workspace_id is not null then
    insert into public.social_feed_reads (workspace_id, organization_id)
      select w.workspace_id, w.organization_id from public.workspaces w where w.workspace_id = p_workspace_id
    on conflict on constraint social_feed_reads_pkey do nothing;
  end if;

  return query
    update public.social_feed_reads r
       set busy_since = now()
     where r.workspace_id in (
       select f.workspace_id
         from public.social_feed_reads f
        where (p_workspace_id is null or f.workspace_id = p_workspace_id)
          and (f.read_at is null or f.read_at < p_due_before)
          and (f.busy_since is null or f.busy_since < v_free_after)
          and (p_workspace_id is not null or exists (
                select 1 from public.social_accounts a
                 where a.workspace_id = f.workspace_id and a.status <> 'disconnected' and a.credential_ref like 'postforme:%'))
        order by f.read_at nulls first
        limit greatest(1, least(coalesce(p_limit, 1), 50))
        for update skip locked)
    returning r.workspace_id, r.organization_id;
end;
$$;

revoke all on function public.claim_social_feed_reads(integer, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.claim_social_feed_reads(integer, timestamptz, uuid) to service_role;
