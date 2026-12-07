-- 245_no_free_trial.sql
-- There is no free trial any more. Every new team starts on the free Starter
-- plan, which opens every feature (241); plans differ only in people and
-- projects, and in the credits they give each month.
--
--   subscription_sync()   as in 229, but an owner with no row, and a row the
--                         database made by itself with its defaults, get
--                         Starter (status 'starter', plan 'starter') instead
--                         of 14 days of Advanced. Everything else is as it was:
--                         a team member gets their owner's row and nothing is
--                         written; a trial whose last day has passed becomes
--                         Starter; paid and lifetime rows are not touched.
--   subscriptions         a row made without a status or a plan is a Starter
--                         row (the column defaults).
--
-- A team that is in a trial today keeps it until its last day, then becomes
-- Starter, as before. Nobody is cut off.
--
-- Safe to run more than once. Changes nothing when the subscriptions table has
-- not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.subscriptions') is null then
    raise notice 'The subscriptions table is not there yet: nothing was changed. Run this file again later.';
    return;
  end if;

  -- A row made without a status or a plan is a Starter row.
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'subscriptions' and column_name = 'status') then
    execute 'alter table public.subscriptions alter column status set default ''starter''';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'subscriptions' and column_name = 'plan') then
    execute 'alter table public.subscriptions alter column plan set default ''starter''';
  end if;

  if to_regprocedure('public.subscription_holder(uuid)') is null then
    raise notice 'The subscription functions (229) are not there yet: only the defaults were changed. Run 229_subscriptions_server_owned.sql first, then this file again.';
    return;
  end if;

  execute $fn$
create or replace function public.subscription_sync()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_holder uuid;
  v_row public.subscriptions%rowtype;
begin
  if v_uid is null then return null; end if;
  v_holder := public.subscription_holder(v_uid);

  -- A team member: the owner's row, as it is. Only the owner's own visit changes it.
  if v_holder <> v_uid then
    select * into v_row from public.subscriptions s where s.user_id::text = v_holder::text limit 1;
    if not found then return null; end if;
    return to_jsonb(v_row);
  end if;

  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1 for update;

  if not found then
    -- A new owner: the free Starter plan. There is no trial any more.
    insert into public.subscriptions (user_id, status, plan, billing_cycle, trial_starts_at, trial_ends_at, cancel_at_period_end)
      values (v_uid, 'starter', 'starter', null, null, null, false)
      on conflict (user_id) do nothing;
  elsif v_row.stripe_subscription_id is null and v_row.trial_ends_at is null and (v_row.plan is null or v_row.plan = 'trial') then
    -- A row the database made by itself with its defaults: Starter.
    update public.subscriptions
      set status = 'starter', plan = 'starter', billing_cycle = null,
          cancel_at_period_end = false, updated_at = now()
      where user_id::text = v_uid::text;
  elsif v_row.status = 'trial' and v_row.trial_ends_at is not null and v_row.trial_ends_at <= now() then
    -- A trial from before (a team keeps it until its last day): over, so Starter.
    update public.subscriptions set status = 'starter', plan = 'starter', updated_at = now()
      where user_id::text = v_uid::text;
  end if;

  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1;
  if not found then return null; end if;
  return to_jsonb(v_row);
end
$$
  $fn$;

  execute 'revoke all on function public.subscription_sync() from public, anon';
  execute 'grant execute on function public.subscription_sync() to authenticated, service_role';
end
$do$;

notify pgrst, 'reload schema';
