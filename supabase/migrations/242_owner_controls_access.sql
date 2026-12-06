-- 242_owner_controls_access.sql
-- Only the owner chooses what a person sees, and it now applies to admins too.
--
-- Until now the owner AND the admins could choose the pages of one member
-- (Team page, "Pages"), and an admin always had everything. The owner decided:
--
--   1. Only the owner gives or takes away access. The rows of
--      org_member_access are written, changed and removed by the owner only.
--      A person still reads their own rows; the owner and admins read all rows
--      of their organisation, as before.
--
--   2. The owner can close pages, parts and actions for an admin too. The owner
--      is never limited. An admin with no rows keeps everything, as today.
--      For an admin only a row that says 'off' means something: an admin has
--      all of every page and part that is not closed.
--
--      has_area_access(organisation, area, level) is now:
--        the owner                        always true
--        an admin                         true, unless their row for that area is 'off'
--        an active member                 as before: a row 'use' or 'manage' (for 'manage': only 'manage')
--
--      has_hr_access(organisation, level) is not changed. It is true only for a
--      member the owner gave HR to; the owner and admins are let in to HR
--      tables by the older policies, which this file does not change.
--
--   3. New: part_open(organisation, key). True when the person may use one part
--      of a page or one action (a key of ACCESS_PARTS in src/lib/memberAccess.ts,
--      such as 'action_delete'): always for the owner; for anybody else unless
--      their row for that key says 'off'.
--
--   4. Deleting leads, companies, deals, projects and tasks is refused by the
--      database for a person the owner closed "Delete" for (key
--      'action_delete'). These are extra RESTRICTIVE policies: they take away,
--      and never give anything that the policies already there did not give.
--
--   5. The autopilot's settings of Social media: the policies of
--      207_social_autopilot.sql let any admin change them. They are replaced by
--      the ones of 213/214 (made again here), which now refuse an admin the
--      owner closed Social media for.
--
-- Safe to run more than once. It changes nothing when the table of people's
-- pages (213_member_access.sql) is not there yet, and skips any table that is
-- not there.

set search_path = public;

do $do$
declare
  t text;
begin
  if to_regclass('public.org_member_access') is null or to_regclass('public.organizations') is null then
    raise notice 'The table of people''s pages is not there yet: run 213_member_access.sql and 214_member_page_access.sql first, then this file again.';
    return;
  end if;

  -- ── 1. Only the owner writes the rows ─────────────────────────────────────
  execute 'drop policy if exists org_member_access_insert on public.org_member_access';
  execute $q$create policy org_member_access_insert on public.org_member_access for insert to authenticated
    with check (public.is_org_owner(organization_id))$q$;
  execute 'drop policy if exists org_member_access_update on public.org_member_access';
  execute $q$create policy org_member_access_update on public.org_member_access for update to authenticated
    using (public.is_org_owner(organization_id))
    with check (public.is_org_owner(organization_id))$q$;
  execute 'drop policy if exists org_member_access_delete on public.org_member_access';
  execute $q$create policy org_member_access_delete on public.org_member_access for delete to authenticated
    using (public.is_org_owner(organization_id))$q$;

  -- ── 2. Pages: the owner always, an admin unless closed, a member when given ─
  execute $q$
    create or replace function public.has_area_access(p_org uuid, p_area text, p_level text default 'use')
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select public.is_org_owner(p_org)
        or (
          public.is_org_admin_or_owner(p_org)
          and not exists (
            select 1 from public.org_member_access a
            where a.organization_id = p_org and a.user_id = auth.uid() and a.area = p_area and a.level = 'off'
          )
        )
        or exists (
          select 1
          from public.org_member_access a
          join public.organizations o on o.organization_id = a.organization_id
          where a.organization_id = p_org
            and a.user_id = auth.uid()
            and a.area = p_area
            -- 'off' gives nothing; 'manage' is asked for by name.
            and ((p_level = 'use' and a.level in ('use', 'manage')) or (p_level = 'manage' and a.level = 'manage'))
            and exists (
              select 1
              from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
              where (m->>'userId') = auth.uid()::text
                and coalesce(m->>'status', 'active') = 'active'
                and (m->>'role') = 'member'
            )
        );
    $f$
  $q$;
  execute 'revoke all on function public.has_area_access(uuid, text, text) from public, anon';
  execute 'grant execute on function public.has_area_access(uuid, text, text) to authenticated, service_role';

  -- ── 3. One part or action ─────────────────────────────────────────────────
  execute $q$
    create or replace function public.part_open(p_org uuid, p_key text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select public.is_org_owner(p_org)
        or not exists (
          select 1 from public.org_member_access a
          where a.organization_id = p_org and a.user_id = auth.uid() and a.area = p_key and a.level = 'off'
        );
    $f$
  $q$;
  execute 'revoke all on function public.part_open(uuid, text) from public, anon';
  execute 'grant execute on function public.part_open(uuid, text) to authenticated, service_role';

  -- ── 4. Delete, refused where the owner closed it ──────────────────────────
  foreach t in array array['crm_contacts', 'crm_companies', 'crm_deals', 'projects', 'tasks'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I on public.%I', t || '_owner_closed_delete', t);
      execute format(
        'create policy %I on public.%I as restrictive for delete to authenticated using (public.part_open(organization_id, %L))',
        t || '_owner_closed_delete', t, 'action_delete'
      );
    end if;
  end loop;

  -- ── 5. The autopilot's settings ───────────────────────────────────────────
  if to_regclass('public.social_autopilot') is not null and to_regclass('public.workspaces') is not null then
    execute 'drop policy if exists social_autopilot_area_insert on public.social_autopilot';
    execute $q$
      create policy social_autopilot_area_insert on public.social_autopilot for insert to authenticated
        with check (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage')
          and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
    $q$;
    execute 'drop policy if exists social_autopilot_area_update on public.social_autopilot';
    execute $q$
      create policy social_autopilot_area_update on public.social_autopilot for update to authenticated
        using (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage'))
        with check (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage')
          and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
    $q$;
    -- The rules of 207 for the owner and every admin: the two above cover the owner and the admins now.
    execute 'drop policy if exists social_autopilot_insert on public.social_autopilot';
    execute 'drop policy if exists social_autopilot_update on public.social_autopilot';
  end if;
end
$do$;

-- Tell the API about the changed functions and policies straight away.
notify pgrst, 'reload schema';
