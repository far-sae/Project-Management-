-- 229_subscriptions_server_owned.sql
-- The subscription row belongs to the server.
--
-- Until now a signed-in person could insert and change their own row in
-- `subscriptions` straight from the browser (the policies of 002). The page
-- only ever used that to start the trial, to end it, to choose the free plan
-- and to switch auto-renew, but nothing stopped a person from writing
-- "premium" there. With credits tied to the plan, that would be free money.
--
-- This file takes the writing away from the browser and gives the page four
-- small functions that decide for themselves:
--
--   subscription_sync()            the row the signed-in person is on. For an
--                                  owner with no row it starts the trial (14
--                                  days of Advanced); a trial whose last day
--                                  has passed becomes Starter. A team member
--                                  gets their owner's row and nothing is written.
--   subscription_choose_starter()  moves the own row to the free plan. Refused
--                                  while a paid plan is running.
--   subscription_set_cancel(bool)  the auto-renew switch on the own row.
--
-- Reading is unchanged: a person their own row, a member their owner's.
-- The payment provider's webhook writes with the service key, as before.
--
-- Safe to run more than once. It changes nothing when the subscriptions table
-- has not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.subscriptions') is null then
    raise notice 'The subscriptions table is not there yet: nothing was changed. Run this file again later.';
    return;
  end if;

  execute 'drop policy if exists "Users can insert own subscription" on public.subscriptions';
  execute 'drop policy if exists "Users can update own subscription" on public.subscriptions';
  execute 'revoke insert, update, delete, truncate on public.subscriptions from public, anon, authenticated';
  execute 'grant all on public.subscriptions to service_role';
end
$do$;

-- Whose plan a person is on: their own, or their organisation owner's.
create or replace function public.subscription_holder(p_user uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user is null then return null; end if;
  if to_regprocedure('public.credit_owner(uuid,uuid,uuid)') is null then return p_user; end if;
  return coalesce(public.credit_owner(null, null, p_user), p_user);
end
$$;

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
    insert into public.subscriptions (user_id, status, plan, billing_cycle, trial_starts_at, trial_ends_at, cancel_at_period_end)
      values (v_uid, 'trial', 'advanced', null, now(), now() + interval '14 days', false)
      on conflict (user_id) do nothing;
  elsif v_row.stripe_subscription_id is null and v_row.trial_ends_at is null and (v_row.plan is null or v_row.plan = 'trial') then
    -- A row the database made by itself with its defaults: the trial starts now.
    update public.subscriptions
      set status = 'trial', plan = 'advanced', billing_cycle = null,
          trial_starts_at = now(), trial_ends_at = now() + interval '14 days',
          cancel_at_period_end = false, updated_at = now()
      where user_id::text = v_uid::text;
  elsif v_row.status = 'trial' and v_row.trial_ends_at is not null and v_row.trial_ends_at <= now() then
    update public.subscriptions set status = 'starter', plan = 'starter', updated_at = now()
      where user_id::text = v_uid::text;
  end if;

  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1;
  if not found then return null; end if;
  return to_jsonb(v_row);
end
$$;

create or replace function public.subscription_choose_starter()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.subscriptions%rowtype;
begin
  if v_uid is null then return null; end if;
  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1 for update;
  if found then
    if v_row.stripe_subscription_id is not null and v_row.status = 'active' then
      raise exception 'active_subscription';
    end if;
    update public.subscriptions
      set status = 'starter', plan = 'starter', billing_cycle = null, cancel_at_period_end = false, updated_at = now()
      where user_id::text = v_uid::text;
  else
    insert into public.subscriptions (user_id, status, plan, billing_cycle, cancel_at_period_end)
      values (v_uid, 'starter', 'starter', null, false)
      on conflict (user_id) do nothing;
  end if;
  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1;
  return to_jsonb(v_row);
end
$$;

create or replace function public.subscription_set_cancel(p_cancel boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then return; end if;
  update public.subscriptions set cancel_at_period_end = coalesce(p_cancel, false), updated_at = now()
    where user_id::text = v_uid::text;
end
$$;

revoke all on function public.subscription_holder(uuid) from public, anon, authenticated;
revoke all on function public.subscription_sync() from public, anon;
revoke all on function public.subscription_choose_starter() from public, anon;
revoke all on function public.subscription_set_cancel(boolean) from public, anon;
grant execute on function public.subscription_holder(uuid) to service_role;
grant execute on function public.subscription_sync() to authenticated, service_role;
grant execute on function public.subscription_choose_starter() to authenticated, service_role;
grant execute on function public.subscription_set_cancel(boolean) to authenticated, service_role;

notify pgrst, 'reload schema';
