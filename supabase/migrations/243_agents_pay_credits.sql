-- 243_agents_pay_credits.sql
-- The AI agents of the CRM automation pay only with the team's credits. The
-- monthly AI budget in dollars is gone from the screens and the runner.
--
--   credit_costs   a price for the web look-up an agent may make before a
--                  step: 'ai_agent_web', 15 credits. A step itself stays at
--                  6 ('ai_agent_step', 228). A price already there is left as
--                  it is.
--   auto_runs      runs the old budget held until the first of next month
--                  (status 'waiting', waiting_on 'budget') are made due now.
--                  A run that was waiting for credits is woken too: it looks
--                  at the credits again and waits again when there are none.
--
-- The budget columns of auto_rules stay, unused. Safe to run more than once.
-- Changes nothing when credits (228) or automation (187) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.credit_costs') is null then
    raise notice 'Credits (228) are not there yet: no price was added. Run 228_credits.sql first, then this file again.';
    return;
  end if;
  execute $q$
    insert into public.credit_costs (action, credits) values
      ('ai_agent_web', 15)
    on conflict (action) do nothing
  $q$;
end
$do$;

do $do$
begin
  if to_regclass('public.auto_runs') is null then
    raise notice 'Automation (187) is not there yet: no run was woken.';
    return;
  end if;
  execute $q$
    update public.auto_runs
       set status = 'running', wake_at = now(), waiting_on = null, waiting_for = null, updated_at = now()
     where status = 'waiting' and waiting_on = 'budget'
  $q$;
end
$do$;
