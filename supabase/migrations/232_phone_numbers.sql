-- 232_phone_numbers.sql
-- Phone numbers a team bought on the Calls page.
--
--   org_phone_numbers     a number, the organisation it belongs to, and until
--                         when it is paid for. 'active': in use. 'unpaid': the
--                         team could not pay its month; it is kept a few days.
--                         'released': given back to the phone company.
--   org_phone_addresses   the business name and address an organisation gave
--                         once, which the phone company asks for with a
--                         United Kingdom number.
--   plan_limits.numbers   how many numbers a plan includes (Advanced 1,
--                         Premium 3). A number beyond those costs credits each
--                         month (credit_costs: phone_number_month_us / _uk).
--
-- The server buys, charges and releases (api/_voice/numbers.ts) with the
-- service key. The browser has no access to any of this.
--
-- Safe to run more than once. A number of included numbers that was changed by
-- hand is kept. It changes nothing when plans (230) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.plan_limits') is null or to_regclass('public.credit_wallets') is null then
    raise notice 'Plans (230) are not there yet: phone numbers were not set up. Run 230_plans_and_seats.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.org_phone_numbers (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      number text not null check (number ~ '^\+[1-9][0-9]{7,14}$'),
      country text not null check (country in ('US', 'GB')),
      provider_sid text not null,
      status text not null default 'active' check (status in ('active', 'unpaid', 'released')),
      bought_by uuid,
      bought_at timestamptz not null default now(),
      paid_until timestamptz not null,
      unpaid_since timestamptz,
      released_at timestamptz,
      created_at timestamptz not null default now()
    )
  $q$;
  -- One live row for a number. One that was given back can be bought again, by anybody.
  execute $q$create unique index if not exists org_phone_numbers_live on public.org_phone_numbers (number) where status <> 'released'$q$;
  execute 'create index if not exists org_phone_numbers_org on public.org_phone_numbers (organization_id)';
  execute $q$create index if not exists org_phone_numbers_due on public.org_phone_numbers (paid_until) where status <> 'released'$q$;

  execute $q$
    create table if not exists public.org_phone_addresses (
      organization_id uuid primary key,
      business_name text not null,
      street text,
      city text,
      region text,
      postal_code text,
      provider_sid text,
      updated_by uuid,
      updated_at timestamptz not null default now()
    )
  $q$;

  execute 'alter table public.org_phone_numbers enable row level security';
  execute 'alter table public.org_phone_addresses enable row level security';
  execute 'revoke all on public.org_phone_numbers, public.org_phone_addresses from public, anon, authenticated';
  execute 'grant all on public.org_phone_numbers, public.org_phone_addresses to service_role';

  -- The numbers a plan includes. Set once, when the column is made: a value changed by hand stays.
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'plan_limits' and column_name = 'numbers'
  ) then
    execute 'alter table public.plan_limits add column numbers integer not null default 0 check (numbers >= 0)';
    execute $q$update public.plan_limits set numbers = 1 where tier = 'advanced'$q$;
    execute $q$update public.plan_limits set numbers = 3 where tier = 'premium'$q$;
  end if;
end
$do$;

-- An organisation's plan as far as numbers go: whose plan it is, how many
-- numbers it includes, how many the owner holds (in all their organisations,
-- without the ones given back), and whether a number may be bought at all:
-- on a running Advanced or Premium plan, not on the trial.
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
    where o.owner_id::text = v_owner::text and n.status <> 'released';
  return jsonb_build_object(
    'owner', v_owner, 'tier', v_tier, 'included', coalesce(v_included, 0), 'held', coalesce(v_held, 0),
    'may_buy', v_tier in ('advanced', 'premium')
  );
end
$$;

-- Whether a number is one of those its plan includes: its place among the
-- owner's numbers, oldest first, is within the plan's count.
create or replace function public.phone_number_included(p_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_plan jsonb;
  v_place integer;
begin
  select n.organization_id into v_org from public.org_phone_numbers n where n.id = p_id and n.status <> 'released';
  if not found then return false; end if;
  v_plan := public.phone_numbers_plan(v_org);
  if (v_plan->>'owner') is null or (v_plan->>'included')::integer <= 0 then return false; end if;
  select r.place into v_place from (
    select n.id, row_number() over (order by n.bought_at, n.id) as place
      from public.org_phone_numbers n
      join public.organizations o on o.organization_id::text = n.organization_id::text
      where o.owner_id::text = (v_plan->>'owner') and n.status <> 'released'
  ) r where r.id = p_id;
  return coalesce(v_place, 2147483647) <= (v_plan->>'included')::integer;
end
$$;

-- Whether the wallet really holds one month of a number. Asked before a number
-- is bought, also while nothing is refused for credits yet: every number costs
-- the site money at the phone company.
create or replace function public.phone_number_can_pay(p_org uuid, p_country text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_cost numeric;
  v_plan numeric;
  v_topup numeric;
  v_unlimited boolean;
begin
  if p_country not in ('US', 'GB') then return false; end if;
  v_owner := public.plan_owner_of(p_org::text);
  if v_owner is null then return false; end if;
  select c.credits into v_cost from public.credit_costs c
    where c.action = case p_country when 'GB' then 'phone_number_month_uk' else 'phone_number_month_us' end;
  if v_cost is null then return false; end if;
  perform public.credits_refresh(v_owner);
  select w.plan_credits, w.topup_credits, w.unlimited into v_plan, v_topup, v_unlimited
    from public.credit_wallets w where w.owner_id = v_owner;
  if not found then return false; end if;
  if v_unlimited then return true; end if;
  return coalesce(v_plan, 0) + coalesce(v_topup, 0) >= v_cost;
end
$$;

revoke all on function public.phone_numbers_plan(uuid) from public, anon, authenticated;
revoke all on function public.phone_number_included(uuid) from public, anon, authenticated;
revoke all on function public.phone_number_can_pay(uuid, text) from public, anon, authenticated;
grant execute on function public.phone_numbers_plan(uuid) to service_role;
grant execute on function public.phone_number_included(uuid) to service_role;
grant execute on function public.phone_number_can_pay(uuid, text) to service_role;

notify pgrst, 'reload schema';
