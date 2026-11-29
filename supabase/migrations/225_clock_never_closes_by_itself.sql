-- 225_clock_never_closes_by_itself.sql
-- The clock stops only when the person clocks out.
--
-- A shift was closed for the person by a job in the database: after 9 hours
-- at first (migrations 087 and 177), then after 24 hours (migration 218).
-- People who work long or forget the button found themselves clocked out, and
-- their hours cut. The owner asked for no limit at all.
--
-- This takes the job away. Nothing closes a shift any more except the person
-- (Clock out) or somebody who may put time entries right (the owner, or a
-- member the owner gave all of HR to).
--
-- The function that did the closing could also be run by any signed-in
-- person, for every organisation, with any number of hours: with 0 it would
-- have clocked everybody out. Nobody but the server may run it now.
--
-- Shifts that were closed before stay as they are (auto_closed = true).
--
-- Safe to run more than once.

do $do$
begin
  -- Without pg_cron there never was a job, and there is nothing to take away.
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
      from cron.job
      where jobname in ('close_stale_time_entries_hourly', 'close-stale-time-entries');
  end if;

  if to_regprocedure('public.close_stale_time_entries(integer)') is not null then
    execute 'revoke all on function public.close_stale_time_entries(integer) from public, anon, authenticated';
    execute 'grant execute on function public.close_stale_time_entries(integer) to service_role';
    execute $c$comment on function public.close_stale_time_entries(integer) is
      'Not run by any job since migration 225: the clock stops only when the person clocks out. Kept for the server only.'$c$;
  end if;
end
$do$;
