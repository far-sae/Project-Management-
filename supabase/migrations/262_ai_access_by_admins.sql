-- 262_ai_access_by_admins.sql
-- Admins may set the AI switches of members and viewers.
--
-- The owner decided:
--
--   1. The AI page and each of its agents are switches of their own on the
--      Team page ("Pages", the AI group). The keys, in org_member_access.area:
--        action_ai      the AI page (chat with agents)
--        ai_projects    AI · Projects
--        ai_sales       AI · Sales (CRM)
--        ai_email       AI · Email & marketing
--        ai_hr          AI · HR
--        ai_money       AI · Money
--        ai_reports     AI · Reports
--      For a member and a viewer every one is off until it is given (a row
--      'use'); for an admin on until closed ('off'); the owner always has
--      them. The server of the AI page checks this (api/_automation/aiChat.ts);
--      the database only keeps the rows.
--
--   2. Who may write these rows: the owner, as before (242), and now also an
--      admin of the organisation, but only:
--        - rows for the keys above, and no other key;
--        - with the level 'use' or 'off' (never 'manage');
--        - for a person who is a member or a viewer of that organisation
--          (not for another admin, not for the owner, not for themselves);
--        - for a switch the admin has themselves: their own row for the AI
--          page, for that agent, and for the page the agent works in
--          (Projects: dashboard; Sales: crm; Email: email; Money: crm and
--          crm_invoices) does not say 'off'.
--      These are extra policies next to the owner's (242): either one lets a
--      change through. Every other row stays the owner's alone.
--
-- Safe to run more than once. It changes nothing when the table of people's
-- pages (213_member_access.sql) is not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.org_member_access') is null or to_regclass('public.organizations') is null then
    raise notice 'The table of people''s pages is not there yet: run 213_member_access.sql, 214_member_page_access.sql and 242_owner_controls_access.sql first, then this file again.';
    return;
  end if;

  -- ── The AI keys ───────────────────────────────────────────────────────────
  execute $q$
    create or replace function public.ai_access_keys()
    returns text[]
    language sql
    immutable
    set search_path = public
    as $f$
      select array['action_ai', 'ai_projects', 'ai_sales', 'ai_email', 'ai_hr', 'ai_money', 'ai_reports']::text[];
    $f$
  $q$;
  execute 'revoke all on function public.ai_access_keys() from public, anon';
  execute 'grant execute on function public.ai_access_keys() to authenticated, service_role';

  -- ── The role of one person in one organisation ────────────────────────────
  execute $q$
    create or replace function public.ai_access_role_of(p_org uuid, p_user uuid)
    returns text
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select case
        when o.owner_id = p_user then 'owner'
        else (
          select m->>'role'
          from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = p_user::text
            and coalesce(m->>'status', 'active') = 'active'
          limit 1
        )
      end
      from public.organizations o
      where o.organization_id = p_org;
    $f$
  $q$;
  execute 'revoke all on function public.ai_access_role_of(uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function public.ai_access_role_of(uuid, uuid) to service_role';

  -- ── Whether an admin may set one AI row for one person ────────────────────
  execute $q$
    create or replace function public.admin_may_set_ai(p_org uuid, p_user uuid, p_key text, p_level text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select coalesce(
        p_key = any(public.ai_access_keys())
        and p_level in ('use', 'off')
        and p_user is distinct from auth.uid()
        and public.ai_access_role_of(p_org, auth.uid()) = 'admin'
        and public.ai_access_role_of(p_org, p_user) in ('member', 'viewer')
        -- The admin has this switch themselves: nothing of it is closed for them.
        and not exists (
          select 1 from public.org_member_access a
          where a.organization_id = p_org
            and a.user_id = auth.uid()
            and a.level = 'off'
            and a.area in (
              'action_ai',
              p_key,
              case p_key when 'ai_projects' then 'dashboard' when 'ai_sales' then 'crm' when 'ai_email' then 'email' when 'ai_money' then 'crm' else 'action_ai' end,
              case p_key when 'ai_money' then 'crm_invoices' else 'action_ai' end
            )
        ),
        false
      );
    $f$
  $q$;
  execute 'revoke all on function public.admin_may_set_ai(uuid, uuid, text, text) from public, anon';
  execute 'grant execute on function public.admin_may_set_ai(uuid, uuid, text, text) to authenticated, service_role';

  -- ── The policies: next to the owner's of 242 ──────────────────────────────
  execute 'drop policy if exists org_member_access_ai_admin_insert on public.org_member_access';
  execute $q$create policy org_member_access_ai_admin_insert on public.org_member_access for insert to authenticated
    with check (public.admin_may_set_ai(organization_id, user_id, area, level))$q$;
  execute 'drop policy if exists org_member_access_ai_admin_update on public.org_member_access';
  execute $q$create policy org_member_access_ai_admin_update on public.org_member_access for update to authenticated
    using (public.admin_may_set_ai(organization_id, user_id, area, 'use'))
    with check (public.admin_may_set_ai(organization_id, user_id, area, level))$q$;
  execute 'drop policy if exists org_member_access_ai_admin_delete on public.org_member_access';
  execute $q$create policy org_member_access_ai_admin_delete on public.org_member_access for delete to authenticated
    using (public.admin_may_set_ai(organization_id, user_id, area, 'use'))$q$;
end
$do$;

-- Tell the API about the new functions and policies straight away.
notify pgrst, 'reload schema';
