-- 272: the workspaces of an Org admin.
--
-- Until now (267) an Org admin ran one workspace, the one the owner put them
-- in on the Team page, and an Org admin who was put nowhere opened all of
-- them. Now an Org admin opens:
--   - the workspace the owner put them in (as before),
--   - every workspace they made themself,
--   - every workspace the owner gave them.
-- A workspace the owner makes is not an Org admin's until the owner gives it.
-- The owner sees and runs everything. Members and viewers are not changed.
--
--   org_admin_workspaces    the workspaces an Org admin opens besides their
--                           own: one row for each. Written by the owner, and
--                           by the database when an Org admin makes a
--                           workspace. Read by the owner and the person.
--   org_admin_reach(org)    every workspace the signed-in Org admin opens, or
--                           null for somebody who is not fenced (the owner, a
--                           member). All the rules of 267 and 268 now ask it.
--
-- The day this file is first run, an Org admin who was put nowhere keeps the
-- workspaces that are there (they opened them until now); from then on a new
-- workspace is theirs only when they made it or the owner gave it. Running
-- the file again gives nothing more.
--
-- Needs 185 (hr_person_workspaces), 267 and 268. Safe to run more than once.

set search_path = public;

-- ── 1. the table, and what was open until today ────────────────────────────

do $do$
declare
  v_first boolean := to_regclass('public.org_admin_workspaces') is null;
begin
  if to_regclass('public.workspaces') is null or to_regclass('public.organizations') is null then
    return;
  end if;

  create table if not exists public.org_admin_workspaces (
    organization_id uuid not null,
    user_id uuid not null,
    workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
    granted_by uuid,
    created_at timestamptz not null default now(),
    primary key (organization_id, user_id, workspace_id)
  );
  create index if not exists org_admin_workspaces_person on public.org_admin_workspaces (organization_id, user_id);

  -- Only the first time: an Org admin who was put in no workspace opened
  -- every workspace until now, and keeps the ones that are there.
  if v_first and to_regclass('public.hr_person_workspaces') is not null then
    insert into public.org_admin_workspaces (organization_id, user_id, workspace_id)
    select o.organization_id, (m.person)::uuid, w.workspace_id
      from public.organizations o
      cross join lateral (
        select coalesce(x->>'userId', x->>'user_id') as person, x->>'role' as role, coalesce(x->>'status', 'active') as status
          from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) x
      ) m
      join public.workspaces w on w.organization_id = o.organization_id
     where m.role = 'admin'
       and m.status not in ('removed', 'invited')
       and m.person ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and m.person is distinct from o.owner_id::text
       and not exists (
         select 1 from public.hr_person_workspaces h
          where h.organization_id = o.organization_id and h.user_id::text = m.person
       )
    on conflict do nothing;
  end if;
end
$do$;

alter table public.org_admin_workspaces enable row level security;

revoke all on public.org_admin_workspaces from public, anon, authenticated;
grant select, insert, delete on public.org_admin_workspaces to authenticated;
grant all on public.org_admin_workspaces to service_role;

-- The owner reads everybody's; a person reads their own.
drop policy if exists org_admin_workspaces_read on public.org_admin_workspaces;
create policy org_admin_workspaces_read on public.org_admin_workspaces
  for select to authenticated
  using (user_id = auth.uid() or public.is_org_owner(organization_id));

-- Only the owner gives and takes a workspace. (The database gives an Org
-- admin the workspace they make: the function further down, not this rule.)
drop policy if exists org_admin_workspaces_give on public.org_admin_workspaces;
create policy org_admin_workspaces_give on public.org_admin_workspaces
  for insert to authenticated
  with check (
    public.is_org_owner(organization_id)
    and exists (select 1 from public.workspaces w where w.workspace_id = org_admin_workspaces.workspace_id and w.organization_id = org_admin_workspaces.organization_id)
  );

drop policy if exists org_admin_workspaces_take on public.org_admin_workspaces;
create policy org_admin_workspaces_take on public.org_admin_workspaces
  for delete to authenticated
  using (public.is_org_owner(organization_id));

-- The page hears of a change at once, where live updates are switched on.
do $do$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'org_admin_workspaces') then
    alter publication supabase_realtime add table public.org_admin_workspaces;
  end if;
exception when others then
  null;
end
$do$;

-- ── 2. every workspace an Org admin opens ──────────────────────────────────

-- Null: this person has no fence (not signed in, the owner, a member, or the
-- tables are not there). Otherwise the workspaces, which may be none at all.
create or replace function public.org_admin_reach(p_org uuid)
returns uuid[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_reach uuid[] := '{}';
  v_home uuid;
begin
  if auth.uid() is null or p_org is null then return null; end if;
  if to_regclass('public.org_admin_workspaces') is null then return null; end if;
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
  if to_regclass('public.hr_person_workspaces') is not null then
    execute 'select workspace_id from public.hr_person_workspaces where organization_id = $1 and user_id = $2'
      into v_home using p_org, auth.uid();
  end if;
  select coalesce(array_agg(g.workspace_id), '{}') into v_reach
    from public.org_admin_workspaces g
   where g.organization_id = p_org and g.user_id = auth.uid();
  if v_home is not null and not (v_home = any(v_reach)) then
    v_reach := array_prepend(v_home, v_reach);
  end if;
  return v_reach;
end
$$;

revoke all on function public.org_admin_reach(uuid) from public, anon;
grant execute on function public.org_admin_reach(uuid) to authenticated, service_role;

-- Inside the fence: nobody's fence, or one of the workspaces. Something that
-- is in no workspace is outside it for an Org admin.
create or replace function public.admin_fence(p_org uuid, p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.org_admin_reach(p_org) is null or p_workspace = any(public.org_admin_reach(p_org)), false);
$$;

revoke all on function public.admin_fence(uuid, uuid) from public, anon;
grant execute on function public.admin_fence(uuid, uuid) to authenticated, service_role;

-- ── 3. making, changing and deleting a workspace ───────────────────────────

-- An Org admin makes a workspace (it becomes theirs: the function below),
-- changes the workspaces they open, and deletes none: that is the owner's.
create or replace function public.workspaces_admin_fence()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_org uuid := case when TG_OP = 'INSERT' then new.organization_id else old.organization_id end;
  v_reach uuid[] := public.org_admin_reach(v_org);
begin
  if v_reach is not null then
    if TG_OP = 'DELETE' then
      raise exception 'Only the owner can delete a workspace.' using errcode = '42501';
    elsif TG_OP = 'UPDATE' and not (old.workspace_id = any(v_reach)) then
      raise exception 'You can only change one of your workspaces.' using errcode = '42501';
    end if;
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end
$$;

-- The workspace an Org admin makes is theirs from the start.
create or replace function public.workspaces_admin_own()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if auth.uid() is not null and new.organization_id is not null and public.org_admin_reach(new.organization_id) is not null then
    insert into public.org_admin_workspaces (organization_id, user_id, workspace_id, granted_by)
    values (new.organization_id, auth.uid(), new.workspace_id, auth.uid())
    on conflict do nothing;
  end if;
  return new;
end
$$;

revoke all on function public.workspaces_admin_own() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.workspaces') is not null then
    drop trigger if exists workspaces_admin_fence_trg on public.workspaces;
    create trigger workspaces_admin_fence_trg
      before insert or update or delete on public.workspaces
      for each row execute function public.workspaces_admin_fence();
    drop trigger if exists workspaces_admin_own_trg on public.workspaces;
    create trigger workspaces_admin_own_trg
      after insert on public.workspaces
      for each row execute function public.workspaces_admin_own();
  end if;
end
$do$;

-- ── 4. the people of an Org admin (268, for every workspace they open) ─────

create or replace function public.admin_reaches_person(p_org uuid, p_user uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_reach uuid[] := public.org_admin_reach(p_org);
  v_placed uuid;
  v_found boolean := false;
begin
  if v_reach is null then return true; end if;
  if p_user is null then return false; end if;
  if to_regclass('public.hr_person_workspaces') is not null then
    execute 'select workspace_id, true from public.hr_person_workspaces where organization_id = $1 and user_id = $2'
      into v_placed, v_found using p_org, p_user;
  end if;
  if coalesce(v_found, false) then return v_placed = any(v_reach); end if;
  -- In no workspace yet: on a project of mine, or on no project at all.
  return exists (
           select 1 from public.projects p
           where p.organization_id = p_org and p.workspace_id = any(v_reach)
             and (p.owner_id = p_user or exists (
               select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
               where coalesce(m->>'userId', m->>'user_id') = p_user::text))
         )
      or not exists (
           select 1 from public.projects p
           where p.organization_id = p_org
             and (p.owner_id = p_user or exists (
               select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
               where coalesce(m->>'userId', m->>'user_id') = p_user::text))
         );
end
$$;

revoke all on function public.admin_reaches_person(uuid, uuid) from public, anon;
grant execute on function public.admin_reaches_person(uuid, uuid) to authenticated, service_role;

create or replace function public.organizations_admin_fence()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_id text;
begin
  if new.members is not distinct from old.members then return new; end if;
  if public.org_admin_reach(old.organization_id) is null then return new; end if;
  -- Everybody whose role or state changed, or who was taken off the list.
  for v_id in
    select o.id
      from (select coalesce(m->>'userId', m->>'user_id') as id, m
              from jsonb_array_elements(case when jsonb_typeof(old.members) = 'array' then old.members else '[]'::jsonb end) m) o
      left join (select coalesce(m->>'userId', m->>'user_id') as id, m
              from jsonb_array_elements(case when jsonb_typeof(new.members) = 'array' then new.members else '[]'::jsonb end) m) n on n.id = o.id
     where o.id is not null
       and (n.id is null
            or (n.m->>'role') is distinct from (o.m->>'role')
            or (n.m->>'status') is distinct from (o.m->>'status'))
  loop
    if v_id = auth.uid()::text then continue; end if;
    if v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not public.admin_reaches_person(old.organization_id, v_id::uuid) then
      raise exception 'This person is in another workspace. Only the owner can change them.' using errcode = '42501';
    end if;
  end loop;
  return new;
end
$$;

-- ── 5. where the credits went (267, for every workspace they open) ─────────
-- The owner reads the whole team's use, and what was bought. An Org admin
-- reads the use of the workspaces they open (not what was bought: buying is
-- the owner's). Anybody else gets { allowed: false }.

do $do$
begin
  if to_regprocedure('public.my_credit_usage(integer)') is null then
    return;
  end if;

  execute $fn$
create or replace function public.my_credit_usage(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $body$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 366);
  v_from timestamptz;
  v_reach uuid[];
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

  -- An Org admin reads the workspaces they open, and nothing else.
  if v_owner <> v_uid then
    select public.org_admin_reach(o.organization_id) into v_reach
      from public.organizations o
      where o.owner_id::text = v_owner::text and public.org_admin_reach(o.organization_id) is not null
      limit 1;
  end if;

  v_from := now() - make_interval(days => v_days);

  execute $q$
    with spends as (
      select l.created_at, l.action, l.user_id, coalesce(l.units, 0) as units, l.note, l.owed, (-l.credits + l.owed) as value
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'spend'
          and ($4::uuid[] is null or l.workspace_id = any($4::uuid[]))
          and not exists (
            select 1 from public.credit_ledger r where r.kind = 'refund' and r.ref = l.ref and l.ref is not null
          )
    ),
    tops as (
      select l.created_at, l.topup_delta, l.note
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'grant' and l.topup_delta > 0
          and $4::uuid[] is null
    )
    select jsonb_build_object(
      'allowed', true,
      'days', $3,
      'workspaceId', ($4::uuid[])[1],
      'workspaceIds', to_jsonb($4::uuid[]),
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
  $q$ into v_out using v_owner, v_from, v_days, v_reach;
  return v_out;
end
$body$;
  $fn$;

  revoke all on function public.my_credit_usage(integer) from public, anon;
  grant execute on function public.my_credit_usage(integer) to authenticated, service_role;
end
$do$;

notify pgrst, 'reload schema';
