-- 275_buyer_groups.sql
-- Buyer groups and lookalikes in Find leads, and who may give them.
--
-- Part 1: which saved search found a lead.
--
-- Part 2: admins give the opt-in parts they have themselves.
--
-- Safe to run more than once.

set search_path = public;

-- ── Part 1: which saved search found a lead ─────────────────────────────────
--
-- Find leads has a Results view: for each saved search (a buyer group is a
-- saved search too) it shows how many people it found, how many were emailed,
-- answered, met and Won, and what that cost in credits. For that a person
-- must say which search found them:
--
--   crm_contacts.lead_search_id   the saved search (crm_lead_searches, 226)
--                                 that found the person, or null. Written by
--                                 the daily run of the search, and by the page
--                                 when people are added from a saved search.
--                                 Set to null when the search is deleted: the
--                                 person stays.
--
-- No new table and no new policy: the column is read and written under the
-- rules crm_contacts has already. The server reads it only together with the
-- workspace's own searches, so a row that names another team's search counts
-- for nobody.
--
-- It changes nothing when the leads or the saved searches are not there yet.

do $do$
begin
  if to_regclass('public.crm_contacts') is null or to_regclass('public.crm_lead_searches') is null then
    raise notice 'The leads or the saved searches are not there yet: run the earlier files first, then this file again.';
    return;
  end if;

  execute 'alter table public.crm_contacts add column if not exists lead_search_id uuid references public.crm_lead_searches(id) on delete set null';
  execute 'create index if not exists idx_crm_contacts_lead_search on public.crm_contacts(lead_search_id) where lead_search_id is not null';
end
$do$;

-- ── Part 2: admins give the opt-in parts they have themselves ───────────────
--
-- Three parts were added to Team -> Pages:
--   crm_buyer_groups   Buyer groups and lookalikes (AI), in Find leads. It uses
--                      credits. Off for a member and a viewer until it is given
--                      (a row 'use'); on for an admin until closed ('off').
--   crm_booking        The booking page. Open like the rest of the CRM until
--                      closed. Only the owner changes it (242), as before.
--   hr_payroll_tax     Payroll tax and filing. Off for everybody but the owner
--                      until it is given, an admin too (a row 'use').
--
-- The owner sets every row, as before (242). An admin could set only the AI
-- switches of a member or a viewer, and only those the admin has (262). The
-- owner decided the same rule holds for the two parts that are given:
--
--   crm_buyer_groups   an admin may give it ('use') or take it away ('off', or
--                      the row deleted) for a member or a viewer, when none of
--                      the admin's own rows for crm, crm_find_leads and
--                      crm_buyer_groups says 'off';
--   hr_payroll_tax     the same, but only when the admin was given it: their
--                      own row for hr_payroll_tax is 'use' or 'manage', their
--                      own row for hr is 'use' or 'manage', and their row for
--                      hr_payroll does not say 'off'. An admin who was not
--                      given it cannot give it.
--
-- Never for another admin, the owner or themselves, and never 'manage'. The AI
-- keys are exactly as in 262. The policies of 262 call this function by name,
-- so they are not made again here.
--
-- It changes nothing when 262_ai_access_by_admins.sql has not been run yet.

do $do$
begin
  if to_regclass('public.org_member_access') is null
     or to_regprocedure('public.ai_access_keys()') is null
     or to_regprocedure('public.ai_access_role_of(uuid, uuid)') is null then
    raise notice 'The AI switches of admins are not there yet: run 262_ai_access_by_admins.sql first, then this file again.';
    return;
  end if;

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
          -- The AI page and its agents, as in 262: nothing of the switch is closed for the admin.
          when p_key = any(public.ai_access_keys()) then not exists (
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
end
$do$;

-- Tell the API about the new functions and policies straight away.
notify pgrst, 'reload schema';
