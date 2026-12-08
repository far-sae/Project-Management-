-- 261_admin_powers.sql
-- An Org admin ("Org admin · all projects") runs the team like the owner:
-- moves people between projects, takes them out of a project, and changes a
-- person's organisation role between member and viewer.
--
-- What stays the owner's (decided by the owner): making somebody an Org admin,
-- and changing or removing an Org admin. The owner can never be changed or
-- removed by anybody.
--
--   1. remove_member_from_project(project, person, unassign)
--      Takes one person out of one project. Allowed for the project's owner,
--      a project admin, the organisation owner and every Org admin
--      (can_manage_project_members, 173). Before, the app went through the
--      server function "remove-member", which only knew the project's owner
--      and the people on the project's own list, so an Org admin who was not
--      on that list could not take anybody out (and could not move anybody).
--
--   2. move_member_to_project(from, to, person, unassign)
--      Moves one person from one project to another with the same project
--      role, in one step: all of it or nothing.
--
--   3. set_org_member_role(organisation, person, role)
--      Changes a person's organisation role. The owner: admin, member or
--      viewer. An Org admin: member or viewer only, and never for somebody
--      who is an Org admin.
--
--   4. The same rule in the table itself: a change to organizations.members
--      by anybody but the owner may not make an Org admin, nor change or take
--      out an Org admin. (Accepting an invitation the owner sent as Org admin
--      still works.) And only the owner may invite somebody to the whole
--      organisation as an Org admin.
--
--   5. remove_project_member (015) also took a person off the organisation
--      when they were on no project any more. It no longer does that to an
--      Org admin: an Org admin sees every project anyway, and taking them off
--      the organisation is the owner's. It may only be run by the server now
--      (it never checked who called it).
--
-- Safe to run more than once.

set search_path = public;

-- ── 5. remove_project_member: keep Org admins, server only ─────────────────
create or replace function public.remove_project_member(
  p_project_id uuid,
  p_member_user_id text,
  p_member_email text default null,
  p_unassign_tasks boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member_email text := lower(trim(coalesce(p_member_email, '')));
  v_cancelled_invitations integer := 0;
  v_affected_tasks integer := 0;
  v_org_id uuid;
  v_still_in_org_projects boolean;
  v_is_org_owner boolean;
  v_is_org_admin boolean;
begin
  update projects p
  set
    members = f.filtered_members,
    stats = jsonb_set(
      coalesce(p.stats, '{}'::jsonb),
      '{membersCount}',
      to_jsonb((select count(*) from jsonb_array_elements(f.filtered_members) as elem)),
      true
    ),
    updated_at = now()
  from (
    select
      p_src.project_id,
      coalesce(
        (
          select coalesce(jsonb_agg(m), '[]'::jsonb)
          from jsonb_array_elements(coalesce(p_src.members, '[]'::jsonb)) as m
          where coalesce(m->>'userId', m->>'user_id', '') <> p_member_user_id
            and (v_member_email = '' or lower(trim(coalesce(m->>'email', ''))) <> v_member_email)
        ),
        '[]'::jsonb
      ) as filtered_members
    from projects p_src
    where p_src.project_id = p_project_id
  ) f
  where p.project_id = f.project_id;

  if v_member_email <> '' then
    with updated as (
      update invitations
      set status = 'cancelled'
      where project_id = p_project_id
        and lower(trim(email)) = v_member_email
        and status in ('pending', 'accepted')
      returning 1
    )
    select count(*) into v_cancelled_invitations from updated;
  end if;

  if p_unassign_tasks then
    update tasks t
    set
      assignees = (
        select coalesce(jsonb_agg(a), '[]'::jsonb)
        from jsonb_array_elements(coalesce(t.assignees, '[]'::jsonb)) as a
        where coalesce(a->>'userId', a->>'user_id', '') <> p_member_user_id
          and (v_member_email = '' or lower(trim(coalesce(a->>'email', ''))) <> v_member_email)
      ),
      updated_at = now()
    where t.project_id = p_project_id
      and exists (
        select 1
        from jsonb_array_elements(coalesce(t.assignees, '[]'::jsonb)) as a
        where coalesce(a->>'userId', a->>'user_id', '') = p_member_user_id
          or (v_member_email <> '' and lower(trim(coalesce(a->>'email', ''))) = v_member_email)
      );
    get diagnostics v_affected_tasks = row_count;
  end if;

  -- Drop from the organisation roster when they are on no project of it any more
  -- (not the owner, and not an Org admin: they see every project anyway).
  select organization_id into v_org_id from projects where project_id = p_project_id;

  if v_org_id is not null then
    select exists (
      select 1 from organizations o
      where o.organization_id = v_org_id and o.owner_id::text = p_member_user_id
    ) into v_is_org_owner;

    select exists (
      select 1 from organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
      where o.organization_id = v_org_id
        and coalesce(m->>'userId', m->>'user_id', '') = p_member_user_id
        and m->>'role' in ('admin', 'owner')
    ) into v_is_org_admin;

    if not v_is_org_owner and not v_is_org_admin then
      select exists (
        select 1
        from projects pr
        where pr.organization_id = v_org_id
          and (
            pr.owner_id::text = p_member_user_id
            or exists (
              select 1 from jsonb_array_elements(coalesce(pr.members, '[]'::jsonb)) elem
              where coalesce(elem->>'userId', elem->>'user_id', '') = p_member_user_id
            )
          )
      ) into v_still_in_org_projects;

      if not coalesce(v_still_in_org_projects, false) then
        update organizations o
        set
          members = (
            select coalesce(jsonb_agg(m), '[]'::jsonb)
            from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) as m
            where coalesce(m->>'userId', m->>'user_id', '') <> p_member_user_id
              and (v_member_email = '' or lower(trim(coalesce(m->>'email', ''))) <> v_member_email)
          ),
          updated_at = now()
        where o.organization_id = v_org_id;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'cancelledInvitations', v_cancelled_invitations,
    'affectedTaskCount', v_affected_tasks
  );
end;
$$;

-- It never checked who called it: only the server (and the functions below) run it.
revoke all on function public.remove_project_member(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.remove_project_member(uuid, text, text, boolean) to service_role;

-- ── 1. Take one person out of one project ──────────────────────────────────
create or replace function public.remove_member_from_project(
  p_project uuid,
  p_user uuid,
  p_unassign_tasks boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_members jsonb;
  v_email text;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  select owner_id, coalesce(members, '[]'::jsonb) into v_owner, v_members
  from public.projects where project_id = p_project
  for update;
  if not found then
    raise exception 'That project no longer exists.' using errcode = 'P0002';
  end if;
  if not public.can_manage_project_members(p_project) then
    raise exception 'Only the project owner, a project admin or an Org admin can take people out of this project.'
      using errcode = '42501';
  end if;
  if p_user = v_uid then
    raise exception 'You can''t take yourself out of the project.' using errcode = '42501';
  end if;
  if p_user = v_owner then
    raise exception 'The project owner can''t be taken out of the project.' using errcode = '42501';
  end if;

  select lower(trim(coalesce(m->>'email', ''))) into v_email
  from jsonb_array_elements(v_members) m
  where coalesce(m->>'userId', m->>'user_id', '') = p_user::text
  limit 1;

  return public.remove_project_member(p_project, p_user::text, coalesce(v_email, ''), coalesce(p_unassign_tasks, false));
end;
$$;

revoke all on function public.remove_member_from_project(uuid, uuid, boolean) from public, anon;
grant execute on function public.remove_member_from_project(uuid, uuid, boolean) to authenticated, service_role;

-- ── 2. Move one person to another project, same role ───────────────────────
create or replace function public.move_member_to_project(
  p_from uuid,
  p_to uuid,
  p_user uuid,
  p_unassign_tasks boolean default true
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_from_org uuid;
  v_to_org uuid;
  v_role text;
  v_added jsonb;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  if p_from is null or p_to is null or p_from = p_to then
    raise exception 'Choose another project.' using errcode = 'P0001';
  end if;
  select organization_id into v_from_org from public.projects where project_id = p_from;
  if not found then
    raise exception 'That project no longer exists.' using errcode = 'P0002';
  end if;
  select organization_id into v_to_org from public.projects where project_id = p_to;
  if not found then
    raise exception 'The project to move to no longer exists.' using errcode = 'P0002';
  end if;
  if v_from_org is distinct from v_to_org then
    raise exception 'Both projects must belong to the same organisation.' using errcode = 'P0001';
  end if;
  if not public.can_manage_project_members(p_from) or not public.can_manage_project_members(p_to) then
    raise exception 'You can only move people between projects you manage.' using errcode = '42501';
  end if;

  select coalesce(nullif(m->>'role', ''), 'member') into v_role
  from public.projects p, jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
  where p.project_id = p_from and coalesce(m->>'userId', m->>'user_id', '') = p_user::text
  limit 1;
  if v_role is null then
    raise exception 'They are not on that project any more.' using errcode = 'P0002';
  end if;
  if v_role not in ('admin', 'member', 'viewer') then
    v_role := 'member';
  end if;

  v_added := public.upsert_project_member(p_to, v_to_org, p_user, v_role);
  if coalesce((v_added->>'ok')::boolean, false) is not true then
    raise exception 'They could not be added to the new project. Nothing was changed.' using errcode = 'P0001';
  end if;

  return public.remove_member_from_project(p_from, p_user, coalesce(p_unassign_tasks, true));
end;
$$;

revoke all on function public.move_member_to_project(uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.move_member_to_project(uuid, uuid, uuid, boolean) to authenticated, service_role;

-- ── 3. A person's organisation role ────────────────────────────────────────
create or replace function public.set_org_member_role(p_org uuid, p_user uuid, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_current text;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  if p_role is null or p_role not in ('admin', 'member', 'viewer') then
    raise exception 'Choose Org admin, Org member or Org viewer.' using errcode = 'P0001';
  end if;
  select owner_id into v_owner from public.organizations where organization_id = p_org for update;
  if not found then
    raise exception 'That organisation no longer exists.' using errcode = 'P0002';
  end if;
  if not public.is_org_admin_or_owner(p_org) then
    raise exception 'Only the owner and Org admins can change roles.' using errcode = '42501';
  end if;
  if p_user = v_owner then
    raise exception 'The owner''s role can''t be changed.' using errcode = '42501';
  end if;
  if p_user = v_uid then
    raise exception 'You can''t change your own role.' using errcode = '42501';
  end if;

  select m->>'role' into v_current
  from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
  where o.organization_id = p_org and coalesce(m->>'userId', m->>'user_id', '') = p_user::text
  limit 1;
  if not found then
    raise exception 'This person is not in the team any more.' using errcode = 'P0002';
  end if;

  if v_uid <> v_owner then
    if v_current in ('admin', 'owner') then
      raise exception 'Only the owner can change the role of an Org admin.' using errcode = '42501';
    end if;
    if p_role = 'admin' then
      raise exception 'Only the owner can make someone an Org admin.' using errcode = '42501';
    end if;
  end if;

  if v_current is not distinct from p_role then
    return jsonb_build_object('ok', true, 'role', p_role);
  end if;

  update public.organizations o
  set members = (
        select coalesce(jsonb_agg(
          case when coalesce(m->>'userId', m->>'user_id', '') = p_user::text
            then m || jsonb_build_object('role', p_role)
            else m end
          order by ord), '[]'::jsonb)
        from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) with ordinality as e(m, ord)
      ),
      updated_at = now()
  where o.organization_id = p_org;

  return jsonb_build_object('ok', true, 'role', p_role);
end;
$$;

revoke all on function public.set_org_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.set_org_member_role(uuid, uuid, text) to authenticated, service_role;

-- ── 4. The same rule in the organisations table ────────────────────────────
create or replace function public.organizations_guard_admin_roles()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  r record;
begin
  -- The server and the owner are not limited here.
  if v_uid is null or v_uid = old.owner_id then
    return new;
  end if;
  if new.members is not distinct from old.members then
    return new;
  end if;

  for r in
    with before as (
      select coalesce(m->>'userId', m->>'user_id', '') as who, bool_or(coalesce(m->>'role', '') in ('admin', 'owner')) as admin
      from jsonb_array_elements(coalesce(old.members, '[]'::jsonb)) m group by 1
    ), after as (
      select coalesce(m->>'userId', m->>'user_id', '') as who, bool_or(coalesce(m->>'role', '') in ('admin', 'owner')) as admin
      from jsonb_array_elements(coalesce(new.members, '[]'::jsonb)) m group by 1
    )
    select coalesce(b.who, a.who) as who, b.who is not null as was_there,
           coalesce(b.admin, false) as was_admin, coalesce(a.admin, false) as is_admin
    from before b full join after a on a.who = b.who
  loop
    if r.was_admin and not r.is_admin then
      raise exception 'Only the owner can change or remove an Org admin.' using errcode = '42501';
    end if;
    if r.is_admin and not r.was_admin then
      -- Accepting an invitation the owner sent to the whole organisation as Org admin.
      if r.was_there or r.who <> v_uid::text then
        raise exception 'Only the owner can make someone an Org admin.' using errcode = '42501';
      end if;
      select lower(email) into v_email from auth.users where id = v_uid;
      if v_email is null or not exists (
        select 1 from public.invitations i
        where i.organization_id = new.organization_id and i.project_id is null
          and i.status = 'pending' and i.role in ('admin', 'owner')
          and lower(trim(coalesce(i.email, ''))) = v_email
      ) then
        raise exception 'Only the owner can make someone an Org admin.' using errcode = '42501';
      end if;
    end if;
  end loop;
  return new;
end;
$$;

revoke all on function public.organizations_guard_admin_roles() from public, anon, authenticated;

drop trigger if exists organizations_guard_admin_roles_trg on public.organizations;
create trigger organizations_guard_admin_roles_trg
  before update of members on public.organizations
  for each row execute function public.organizations_guard_admin_roles();

-- Invitations: as in 173, and an invitation to the whole organisation as Org admin is the owner's.
create or replace function public.invitations_require_project_manager()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;  -- service role / server-side jobs
  end if;
  if new.project_id is null then
    -- Organization-wide invite: organization owners/admins only.
    if not public.is_org_admin_or_owner(new.organization_id) then
      raise exception 'Only an organization owner or admin can invite people to the organization'
        using errcode = '42501';
    end if;
    if coalesce(new.role, '') in ('admin', 'owner') and not public.is_org_owner(new.organization_id) then
      raise exception 'Only the owner can invite someone as an Org admin.' using errcode = '42501';
    end if;
  elsif not public.can_manage_project_members(new.project_id) then
    raise exception 'Only the project owner or a project admin can invite people to this project'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists invitations_require_project_manager_trg on public.invitations;
create trigger invitations_require_project_manager_trg
  before insert on public.invitations
  for each row execute function public.invitations_require_project_manager();

-- Tell the API about the new functions straight away.
notify pgrst, 'reload schema';
