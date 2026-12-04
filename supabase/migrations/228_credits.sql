-- 228_credits.sql
-- Credits: the wallet a team pays its paid actions from.
--
-- Some actions cost the site money at an outside provider (AI, calls, finding
-- leads, AI pictures and video). A plan gives a team a number of credits each
-- month; credits pay for those actions; more can be bought as top-ups.
--
--   credit_settings       one row: whether an action is refused when the team
--                         cannot pay for it (off until top-ups can be bought)
--   credit_costs          what one unit of each action costs, in credits
--   credit_plan_amounts   how many credits each plan gives each month
--   credit_wallets        one row for each paying account (the owner of an
--                         organisation): plan credits and top-up credits
--   credit_ledger         every credit that came in or went out, and why
--
-- Whose wallet: the owner's. Everybody in the owner's team spends from it.
--
-- Plan credits are set to the plan's number at the start of each month of the
-- plan; what is left is not carried over. Top-up credits never run out and are
-- spent only when the plan credits are gone.
--
-- Nothing here can be reached from the browser, except my_credits(), which
-- lets a signed-in person read their own team's balance and the costs. Credits
-- leave a wallet in one way only: credits_spend(), called by the server.
--
-- A cost or a plan amount that was changed by hand is kept: the rows are only
-- added when they are missing.
--
-- Safe to run more than once. It changes nothing when the organisations and
-- subscriptions tables have not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.organizations') is null or to_regclass('public.subscriptions') is null then
    raise notice 'The organisations or the subscriptions are not there yet: credits were not set up. Run this file again later.';
    return;
  end if;

  execute $q$
    create table if not exists public.credit_settings (
      id integer primary key default 1 check (id = 1),
      enforce boolean not null default false
    )
  $q$;
  execute $q$
    create table if not exists public.credit_costs (
      action text primary key,
      credits numeric(10,2) not null check (credits >= 0)
    )
  $q$;
  execute $q$
    create table if not exists public.credit_plan_amounts (
      tier text primary key,
      credits numeric(14,2) not null check (credits >= 0)
    )
  $q$;
  execute $q$
    create table if not exists public.credit_wallets (
      owner_id uuid primary key,
      plan_credits numeric(14,2) not null default 0 check (plan_credits >= 0),
      topup_credits numeric(14,2) not null default 0 check (topup_credits >= 0),
      plan_tier text,
      plan_grant numeric(14,2) not null default 0,
      period_start timestamptz,
      period_end timestamptz,
      unlimited boolean not null default false,
      updated_at timestamptz not null default now()
    )
  $q$;
  execute $q$
    create table if not exists public.credit_ledger (
      id uuid primary key default gen_random_uuid(),
      owner_id uuid not null,
      organization_id uuid,
      workspace_id uuid,
      user_id uuid,
      kind text not null check (kind in ('spend', 'refund', 'grant', 'expire')),
      action text,
      units numeric(14,2),
      credits numeric(14,2) not null,
      plan_delta numeric(14,2) not null default 0,
      topup_delta numeric(14,2) not null default 0,
      owed numeric(14,2) not null default 0,
      ref text,
      note text,
      created_at timestamptz not null default now()
    )
  $q$;
  execute $q$create unique index if not exists idx_credit_ledger_spend_ref on public.credit_ledger(ref) where kind = 'spend' and ref is not null$q$;
  execute $q$create unique index if not exists idx_credit_ledger_refund_ref on public.credit_ledger(ref) where kind = 'refund' and ref is not null$q$;
  execute $q$create unique index if not exists idx_credit_ledger_grant_ref on public.credit_ledger(ref) where kind = 'grant' and ref is not null$q$;
  execute 'create index if not exists idx_credit_ledger_owner on public.credit_ledger(owner_id, created_at desc)';

  execute 'alter table public.credit_settings enable row level security';
  execute 'alter table public.credit_costs enable row level security';
  execute 'alter table public.credit_plan_amounts enable row level security';
  execute 'alter table public.credit_wallets enable row level security';
  execute 'alter table public.credit_ledger enable row level security';
  execute 'revoke all on public.credit_settings, public.credit_costs, public.credit_plan_amounts, public.credit_wallets, public.credit_ledger from public, anon, authenticated';
  execute 'grant all on public.credit_settings, public.credit_costs, public.credit_plan_amounts, public.credit_wallets, public.credit_ledger to service_role';

  execute 'insert into public.credit_settings (id, enforce) values (1, false) on conflict (id) do nothing';
  execute $q$
    insert into public.credit_costs (action, credits) values
      ('ai_short', 4),
      ('ai_big', 30),
      ('ai_agent_step', 6),
      ('meeting_minute', 1),
      ('email_sent', 0.1),
      ('email_check', 1),
      ('lead_found', 40),
      ('call_minute_home', 5),
      ('call_minute_abroad', 10),
      ('social_post', 1),
      ('social_ai', 4),
      ('social_research', 20),
      ('social_picture', 10),
      ('social_video_second', 20),
      ('phone_number_month_us', 300),
      ('phone_number_month_uk', 500)
    on conflict (action) do nothing
  $q$;
  execute $q$
    insert into public.credit_plan_amounts (tier, credits) values
      ('starter', 50), ('basic', 1000), ('advanced', 5000), ('premium', 15000), ('trial', 500)
    on conflict (tier) do nothing
  $q$;
end
$do$;

-- Whose wallet pays: the owner of the organisation; or of the workspace's
-- organisation; or, for a person, of the organisation they belong to. A person
-- in no organisation pays themselves. Null when nothing was given.
--
-- "Belong to" is decided by the organisation, never by the person: they own
-- it, or its own list of members has them (not removed, and not only invited).
-- p_org and p_workspace are trusted: only the server can call this.
create or replace function public.credit_owner(p_org uuid, p_workspace uuid, p_user uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_org text;
begin
  if p_org is not null then
    select o.owner_id::text::uuid into v_owner from public.organizations o
      where o.organization_id::text = p_org::text and o.owner_id is not null limit 1;
    if v_owner is not null then return v_owner; end if;
  end if;

  if p_workspace is not null and to_regclass('public.workspaces') is not null then
    select o.owner_id::text::uuid into v_owner
      from public.workspaces w
      join public.organizations o on o.organization_id::text = w.organization_id::text
      where w.workspace_id::text = p_workspace::text and o.owner_id is not null limit 1;
    if v_owner is not null then return v_owner; end if;
  end if;

  if p_user is null then return null; end if;

  -- The organisation the person's profile names, but only when they really are
  -- in it. The profile row is the person's own to write: on its word alone,
  -- anybody could name another team and spend that team's credits.
  if to_regclass('public.user_profiles') is not null then
    select replace(up.organization_id::text, 'local-', '') into v_org
      from public.user_profiles up where up.id::text = p_user::text limit 1;
    if v_org is not null and v_org <> '' then
      select o.owner_id::text::uuid into v_owner from public.organizations o
        where o.organization_id::text = v_org and o.owner_id is not null
          and (
            o.owner_id::text = p_user::text
            or exists (
              select 1
              from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
              where m->>'userId' = p_user::text and coalesce(m->>'status', 'active') not in ('removed', 'invited')
            )
          )
        limit 1;
      if v_owner is not null then return v_owner; end if;
    end if;
  end if;

  if exists (select 1 from public.organizations o where o.owner_id::text = p_user::text) then
    return p_user;
  end if;

  select o.owner_id::text::uuid into v_owner
    from public.organizations o
    where o.owner_id is not null
      and exists (
        select 1
        from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
        where m->>'userId' = p_user::text and coalesce(m->>'status', 'active') not in ('removed', 'invited')
      )
    order by o.created_at asc
    limit 1;
  return coalesce(v_owner, p_user);
end
$$;

-- The plan an account is on right now, as far as credits go. A trial whose
-- last day has passed, a cancelled plan and no plan at all are Starter.
create or replace function public.credit_tier(p_owner uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v record;
begin
  select s.status, s.plan, s.trial_ends_at into v
    from public.subscriptions s where s.user_id::text = p_owner::text limit 1;
  if not found then return 'starter'; end if;
  if v.status = 'trial' and v.trial_ends_at is not null and v.trial_ends_at > now() then return 'trial'; end if;
  if v.status = 'active' and v.plan in ('basic', 'advanced', 'premium') then return v.plan; end if;
  return 'starter';
end
$$;

-- Makes the wallet when it is missing, and starts a new month when the old
-- one is over or the plan has changed: plan credits are set to the plan's
-- number, what was left of them is written off. Top-up credits are not touched.
create or replace function public.credits_refresh(p_owner uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_w public.credit_wallets%rowtype;
  v_sub record;
  v_has boolean;
  v_tier text;
  v_unlimited boolean;
  v_amount numeric;
  v_end timestamptz;
begin
  if p_owner is null then return; end if;
  insert into public.credit_wallets (owner_id) values (p_owner) on conflict (owner_id) do nothing;
  select * into v_w from public.credit_wallets where owner_id = p_owner for update;

  select s.status, s.trial_ends_at, s.current_period_end, s.stripe_subscription_id into v_sub
    from public.subscriptions s where s.user_id::text = p_owner::text limit 1;
  v_has := found;
  v_tier := public.credit_tier(p_owner);

  -- Lifetime access: an active plan that was given, not bought, with an end far away.
  v_unlimited := v_has and v_sub.status = 'active' and v_sub.stripe_subscription_id is null
                 and v_sub.current_period_end is not null and v_sub.current_period_end > timestamptz '2090-01-01';
  if v_w.unlimited is distinct from v_unlimited then
    update public.credit_wallets set unlimited = v_unlimited, updated_at = now() where owner_id = p_owner;
  end if;

  if v_w.plan_tier is distinct from v_tier or v_w.period_end is null or v_w.period_end <= now() then
    select c.credits into v_amount from public.credit_plan_amounts c where c.tier = v_tier;
    v_amount := coalesce(v_amount, 0);

    if v_w.plan_credits > 0 then
      insert into public.credit_ledger (owner_id, kind, credits, plan_delta, note)
        values (p_owner, 'expire', -v_w.plan_credits, -v_w.plan_credits, 'Plan credits that were not used');
    end if;

    if v_tier = 'trial' then
      v_end := v_sub.trial_ends_at;
    elsif v_has and v_sub.current_period_end is not null and v_sub.current_period_end > now() then
      v_end := least(now() + interval '1 month', v_sub.current_period_end);
    else
      v_end := now() + interval '1 month';
    end if;

    update public.credit_wallets
      set plan_credits = v_amount, plan_grant = v_amount, plan_tier = v_tier,
          period_start = now(), period_end = v_end, updated_at = now()
      where owner_id = p_owner;
    insert into public.credit_ledger (owner_id, kind, credits, plan_delta, note)
      values (p_owner, 'grant', v_amount, v_amount, 'Plan credits: ' || v_tier);
  end if;
end
$$;

-- The one way credits leave a wallet.
--
--   p_mode 'charge'  before an action: takes the credits, or refuses (ok false,
--                    nothing taken) when the team cannot pay and refusing is on
--          'settle'  for use that has already happened (the minutes of a call):
--                    takes what is there and writes down the rest as owed
--          'check'   takes nothing: says whether a charge would go through
--
-- One event is charged once: a second call with the same p_ref changes nothing.
create or replace function public.credits_spend(
  p_org uuid, p_workspace uuid, p_user uuid, p_action text, p_units numeric, p_ref text, p_note text, p_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_enforce boolean;
  v_unit numeric;
  v_cost numeric;
  v_w public.credit_wallets%rowtype;
  v_balance numeric;
  v_take numeric;
  v_plan numeric;
  v_top numeric;
  v_owed numeric;
begin
  if p_mode is null or p_mode not in ('charge', 'settle', 'check') then
    raise exception 'unknown credit mode %', p_mode;
  end if;
  v_enforce := coalesce((select s.enforce from public.credit_settings s where s.id = 1), false);

  v_owner := public.credit_owner(p_org, p_workspace, p_user);
  if v_owner is null then
    return jsonb_build_object('ok', true, 'charged', 0, 'owed', 0, 'balance', null, 'enforced', v_enforce, 'repeat', false);
  end if;

  select c.credits into v_unit from public.credit_costs c where c.action = p_action;
  if not found then
    raise exception 'unknown credit action %', p_action;
  end if;
  v_cost := round(coalesce(p_units, 1) * v_unit, 2);
  if v_cost <= 0 then
    return jsonb_build_object('ok', true, 'charged', 0, 'owed', 0, 'balance', null, 'enforced', v_enforce, 'repeat', false);
  end if;

  perform public.credits_refresh(v_owner);
  select * into v_w from public.credit_wallets where owner_id = v_owner for update;
  v_balance := v_w.plan_credits + v_w.topup_credits;

  if p_mode = 'check' then
    return jsonb_build_object('ok', v_w.unlimited or not v_enforce or v_balance >= v_cost,
                              'charged', 0, 'owed', 0, 'balance', v_balance, 'enforced', v_enforce, 'repeat', false);
  end if;

  -- The wallet is locked from here on, so two reports of one event cannot both get past this.
  if p_ref is not null and exists (select 1 from public.credit_ledger l where l.ref = p_ref and l.kind = 'spend') then
    return jsonb_build_object('ok', true, 'charged', 0, 'owed', 0, 'balance', v_balance, 'enforced', v_enforce, 'repeat', true);
  end if;

  if v_w.unlimited then
    insert into public.credit_ledger (owner_id, organization_id, workspace_id, user_id, kind, action, units, credits, ref, note)
      values (v_owner, p_org, p_workspace, p_user, 'spend', p_action, coalesce(p_units, 1), -v_cost, p_ref, p_note);
    return jsonb_build_object('ok', true, 'charged', v_cost, 'owed', 0, 'balance', v_balance, 'enforced', v_enforce, 'repeat', false);
  end if;

  if p_mode = 'charge' and v_enforce and v_balance < v_cost then
    return jsonb_build_object('ok', false, 'charged', 0, 'owed', 0, 'balance', v_balance, 'enforced', v_enforce, 'repeat', false);
  end if;

  v_take := least(v_cost, v_balance);
  v_plan := least(v_take, v_w.plan_credits);
  v_top := v_take - v_plan;
  v_owed := v_cost - v_take;

  update public.credit_wallets
    set plan_credits = plan_credits - v_plan, topup_credits = topup_credits - v_top, updated_at = now()
    where owner_id = v_owner;
  insert into public.credit_ledger (owner_id, organization_id, workspace_id, user_id, kind, action, units, credits, plan_delta, topup_delta, owed, ref, note)
    values (v_owner, p_org, p_workspace, p_user, 'spend', p_action, coalesce(p_units, 1), -v_take, -v_plan, -v_top, v_owed, p_ref, p_note);

  return jsonb_build_object('ok', true, 'charged', v_take, 'owed', v_owed, 'balance', v_balance - v_take, 'enforced', v_enforce, 'repeat', false);
end
$$;

-- Gives back what one spend took, once: for an action that failed after it was
-- charged. Top-up credits always come back. Plan credits come back only when
-- the spend was in the month the wallet is in now (last month's are gone anyway).
create or replace function public.credits_refund(p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_s public.credit_ledger%rowtype;
  v_w public.credit_wallets%rowtype;
  v_plan numeric;
  v_top numeric;
begin
  if p_ref is null then return jsonb_build_object('ok', true, 'refunded', 0); end if;
  select * into v_s from public.credit_ledger l where l.ref = p_ref and l.kind = 'spend';
  if not found then return jsonb_build_object('ok', true, 'refunded', 0); end if;

  perform public.credits_refresh(v_s.owner_id);
  select * into v_w from public.credit_wallets where owner_id = v_s.owner_id for update;
  if exists (select 1 from public.credit_ledger l where l.ref = p_ref and l.kind = 'refund') then
    return jsonb_build_object('ok', true, 'refunded', 0);
  end if;

  v_top := -v_s.topup_delta;
  v_plan := case when v_w.period_start is not null and v_s.created_at >= v_w.period_start then -v_s.plan_delta else 0 end;

  update public.credit_wallets
    set plan_credits = plan_credits + v_plan, topup_credits = topup_credits + v_top, updated_at = now()
    where owner_id = v_s.owner_id;
  insert into public.credit_ledger (owner_id, organization_id, workspace_id, user_id, kind, action, units, credits, plan_delta, topup_delta, ref, note)
    values (v_s.owner_id, v_s.organization_id, v_s.workspace_id, v_s.user_id, 'refund', v_s.action, v_s.units, v_plan + v_top, v_plan, v_top, p_ref, 'The action did not go through');

  return jsonb_build_object('ok', true, 'refunded', v_plan + v_top);
end
$$;

-- Adds bought credits to a wallet, once for each purchase (p_ref).
create or replace function public.credits_grant_topup(p_owner uuid, p_credits numeric, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_owner is null or p_credits is null or p_credits <= 0 or p_ref is null or p_ref = '' then
    raise exception 'a top-up needs an owner, a number of credits above zero and a reference';
  end if;
  perform public.credits_refresh(p_owner);
  perform 1 from public.credit_wallets where owner_id = p_owner for update;
  if exists (select 1 from public.credit_ledger l where l.ref = p_ref and l.kind = 'grant') then
    return jsonb_build_object('ok', true, 'repeat', true);
  end if;
  update public.credit_wallets set topup_credits = topup_credits + round(p_credits, 2), updated_at = now() where owner_id = p_owner;
  insert into public.credit_ledger (owner_id, kind, credits, topup_delta, ref, note)
    values (p_owner, 'grant', round(p_credits, 2), round(p_credits, 2), p_ref, 'Top-up');
  return jsonb_build_object('ok', true, 'repeat', false);
end
$$;

-- For the page: the balance of the signed-in person's team, and what things cost.
create or replace function public.my_credits()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_w public.credit_wallets%rowtype;
begin
  if v_uid is null then return null; end if;
  v_owner := public.credit_owner(null, null, v_uid);
  perform public.credits_refresh(v_owner);
  select * into v_w from public.credit_wallets where owner_id = v_owner;
  return jsonb_build_object(
    'plan', v_w.plan_credits,
    'topup', v_w.topup_credits,
    'balance', v_w.plan_credits + v_w.topup_credits,
    'planGrant', v_w.plan_grant,
    'periodEnd', v_w.period_end,
    'tier', v_w.plan_tier,
    'unlimited', v_w.unlimited,
    'enforced', coalesce((select s.enforce from public.credit_settings s where s.id = 1), false),
    'costs', coalesce((select jsonb_object_agg(c.action, c.credits) from public.credit_costs c), '{}'::jsonb)
  );
end
$$;

revoke all on function public.credit_owner(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.credit_tier(uuid) from public, anon, authenticated;
revoke all on function public.credits_refresh(uuid) from public, anon, authenticated;
revoke all on function public.credits_spend(uuid, uuid, uuid, text, numeric, text, text, text) from public, anon, authenticated;
revoke all on function public.credits_refund(text) from public, anon, authenticated;
revoke all on function public.credits_grant_topup(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.my_credits() from public, anon;
grant execute on function public.credit_owner(uuid, uuid, uuid) to service_role;
grant execute on function public.credit_tier(uuid) to service_role;
grant execute on function public.credits_refresh(uuid) to service_role;
grant execute on function public.credits_spend(uuid, uuid, uuid, text, numeric, text, text, text) to service_role;
grant execute on function public.credits_refund(text) to service_role;
grant execute on function public.credits_grant_topup(uuid, numeric, text) to service_role;
grant execute on function public.my_credits() to authenticated, service_role;

notify pgrst, 'reload schema';
