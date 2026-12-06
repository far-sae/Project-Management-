-- 241_every_plan_opens_everything.sql
-- Every plan opens every feature. Plans differ only in people (seats) and
-- projects, and in the credits they give each month. What is used is paid for
-- with credits.
--
--   plan_limits.mailboxes   no limit on any plan (null).
--   phone_numbers_plan      a phone number may be bought on every plan, by any
--                           organisation that has an owner. The numbers a plan
--                           includes stay as they are (Advanced 1, Premium 3,
--                           the others none): every other number costs credits
--                           each month, as before.
--
-- Seats and projects are not touched. Safe to run more than once. Changes
-- nothing when plans (230) or phone numbers (232) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.plan_limits') is null then
    raise notice 'Plans (230) are not there yet: nothing was changed. Run 230_plans_and_seats.sql first, then this file again.';
    return;
  end if;
  execute 'update public.plan_limits set mailboxes = null where mailboxes is not null';
end
$do$;

-- As in 232, but a number may be bought on every plan.
do $do$
begin
  if to_regclass('public.org_phone_numbers') is null
     or to_regprocedure('public.plan_owner_of(text)') is null
     or to_regprocedure('public.credit_tier(uuid)') is null then
    raise notice 'Phone numbers (232) are not there yet: nothing was changed. Run 232_phone_numbers.sql first, then this file again.';
    return;
  end if;

  execute $fn$
create or replace function public.phone_numbers_plan(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_tier text := 'starter';
  v_included integer := 0;
  v_held integer := 0;
begin
  v_owner := public.plan_owner_of(p_org::text);
  if v_owner is null then
    return jsonb_build_object('owner', null, 'tier', 'starter', 'included', 0, 'held', 0, 'may_buy', false);
  end if;
  v_tier := public.credit_tier(v_owner);
  select coalesce(l.numbers, 0) into v_included from public.plan_limits l where l.tier = v_tier;
  select count(*)::integer into v_held
    from public.org_phone_numbers n
    join public.organizations o on o.organization_id::text = n.organization_id::text
    where o.owner_id::text = v_owner::text and n.status in ('pending', 'active', 'unpaid');
  return jsonb_build_object(
    'owner', v_owner, 'tier', v_tier, 'included', coalesce(v_included, 0), 'held', coalesce(v_held, 0),
    'may_buy', true
  );
end
$$
  $fn$;
  execute 'revoke all on function public.phone_numbers_plan(uuid) from public, anon, authenticated';
  execute 'grant execute on function public.phone_numbers_plan(uuid) to service_role';
end
$do$;
