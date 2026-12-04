-- 232_phone_numbers.sql
-- Phone numbers a team bought on the Calls page.
--
--   org_phone_numbers     a number, the organisation it belongs to, and until
--                         when it is paid for. 'pending': held (and paid for)
--                         while it is being bought. 'active': in use.
--                         'unpaid': the team could not pay its month; it is
--                         kept a few days. 'releasing': to be given back to
--                         the phone company. 'released': given back.
--   org_phone_addresses   the business name and address an organisation gave
--                         once, which the phone company asks for with a
--                         United Kingdom number.
--   plan_limits.numbers   how many numbers a plan includes (Advanced 1,
--                         Premium 3). A number beyond those costs credits each
--                         month (credit_costs: phone_number_month_us / _uk).
--
-- The server buys and releases at the phone company (api/_voice/numbers.ts)
-- with the service key. What must happen once and in one piece is done here,
-- one owner at a time: holding a number and taking its first month
-- (phone_number_reserve), and the month of a number that is due
-- (phone_number_settle). So two requests at the same moment cannot both get
-- "the plan's own number", pass the most an owner may hold, or spend the same
-- credits. The browser has no access to any of this.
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
      provider_sid text,
      status text not null default 'active',
      bought_by uuid,
      bought_at timestamptz not null default now(),
      paid_until timestamptz not null,
      unpaid_since timestamptz,
      released_at timestamptz,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'alter table public.org_phone_numbers alter column provider_sid drop not null';
  execute 'alter table public.org_phone_numbers drop constraint if exists org_phone_numbers_status_check';
  execute $q$alter table public.org_phone_numbers add constraint org_phone_numbers_status_check
    check (status in ('pending', 'active', 'unpaid', 'releasing', 'released'))$q$;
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
-- also one that is still being bought, not the ones given back), and whether
-- a number may be bought at all:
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
    where o.owner_id::text = v_owner::text and n.status in ('pending', 'active', 'unpaid');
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
  select n.organization_id into v_org from public.org_phone_numbers n where n.id = p_id and n.status in ('pending', 'active', 'unpaid');
  if not found then return false; end if;
  v_plan := public.phone_numbers_plan(v_org);
  if (v_plan->>'owner') is null or (v_plan->>'included')::integer <= 0 then return false; end if;
  select r.place into v_place from (
    select n.id, row_number() over (order by n.bought_at, n.id) as place
      from public.org_phone_numbers n
      join public.organizations o on o.organization_id::text = n.organization_id::text
      where o.owner_id::text = (v_plan->>'owner') and n.status in ('pending', 'active', 'unpaid')
  ) r where r.id = p_id;
  return coalesce(v_place, 2147483647) <= (v_plan->>'included')::integer;
end
$$;

-- Whether a wallet holds an amount now. The wallet's row is locked until the
-- end of the transaction, so what is seen here is still there when it is taken.
create or replace function public.phone_wallet_holds(p_owner uuid, p_cost numeric)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan numeric;
  v_topup numeric;
  v_unlimited boolean;
begin
  perform public.credits_refresh(p_owner);
  select w.plan_credits, w.topup_credits, w.unlimited into v_plan, v_topup, v_unlimited
    from public.credit_wallets w where w.owner_id = p_owner for update;
  if not found then return false; end if;
  return coalesce(v_unlimited, false) or coalesce(v_plan, 0) + coalesce(v_topup, 0) >= p_cost;
end
$$;

-- Holds a number for a team before the server buys it, one owner at a time.
-- Decides whether it is one of the plan's own or costs a month of credits,
-- and takes them: only when the wallet really holds them, also while nothing
-- is refused for credits yet (every number costs the site money at the phone
-- company). The number is counted from this moment on.
--   { ok: true, id, paid }   or   { ok: false, reason: plan | max | taken | credits | number }
create or replace function public.phone_number_reserve(p_org uuid, p_user uuid, p_number text, p_country text, p_max integer default 10)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_plan jsonb;
  v_id uuid := gen_random_uuid();
  v_paid boolean;
  v_action text;
  v_cost numeric;
  v_spent jsonb;
begin
  if p_country is null or p_country not in ('US', 'GB') or p_number is null or p_number !~ '^\+[1-9][0-9]{7,14}$' then
    return jsonb_build_object('ok', false, 'reason', 'number');
  end if;
  v_owner := public.plan_owner_of(p_org::text);
  if v_owner is null then return jsonb_build_object('ok', false, 'reason', 'plan'); end if;

  -- One at a time for an owner: the count and the wallet are read and written behind this.
  perform pg_advisory_xact_lock(hashtextextended('phone_numbers:' || v_owner::text, 0));

  v_plan := public.phone_numbers_plan(p_org);
  if not coalesce((v_plan->>'may_buy')::boolean, false) then return jsonb_build_object('ok', false, 'reason', 'plan'); end if;
  if (v_plan->>'held')::integer >= greatest(coalesce(p_max, 10), 1) then return jsonb_build_object('ok', false, 'reason', 'max'); end if;
  if exists (select 1 from public.org_phone_numbers n where n.number = p_number and n.status <> 'released') then
    return jsonb_build_object('ok', false, 'reason', 'taken');
  end if;

  v_paid := (v_plan->>'held')::integer >= (v_plan->>'included')::integer;
  if v_paid then
    v_action := case p_country when 'GB' then 'phone_number_month_uk' else 'phone_number_month_us' end;
    select c.credits into v_cost from public.credit_costs c where c.action = v_action;
    if v_cost is null or not public.phone_wallet_holds(v_owner, v_cost) then
      return jsonb_build_object('ok', false, 'reason', 'credits');
    end if;
    begin
      -- Named by this very try: what is given back when buying fails is this, and nothing else.
      v_spent := public.credits_spend(p_org, null, p_user, v_action, 1, 'number:' || v_id::text || ':first', 'Phone number ' || p_number, 'charge');
      if not coalesce((v_spent->>'ok')::boolean, false) or coalesce((v_spent->>'owed')::numeric, 0) > 0 or coalesce((v_spent->>'charged')::numeric, 0) < v_cost then
        raise exception 'the month of a number was not taken in full';
      end if;
    exception when others then
      return jsonb_build_object('ok', false, 'reason', 'credits');
    end;
  end if;

  insert into public.org_phone_numbers (id, organization_id, number, country, provider_sid, status, bought_by, bought_at, paid_until)
    values (v_id, p_org, p_number, p_country, null, 'pending', p_user, now(), now() + interval '1 month');
  return jsonb_build_object('ok', true, 'id', v_id, 'paid', v_paid);
end
$$;

-- The number was bought: it is the team's from now on. True the first time.
create or replace function public.phone_number_confirm(p_id uuid, p_sid text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_sid is null or p_sid = '' then return false; end if;
  update public.org_phone_numbers set status = 'active', provider_sid = p_sid where id = p_id and status = 'pending';
  return found;
end
$$;

-- The number could not be bought: it is let go, and what it took is given back. True the first time.
create or replace function public.phone_number_cancel(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.org_phone_numbers where id = p_id and status = 'pending';
  if not found then return false; end if;
  perform public.credits_refund('number:' || p_id::text || ':first');
  return true;
end
$$;

-- The month of one number that is due, one owner at a time. Answers what happened:
--   none        nothing was due
--   included    one of the plan's own: it goes on for nothing
--   charged     a month of credits was taken (or had been taken already for this month)
--   unpaid      the team could not pay: it is paused from now (plan_gone: the plan holds no numbers any more)
--   waiting     still paused
--   releasing   paused for p_unpaid_days: marked to be given back; `sid` is its id at the phone company
create or replace function public.phone_number_settle(p_id uuid, p_unpaid_days integer default 7)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v record;
  v_owner uuid;
  v_plan jsonb;
  v_may boolean;
  v_next timestamptz;
  v_action text;
  v_cost numeric;
  v_ref text;
  v_spent jsonb;
  v_paid boolean := false;
begin
  select n.organization_id into v from public.org_phone_numbers n where n.id = p_id;
  if not found then return jsonb_build_object('state', 'none'); end if;
  v_owner := public.plan_owner_of(v.organization_id::text);
  if v_owner is not null then
    perform pg_advisory_xact_lock(hashtextextended('phone_numbers:' || v_owner::text, 0));
  end if;

  -- Read again behind the lock: another run may just have settled it.
  select n.organization_id, n.number, n.country, n.status, n.paid_until, n.unpaid_since, n.provider_sid into v
    from public.org_phone_numbers n where n.id = p_id for update;
  if not found or v.status not in ('active', 'unpaid') or v.paid_until > now() then
    return jsonb_build_object('state', 'none');
  end if;

  v_plan := public.phone_numbers_plan(v.organization_id);
  v_may := coalesce((v_plan->>'may_buy')::boolean, false);
  -- A number that was paused starts its month the day it is paid again.
  v_next := (case when v.status = 'unpaid' then now() else v.paid_until end) + interval '1 month';

  if v_may and public.phone_number_included(p_id) then
    update public.org_phone_numbers set status = 'active', paid_until = v_next, unpaid_since = null where id = p_id;
    return jsonb_build_object('state', 'included');
  end if;

  if v_may and v_owner is not null then
    v_action := case v.country when 'GB' then 'phone_number_month_uk' else 'phone_number_month_us' end;
    -- Named by the number and the month, so the same month is never taken twice.
    v_ref := 'number:' || p_id::text || ':' || to_char(v.paid_until at time zone 'UTC', 'YYYY-MM-DD');
    select c.credits into v_cost from public.credit_costs c where c.action = v_action;
    if exists (select 1 from public.credit_ledger l where l.ref = v_ref and l.kind = 'spend') then
      -- Taken already, by a run that could not write it down.
      v_paid := true;
    elsif v_cost is not null and public.phone_wallet_holds(v_owner, v_cost) then
      begin
        v_spent := public.credits_spend(v.organization_id, null, null, v_action, 1, v_ref, 'Phone number ' || v.number, 'charge');
        if not coalesce((v_spent->>'ok')::boolean, false) or coalesce((v_spent->>'owed')::numeric, 0) > 0 or coalesce((v_spent->>'charged')::numeric, 0) < v_cost then
          raise exception 'the month of a number was not taken in full';
        end if;
        v_paid := true;
      exception when others then
        v_paid := false;
      end;
    end if;
  end if;

  if v_paid then
    update public.org_phone_numbers set status = 'active', paid_until = v_next, unpaid_since = null where id = p_id;
    return jsonb_build_object('state', 'charged');
  end if;

  if v.status = 'active' then
    update public.org_phone_numbers set status = 'unpaid', unpaid_since = now() where id = p_id;
    return jsonb_build_object('state', 'unpaid', 'plan_gone', not v_may);
  end if;
  if v.unpaid_since is not null and v.unpaid_since <= now() - make_interval(days => greatest(coalesce(p_unpaid_days, 7), 1)) then
    update public.org_phone_numbers set status = 'releasing' where id = p_id;
    return jsonb_build_object('state', 'releasing', 'sid', v.provider_sid, 'plan_gone', not v_may);
  end if;
  return jsonb_build_object('state', 'waiting');
end
$$;

revoke all on function public.phone_numbers_plan(uuid) from public, anon, authenticated;
revoke all on function public.phone_number_included(uuid) from public, anon, authenticated;
revoke all on function public.phone_wallet_holds(uuid, numeric) from public, anon, authenticated;
revoke all on function public.phone_number_reserve(uuid, uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.phone_number_confirm(uuid, text) from public, anon, authenticated;
revoke all on function public.phone_number_cancel(uuid) from public, anon, authenticated;
revoke all on function public.phone_number_settle(uuid, integer) from public, anon, authenticated;
grant execute on function public.phone_numbers_plan(uuid) to service_role;
grant execute on function public.phone_number_included(uuid) to service_role;
grant execute on function public.phone_wallet_holds(uuid, numeric) to service_role;
grant execute on function public.phone_number_reserve(uuid, uuid, text, text, integer) to service_role;
grant execute on function public.phone_number_confirm(uuid, text) to service_role;
grant execute on function public.phone_number_cancel(uuid) to service_role;
grant execute on function public.phone_number_settle(uuid, integer) to service_role;

notify pgrst, 'reload schema';
