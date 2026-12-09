-- 268_org_admin_own_people.sql
-- An Org admin runs one workspace (267), and so the people of that workspace
-- only: they change a role, or take somebody out of the team, only for the
-- people who are theirs. The owner is never limited, and an Org admin who is
-- not placed yet is as before.
--
-- "Theirs" for an Org admin who runs a workspace:
--   - a person the owner (or they) put in that workspace on the Team page;
--   - a person in no workspace yet who is on a project of that workspace;
--   - a person in no workspace and on no project at all (somebody new).
-- Not theirs: a person who is in another workspace, or in no workspace and on
-- projects of other workspaces only.
--
-- The rule is a trigger on the organisation's list of people, so it holds for
-- every way that list is changed (set_org_member_role, remove_org_member,
-- 172 and 261), without changing those functions.
--
-- Safe to run more than once. Needs 267 (org_admin_home).

set search_path = public;

create or replace function public.admin_reaches_person(p_org uuid, p_user uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_home uuid := public.org_admin_home(p_org);
  v_placed uuid;
  v_found boolean := false;
begin
  if v_home is null then return true; end if;
  if p_user is null then return false; end if;
  if to_regclass('public.hr_person_workspaces') is not null then
    execute 'select workspace_id, true from public.hr_person_workspaces where organization_id = $1 and user_id = $2'
      into v_placed, v_found using p_org, p_user;
  end if;
  if coalesce(v_found, false) then return v_placed = v_home; end if;
  -- In no workspace yet: on a project of mine, or on no project at all.
  return exists (
           select 1 from public.projects p
           where p.organization_id = p_org and p.workspace_id = v_home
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
  v_home uuid;
  v_id text;
begin
  if new.members is not distinct from old.members then return new; end if;
  v_home := public.org_admin_home(old.organization_id);
  if v_home is null then return new; end if;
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

do $do$
begin
  if to_regclass('public.organizations') is not null then
    drop trigger if exists organizations_admin_fence_trg on public.organizations;
    create trigger organizations_admin_fence_trg
      before update on public.organizations
      for each row execute function public.organizations_admin_fence();
  end if;
end
$do$;

notify pgrst, 'reload schema';
