-- 250_hr_hours_payroll.sql
-- Hours and payroll that come out right.
--
-- The app now reads every time entry (not only the first 1,000 rows), one
-- page after another sorted by clock-in time, and a payroll run reads the
-- entries of its period by clock-in time for the whole company. This index
-- lets the database find those rows quickly, also when there are many.
--
--   time_entries   index (organization_id, clocked_in_at, entry_id)
--
-- The company time zone needs nothing here: it is kept in the organisation's
-- settings (settings.companyTimeZone), saved by the owner in HR settings.
--
-- Safe to run more than once. Changes nothing when time tracking (036) is
-- not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.time_entries') is null then
    raise notice 'Time tracking (036) is not there yet: nothing was changed. Run 036_time_tracking_and_expenses.sql first, then this file again.';
    return;
  end if;
  execute $q$
    create index if not exists idx_time_entries_org_clock_in
      on public.time_entries (organization_id, clocked_in_at, entry_id)
  $q$;
end
$do$;
