-- 260_invite_team_role.sql
--
-- An invitation now says TWO roles:
--   * org_role  — the role in the whole team: admin (every project), member
--                 (only the projects they are invited to) or viewer (looks only).
--   * role      — the role in the one project, as before.
--
-- 1. invitations.org_role (new). Null on invitations made before this file:
--    those keep the old rule of 173 (a project invite never makes an org
--    admin; an organisation-wide invite gives its role).
-- 2. Only the organisation OWNER may invite somebody as an org admin (also by
--    changing an invitation later). The server (no signed-in person) may too.
--    The project role follows the team role: org admin -> project admin,
--    org viewer -> project viewer.
-- 3. accept_invitation gives the team role on accepting. It never takes a role
--    away: an org admin or the owner stays what they are; a member invited as
--    a viewer stays a member. Only an invitation that carries org_role
--    'admin' (which only the owner can make) makes an org admin.
-- 4. get_invitation_by_token also returns orgRole, for the invitation page.
--
-- The seat rule (plan_guard_invitation, 230) is not changed.
-- Safe to run more than once.

set search_path = public;

-- 1. The column ---------------------------------------------------------------
alter table public.invitations add column if not exists org_role text;

alter table public.invitations drop constraint if exists invitations_org_role_check;
alter table public.invitations
  add constraint invitations_org_role_check
  check (org_role is null or org_role in ('admin', 'member', 'viewer')) not valid;

-- 2. Who may ask for an org admin -----------------------------------------------
create or replace function public.invitation_team_role(p_org_role text, p_project_id uuid, p_role text)
returns text
language sql
immutable
set search_path = public
as $$
  -- The role in the whole team an invitation gives.
  select case
    when p_org_role in ('admin', 'member', 'viewer') then p_org_role
    -- Made before 260, organisation-wide: the role as chosen.
    when p_project_id is null then
      case when p_role in ('admin', 'member', 'viewer') then p_role else 'member' end
    -- Made before 260, for a project: never more than member (173).
    when p_role = 'viewer' then 'viewer'
    else 'member'
  end;
$$;

grant execute on function public.invitation_team_role(text, uuid, text) to authenticated, service_role;

create or replace function public.invitations_team_role_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new text;
  v_old text;
begin
  -- The project role follows the team role.
  if new.org_role = 'admin' then
    new.role := 'admin';
  elsif new.org_role = 'viewer' then
    new.role := 'viewer';
  end if;

  if auth.uid() is null then
    return new;  -- service role / server-side jobs
  end if;

  v_new := public.invitation_team_role(new.org_role, new.project_id, new.role);
  if tg_op = 'UPDATE' then
    v_old := public.invitation_team_role(old.org_role, old.project_id, old.role);
    if v_old = 'admin'
       and new.email is not distinct from old.email
       and new.organization_id is not distinct from old.organization_id then
      return new;  -- the same org admin invitation: nothing new is asked for
    end if;
  end if;

  if v_new = 'admin' and not exists (
    select 1 from public.organizations o
    where o.organization_id = new.organization_id
      and o.owner_id = auth.uid()
  ) then
    raise exception 'Only the team owner can invite somebody as an org admin'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.invitations_team_role_guard() from public, anon, authenticated;

drop trigger if exists invitations_team_role_guard_trg on public.invitations;
create trigger invitations_team_role_guard_trg
  before insert or update of org_role, role, project_id, email, organization_id on public.invitations
  for each row execute function public.invitations_team_role_guard();

-- 3. Accepting ------------------------------------------------------------------
create or replace function public.accept_invitation(p_invitation_id uuid, p_organization_id uuid, p_display_name text, p_photo_url text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_user_id      uuid := auth.uid();
  v_user_email   text;
  v_invitation   public.invitations%rowtype;
  v_project_id   uuid;
  v_role         text;
  v_team_role    text;
  v_owner_id     uuid;
  v_now          timestamptz := now();
  v_member_obj   jsonb;
begin
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'Not authenticated');
  end if;

  select *
    into v_invitation
    from public.invitations
    where invitation_id = p_invitation_id
    limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Invitation not found');
  end if;

  if v_invitation.status <> 'pending' then
    return jsonb_build_object(
      'ok', false,
      'error', format('Invitation is %s, not pending', v_invitation.status)
    );
  end if;

  if v_invitation.expires_at is not null and v_invitation.expires_at < v_now then
    return jsonb_build_object('ok', false, 'error', 'Invitation has expired');
  end if;

  if v_invitation.organization_id is distinct from p_organization_id then
    return jsonb_build_object(
      'ok', false,
      'error', 'Organization mismatch for this invitation'
    );
  end if;

  select lower(email) into v_user_email from auth.users where id = v_user_id;

  if v_user_email is null then
    return jsonb_build_object('ok', false, 'error', 'Could not resolve account email');
  end if;

  if lower(coalesce(v_invitation.email, '')) <> v_user_email then
    return jsonb_build_object(
      'ok', false,
      'error', 'This invitation was sent to a different email address'
    );
  end if;

  v_project_id := v_invitation.project_id;
  v_role := coalesce(v_invitation.role, 'member');
  -- The role in the whole team. Only org_role 'admin' (which only the owner
  -- can put on an invitation) makes an org admin; a project role never does.
  v_team_role := public.invitation_team_role(v_invitation.org_role, v_invitation.project_id, v_role);

  select owner_id into v_owner_id from public.organizations where organization_id = p_organization_id;

  -- customRoleId (camelCase) matches what the Team page stores on members
  -- and what OrganizationContext reads to resolve per-page access. Null when
  -- the invite used a built-in role.
  v_member_obj := jsonb_build_object(
    'userId',        v_user_id,
    'email',         v_user_email,
    'displayName',   coalesce(nullif(p_display_name, ''), v_user_email),
    'photoURL',      coalesce(p_photo_url, ''),
    'role',          v_role,
    'customRoleId',  v_invitation.custom_role_id,
    'addedAt',       v_now,
    'status',        'active'
  );

  -- Add to project.members (idempotent)
  update public.projects
    set members = coalesce(members, '[]'::jsonb) || jsonb_build_array(v_member_obj),
        updated_at = v_now
    where project_id = v_project_id
      and not exists (
        select 1
        from jsonb_array_elements(coalesce(members, '[]'::jsonb)) m
        where coalesce(m->>'userId', m->>'user_id') = v_user_id::text
      );

  -- Add to organization.members with the team role (idempotent).
  update public.organizations
    set members = coalesce(members, '[]'::jsonb) || jsonb_build_array(
          v_member_obj || jsonb_build_object('role', v_team_role)
        ),
        updated_at = v_now
    where organization_id = p_organization_id
      and not exists (
        select 1
        from jsonb_array_elements(coalesce(members, '[]'::jsonb)) m
        where coalesce(m->>'userId', m->>'user_id') = v_user_id::text
      );

  -- Already in the team: only ever move UP (viewer < member < admin). The
  -- owner and an org admin are never changed.
  if v_user_id is distinct from v_owner_id then
    update public.organizations o
      set members = (
            select jsonb_agg(
                     case
                       when coalesce(m->>'userId', m->>'user_id') = v_user_id::text
                         and (case coalesce(m->>'role', 'member') when 'viewer' then 1 when 'member' then 2 else 3 end)
                           < (case v_team_role when 'viewer' then 1 when 'member' then 2 else 3 end)
                       then m || jsonb_build_object('role', v_team_role)
                       else m
                     end
                     order by ord
                   )
            from jsonb_array_elements(o.members) with ordinality as e(m, ord)
          ),
          updated_at = v_now
      where o.organization_id = p_organization_id
        and exists (
          select 1
          from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = v_user_id::text
            and (case coalesce(m->>'role', 'member') when 'viewer' then 1 when 'member' then 2 else 3 end)
              < (case v_team_role when 'viewer' then 1 when 'member' then 2 else 3 end)
        );
  end if;

  -- Link the invitee's profile to the inviting org (UPSERT — see migration 053).
  insert into public.user_profiles (id, email, display_name, photo_url, organization_id)
  values (
    v_user_id,
    v_user_email,
    coalesce(nullif(p_display_name, ''), v_user_email),
    coalesce(p_photo_url, ''),
    p_organization_id
  )
  on conflict (id) do update
    set organization_id = excluded.organization_id;

  update public.invitations
    set status = 'accepted',
        accepted_at = v_now
    where invitation_id = p_invitation_id;

  return jsonb_build_object('ok', true, 'projectId', v_project_id);
exception when others then
  raise log 'accept_invitation failed: sqlstate=% sqlerrm=%', sqlstate, sqlerrm;
  return jsonb_build_object('ok', false, 'error', 'internal_error');
end;
$function$;

-- 4. The invitation page --------------------------------------------------------
create or replace function public.get_invitation_by_token(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_row record;
begin
  if p_token is null or btrim(p_token) = '' then
    return null;
  end if;

  select *
    into v_row
    from public.invitations
    where token = btrim(p_token)
    limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'invitationId',    v_row.invitation_id,
    'projectId',       v_row.project_id,
    'organizationId',  v_row.organization_id,
    'projectName',     v_row.project_name,
    'inviterUserId',   v_row.invited_by,
    'inviterName',     v_row.inviter_name,
    'inviterEmail',    v_row.inviter_email,
    'inviteeEmail',    v_row.email,
    'role',            v_row.role,
    'orgRole',         public.invitation_team_role(v_row.org_role, v_row.project_id, v_row.role),
    'status',          v_row.status,
    'token',           v_row.token,
    'createdAt',       v_row.created_at,
    'expiresAt',       v_row.expires_at,
    'acceptedAt',      v_row.accepted_at
  );
end;
$$;

grant execute on function public.get_invitation_by_token(text) to anon, authenticated;
