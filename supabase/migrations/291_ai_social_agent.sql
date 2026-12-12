-- 291_ai_social_agent.sql
-- The Social agent on the AI page ("AI · Social" on Team -> Pages).
--
-- The owner decided: the AI Assistant has one more agent, for social media.
-- The owner and the Org admin give it to a person on the Team page, the same
-- way as the other agents (262, 275):
--   - the key in org_member_access.area is 'ai_social';
--   - for a member and a viewer it is off until given (a row 'use'); for an
--     admin on until closed ('off'); the owner always has it. The server of
--     the AI page checks this (api/_automation/aiChat.ts), and it also needs
--     the Social page ('social'), as Email & marketing needs the Email page;
--   - an admin may give it to a member or a viewer, or take it away, only
--     with 'use' or 'off', and only when none of the admin's own rows for
--     action_ai, ai_social and social says 'off'.
--
-- This file adds the key to ai_access_keys() and the page it needs to
-- admin_may_set_ai(), and once gives the Social agent to the members who
-- could have reels made before (see the end); everything else of 262 and 275
-- stays as it is. The
-- policies of 262 call admin_may_set_ai by name, so they are not made again.
-- Until this file is run, the owner can already give the switch (the owner
-- may write every row); only an admin's change is refused.
--
-- Safe to run more than once. It changes nothing when 262 and 275 have not
-- been run yet.

set search_path = public;

do $do$
declare
  -- True only the first time this file runs: the Social agent's key is not known yet.
  v_first boolean;
begin
  if to_regclass('public.org_member_access') is null
     or to_regprocedure('public.ai_access_keys()') is null
     or to_regprocedure('public.ai_access_role_of(uuid, uuid)') is null then
    raise notice 'The AI switches of admins are not there yet: run 262_ai_access_by_admins.sql and 275_buyer_groups.sql first, then this file again.';
    return;
  end if;
  v_first := not ('ai_social' = any(public.ai_access_keys()));

  -- ── The AI keys: the AI page and each agent ───────────────────────────────
  execute $q$
    create or replace function public.ai_access_keys()
    returns text[]
    language sql
    immutable
    set search_path = public
    as $f$
      select array['action_ai', 'ai_projects', 'ai_sales', 'ai_email', 'ai_social', 'ai_hr', 'ai_money', 'ai_reports']::text[];
    $f$
  $q$;
  execute 'revoke all on function public.ai_access_keys() from public, anon';
  execute 'grant execute on function public.ai_access_keys() to authenticated, service_role';

  -- ── Whether an admin may set one row: as in 275, with the Social page for the Social agent ──
  execute $q$
    create or replace function public.admin_may_set_ai(p_org uuid, p_user uuid, p_key text, p_level text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select coalesce(
        p_level in ('use', 'off')
        and p_user is distinct from auth.uid()
        and public.ai_access_role_of(p_org, auth.uid()) = 'admin'
        and public.ai_access_role_of(p_org, p_user) in ('member', 'viewer')
        and case
          -- The AI page and its agents: nothing of the switch is closed for the admin.
          when p_key = any(public.ai_access_keys()) then not exists (
            select 1 from public.org_member_access a
            where a.organization_id = p_org
              and a.user_id = auth.uid()
              and a.level = 'off'
              and a.area in (
                'action_ai',
                p_key,
                case p_key
                  when 'ai_projects' then 'dashboard'
                  when 'ai_sales' then 'crm'
                  when 'ai_email' then 'email'
                  when 'ai_social' then 'social'
                  when 'ai_money' then 'crm'
                  else 'action_ai'
                end,
                case p_key when 'ai_money' then 'crm_invoices' else 'action_ai' end
              )
          )
          -- Buyer groups: on for an admin until closed, with Find leads and the CRM page.
          when p_key = 'crm_buyer_groups' then not exists (
            select 1 from public.org_member_access a
            where a.organization_id = p_org
              and a.user_id = auth.uid()
              and a.level = 'off'
              and a.area in ('crm', 'crm_find_leads', 'crm_buyer_groups')
          )
          -- Payroll tax: an admin has it only when the owner gave it, with HR; Payroll must not be closed.
          when p_key = 'hr_payroll_tax' then
            exists (
              select 1 from public.org_member_access a
              where a.organization_id = p_org and a.user_id = auth.uid()
                and a.area = 'hr_payroll_tax' and a.level in ('use', 'manage')
            )
            and exists (
              select 1 from public.org_member_access a
              where a.organization_id = p_org and a.user_id = auth.uid()
                and a.area = 'hr' and a.level in ('use', 'manage')
            )
            and not exists (
              select 1 from public.org_member_access a
              where a.organization_id = p_org and a.user_id = auth.uid()
                and a.area = 'hr_payroll' and a.level = 'off'
            )
          else false
        end,
        false
      );
    $f$
  $q$;
  execute 'revoke all on function public.admin_may_set_ai(uuid, uuid, text, text) from public, anon';
  execute 'grant execute on function public.admin_may_set_ai(uuid, uuid, text, text) to authenticated, service_role';

  -- ── Nobody loses reels ────────────────────────────────────────────────────
  -- Reels and social posts were the Email agent's; now they are the Social
  -- agent's. A member who had them (the Email agent and the Social page, both
  -- given) is given the Social agent too, once: only the first time this file
  -- runs, so running it again never gives back what the owner took away. An
  -- admin has it until closed anyway; a viewer never.
  if v_first then
    insert into public.org_member_access (organization_id, user_id, area, level)
    select e.organization_id, e.user_id, 'ai_social', 'use'
    from public.org_member_access e
    join public.org_member_access s
      on s.organization_id = e.organization_id and s.user_id = e.user_id and s.area = 'social' and s.level in ('use', 'manage')
    where e.area = 'ai_email' and e.level in ('use', 'manage')
      and public.ai_access_role_of(e.organization_id, e.user_id) = 'member'
    on conflict (organization_id, user_id, area) do nothing;
  end if;
end
$do$;

-- Tell the API about the changed functions straight away.
notify pgrst, 'reload schema';
