-- 278_payroll_tax.sql
-- Payroll tax and filing: the employer's legal numbers, the steps the law
-- leaves to the employer, and the India figures of a payslip.
--
-- The app does not work out or file tax. Until a licensed payroll partner is
-- connected for a country, pay runs are estimates. This file keeps what the
-- employer gives once, per workspace:
--
--   payroll_tax_employers   one row for a workspace and a country: the legal
--                           numbers of the employer there (PAYE reference,
--                           EIN, TAN ...), for the USA one entry for each
--                           state, and the ticks of "What the law needs from
--                           you" with their dates
--   payroll_india_staff     one row for a person: UAN, PF member ID, ESIC IP
--                           number, and whether PF, pension (EPS) and ESI
--                           apply to them
--   payroll_india_figures   one row for a payslip (payroll_items): the PF and
--                           ESI figures the two government files are made
--                           from (PF ECR text file, ESI contribution sheet)
--
-- Who can read and write all three: the organisation's owner, and a person
-- the owner gave the part "Payroll tax and filing" (a row 'hr_payroll_tax'
-- with 'use' or 'manage' in org_member_access, Team page, "Pages"). That
-- person must also have all of HR (the row 'hr' at 'manage': payroll is part
-- of it) and must not have the Payroll tab closed (no row 'hr_payroll' =
-- 'off'). An admin has it only when it is given, like a member: nothing here
-- lets anybody in by their role. A client (viewer) never has it. The same
-- rule is in the screens: src/hooks/usePayrollTaxAccess.ts.
--
-- An Org admin who opens only some workspaces (272) reaches only the
-- employers of those workspaces and the people in them.
--
-- Every change of an employer's numbers or ticks writes a line in the audit
-- log (security_audit_log, 095): who, when, and which fields changed. Never
-- the numbers themselves.
--
-- Safe to run more than once. It changes nothing when the tables it needs
-- (organisations, workspaces, people's pages 213, payroll 037) are not there.

set search_path = public;

do $do$
declare
  t text;
  v_fence text := '';
  v_person text := '';
begin
  if to_regclass('public.organizations') is null
     or to_regclass('public.workspaces') is null
     or to_regclass('public.org_member_access') is null
     or to_regclass('public.payroll_items') is null
     or to_regclass('public.payroll_runs') is null then
    raise notice 'Organisations, workspaces, people''s pages (213) or payroll (037) are not there yet: run them first, then this file again.';
    return;
  end if;

  -- ── 1. Who has "Payroll tax and filing" ───────────────────────────────────
  execute $q$
    create or replace function public.has_payroll_tax_access(p_org uuid)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select exists (
        select 1
        from public.organizations o
        where o.organization_id = p_org
          and (
            o.owner_id = auth.uid()
            or (
              exists (
                select 1
                from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
                where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text
                  and coalesce(m->>'status', 'active') = 'active'
                  and (m->>'role') in ('member', 'admin')
              )
              and exists (
                select 1 from public.org_member_access a
                where a.organization_id = p_org and a.user_id = auth.uid()
                  and a.area = 'hr_payroll_tax' and a.level in ('use', 'manage')
              )
              and exists (
                select 1 from public.org_member_access a
                where a.organization_id = p_org and a.user_id = auth.uid()
                  and a.area = 'hr' and a.level = 'manage'
              )
              and not exists (
                select 1 from public.org_member_access a
                where a.organization_id = p_org and a.user_id = auth.uid()
                  and a.area = 'hr_payroll' and a.level = 'off'
              )
            )
          )
      );
    $f$
  $q$;
  execute 'revoke all on function public.has_payroll_tax_access(uuid) from public, anon';
  execute 'grant execute on function public.has_payroll_tax_access(uuid) to authenticated, service_role';

  -- An Org admin's workspaces and people (272), when that file has been run.
  if to_regprocedure('public.admin_fence(uuid, uuid)') is not null then
    v_fence := ' and public.admin_fence(organization_id, workspace_id)';
  end if;
  if to_regprocedure('public.admin_reaches_person(uuid, uuid)') is not null then
    v_person := ' and public.admin_reaches_person(organization_id, user_id)';
  end if;

  -- ── 2. The employer's numbers, per workspace and country ──────────────────
  execute $q$
    create table if not exists public.payroll_tax_employers (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      country text not null check (country in ('GB', 'US', 'IN', 'IE', 'DE', 'FR', 'NL', 'ES', 'IT', 'PL', 'CH')),
      numbers jsonb not null default '{}'::jsonb check (jsonb_typeof(numbers) = 'object' and char_length(numbers::text) <= 8000),
      states jsonb not null default '[]'::jsonb check (jsonb_typeof(states) = 'array' and char_length(states::text) <= 16000),
      checklist jsonb not null default '{}'::jsonb check (jsonb_typeof(checklist) = 'object' and char_length(checklist::text) <= 8000),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      updated_by uuid default auth.uid(),
      updated_by_name text check (updated_by_name is null or char_length(updated_by_name) <= 200),
      unique (organization_id, workspace_id, country)
    )
  $q$;
  execute 'create index if not exists idx_payroll_tax_employers_workspace on public.payroll_tax_employers(organization_id, workspace_id)';

  execute 'alter table public.payroll_tax_employers enable row level security';
  execute 'revoke all on public.payroll_tax_employers from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_tax_employers to authenticated';
  execute 'grant all on public.payroll_tax_employers to service_role';

  execute 'drop policy if exists payroll_tax_employers_read on public.payroll_tax_employers';
  execute 'create policy payroll_tax_employers_read on public.payroll_tax_employers for select to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_fence || ')';
  -- A row must be for a workspace of the same organisation.
  execute 'drop policy if exists payroll_tax_employers_add on public.payroll_tax_employers';
  execute 'create policy payroll_tax_employers_add on public.payroll_tax_employers for insert to authenticated
    with check (public.has_payroll_tax_access(organization_id)' || v_fence || '
      and exists (select 1 from public.workspaces w where w.workspace_id = payroll_tax_employers.workspace_id and w.organization_id = payroll_tax_employers.organization_id))';
  execute 'drop policy if exists payroll_tax_employers_change on public.payroll_tax_employers';
  execute 'create policy payroll_tax_employers_change on public.payroll_tax_employers for update to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_fence || ')
    with check (public.has_payroll_tax_access(organization_id)' || v_fence || '
      and exists (select 1 from public.workspaces w where w.workspace_id = payroll_tax_employers.workspace_id and w.organization_id = payroll_tax_employers.organization_id))';
  execute 'drop policy if exists payroll_tax_employers_remove on public.payroll_tax_employers';
  execute 'create policy payroll_tax_employers_remove on public.payroll_tax_employers for delete to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_fence || ')';

  -- Who changed it and when is set here, not by the browser.
  execute $q$
    create or replace function public.payroll_tax_stamp()
    returns trigger
    language plpgsql
    security invoker
    set search_path = public, pg_catalog
    as $f$
    begin
      new.updated_at := now();
      if auth.uid() is not null then
        new.updated_by := auth.uid();
      end if;
      return new;
    end
    $f$
  $q$;
  execute 'drop trigger if exists payroll_tax_employers_stamp on public.payroll_tax_employers';
  execute 'create trigger payroll_tax_employers_stamp before insert or update on public.payroll_tax_employers
    for each row execute function public.payroll_tax_stamp()';

  -- The audit line: which fields changed, never what they hold.
  execute $q$
    create or replace function public.payroll_tax_audit()
    returns trigger
    language plpgsql
    security definer
    set search_path = public, pg_catalog
    as $f$
    declare
      v_row public.payroll_tax_employers;
      v_changed text[] := '{}';
      v_what text;
      v_old_numbers jsonb := '{}'::jsonb;
      v_old_checklist jsonb := '{}'::jsonb;
      v_old_states jsonb := '[]'::jsonb;
    begin
      if to_regclass('public.security_audit_log') is null then
        return null;
      end if;
      if TG_OP = 'DELETE' then
        v_row := old;
        v_what := 'removed';
      else
        v_row := new;
        v_what := case when TG_OP = 'INSERT' then 'added' else 'changed' end;
        if TG_OP = 'UPDATE' then
          v_old_numbers := coalesce(old.numbers, '{}'::jsonb);
          v_old_checklist := coalesce(old.checklist, '{}'::jsonb);
          v_old_states := coalesce(old.states, '[]'::jsonb);
        end if;
        select coalesce(array_agg(c.name order by c.name), '{}') into v_changed
        from (
          select 'number:' || k.key as name
          from jsonb_object_keys(coalesce(new.numbers, '{}'::jsonb) || v_old_numbers) as k(key)
          where coalesce(new.numbers->>k.key, '') is distinct from coalesce(v_old_numbers->>k.key, '')
          union all
          select 'step:' || k.key
          from jsonb_object_keys(coalesce(new.checklist, '{}'::jsonb) || v_old_checklist) as k(key)
          where (new.checklist->k.key) is distinct from (v_old_checklist->k.key)
          union all
          select 'states' where coalesce(new.states, '[]'::jsonb) is distinct from v_old_states
        ) c;
        if TG_OP = 'UPDATE' and cardinality(v_changed) = 0 then
          return null;
        end if;
      end if;
      begin
        insert into public.security_audit_log (organization_id, actor_user_id, actor_name, action, target_type, target_id, target_label, metadata)
        values (
          v_row.organization_id, auth.uid(), v_row.updated_by_name, 'settings_changed', 'payroll_tax', v_row.id::text,
          'Payroll tax set-up: ' || v_row.country,
          jsonb_build_object('what', v_what, 'country', v_row.country, 'workspaceId', v_row.workspace_id, 'changed', to_jsonb(v_changed))
        );
      exception when others then
        -- The audit line is extra: saving the numbers never fails because of it.
        null;
      end;
      return null;
    end
    $f$
  $q$;
  execute 'revoke all on function public.payroll_tax_audit() from public, anon, authenticated';
  execute 'drop trigger if exists payroll_tax_employers_audit on public.payroll_tax_employers';
  execute 'create trigger payroll_tax_employers_audit after insert or update or delete on public.payroll_tax_employers
    for each row execute function public.payroll_tax_audit()';

  -- ── 3. India: a person's details ──────────────────────────────────────────
  execute $q$
    create table if not exists public.payroll_india_staff (
      organization_id uuid not null,
      user_id uuid not null,
      uan text not null default '' check (uan = '' or uan ~ '^[0-9]{12}$'),
      pf_member_id text not null default '' check (char_length(pf_member_id) <= 40),
      esic_ip_number text not null default '' check (esic_ip_number = '' or esic_ip_number ~ '^[0-9]{10}$'),
      pf_applicable boolean not null default true,
      eps_member boolean not null default true,
      esi_applicable boolean not null default false,
      updated_at timestamptz not null default now(),
      updated_by uuid default auth.uid(),
      primary key (organization_id, user_id)
    )
  $q$;
  execute 'alter table public.payroll_india_staff enable row level security';
  execute 'revoke all on public.payroll_india_staff from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_india_staff to authenticated';
  execute 'grant all on public.payroll_india_staff to service_role';
  execute 'drop trigger if exists payroll_india_staff_stamp on public.payroll_india_staff';
  execute 'create trigger payroll_india_staff_stamp before insert or update on public.payroll_india_staff
    for each row execute function public.payroll_tax_stamp()';

  execute 'drop policy if exists payroll_india_staff_read on public.payroll_india_staff';
  execute 'create policy payroll_india_staff_read on public.payroll_india_staff for select to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')';
  execute 'drop policy if exists payroll_india_staff_add on public.payroll_india_staff';
  execute 'create policy payroll_india_staff_add on public.payroll_india_staff for insert to authenticated
    with check (public.has_payroll_tax_access(organization_id)' || v_person || ')';
  execute 'drop policy if exists payroll_india_staff_change on public.payroll_india_staff';
  execute 'create policy payroll_india_staff_change on public.payroll_india_staff for update to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')
    with check (public.has_payroll_tax_access(organization_id)' || v_person || ')';
  execute 'drop policy if exists payroll_india_staff_remove on public.payroll_india_staff';
  execute 'create policy payroll_india_staff_remove on public.payroll_india_staff for delete to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')';

  -- ── 4. India: the figures of a payslip ────────────────────────────────────
  -- PF amounts are whole rupees, as the ECR file takes them.
  execute $q$
    create table if not exists public.payroll_india_figures (
      item_id uuid primary key references public.payroll_items(item_id) on delete cascade,
      run_id uuid not null references public.payroll_runs(run_id) on delete cascade,
      organization_id uuid not null,
      user_id uuid not null,
      gross_wages numeric(12,0) not null default 0 check (gross_wages >= 0),
      epf_wages numeric(12,0) not null default 0 check (epf_wages >= 0),
      eps_wages numeric(12,0) not null default 0 check (eps_wages >= 0),
      edli_wages numeric(12,0) not null default 0 check (edli_wages >= 0),
      epf_ee numeric(12,0) not null default 0 check (epf_ee >= 0),
      eps_er numeric(12,0) not null default 0 check (eps_er >= 0),
      epf_er_diff numeric(12,0) not null default 0 check (epf_er_diff >= 0),
      ncp_days integer not null default 0 check (ncp_days between 0 and 31),
      refund_of_advances numeric(12,0) not null default 0 check (refund_of_advances >= 0),
      esi_days integer not null default 0 check (esi_days between 0 and 31),
      esi_wages numeric(14,2) not null default 0 check (esi_wages >= 0),
      esi_reason_code integer not null default 0 check (esi_reason_code between 0 and 13),
      esi_last_working_day date,
      esi_ip_contribution numeric(12,0) not null default 0 check (esi_ip_contribution >= 0),
      updated_at timestamptz not null default now(),
      updated_by uuid default auth.uid()
    )
  $q$;
  execute 'create index if not exists idx_payroll_india_figures_run on public.payroll_india_figures(run_id)';
  execute 'alter table public.payroll_india_figures enable row level security';
  execute 'revoke all on public.payroll_india_figures from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_india_figures to authenticated';
  execute 'grant all on public.payroll_india_figures to service_role';
  execute 'drop trigger if exists payroll_india_figures_stamp on public.payroll_india_figures';
  execute 'create trigger payroll_india_figures_stamp before insert or update on public.payroll_india_figures
    for each row execute function public.payroll_tax_stamp()';

  execute 'drop policy if exists payroll_india_figures_read on public.payroll_india_figures';
  execute 'create policy payroll_india_figures_read on public.payroll_india_figures for select to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')';
  -- A row must be for a payslip of the same organisation, run and person: figures can never be hung on somebody else's payslip.
  t := ' and exists (
        select 1 from public.payroll_items i
        where i.item_id = payroll_india_figures.item_id and i.organization_id = payroll_india_figures.organization_id
          and i.run_id = payroll_india_figures.run_id and i.user_id = payroll_india_figures.user_id
      )';
  execute 'drop policy if exists payroll_india_figures_add on public.payroll_india_figures';
  execute 'create policy payroll_india_figures_add on public.payroll_india_figures for insert to authenticated
    with check (public.has_payroll_tax_access(organization_id)' || v_person || t || ')';
  execute 'drop policy if exists payroll_india_figures_change on public.payroll_india_figures';
  execute 'create policy payroll_india_figures_change on public.payroll_india_figures for update to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')
    with check (public.has_payroll_tax_access(organization_id)' || v_person || t || ')';
  execute 'drop policy if exists payroll_india_figures_remove on public.payroll_india_figures';
  execute 'create policy payroll_india_figures_remove on public.payroll_india_figures for delete to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')';
end
$do$;

notify pgrst, 'reload schema';
