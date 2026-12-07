-- 246_basic_ten_projects.sql
-- The Basic plan holds 10 projects (it had no limit). Starter stays at 3;
-- Advanced and Premium stay without a limit.
--
-- A Basic team that already has more than 10 projects keeps every one of
-- them: plan_guard_count (230) only refuses adding a project, it never
-- removes or hides one.
--
-- Safe to run more than once. Changes nothing when the plan_limits table has
-- not been made yet (230).

set search_path = public;

do $do$
begin
  if to_regclass('public.plan_limits') is null then
    raise notice 'The plan_limits table is not there yet: nothing was changed. Run this file again later.';
    return;
  end if;

  execute $q$update public.plan_limits set projects = 10 where tier = 'basic'$q$;
end
$do$;
