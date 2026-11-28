-- 222_payroll_uk_figures.sql
-- UK payroll figures on a payslip.
--
-- A payslip held gross pay, tax, one sum of deductions and net pay. A UK
-- payroll report asks for more: National Insurance (the employee's and the
-- employer's), pension (both), student and postgraduate loan payments,
-- statutory pay (maternity, sick, paternity, adoption, neonatal care,
-- parental bereavement), mileage, the pay each of these is worked out on, and
-- the earnings in each National Insurance band.
--
--   payroll_uk_figures   one row for a payslip (payroll_items) that has such
--                        figures: the employee's payroll number and NI
--                        category, and the amounts
--
-- The amounts are typed in from the payroll calculation. Nothing here works
-- out tax or National Insurance: their rules change every tax year. The app
-- adds the figures up over the tax year (from 6 April) and writes them out as
-- an "Employee YTD" file.
--
-- Who can read it: the organisation's owner and admins, and an employee their
-- own payslip's figures once the run is finalised (the same rule as the
-- payslip itself). Who can write it: the owner and admins.
--
-- The row goes when its payslip goes.
--
-- Safe to run more than once. It changes nothing when the payroll tables
-- (037_hr_payroll.sql) have not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.payroll_items') is null or to_regclass('public.payroll_runs') is null then
    raise notice 'The payroll tables are not there yet: run 037_hr_payroll.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.payroll_uk_figures (
      item_id uuid primary key references public.payroll_items(item_id) on delete cascade,
      run_id uuid not null references public.payroll_runs(run_id) on delete cascade,
      organization_id uuid not null,
      user_id uuid not null,
      payroll_id text not null default '' check (char_length(payroll_id) <= 40),
      ni_category text not null default 'A' check (ni_category ~ '^[A-Z]$'),
      taxable_pay numeric(14,2) not null default 0 check (taxable_pay >= 0),
      nicable_pay numeric(14,2) not null default 0 check (nicable_pay >= 0),
      employee_ni numeric(14,2) not null default 0 check (employee_ni >= 0),
      employer_ni numeric(14,2) not null default 0 check (employer_ni >= 0),
      employee_pension numeric(14,2) not null default 0 check (employee_pension >= 0),
      employer_pension numeric(14,2) not null default 0 check (employer_pension >= 0),
      student_loan numeric(14,2) not null default 0 check (student_loan >= 0),
      postgraduate_loan numeric(14,2) not null default 0 check (postgraduate_loan >= 0),
      mileage_claim numeric(14,2) not null default 0 check (mileage_claim >= 0),
      smp numeric(14,2) not null default 0 check (smp >= 0),
      ssp numeric(14,2) not null default 0 check (ssp >= 0),
      ospp numeric(14,2) not null default 0 check (ospp >= 0),
      aspp numeric(14,2) not null default 0 check (aspp >= 0),
      sap numeric(14,2) not null default 0 check (sap >= 0),
      sncp numeric(14,2) not null default 0 check (sncp >= 0),
      spbp numeric(14,2) not null default 0 check (spbp >= 0),
      spbp_nire numeric(14,2) not null default 0 check (spbp_nire >= 0),
      at_lel numeric(14,2) not null default 0 check (at_lel >= 0),
      lel_to_pt numeric(14,2) not null default 0 check (lel_to_pt >= 0),
      pt_to_uel numeric(14,2) not null default 0 check (pt_to_uel >= 0),
      updated_by uuid default auth.uid(),
      updated_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_payroll_uk_figures_run on public.payroll_uk_figures(run_id)';
  execute 'create index if not exists idx_payroll_uk_figures_person on public.payroll_uk_figures(organization_id, user_id)';

  execute 'alter table public.payroll_uk_figures enable row level security';
  execute 'revoke all on public.payroll_uk_figures from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_uk_figures to authenticated';
  execute 'grant all on public.payroll_uk_figures to service_role';

  execute 'drop policy if exists payroll_uk_figures_admin_read on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_admin_read on public.payroll_uk_figures for select to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;

  execute 'drop policy if exists payroll_uk_figures_own_read on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_own_read on public.payroll_uk_figures for select to authenticated
      using (
        user_id = auth.uid()
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_uk_figures.run_id and r.status in ('finalized', 'paid'))
      )
  $q$;

  -- A row must be for a payslip of the same organisation, run and person: figures can never be hung on somebody else's payslip.
  execute 'drop policy if exists payroll_uk_figures_add on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_add on public.payroll_uk_figures for insert to authenticated
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (
          select 1 from public.payroll_items i
          where i.item_id = payroll_uk_figures.item_id and i.organization_id = payroll_uk_figures.organization_id
            and i.run_id = payroll_uk_figures.run_id and i.user_id = payroll_uk_figures.user_id
        )
      )
  $q$;

  execute 'drop policy if exists payroll_uk_figures_change on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_change on public.payroll_uk_figures for update to authenticated
      using (public.is_org_admin_or_owner(organization_id))
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (
          select 1 from public.payroll_items i
          where i.item_id = payroll_uk_figures.item_id and i.organization_id = payroll_uk_figures.organization_id
            and i.run_id = payroll_uk_figures.run_id and i.user_id = payroll_uk_figures.user_id
        )
      )
  $q$;

  execute 'drop policy if exists payroll_uk_figures_remove on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_remove on public.payroll_uk_figures for delete to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;
end
$do$;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';
