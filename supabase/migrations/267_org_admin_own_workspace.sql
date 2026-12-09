-- 267_org_admin_own_workspace.sql
-- An Org admin runs ONE workspace (decided by the owner on 2026-12-10).
--
-- Each workspace has its own Org admin. The workspace of an Org admin is the
-- one the owner put them in on the Team page (hr_person_workspaces, 185: one
-- row for each person). There the Org admin does everything, as before. Of
-- every other workspace they see nothing at all: not its projects (also not
-- one they were added to), not its leads, deals, emails or money.
--
-- An Org admin the owner has not put in a workspace yet keeps what they had
-- (every workspace), so nobody loses their work at the moment this file is
-- run. The owner places each Org admin on the Team page; from then on the
-- fence holds. Only the owner can place or move an Org admin: an Org admin
-- can not move themself, or another Org admin, out of or into a workspace.
--
-- The owner is never fenced. A member (not an admin) is not changed by this
-- file: they see the projects they are on, as before.
--
--   org_admin_home(org)            the workspace of the Org admin who asks, or
--                                  null (the owner, a member, or not placed).
--   admin_fence(org, workspace)    false only for a placed Org admin asking
--                                  about another workspace (or about rows that
--                                  are in no workspace). True for everybody else.
--
-- The fence is added to the checks everything else goes through:
--   can_access_workspace, can_access_crm_scope, can_access_email_scope,
--   can_access_project, project_access_role, can_manage_project_members,
--   the rows of projects, workspaces and hr_person_workspaces,
--   and my_credit_usage (an Org admin reads what was used in their workspace).
--
-- Safe to run more than once. Each part is skipped when its table is not
-- there yet.

set search_path = public;

-- ── 1. the two helpers ─────────────────────────────────────────────────────

create or replace function public.org_admin_home(p_org uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_home uuid;
begin
  if auth.uid() is null or p_org is null then return null; end if;
  if to_regclass('public.hr_person_workspaces') is null then return null; end if;
  -- Only an Org admin who is not the owner has a fence.
  if not exists (
    select 1 from public.organizations o
    where o.organization_id = p_org
      and o.owner_id::text is distinct from auth.uid()::text
      and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
        where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text and m->>'role' = 'admin'
      )
  ) then
    return null;
  end if;
  execute 'select workspace_id from public.hr_person_workspaces where organization_id = $1 and user_id = $2'
    into v_home using p_org, auth.uid();
  return v_home;
end
$$;

revoke all on function public.org_admin_home(uuid) from public, anon;
grant execute on function public.org_admin_home(uuid) to authenticated, service_role;

create or replace function public.admin_fence(p_org uuid, p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.org_admin_home(p_org) is null or public.org_admin_home(p_org) = p_workspace, false);
$$;

revoke all on function public.admin_fence(uuid, uuid) from public, anon;
grant execute on function public.admin_fence(uuid, uuid) to authenticated, service_role;

-- True when this person is an Org admin of the organisation (not the owner).
create or replace function public.org_member_is_admin(p_org uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.organizations o,
         jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
    where o.organization_id = p_org
      and coalesce(m->>'userId', m->>'user_id') = p_user::text
      and m->>'role' = 'admin'
  );
$$;

revoke all on function public.org_member_is_admin(uuid, uuid) from public, anon;
grant execute on function public.org_member_is_admin(uuid, uuid) to authenticated, service_role;

-- ── 2. workspaces and what is kept in them ─────────────────────────────────

create or replace function public.can_access_workspace(p_workspace uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspaces w
    where w.workspace_id = p_workspace
      and public.is_org_member(w.organization_id)
      and public.admin_fence(w.organization_id, w.workspace_id)
      and (
        public.is_org_admin_or_owner(w.organization_id)
        or exists (
          select 1 from public.projects p
          where p.workspace_id = w.workspace_id
            and (p.owner_id = auth.uid() or exists (
              select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
              where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text
            ))
        )
      )
  );
$$;
grant execute on function public.can_access_workspace(uuid) to authenticated;

-- Rows in no workspace (older ones): the owner, and an Org admin who is not placed yet.
create or replace function public.can_access_crm_scope(p_org uuid, p_workspace uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case when p_workspace is null
    then public.is_org_admin_or_owner(p_org) and public.admin_fence(p_org, null)
    else public.can_access_workspace(p_workspace)
  end;
$$;
grant execute on function public.can_access_crm_scope(uuid, uuid) to authenticated;

create or replace function public.can_access_email_scope(p_org uuid, p_workspace uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case when p_workspace is null
    then public.is_org_admin_or_owner(p_org) and public.admin_fence(p_org, null)
    else public.can_access_workspace(p_workspace)
  end;
$$;
grant execute on function public.can_access_email_scope(uuid, uuid) to authenticated;

-- ── 3. projects ────────────────────────────────────────────────────────────

create or replace function public.can_access_project(p_project uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.project_id = p_project
      and auth.uid() is not null
      and public.admin_fence(p.organization_id, p.workspace_id)
      and (
        p.owner_id = auth.uid()
        or public.is_org_admin_or_owner(p.organization_id)
        or exists (
          select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text
        )
      )
  );
$$;
grant execute on function public.can_access_project(uuid) to authenticated;

create or replace function public.project_access_role(p_project uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when not public.admin_fence(p.organization_id, p.workspace_id) then 'none'
    when p.owner_id = auth.uid() or public.is_org_admin_or_owner(p.organization_id) then 'admin'
    else coalesce((select m->>'role' from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
      where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text limit 1), 'none')
  end
  from public.projects p where p.project_id = p_project;
$$;
grant execute on function public.project_access_role(uuid) to authenticated;

create or replace function public.can_manage_project_members(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.project_id = p_project
      and auth.uid() is not null
      and public.admin_fence(p.organization_id, p.workspace_id)
      and (
        p.owner_id = auth.uid()
        or public.is_org_admin_or_owner(p.organization_id)
        or exists (
          select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text
            and m->>'role' = 'admin'
        )
      )
  );
$$;
revoke all on function public.can_manage_project_members(uuid) from public;
grant execute on function public.can_manage_project_members(uuid) to authenticated;

-- A project is made, changed, moved and deleted inside the fence only. A
-- trigger, so it also holds for the functions that work for the person
-- (moving a project to another workspace, 170).
create or replace function public.projects_admin_fence()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
begin
  if TG_OP in ('UPDATE', 'DELETE') and not public.admin_fence(old.organization_id, old.workspace_id) then
    raise exception 'This project is in another workspace.' using errcode = '42501';
  end if;
  if TG_OP in ('INSERT', 'UPDATE') and not public.admin_fence(new.organization_id, new.workspace_id) then
    raise exception 'You can only work in your own workspace.' using errcode = '42501';
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end
$$;

-- ── 4. the rows themselves ─────────────────────────────────────────────────

do $do$
begin
  if to_regclass('public.projects') is not null then
    drop trigger if exists projects_admin_fence_trg on public.projects;
    create trigger projects_admin_fence_trg
      before insert or update or delete on public.projects
      for each row execute function public.projects_admin_fence();

    -- Reading: with the other rules of projects (166), never in place of them.
    drop policy if exists "projects_admin_fence" on public.projects;
    create policy "projects_admin_fence" on public.projects
      as restrictive for select to authenticated
      using (public.admin_fence(organization_id, workspace_id));
  end if;
end
$do$;

-- Workspaces: a placed Org admin changes their own workspace, and does not
-- add or delete workspaces (the owner does).
create or replace function public.workspaces_admin_fence()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_org uuid := case when TG_OP = 'INSERT' then new.organization_id else old.organization_id end;
  v_home uuid := public.org_admin_home(v_org);
begin
  if v_home is not null then
    if TG_OP = 'INSERT' then
      raise exception 'Only the owner can add a workspace.' using errcode = '42501';
    elsif TG_OP = 'DELETE' then
      raise exception 'Only the owner can delete a workspace.' using errcode = '42501';
    elsif old.workspace_id is distinct from v_home then
      raise exception 'You can only change your own workspace.' using errcode = '42501';
    end if;
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end
$$;

do $do$
begin
  if to_regclass('public.workspaces') is not null then
    drop trigger if exists workspaces_admin_fence_trg on public.workspaces;
    create trigger workspaces_admin_fence_trg
      before insert or update or delete on public.workspaces
      for each row execute function public.workspaces_admin_fence();
  end if;
end
$do$;

-- Who is in which workspace. The owner places anybody. An Org admin places
-- people in their own workspace only, and never an Org admin (themself too):
-- otherwise they could lift their own fence.
create or replace function public.may_place_person(p_org uuid, p_user uuid, p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_org_owner(p_org)
      or (not public.org_member_is_admin(p_org, p_user) and public.admin_fence(p_org, p_workspace));
$$;

revoke all on function public.may_place_person(uuid, uuid, uuid) from public, anon;
grant execute on function public.may_place_person(uuid, uuid, uuid) to authenticated, service_role;

do $do$
begin
  if to_regclass('public.hr_person_workspaces') is not null then
    drop policy if exists "hr_person_workspaces_fence_insert" on public.hr_person_workspaces;
    drop policy if exists "hr_person_workspaces_fence_update" on public.hr_person_workspaces;
    drop policy if exists "hr_person_workspaces_fence_delete" on public.hr_person_workspaces;
    create policy "hr_person_workspaces_fence_insert" on public.hr_person_workspaces
      as restrictive for insert to authenticated
      with check (public.may_place_person(organization_id, user_id, workspace_id));
    create policy "hr_person_workspaces_fence_update" on public.hr_person_workspaces
      as restrictive for update to authenticated
      using (public.may_place_person(organization_id, user_id, workspace_id))
      with check (public.may_place_person(organization_id, user_id, workspace_id));
    create policy "hr_person_workspaces_fence_delete" on public.hr_person_workspaces
      as restrictive for delete to authenticated
      using (public.may_place_person(organization_id, user_id, workspace_id));
  end if;
end
$do$;

-- ── 5. where the credits went ──────────────────────────────────────────────
-- The owner reads the whole team's use, and what was bought. An Org admin
-- reads the use of their own workspace (not what was bought: buying is the
-- owner's). An Org admin who is not placed yet reads the whole team's use, as
-- before. Anybody else gets { allowed: false }.

create or replace function public.my_credit_usage(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 366);
  v_from timestamptz;
  v_home uuid;
  v_out jsonb;
begin
  if v_uid is null then return null; end if;
  if to_regclass('public.credit_ledger') is null or to_regprocedure('public.credit_owner(uuid,uuid,uuid)') is null then return null; end if;
  v_owner := public.credit_owner(null, null, v_uid);
  if v_owner is null then return null; end if;

  -- The owner, or an admin of one of the owner's organisations.
  if v_owner <> v_uid and not exists (
    select 1
      from public.organizations o,
           jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
      where o.owner_id::text = v_owner::text
        and m->>'userId' = v_uid::text
        and m->>'role' = 'admin'
        and coalesce(m->>'status', 'active') not in ('removed', 'invited')
  ) then
    return jsonb_build_object('allowed', false);
  end if;

  -- An Org admin who has a workspace reads that workspace only.
  if v_owner <> v_uid then
    select public.org_admin_home(o.organization_id) into v_home
      from public.organizations o
      where o.owner_id::text = v_owner::text and public.org_admin_home(o.organization_id) is not null
      limit 1;
  end if;

  v_from := now() - make_interval(days => v_days);

  execute $q$
    with spends as (
      select l.created_at, l.action, l.user_id, coalesce(l.units, 0) as units, l.note, l.owed, (-l.credits + l.owed) as value
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'spend'
          and ($4::uuid is null or l.workspace_id = $4::uuid)
          and not exists (
            select 1 from public.credit_ledger r where r.kind = 'refund' and r.ref = l.ref and l.ref is not null
          )
    ),
    tops as (
      select l.created_at, l.topup_delta, l.note
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'grant' and l.topup_delta > 0
          and $4::uuid is null
    )
    select jsonb_build_object(
      'allowed', true,
      'days', $3,
      'workspaceId', $4::uuid,
      'used', coalesce((select sum(s.value) from spends s), 0),
      'owed', coalesce((select sum(s.owed) from spends s), 0),
      'bought', coalesce((select sum(t.topup_delta) from tops t), 0),
      'byAction', coalesce((
        select jsonb_agg(jsonb_build_object('action', a.action, 'credits', a.credits, 'units', a.units, 'times', a.times) order by a.credits desc, a.action)
        from (
          select s.action, sum(s.value) as credits, sum(s.units) as units, count(*) as times
            from spends s where s.action is not null group by s.action having sum(s.value) > 0
        ) a
      ), '[]'::jsonb),
      'byPerson', coalesce((
        select jsonb_agg(jsonb_build_object('userId', p.user_id, 'credits', p.credits) order by p.credits desc, p.user_id nulls last)
        from (
          select s.user_id, sum(s.value) as credits from spends s group by s.user_id having sum(s.value) > 0
        ) p
      ), '[]'::jsonb),
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'at', r.at, 'kind', r.kind, 'action', r.action, 'credits', r.credits, 'owed', r.owed, 'times', r.times, 'userId', r.user_id, 'note', r.note
               ) order by r.at desc)
        from (
          select * from (
            -- A campaign is one charge for each email: the emails of a day are one line.
            select max(s.created_at) as at, 'spend'::text as kind, 'email_sent'::text as action, sum(s.value) as credits, sum(s.owed) as owed,
                   count(*) as times, null::uuid as user_id, null::text as note
              from spends s where s.action = 'email_sent'
              group by to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD')
            union all
            select s.created_at, 'spend', s.action, s.value, s.owed, 1, s.user_id, s.note
              from spends s where s.action is distinct from 'email_sent'
            union all
            select t.created_at, 'grant', null, t.topup_delta, 0, 1, null, t.note from tops t
          ) every_line
          order by every_line.at desc
          limit 50
        ) r
      ), '[]'::jsonb)
    )
  $q$ into v_out using v_owner, v_from, v_days, v_home;
  return v_out;
end
$$;

revoke all on function public.my_credit_usage(integer) from public, anon;
grant execute on function public.my_credit_usage(integer) to authenticated, service_role;

notify pgrst, 'reload schema';
