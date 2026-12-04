-- 230_plans_and_seats.sql
-- What a plan lets a team have, held by the database: seats, projects and
-- mailboxes. Also extra seats, top-ups, and telling the owner about credits.
--
-- Until now the limits of a plan were looked at by the page only, and the
-- page let the owner and every member through. Here they are rules of the
-- tables themselves, so every way of adding a person, a project or a mailbox
-- meets them.
--
--   plan_limits      seats, projects and mailboxes of each plan (empty = no limit)
--   billing_events   the events the payment provider has sent, so that each is
--                    acted on once however often it is sent
--
-- Nobody who is in a team already is ever removed by a limit. A limit refuses
-- adding only: a team that is over its limit (an old team on the free plan, a
-- plan that was made smaller) can still lose a member or change a role.
--
-- Seats: the owner and everybody in the member lists of the organisations they
-- own, each person once. An invitation that is waiting holds a seat, so that
-- an invited person always finds their seat free. Bought seats
-- (subscriptions.extra_seats) are added to the plan's own.
--
-- An account with lifetime access has no limits.
--
-- Safe to run more than once. A limit that was changed by hand is kept. It
-- changes nothing when the credits of 228 are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.credit_wallets') is null or to_regclass('public.organizations') is null or to_regclass('public.subscriptions') is null then
    raise notice 'Credits (228) are not there yet: plans and seats were not set up. Run 228_credits.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.plan_limits (
      tier text primary key,
      seats integer check (seats is null or seats >= 1),
      projects integer check (projects is null or projects >= 0),
      mailboxes integer check (mailboxes is null or mailboxes >= 0)
    )
  $q$;
  execute $q$
    create table if not exists public.billing_events (
      event_id text primary key,
      kind text,
      created_at timestamptz not null default now()
    )
  $q$;
  -- Each payment for seats, and each ended seat subscription, by its name: counted once.
  execute $q$
    create table if not exists public.seat_grants (
      ref text primary key,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'alter table public.plan_limits enable row level security';
  execute 'alter table public.billing_events enable row level security';
  execute 'alter table public.seat_grants enable row level security';
  execute 'revoke all on public.plan_limits, public.billing_events, public.seat_grants from public, anon, authenticated';
  execute 'grant all on public.plan_limits, public.billing_events, public.seat_grants to service_role';

  execute $q$
    insert into public.plan_limits (tier, seats, projects, mailboxes) values
      ('starter', 2, 3, 0),
      ('basic', 3, null, 1),
      ('advanced', 10, null, 5),
      ('premium', 25, null, 20),
      ('trial', 10, null, 5)
    on conflict (tier) do nothing
  $q$;

  execute 'alter table public.credit_wallets add column if not exists warned_80 boolean not null default false';
  execute 'alter table public.credit_wallets add column if not exists warned_100 boolean not null default false';
end
$do$;

-- The people on an owner's plan: the owner, and everybody in the member lists
-- of the organisations they own, each once. An entry in a member list is what
-- lets a person in, whatever its status says, so every entry is a seat. With
-- p_org, that organisation's list is taken as p_members instead (the list as
-- it is about to be), also when the organisation is new.
create or replace function public.plan_people(p_owner uuid, p_org text default null, p_members jsonb default null)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  select count(distinct m->>'userId')::integer into v_count
  from (
    select case when p_org is not null and o.organization_id::text = p_org then p_members else o.members end as members
      from public.organizations o
      where o.owner_id::text = p_owner::text
    union all
    select p_members
      where p_org is not null
        and not exists (select 1 from public.organizations o where o.organization_id::text = p_org)
  ) lists,
  jsonb_array_elements(case when jsonb_typeof(lists.members) = 'array' then lists.members else '[]'::jsonb end) m
  where coalesce(m->>'userId', '') not in ('', p_owner::text);
  return coalesce(v_count, 0) + 1;
end
$$;

-- Whether an email address belongs to somebody who is in one of the owner's teams already.
create or replace function public.plan_has_email(p_owner uuid, p_email text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if p_owner is null or v_email = '' then return false; end if;
  return exists (
    select 1
      from public.organizations o,
           jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
      where o.owner_id::text = p_owner::text
        and lower(btrim(coalesce(m->>'email', ''))) = v_email
  );
end
$$;

-- What an owner's plan allows and what is used of it.
create or replace function public.plan_usage(p_owner uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tier text;
  v_seats integer;
  v_projects integer;
  v_mailboxes integer;
  v_extra integer := 0;
  v_unlimited boolean := false;
  v_limit integer;
  v_used integer;
  v_pending integer := 0;
  v_projects_used integer := 0;
  v_mailboxes_used integer := 0;
begin
  if p_owner is null then return null; end if;
  v_tier := public.credit_tier(p_owner);
  select l.seats, l.projects, l.mailboxes into v_seats, v_projects, v_mailboxes from public.plan_limits l where l.tier = v_tier;

  select coalesce(s.extra_seats, 0),
         coalesce(s.status = 'active' and s.stripe_subscription_id is null and s.current_period_end > timestamptz '2090-01-01', false)
    into v_extra, v_unlimited
    from public.subscriptions s where s.user_id::text = p_owner::text limit 1;
  v_extra := greatest(coalesce(v_extra, 0), 0);
  v_unlimited := coalesce(v_unlimited, false);

  if v_unlimited then
    v_seats := null; v_projects := null; v_mailboxes := null;
  end if;
  v_limit := v_seats + v_extra;

  v_used := public.plan_people(p_owner);

  if to_regclass('public.invitations') is not null then
    select count(distinct lower(btrim(i.email)))::integer into v_pending
      from public.invitations i
      join public.organizations o on o.organization_id::text = i.organization_id::text
      where o.owner_id::text = p_owner::text
        and i.status = 'pending'
        and (i.expires_at is null or i.expires_at > now())
        -- Somebody of the team who is asked into one more project has their seat already.
        and not public.plan_has_email(p_owner, i.email);
  end if;
  if to_regclass('public.projects') is not null then
    select count(*)::integer into v_projects_used
      from public.projects p
      join public.organizations o on o.organization_id::text = p.organization_id::text
      where o.owner_id::text = p_owner::text;
  end if;
  if to_regclass('public.email_accounts') is not null then
    select count(*)::integer into v_mailboxes_used
      from public.email_accounts a
      join public.organizations o on o.organization_id::text = a.organization_id::text
      where o.owner_id::text = p_owner::text;
  end if;

  return jsonb_build_object(
    'tier', v_tier,
    'unlimited', v_unlimited,
    'seats', jsonb_build_object(
      'limit', v_limit, 'extra', v_extra, 'used', v_used, 'pending', coalesce(v_pending, 0),
      'left', case when v_limit is null then null else greatest(v_limit - v_used - coalesce(v_pending, 0), 0) end
    ),
    'projects', jsonb_build_object('limit', v_projects, 'used', coalesce(v_projects_used, 0)),
    'mailboxes', jsonb_build_object('limit', v_mailboxes, 'used', coalesce(v_mailboxes_used, 0))
  );
end
$$;

-- The owner of an organisation, or null.
create or replace function public.plan_owner_of(p_organization text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
begin
  if p_organization is null then return null; end if;
  select o.owner_id::text::uuid into v_owner from public.organizations o
    where o.organization_id::text = p_organization and o.owner_id is not null limit 1;
  return v_owner;
end
$$;

-- For the page: the plan of the signed-in person's team, and what is used of it.
create or replace function public.my_plan()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then return null; end if;
  return public.plan_usage(public.credit_owner(null, null, v_uid));
end
$$;

-- For the page, before it asks people in: how many of these addresses would be
-- a new person on the plan (not in the team, not waiting already), each once.
create or replace function public.my_plan_new_people(p_emails text[])
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_count integer;
begin
  if v_uid is null or p_emails is null then return 0; end if;
  v_owner := public.credit_owner(null, null, v_uid);
  select count(distinct lower(btrim(e)))::integer into v_count
    from unnest(p_emails) e
    where btrim(coalesce(e, '')) <> ''
      and not public.plan_has_email(v_owner, e)
      and not exists (
        select 1 from public.invitations i
          join public.organizations o on o.organization_id::text = i.organization_id::text
          where o.owner_id::text = v_owner::text
            and i.status = 'pending'
            and (i.expires_at is null or i.expires_at > now())
            and lower(btrim(i.email)) = lower(btrim(e))
      );
  return coalesce(v_count, 0);
end
$$;

-- For somebody who was invited: is that team's plan full? Says yes or no, and nothing else about the team.
create or replace function public.team_is_full(p_organization uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_use jsonb;
begin
  if auth.uid() is null then return false; end if;
  v_owner := public.plan_owner_of(p_organization::text);
  if v_owner is null then return false; end if;
  v_use := public.plan_usage(v_owner);
  if (v_use->'seats'->>'limit') is null then return false; end if;
  return (v_use->'seats'->>'used')::integer >= (v_use->'seats'->>'limit')::integer;
end
$$;

-- ── The rules ────────────────────────────────────────────────────────────

-- A member list may change in any way that does not make the plan's people
-- more than it has seats for: growing past the seats is refused.
create or replace function public.plan_guard_members()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_use jsonb;
  v_limit integer;
  v_before integer;
  v_after integer;
begin
  if new.owner_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.members is not distinct from old.members then return new; end if;
  v_owner := new.owner_id::text::uuid;
  v_use := public.plan_usage(v_owner);
  if (v_use->'seats'->>'limit') is null then return new; end if;
  v_limit := (v_use->'seats'->>'limit')::integer;
  v_before := (v_use->'seats'->>'used')::integer;
  v_after := public.plan_people(v_owner, new.organization_id::text, new.members);
  if v_after > v_before and v_after > v_limit then
    raise exception 'seat_limit' using errcode = 'P0001';
  end if;
  return new;
end
$$;

-- An invitation holds a seat while it waits, so it is refused when none is left.
-- A person holds one seat: asking somebody who waits already, or who is in
-- the team, into one more project is never refused.
create or replace function public.plan_guard_invitation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_use jsonb;
  v_email text := lower(btrim(coalesce(new.email, '')));
begin
  if coalesce(new.status, 'pending') <> 'pending' then return new; end if;
  v_owner := public.plan_owner_of(new.organization_id::text);
  if v_owner is null then return new; end if;
  if v_email <> '' and (
    public.plan_has_email(v_owner, v_email)
    or exists (
      select 1 from public.invitations i
        join public.organizations o on o.organization_id::text = i.organization_id::text
        where o.owner_id::text = v_owner::text
          and i.status = 'pending'
          and (i.expires_at is null or i.expires_at > now())
          and lower(btrim(i.email)) = v_email
    )
  ) then
    return new;
  end if;
  v_use := public.plan_usage(v_owner);
  if (v_use->'seats'->>'limit') is null then return new; end if;
  if (v_use->'seats'->>'used')::integer + (v_use->'seats'->>'pending')::integer + 1 > (v_use->'seats'->>'limit')::integer then
    raise exception 'seat_limit' using errcode = 'P0001';
  end if;
  return new;
end
$$;

-- A project or a mailbox more than the plan allows is refused (tg_argv[0]: which).
create or replace function public.plan_guard_count()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_use jsonb;
  v_what text := tg_argv[0];
begin
  v_owner := public.plan_owner_of(new.organization_id::text);
  if v_owner is null then return new; end if;
  v_use := public.plan_usage(v_owner);
  if (v_use->v_what->>'limit') is null then return new; end if;
  if (v_use->v_what->>'used')::integer >= (v_use->v_what->>'limit')::integer then
    raise exception '%', case v_what when 'projects' then 'project_limit' else 'mailbox_limit' end using errcode = 'P0001';
  end if;
  return new;
end
$$;

do $do$
begin
  if to_regclass('public.plan_limits') is null then return; end if;

  execute 'drop trigger if exists plan_guard_members on public.organizations';
  execute 'create trigger plan_guard_members before insert or update of members on public.organizations for each row execute function public.plan_guard_members()';

  if to_regclass('public.invitations') is not null then
    execute 'drop trigger if exists plan_guard_invitation on public.invitations';
    execute 'create trigger plan_guard_invitation before insert on public.invitations for each row execute function public.plan_guard_invitation()';
  end if;
  if to_regclass('public.projects') is not null then
    execute 'drop trigger if exists plan_guard_projects on public.projects';
    execute $q$create trigger plan_guard_projects before insert on public.projects for each row execute function public.plan_guard_count('projects')$q$;
  end if;
  if to_regclass('public.email_accounts') is not null then
    execute 'drop trigger if exists plan_guard_mailboxes on public.email_accounts';
    execute $q$create trigger plan_guard_mailboxes before insert on public.email_accounts for each row execute function public.plan_guard_count('mailboxes')$q$;
  end if;
end
$do$;

-- ── Bought seats ─────────────────────────────────────────────────────────

-- p_ref names the payment (or the ended seat subscription). With it, the same
-- one is counted once however often the payment provider tells us about it.
drop function if exists public.subscription_add_seats(uuid, integer);
drop function if exists public.subscription_remove_seats(uuid, integer);

create or replace function public.subscription_add_seats(p_user uuid, p_count integer, p_ref text default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now integer;
  v_new integer;
begin
  if p_user is null or p_count is null or p_count < 1 then
    raise exception 'seats need a person and a number above zero';
  end if;
  if coalesce(p_ref, '') <> '' then
    insert into public.seat_grants (ref) values (p_ref) on conflict (ref) do nothing;
    get diagnostics v_new = row_count;
    if v_new = 0 then
      select coalesce(s.extra_seats, 0) into v_now from public.subscriptions s where s.user_id::text = p_user::text limit 1;
      return coalesce(v_now, 0);
    end if;
  end if;
  update public.subscriptions
    set extra_seats = greatest(coalesce(extra_seats, 0), 0) + p_count, updated_at = now()
    where user_id::text = p_user::text
    returning extra_seats into v_now;
  -- Nothing to add them to: said out loud, so the payment is not written off as given.
  if not found and coalesce(p_ref, '') <> '' then
    raise exception 'no plan to add seats to';
  end if;
  return coalesce(v_now, 0);
end
$$;

create or replace function public.subscription_remove_seats(p_user uuid, p_count integer, p_ref text default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now integer;
  v_new integer;
begin
  if p_user is null or p_count is null or p_count < 1 then
    raise exception 'seats need a person and a number above zero';
  end if;
  if coalesce(p_ref, '') <> '' then
    insert into public.seat_grants (ref) values (p_ref) on conflict (ref) do nothing;
    get diagnostics v_new = row_count;
    if v_new = 0 then
      select coalesce(s.extra_seats, 0) into v_now from public.subscriptions s where s.user_id::text = p_user::text limit 1;
      return coalesce(v_now, 0);
    end if;
  end if;
  update public.subscriptions
    set extra_seats = greatest(coalesce(extra_seats, 0) - p_count, 0), updated_at = now()
    where user_id::text = p_user::text
    returning extra_seats into v_now;
  return coalesce(v_now, 0);
end
$$;

-- ── What the payment provider tells us, acted on once ────────────────────

-- Writes an event down as done. True the first time, false ever after.
create or replace function public.billing_event_once(p_id text, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_new integer;
begin
  if p_id is null or p_id = '' then return false; end if;
  insert into public.billing_events (event_id, kind) values (p_id, p_kind) on conflict (event_id) do nothing;
  get diagnostics v_new = row_count;
  return v_new > 0;
end
$$;

-- (An earlier draft un-wrote an event that failed. Events are now written down only once they
-- are done, so there is nothing to forget.)
drop function if exists public.billing_event_forget(text);

-- Bought credits, for the team of the person who bought them. Once for each purchase.
create or replace function public.credits_topup_for_user(p_user uuid, p_credits numeric, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user is null then raise exception 'a top-up needs the person who bought it'; end if;
  return public.credits_grant_topup(public.credit_owner(null, null, p_user), p_credits, p_ref);
end
$$;

-- ── Telling the owner about their credits ────────────────────────────────

-- Once in a month of the plan when 80% of the plan credits are used, and once
-- when nothing is left at all (plan and top-up). A notice that cannot be
-- written never stands in the way of what was being paid for.
create or replace function public.credit_wallet_notices()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_title text;
  v_message text;
begin
  if new.period_start is distinct from old.period_start then
    new.warned_80 := false;
    new.warned_100 := false;
  end if;
  if new.unlimited then return new; end if;
  if not (new.plan_credits < old.plan_credits or new.topup_credits < old.topup_credits) then return new; end if;

  if not new.warned_80 and new.plan_grant > 0 and (new.plan_grant - new.plan_credits) >= 0.8 * new.plan_grant then
    new.warned_80 := true;
    v_title := '80% of this month''s credits are used';
    v_message := 'Your team has used most of this month''s plan credits. Top up to keep everything running.';
    begin
      if to_regclass('public.notifications') is not null then
        insert into public.notifications (user_id, type, title, message, read, link)
          values (new.owner_id, 'credits', v_title, v_message, false, '/settings?tab=subscription');
      end if;
    exception when others then
      null;
    end;
  end if;

  if not new.warned_100 and new.plan_credits + new.topup_credits <= 0 then
    new.warned_100 := true;
    begin
      if to_regclass('public.notifications') is not null then
        insert into public.notifications (user_id, type, title, message, read, link)
          values (new.owner_id, 'credits', 'Your team is out of credits', 'Top up to continue.', false, '/settings?tab=subscription');
      end if;
    exception when others then
      null;
    end;
  end if;
  return new;
end
$$;

do $do$
begin
  if to_regclass('public.credit_wallets') is null then return; end if;
  execute 'drop trigger if exists credit_wallet_notices on public.credit_wallets';
  execute 'create trigger credit_wallet_notices before update on public.credit_wallets for each row execute function public.credit_wallet_notices()';
end
$do$;

revoke all on function public.plan_people(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.plan_usage(uuid) from public, anon, authenticated;
revoke all on function public.plan_owner_of(text) from public, anon, authenticated;
revoke all on function public.plan_guard_members() from public, anon, authenticated;
revoke all on function public.plan_guard_invitation() from public, anon, authenticated;
revoke all on function public.plan_guard_count() from public, anon, authenticated;
revoke all on function public.subscription_add_seats(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.subscription_remove_seats(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.plan_has_email(uuid, text) from public, anon, authenticated;
revoke all on function public.my_plan_new_people(text[]) from public, anon;
revoke all on function public.billing_event_once(text, text) from public, anon, authenticated;
revoke all on function public.credits_topup_for_user(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.credit_wallet_notices() from public, anon, authenticated;
revoke all on function public.my_plan() from public, anon;
revoke all on function public.team_is_full(uuid) from public, anon;
grant execute on function public.plan_people(uuid, text, jsonb) to service_role;
grant execute on function public.plan_usage(uuid) to service_role;
grant execute on function public.plan_owner_of(text) to service_role;
grant execute on function public.subscription_add_seats(uuid, integer, text) to service_role;
grant execute on function public.subscription_remove_seats(uuid, integer, text) to service_role;
grant execute on function public.plan_has_email(uuid, text) to service_role;
grant execute on function public.my_plan_new_people(text[]) to authenticated, service_role;
grant execute on function public.billing_event_once(text, text) to service_role;
grant execute on function public.credits_topup_for_user(uuid, numeric, text) to service_role;
grant execute on function public.my_plan() to authenticated, service_role;
grant execute on function public.team_is_full(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
