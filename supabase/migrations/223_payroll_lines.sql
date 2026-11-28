-- 223_payroll_lines.sql
-- Pay lines on a payslip, for any country.
--
-- A payslip held gross pay, tax, one sum of deductions and net pay. Every
-- country asks for more than that, and each names it differently: social
-- security, pension or provident fund, health insurance, and what the
-- employer pays on top of the pay.
--
--   payroll_lines   one row for one line of a payslip (payroll_items): its
--                   name, whether it is taken off the pay ('deduction') or
--                   paid by the employer on top ('employer'), and the amount
--
-- The amounts are typed in from the payroll calculation. Nothing here works
-- out tax or social security: the rules differ by country and change every
-- year. The app adds the lines up over the pay year and writes them out as a
-- year-to-date file.
--
-- Who can read it: the organisation's owner and admins, and an employee the
-- lines of their own payslip once the run is finalised (the same rule as the
-- payslip itself). Who can write it: the owner and admins.
--
-- A line goes when its payslip goes.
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
    create table if not exists public.payroll_lines (
      line_id uuid primary key default gen_random_uuid(),
      item_id uuid not null references public.payroll_items(item_id) on delete cascade,
      run_id uuid not null references public.payroll_runs(run_id) on delete cascade,
      organization_id uuid not null,
      user_id uuid not null,
      label text not null check (char_length(btrim(label)) between 1 and 80),
      kind text not null default 'deduction' check (kind in ('deduction', 'employer')),
      amount numeric(14,2) not null default 0 check (amount >= 0),
      position integer not null default 0,
      updated_by uuid default auth.uid(),
      updated_at timestamptz not null default now()
    )
  $q$;
  -- A payslip has a line of one name and kind once, whatever the capitals.
  execute 'create unique index if not exists idx_payroll_lines_one on public.payroll_lines(item_id, kind, lower(label))';
  execute 'create index if not exists idx_payroll_lines_run on public.payroll_lines(run_id)';
  execute 'create index if not exists idx_payroll_lines_person on public.payroll_lines(organization_id, user_id)';

  execute 'alter table public.payroll_lines enable row level security';
  execute 'revoke all on public.payroll_lines from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_lines to authenticated';
  execute 'grant all on public.payroll_lines to service_role';

  execute 'drop policy if exists payroll_lines_admin_read on public.payroll_lines';
  execute $q$
    create policy payroll_lines_admin_read on public.payroll_lines for select to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;

  execute 'drop policy if exists payroll_lines_own_read on public.payroll_lines';
  execute $q$
    create policy payroll_lines_own_read on public.payroll_lines for select to authenticated
      using (
        user_id = auth.uid()
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_lines.run_id and r.status in ('finalized', 'paid'))
      )
  $q$;

  -- A line must be for a payslip of the same organisation, run and person: it can never be hung on somebody else's payslip.
  execute 'drop policy if exists payroll_lines_add on public.payroll_lines';
  execute $q$
    create policy payroll_lines_add on public.payroll_lines for insert to authenticated
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (
          select 1 from public.payroll_items i
          where i.item_id = payroll_lines.item_id and i.organization_id = payroll_lines.organization_id
            and i.run_id = payroll_lines.run_id and i.user_id = payroll_lines.user_id
        )
      )
  $q$;

  execute 'drop policy if exists payroll_lines_change on public.payroll_lines';
  execute $q$
    create policy payroll_lines_change on public.payroll_lines for update to authenticated
      using (public.is_org_admin_or_owner(organization_id))
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (
          select 1 from public.payroll_items i
          where i.item_id = payroll_lines.item_id and i.organization_id = payroll_lines.organization_id
            and i.run_id = payroll_lines.run_id and i.user_id = payroll_lines.user_id
        )
      )
  $q$;

  execute 'drop policy if exists payroll_lines_remove on public.payroll_lines';
  execute $q$
    create policy payroll_lines_remove on public.payroll_lines for delete to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;
end
$do$;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';
