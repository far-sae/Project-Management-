-- 234_credit_usage.sql
-- Where a team's credits went, for the usage page.
--
--   my_credit_usage(days)   for the signed-in person's team, over the last
--                           days (1 to 366, 30 when nothing is said): what was
--                           used, what was used and not paid for, what was
--                           bought, the use by action, by person and by day,
--                           and the last 50 lines of the ledger.
--
-- "Used" is what left the wallet without what was given back (an action that
-- failed, an email that bounced). The monthly filling of the plan and what was
-- left over at the end of a month are not in the lines: they are not use.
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

  -- Everything is read with dynamic SQL: this file may be run before the ledger exists.
  execute $q$
    with lines as (
      select l.* from public.credit_ledger l where l.owner_id = $1 and l.created_at >= $2
    ),
    used as (
      -- A spend is written as a minus, what was given back as a plus: together, what was really used.
      select l.* from lines l where l.kind in ('spend', 'refund')
    )
    select jsonb_build_object(
      'allowed', true,
      'days', $3,
      'used', coalesce((select -sum(u.credits) from used u), 0),
      'owed', coalesce((select sum(u.owed) from used u where u.kind = 'spend'), 0),
      'bought', coalesce((select sum(l.topup_delta) from lines l where l.kind = 'grant' and l.topup_delta > 0), 0),
      'byAction', coalesce((
        select jsonb_agg(jsonb_build_object('action', a.action, 'credits', a.credits, 'units', a.units, 'times', a.times) order by a.credits desc, a.action)
        from (
          select u.action,
                 -sum(u.credits) as credits,
                 coalesce(sum(case when u.kind = 'spend' then u.units else -u.units end), 0) as units,
                 count(*) filter (where u.kind = 'spend') - count(*) filter (where u.kind = 'refund') as times
            from used u where u.action is not null
            group by u.action
            having -sum(u.credits) > 0
        ) a
      ), '[]'::jsonb),
      'byPerson', coalesce((
        select jsonb_agg(jsonb_build_object('userId', p.user_id, 'credits', p.credits) order by p.credits desc, p.user_id nulls last)
        from (
          select u.user_id, -sum(u.credits) as credits from used u group by u.user_id having -sum(u.credits) > 0
        ) p
      ), '[]'::jsonb),
      'byDay', coalesce((
        select jsonb_agg(jsonb_build_object('day', d.day, 'credits', d.credits) order by d.day)
        from (
          select to_char(u.created_at at time zone 'UTC', 'YYYY-MM-DD') as day, -sum(u.credits) as credits
            from used u group by 1 having -sum(u.credits) <> 0
        ) d
      ), '[]'::jsonb),
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object('at', r.created_at, 'kind', r.kind, 'action', r.action, 'credits', r.credits, 'userId', r.user_id, 'note', r.note) order by r.created_at desc, r.id)
        from (
          select l.* from lines l
            where l.kind in ('spend', 'refund') or (l.kind = 'grant' and l.topup_delta > 0)
            order by l.created_at desc, l.id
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
