-- 224_hr_area_access.sql
-- HR for one team member.
--
-- HR was the owner's (and, for payroll, expenses and income, the admins'). An
-- organisation with somebody who does the HR work had to make that person an
-- admin of everything. The owner can now give HR to one member on the Team
-- page ("Pages"), like the other pages, at one of two levels:
--
--   use      HR without pay: everybody's attendance and time, leave (requests,
--            allowances, public holidays), HR documents, and which workspace a
--            person belongs to. Not pay rates, payroll, expenses or income.
--   manage   Everything in HR: also employee details with pay, changing time
--            entries, building a payroll (draft runs and their payslips), all
--            expenses, and income.
--
-- The choice is a row in org_member_access with area 'hr'. This file adds
-- policies that let such a member in. It takes nothing away and changes no
-- policy that is there: the owner and admins keep exactly what they had, and
-- an admin gets nothing new from it.
--
-- What stays the owner's and admins': finalising a pay run and marking it paid
-- (a member with "manage" works on draft runs only).
--
-- Safe to run more than once. It changes nothing when the table of people's
-- pages (213_member_access.sql) has not been made yet, and skips any HR table
-- that is not there.

set search_path = public;

do $do$
declare
  t text;
begin
  if to_regclass('public.org_member_access') is null or to_regclass('public.organizations') is null then
    raise notice 'The table of people''s pages is not there yet: run 213_member_access.sql first, then this file again.';
    return;
  end if;

  -- True only for an active member of the organisation whom the owner gave HR
  -- at this level. Never true for somebody because of their role: the owner
  -- and admins are let in by the policies that were there before.
  execute $q$
    create or replace function public.has_hr_access(p_org uuid, p_level text default 'use')
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select exists (
        select 1
        from public.org_member_access a
        join public.organizations o on o.organization_id = a.organization_id
        where a.organization_id = p_org
          and a.user_id = auth.uid()
          and a.area = 'hr'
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
  execute 'revoke all on function public.has_hr_access(uuid, text) from public, anon';
  execute 'grant execute on function public.has_hr_access(uuid, text) to authenticated, service_role';

  -- ── HR without pay ("use") ────────────────────────────────────────────────

  if to_regclass('public.time_entries') is not null then
    execute 'drop policy if exists hr_area_time_read on public.time_entries';
    execute $q$create policy hr_area_time_read on public.time_entries for select to authenticated
      using (public.has_hr_access(organization_id, 'use'))$q$;
    -- Putting a forgotten clock-out right is for "manage".
    execute 'drop policy if exists hr_area_time_change on public.time_entries';
    execute $q$create policy hr_area_time_change on public.time_entries for update to authenticated
      using (public.has_hr_access(organization_id, 'manage')) with check (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_time_remove on public.time_entries';
    execute $q$create policy hr_area_time_remove on public.time_entries for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
  end if;

  -- Leave, public holidays and HR documents: read and write, like an admin.
  foreach t in array array['leave_requests', 'leave_allowances', 'public_holidays', 'employee_documents'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists hr_area_%1$s_read on public.%1$I', t);
      execute format('create policy hr_area_%1$s_read on public.%1$I for select to authenticated using (public.has_hr_access(organization_id, ''use''))', t);
      execute format('drop policy if exists hr_area_%1$s_add on public.%1$I', t);
      execute format('create policy hr_area_%1$s_add on public.%1$I for insert to authenticated with check (public.has_hr_access(organization_id, ''use''))', t);
      execute format('drop policy if exists hr_area_%1$s_change on public.%1$I', t);
      execute format('create policy hr_area_%1$s_change on public.%1$I for update to authenticated using (public.has_hr_access(organization_id, ''use'')) with check (public.has_hr_access(organization_id, ''use''))', t);
      execute format('drop policy if exists hr_area_%1$s_remove on public.%1$I', t);
      execute format('create policy hr_area_%1$s_remove on public.%1$I for delete to authenticated using (public.has_hr_access(organization_id, ''use''))', t);
    end if;
  end loop;

  -- The files of HR documents. Path: <organisation>/<employee>/<file>.
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists hr_area_documents_read on storage.objects';
    execute $q$create policy hr_area_documents_read on storage.objects for select to authenticated
      using (bucket_id = 'hr-documents' and public.has_hr_access((string_to_array(name, '/'))[1]::uuid, 'use'))$q$;
    execute 'drop policy if exists hr_area_documents_write on storage.objects';
    execute $q$create policy hr_area_documents_write on storage.objects for insert to authenticated
      with check (bucket_id = 'hr-documents' and public.has_hr_access((string_to_array(name, '/'))[1]::uuid, 'use'))$q$;
    execute 'drop policy if exists hr_area_documents_delete on storage.objects';
    execute $q$create policy hr_area_documents_delete on storage.objects for delete to authenticated
      using (bucket_id = 'hr-documents' and public.has_hr_access((string_to_array(name, '/'))[1]::uuid, 'use'))$q$;
  end if;

  -- Which workspace a person belongs to. Only a workspace of the same organisation.
  if to_regclass('public.hr_person_workspaces') is not null and to_regclass('public.workspaces') is not null then
    execute 'drop policy if exists hr_area_person_workspaces_add on public.hr_person_workspaces';
    execute $q$create policy hr_area_person_workspaces_add on public.hr_person_workspaces for insert to authenticated
      with check (
        public.has_hr_access(organization_id, 'use')
        and exists (select 1 from public.workspaces w where w.workspace_id = hr_person_workspaces.workspace_id and w.organization_id = hr_person_workspaces.organization_id)
      )$q$;
    execute 'drop policy if exists hr_area_person_workspaces_change on public.hr_person_workspaces';
    execute $q$create policy hr_area_person_workspaces_change on public.hr_person_workspaces for update to authenticated
      using (public.has_hr_access(organization_id, 'use'))
      with check (
        public.has_hr_access(organization_id, 'use')
        and exists (select 1 from public.workspaces w where w.workspace_id = hr_person_workspaces.workspace_id and w.organization_id = hr_person_workspaces.organization_id)
      )$q$;
    execute 'drop policy if exists hr_area_person_workspaces_remove on public.hr_person_workspaces';
    execute $q$create policy hr_area_person_workspaces_remove on public.hr_person_workspaces for delete to authenticated
      using (public.has_hr_access(organization_id, 'use'))$q$;
  end if;

  -- ── Everything in HR ("manage") ───────────────────────────────────────────

  -- Employee details. They hold pay rates and the last digits of bank and tax numbers: "manage" only.
  if to_regclass('public.employee_profiles') is not null then
    execute 'drop policy if exists hr_area_profiles_read on public.employee_profiles';
    execute $q$create policy hr_area_profiles_read on public.employee_profiles for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_profiles_add on public.employee_profiles';
    execute $q$create policy hr_area_profiles_add on public.employee_profiles for insert to authenticated
      with check (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_profiles_change on public.employee_profiles';
    execute $q$create policy hr_area_profiles_change on public.employee_profiles for update to authenticated
      using (public.has_hr_access(organization_id, 'manage')) with check (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_profiles_remove on public.employee_profiles';
    execute $q$create policy hr_area_profiles_remove on public.employee_profiles for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
  end if;

  -- Expenses of everybody: see them, approve or refuse them.
  if to_regclass('public.expenses') is not null then
    execute 'drop policy if exists hr_area_expenses_read on public.expenses';
    execute $q$create policy hr_area_expenses_read on public.expenses for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_expenses_change on public.expenses';
    execute $q$create policy hr_area_expenses_change on public.expenses for update to authenticated
      using (public.has_hr_access(organization_id, 'manage')) with check (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_expenses_remove on public.expenses';
    execute $q$create policy hr_area_expenses_remove on public.expenses for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
  end if;

  -- Income. A row must name a workspace of the same organisation.
  if to_regclass('public.income_entries') is not null and to_regclass('public.workspaces') is not null then
    execute 'drop policy if exists hr_area_income_read on public.income_entries';
    execute $q$create policy hr_area_income_read on public.income_entries for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_income_add on public.income_entries';
    execute $q$create policy hr_area_income_add on public.income_entries for insert to authenticated
      with check (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.workspaces w where w.workspace_id = income_entries.workspace_id and w.organization_id = income_entries.organization_id)
      )$q$;
    execute 'drop policy if exists hr_area_income_change on public.income_entries';
    execute $q$create policy hr_area_income_change on public.income_entries for update to authenticated
      using (public.has_hr_access(organization_id, 'manage'))
      with check (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.workspaces w where w.workspace_id = income_entries.workspace_id and w.organization_id = income_entries.organization_id)
      )$q$;
    execute 'drop policy if exists hr_area_income_remove on public.income_entries';
    execute $q$create policy hr_area_income_remove on public.income_entries for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
  end if;

  -- Payroll: read every run, and work on draft runs. A run that is finalised or paid is not changed here.
  if to_regclass('public.payroll_runs') is not null and to_regclass('public.payroll_items') is not null then
    execute 'drop policy if exists hr_area_runs_read on public.payroll_runs';
    execute $q$create policy hr_area_runs_read on public.payroll_runs for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_runs_add on public.payroll_runs';
    execute $q$create policy hr_area_runs_add on public.payroll_runs for insert to authenticated
      with check (public.has_hr_access(organization_id, 'manage') and status = 'draft')$q$;
    -- Draft before and draft after: the run cannot be finalised or marked paid through this policy.
    execute 'drop policy if exists hr_area_runs_change on public.payroll_runs';
    execute $q$create policy hr_area_runs_change on public.payroll_runs for update to authenticated
      using (public.has_hr_access(organization_id, 'manage') and status = 'draft')
      with check (public.has_hr_access(organization_id, 'manage') and status = 'draft')$q$;
    execute 'drop policy if exists hr_area_runs_remove on public.payroll_runs';
    execute $q$create policy hr_area_runs_remove on public.payroll_runs for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage') and status = 'draft')$q$;

    execute 'drop policy if exists hr_area_items_read on public.payroll_items';
    execute $q$create policy hr_area_items_read on public.payroll_items for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_items_add on public.payroll_items';
    execute $q$create policy hr_area_items_add on public.payroll_items for insert to authenticated
      with check (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_items.run_id and r.organization_id = payroll_items.organization_id and r.status = 'draft')
      )$q$;
    execute 'drop policy if exists hr_area_items_change on public.payroll_items';
    execute $q$create policy hr_area_items_change on public.payroll_items for update to authenticated
      using (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_items.run_id and r.organization_id = payroll_items.organization_id and r.status = 'draft')
      )
      with check (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_items.run_id and r.organization_id = payroll_items.organization_id and r.status = 'draft')
      )$q$;
    execute 'drop policy if exists hr_area_items_remove on public.payroll_items';
    execute $q$create policy hr_area_items_remove on public.payroll_items for delete to authenticated
      using (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_items.run_id and r.organization_id = payroll_items.organization_id and r.status = 'draft')
      )$q$;

    -- The figures of a payslip (UK figures, and the pay lines of any country): read
    -- them, and write them for a payslip of the same organisation, run and person
    -- while its run is a draft.
    foreach t in array array['payroll_uk_figures', 'payroll_lines'] loop
      if to_regclass('public.' || t) is not null then
        execute format('drop policy if exists hr_area_%1$s_read on public.%1$I', t);
        execute format('create policy hr_area_%1$s_read on public.%1$I for select to authenticated using (public.has_hr_access(organization_id, ''manage''))', t);
        execute format('drop policy if exists hr_area_%1$s_add on public.%1$I', t);
        execute format($f$create policy hr_area_%1$s_add on public.%1$I for insert to authenticated
          with check (
            public.has_hr_access(organization_id, 'manage')
            and exists (
              select 1 from public.payroll_items i join public.payroll_runs r on r.run_id = i.run_id
              where i.item_id = %1$I.item_id and i.organization_id = %1$I.organization_id and i.run_id = %1$I.run_id and i.user_id = %1$I.user_id and r.status = 'draft'
            )
          )$f$, t);
        execute format('drop policy if exists hr_area_%1$s_change on public.%1$I', t);
        execute format($f$create policy hr_area_%1$s_change on public.%1$I for update to authenticated
          using (public.has_hr_access(organization_id, 'manage'))
          with check (
            public.has_hr_access(organization_id, 'manage')
            and exists (
              select 1 from public.payroll_items i join public.payroll_runs r on r.run_id = i.run_id
              where i.item_id = %1$I.item_id and i.organization_id = %1$I.organization_id and i.run_id = %1$I.run_id and i.user_id = %1$I.user_id and r.status = 'draft'
            )
          )$f$, t);
        execute format('drop policy if exists hr_area_%1$s_remove on public.%1$I', t);
        execute format($f$create policy hr_area_%1$s_remove on public.%1$I for delete to authenticated
          using (
            public.has_hr_access(organization_id, 'manage')
            and exists (select 1 from public.payroll_runs r where r.run_id = %1$I.run_id and r.status = 'draft')
          )$f$, t);
      end if;
    end loop;
  end if;
end
$do$;

-- Tell the API about the new function and policies straight away.
notify pgrst, 'reload schema';
