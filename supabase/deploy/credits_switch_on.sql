-- credits_switch_on.sql
-- Starts refusing actions a team cannot pay for.
--
-- Until this is run, credits are only counted: an action goes ahead also when
-- the team has none left. Run it once people can buy top-ups (the payment
-- functions are deployed and one test top-up has arrived in a wallet).
--
-- So that nobody starts at nothing, every team is first given a full month of
-- its plan's credits: the month of every wallet is ended now, and its next use
-- starts a new one. Top-up credits are not touched.
--
-- It also opens Find leads: from then on every team can use Find leads and
-- pays with its own credits. Before, only the teams named in the server
-- setting LEADS_ALLOWED_ORGS could.
--
-- And it opens calling (and buying phone numbers): from then on every team can
-- call the US and the UK, paying with its own credits. A call starts only when
-- the team holds the credits for its first 5 minutes, and a team makes at most
-- 100 calls and 300 minutes in a day. Before, only the teams named in the
-- server setting TWILIO_ALLOWED_ORGS could (with no list, only the teams of the
-- people who run the site).
--
-- Not a part of crm_setup.sql: it is run by itself, on purpose.
-- Safe to run more than once: the second time it changes nothing.

do $do$
begin
  if to_regclass('public.credit_settings') is null or to_regclass('public.credit_wallets') is null then
    raise notice 'Credits are not set up yet: run crm_setup.sql first.';
    return;
  end if;
  if exists (select 1 from public.credit_settings where id = 1 and enforce) then
    raise notice 'Refusing for credits is switched on already. Nothing was changed.';
    return;
  end if;
  update public.credit_wallets set period_end = now(), updated_at = now();
  insert into public.credit_settings (id, enforce) values (1, true)
    on conflict (id) do update set enforce = true;
  raise notice 'Done: every team starts a full month of plan credits, an action that cannot be paid for is now refused, every team can use Find leads with its own credits, and every team can call.';
end
$do$;
