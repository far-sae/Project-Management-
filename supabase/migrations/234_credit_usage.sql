-- 234_credit_usage.sql
-- Where a team's credits went, for the usage page.
--
--   my_credit_usage(days)   for the signed-in person's team, over the last
--                           days (1 to 366, 30 when nothing is said): what was
--                           used, how much of that was not paid for, what was
--                           bought, the use by action and by person, and the
--                           last 50 lines (the emails of a day are one line).
--
-- "Used" is each thing that was charged and not given back, at its full price:
-- also what could not be taken because the team was out of credits. What was
-- given back (an action that failed, an email that bounced) is not use. The
-- monthly filling of the plan and what was left over at the end of a month
-- are not use either.
--
-- For the owner of the team and the admins of the owner's organisations.
-- Anybody else gets { allowed: false } and nothing more. The ledger itself
-- stays closed to the browser: this function is the only way to read it.
--
-- Safe to run more than once. Before the credits (228) are there it answers
-- null.

set search_path = public;

create or replace function public.my_credit_usage(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 366);
  v_from timestamptz;
  v_out jsonb;
begin
  if v_uid is null then return null; end if;
  if to_regclass('public.credit_ledger') is null or to_regprocedure('public.credit_owner(uuid,uuid,uuid)') is null then return null; end if;
  v_owner := public.credit_owner(null, null, v_uid);
  if v_owner is null then return null; end if;

  -- The owner, or an admin of one of the owner's organisations.
  if v_owner <> v_uid and not exists (
    select 1
      from public.organizations o,
           jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
      where o.owner_id::text = v_owner::text
        and m->>'userId' = v_uid::text
        and m->>'role' = 'admin'
        and coalesce(m->>'status', 'active') not in ('removed', 'invited')
  ) then
    return jsonb_build_object('allowed', false);
  end if;

  v_from := now() - make_interval(days => v_days);

  -- Read with dynamic SQL: this file may be run before the ledger exists.
  --
  -- What counts as use is each thing that was charged and not given back, at its full price:
  -- what was taken for it and what could not be taken (the team was out of credits). A charge
  -- that was given back is left out whole, whenever the giving back came, so no sum can go
  -- below nothing and an account that never runs out is counted the same way.
  execute $q$
    with spends as (
      select l.created_at, l.action, l.user_id, coalesce(l.units, 0) as units, l.note, l.owed, (-l.credits + l.owed) as value
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'spend'
          and not exists (
            select 1 from public.credit_ledger r where r.kind = 'refund' and r.ref = l.ref and l.ref is not null
          )
    ),
    tops as (
      select l.created_at, l.topup_delta, l.note
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'grant' and l.topup_delta > 0
    )
    select jsonb_build_object(
      'allowed', true,
      'days', $3,
      'used', coalesce((select sum(s.value) from spends s), 0),
      'owed', coalesce((select sum(s.owed) from spends s), 0),
      'bought', coalesce((select sum(t.topup_delta) from tops t), 0),
      'byAction', coalesce((
        select jsonb_agg(jsonb_build_object('action', a.action, 'credits', a.credits, 'units', a.units, 'times', a.times) order by a.credits desc, a.action)
        from (
          select s.action, sum(s.value) as credits, sum(s.units) as units, count(*) as times
            from spends s where s.action is not null group by s.action having sum(s.value) > 0
        ) a
      ), '[]'::jsonb),
      'byPerson', coalesce((
        select jsonb_agg(jsonb_build_object('userId', p.user_id, 'credits', p.credits) order by p.credits desc, p.user_id nulls last)
        from (
          select s.user_id, sum(s.value) as credits from spends s group by s.user_id having sum(s.value) > 0
        ) p
      ), '[]'::jsonb),
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'at', r.at, 'kind', r.kind, 'action', r.action, 'credits', r.credits, 'owed', r.owed, 'times', r.times, 'userId', r.user_id, 'note', r.note
               ) order by r.at desc)
        from (
          select * from (
            -- A campaign is one charge for each email: the emails of a day are one line.
            select max(s.created_at) as at, 'spend'::text as kind, 'email_sent'::text as action, sum(s.value) as credits, sum(s.owed) as owed,
                   count(*) as times, null::uuid as user_id, null::text as note
              from spends s where s.action = 'email_sent'
              group by to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD')
            union all
            select s.created_at, 'spend', s.action, s.value, s.owed, 1, s.user_id, s.note
              from spends s where s.action is distinct from 'email_sent'
            union all
            select t.created_at, 'grant', null, t.topup_delta, 0, 1, null, t.note from tops t
          ) every_line
          order by every_line.at desc
          limit 50
        ) r
      ), '[]'::jsonb)
    )
  $q$ into v_out using v_owner, v_from, v_days;
  return v_out;
end
$$;

revoke all on function public.my_credit_usage(integer) from public, anon;
grant execute on function public.my_credit_usage(integer) to authenticated, service_role;

notify pgrst, 'reload schema';
