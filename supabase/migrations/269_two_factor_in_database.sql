-- 269_two_factor_in_database.sql
-- Two-factor, held by the database itself.
--
-- Until now the app asked for the code after the password (the screen "One
-- more step"), but the database did not know: somebody who had the password of
-- a person with two-factor, and talked to the database without the app, got
-- that person's data. From this file on they get nothing.
--
-- The rule: a person who has switched two-factor on (a verified authenticator)
-- reads and writes only in a session where the code was given ("aal2").
-- A person who has not switched it on is not changed. The server (service
-- role) is not changed.
--
--   two_factor_ok()           true for everybody the rule lets through.
--   apply_two_factor_rule()   puts the rule on every table of the app that has
--                             row rules, and on the files. Run it again after
--                             adding tables (running this file again does it).
--
-- What it does not cover: a database function that works for the person
-- (security definer) answers as before; the screens behind them are still
-- behind the app's own "One more step".
--
-- Safe to run more than once.

set search_path = public;

create or replace function public.two_factor_ok()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_level text;
  v_has boolean := false;
begin
  -- Nobody signed in (the server, or a visitor): not this rule's business.
  if v_uid is null then return true; end if;
  begin
    v_level := auth.jwt() ->> 'aal';
  exception when others then
    v_level := null;
  end;
  if v_level = 'aal2' then return true; end if;
  if to_regclass('auth.mfa_factors') is null then return true; end if;
  execute 'select exists (select 1 from auth.mfa_factors f where f.user_id = $1 and f.status::text = ''verified'')'
    into v_has using v_uid;
  return not coalesce(v_has, false);
end
$$;

revoke all on function public.two_factor_ok() from public, anon;
grant execute on function public.two_factor_ok() to authenticated, service_role;

create or replace function public.apply_two_factor_rule()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select c.relname
      from pg_class c
      join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
  loop
    execute format('drop policy if exists "two_factor_required" on public.%I', r.relname);
    -- (select ...): asked once for a request, not once for each row.
    execute format(
      'create policy "two_factor_required" on public.%I as restrictive for all to authenticated '
      || 'using ((select public.two_factor_ok())) with check ((select public.two_factor_ok()))',
      r.relname);
    n := n + 1;
  end loop;

  -- The files (attachments, documents, receipts). Skipped where this may not be changed from here.
  begin
    if to_regclass('storage.objects') is not null then
      execute 'drop policy if exists "two_factor_required" on storage.objects';
      execute 'create policy "two_factor_required" on storage.objects as restrictive for all to authenticated '
           || 'using ((select public.two_factor_ok())) with check ((select public.two_factor_ok()))';
    end if;
  exception when others then
    raise notice 'The rule could not be put on the files (storage.objects): %', sqlerrm;
  end;
  return n;
end
$$;

revoke all on function public.apply_two_factor_rule() from public, anon, authenticated;
grant execute on function public.apply_two_factor_rule() to service_role;

select public.apply_two_factor_rule();

notify pgrst, 'reload schema';
