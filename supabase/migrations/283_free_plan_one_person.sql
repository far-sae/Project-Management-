-- 283: the free plan is for one person.
--
-- Starter had 2 seats; the owner made it 1 on 2026-12-12. Nobody who is in a
-- free team already is removed: a plan only refuses adding (230). A free team
-- of two keeps both people and cannot invite a third or replace one who left.
--
-- Safe to run more than once. Does nothing before 230 was run.

do $$
begin
  if to_regclass('public.plan_limits') is null then
    return;
  end if;
  update public.plan_limits set seats = 1 where tier = 'starter' and seats is distinct from 1;
end
$$;
