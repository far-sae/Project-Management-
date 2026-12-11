-- 287: more reminders, on the groundwork of 285 (reminder_log, claim_reminder,
-- notification_email_types). What this file adds to the database:
--
--   crm_meetings.remind_lead  the switch "Remind the lead by email" of one
--                             meeting planned by hand. Off unless somebody
--                             ticks it. Only then does the lead get one email
--                             the day before (api/_automation/meetingReminders.ts).
--
--   notification_email_types  two more rows: social media alerts under their
--                             own switch, and "out of credits", which is
--                             always sent (the key 'always' is no person's
--                             switch).
--
--   reminder_notify()         the one way the database tells a person
--                             something: it reads the person's own switch
--                             and writes the bell row; the email follows by
--                             itself (285).
--   hr_deciders()             who decides in HR: the owner, and the active
--                             members and admins who were given HR
--                             (the same people has_hr_access lets in, 254).
--
--   leave_requests            a notice to the people who decide when leave is
--                             asked for, and to the person when it is decided.
--   payroll_runs              "Your payslip is ready" to everybody on a pay
--                             run when it is finalised (or marked paid), once
--                             per person per run.
--   credit_wallets            the two credit notices (80% used, out of
--                             credits) are now emailed too, and go to the
--                             admins as well as the owner. "Out of credits"
--                             is always sent; the 80% warning obeys the
--                             switch "Money alerts".
--
-- A notice here never decides anything: no leave is approved, no pay run is
-- changed and nothing is topped up by this file.
--
-- Every other new reminder is read by the server from tables that are
-- already there (api/_reminders).
--
-- Until this file is run the app works as before: the switch on a meeting is
-- not offered, and nothing new is written by the database.
--
-- Safe to run more than once. It needs 285 for the emails and for the
-- payslip notice; without 285 the bell rows are still written.

set search_path = public;

-- ── a meeting's reminder for the lead ───────────────────────────────────────

do $$
begin
  if to_regclass('public.crm_meetings') is null then
    return;
  end if;
  -- The people who may change a meeting may change its switch: the table's own row rules (221) cover the column.
  alter table public.crm_meetings add column if not exists remind_lead boolean not null default false;
end;
$$;

-- ── which notices are emailed ───────────────────────────────────────────────

-- The same list as api/_reminders/shared/types.ts (a test keeps them the same).
do $$
begin
  if to_regclass('public.notification_email_types') is null then
    return;
  end if;
  insert into public.notification_email_types (type, pref_key) values
  ('social_alert', 'socialAlerts'),
  ('credits_out', 'always')
  on conflict (type) do update set pref_key = excluded.pref_key;
end;
$$;

-- ── a person's switches ─────────────────────────────────────────────────────

-- One more switch (social media alerts) in what somebody with no saved
-- choices gets. A key that is missing counts as on everywhere.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'notification_preferences'
  ) then
    return;
  end if;

  execute $f$
    create or replace function public.get_notification_preferences(p_user_id uuid)
    returns jsonb
    language sql
    stable
    security definer
    set search_path = public
    as $fn$
      select coalesce(
        (select notification_preferences from public.user_profiles where id = p_user_id),
        '{
          "email": true,
          "push": true,
          "taskAssigned": true,
          "taskCompleted": true,
          "projectUpdates": true,
          "projectChatMessage": true,
          "crmReminders": true,
          "hrReminders": true,
          "moneyAlerts": true,
          "socialAlerts": true,
          "dailySummary": true
        }'::jsonb
      );
    $fn$
  $f$;
  execute 'revoke all on function public.get_notification_preferences(uuid) from public';
  execute 'grant execute on function public.get_notification_preferences(uuid) to authenticated, service_role';
end;
$$;

-- ── telling a person, from the database ─────────────────────────────────────

-- Writes one notice for one person. With p_pref (a key of the person's
-- notification settings) nothing is written when they switched that kind
-- off; a key that is missing counts as on. True when the notice was written.
create or replace function public.reminder_notify(p_user uuid, p_type text, p_title text, p_message text, p_link text, p_pref text default null)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prefs jsonb;
begin
  if p_user is null or to_regclass('public.notifications') is null then
    return false;
  end if;
  if p_pref is not null then
    begin
      execute 'select notification_preferences from public.user_profiles where id = $1' into v_prefs using p_user;
    exception when others then
      v_prefs := null;
    end;
    if v_prefs ->> p_pref = 'false' then
      return false;
    end if;
  end if;
  insert into public.notifications (user_id, type, title, message, read, link)
  values (p_user, p_type, left(p_title, 200), left(p_message, 1000), false, p_link);
  return true;
end;
$$;

revoke all on function public.reminder_notify(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.reminder_notify(uuid, text, text, text, text, text) to service_role;

-- The people who decide in HR for an organisation: the owner, and the active
-- members and admins who were given HR at this level ('use': leave, clock-outs
-- and time fixes; 'manage': expenses and pay too). As has_hr_access (254),
-- for a caller that is not the person.
create or replace function public.hr_deciders(p_org uuid, p_level text default 'use')
returns setof uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return query
    select o.owner_id from public.organizations o
     where o.organization_id = p_org and o.owner_id is not null;
  if to_regclass('public.org_member_access') is null then
    return;
  end if;
  return query execute $q$
    select a.user_id
      from public.org_member_access a
      join public.organizations o on o.organization_id = a.organization_id
     where a.organization_id = $1
       and a.area = 'hr'
       and (a.level = 'manage' or ($2 = 'use' and a.level = 'use'))
       and a.user_id is distinct from o.owner_id
       and exists (
         select 1 from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where (m->>'userId') = a.user_id::text
            and coalesce(m->>'status', 'active') = 'active'
            and (m->>'role') in ('member', 'admin')
       )
  $q$ using p_org, p_level;
end;
$$;

revoke all on function public.hr_deciders(uuid, text) from public, anon, authenticated;
grant execute on function public.hr_deciders(uuid, text) to service_role;

-- ── leave: asked for, and decided ───────────────────────────────────────────

do $$
begin
  if to_regclass('public.leave_requests') is null then
    return;
  end if;

  execute $q$
    create or replace function public.leave_requests_notify()
    returns trigger
    language plpgsql
    security definer
    set search_path = public, pg_temp
    as $f$
    declare
      v_who uuid;
      v_name text;
      v_days text;
      v_actor uuid := auth.uid();
    begin
      -- A notice that cannot be written never stands in the way of the leave itself.
      begin
        v_days := to_char(new.start_date, 'FMDD Mon YYYY')
          || case when new.end_date is distinct from new.start_date then ' to ' || to_char(new.end_date, 'FMDD Mon YYYY') else '' end;

        if tg_op = 'INSERT' and new.status = 'pending' then
          select coalesce(nullif(btrim(m->>'displayName'), ''), nullif(btrim(m->>'name'), ''), 'A team member')
            into v_name
            from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
           where o.organization_id = new.organization_id and (m->>'userId') = new.user_id::text
           limit 1;
          v_name := coalesce(v_name, 'A team member');
          -- To the people who decide: never the person themself, never whoever just wrote the request.
          for v_who in select d from public.hr_deciders(new.organization_id, 'use') d loop
            if v_who is distinct from new.user_id and v_who is distinct from v_actor then
              perform public.reminder_notify(v_who, 'hr_reminder', 'Leave request to decide',
                v_name || ' asks for leave: ' || v_days || '.', '/hr?tab=leave', 'hrReminders');
            end if;
          end loop;

        elsif tg_op = 'INSERT' and new.status = 'approved' then
          -- Leave somebody else wrote down for the person, already approved.
          if new.user_id is distinct from v_actor then
            perform public.reminder_notify(new.user_id, 'hr_reminder', 'Leave recorded for you',
              'Leave was recorded for you: ' || v_days || '.', '/hr?tab=me&me=leave', null);
          end if;

        elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status in ('approved', 'rejected') then
          -- To the person who asked, unless they decided it themself (the owner's own leave).
          if new.user_id is distinct from v_actor then
            perform public.reminder_notify(new.user_id, 'hr_reminder',
              case when new.status = 'approved' then 'Leave approved' else 'Leave not approved' end,
              'Your leave (' || v_days || ') was ' || case when new.status = 'approved' then 'approved' else 'not approved' end || '.'
                || case when nullif(btrim(coalesce(new.decision_note, '')), '') is not null then ' Note: ' || left(btrim(new.decision_note), 200) else '' end,
              '/hr?tab=me&me=leave', null);
          end if;
        end if;
      exception when others then
        null;
      end;
      return new;
    end;
    $f$
  $q$;
  execute 'revoke all on function public.leave_requests_notify() from public, anon, authenticated';

  execute 'drop trigger if exists leave_requests_notify on public.leave_requests';
  execute 'create trigger leave_requests_notify after insert or update of status on public.leave_requests
    for each row execute function public.leave_requests_notify()';
end;
$$;

-- ── "Your payslip is ready" ─────────────────────────────────────────────────

do $$
begin
  if to_regclass('public.payroll_runs') is null or to_regclass('public.payroll_items') is null then
    return;
  end if;

  execute $q$
    create or replace function public.payroll_runs_payslips_ready()
    returns trigger
    language plpgsql
    security definer
    set search_path = public, pg_temp
    as $f$
    declare
      v_who uuid;
      v_actor uuid := auth.uid();
    begin
      -- A notice that cannot be written never stands in the way of the pay run.
      begin
        if new.status in ('finalized', 'paid')
           and (tg_op = 'INSERT' or old.status is distinct from new.status)
           and to_regprocedure('public.claim_reminder(text,text,uuid,text)') is not null then
          for v_who in select i.user_id from public.payroll_items i where i.run_id = new.run_id and i.user_id is not null loop
            -- Once per person per run: finalised and then paid is still one notice.
            if public.claim_reminder('payslip_ready', new.run_id::text, v_who, 'once') and v_who is distinct from v_actor then
              perform public.reminder_notify(v_who, 'hr_reminder', 'Your payslip is ready',
                'Your payslip for ' || to_char(new.period_start, 'FMDD Mon') || ' to ' || to_char(new.period_end, 'FMDD Mon YYYY') || ' is ready.',
                '/hr?tab=me&me=payslips', null);
            end if;
          end loop;
        end if;
      exception when others then
        null;
      end;
      return new;
    end;
    $f$
  $q$;
  execute 'revoke all on function public.payroll_runs_payslips_ready() from public, anon, authenticated';

  execute 'drop trigger if exists payroll_runs_payslips_ready on public.payroll_runs';
  execute 'create trigger payroll_runs_payslips_ready after insert or update of status on public.payroll_runs
    for each row execute function public.payroll_runs_payslips_ready()';
end;
$$;

-- ── credits: 80% used, and out of credits ───────────────────────────────────

-- As 230 left it (once in a month of the plan each), with three changes: the
-- notices have types that are emailed (285), "out of credits" is always sent
-- while the 80% warning obeys the switch "Money alerts", and the admins of
-- the owner's organisations are told as well as the owner. Only the owner
-- can top up, so an admin is told to ask them. Nothing is topped up here.
create or replace function public.credit_wallet_notices()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_who uuid;
  v_owner boolean;
begin
  if new.period_start is distinct from old.period_start then
    new.warned_80 := false;
    new.warned_100 := false;
  end if;
  if new.unlimited then return new; end if;
  if not (new.plan_credits < old.plan_credits or new.topup_credits < old.topup_credits) then return new; end if;

  if not new.warned_80 and new.plan_grant > 0 and (new.plan_grant - new.plan_credits) >= 0.8 * new.plan_grant then
    new.warned_80 := true;
    begin
      for v_who in select w from public.credit_wallet_people(new.owner_id) w loop
        v_owner := v_who = new.owner_id;
        perform public.reminder_notify(v_who, 'money_alert', '80% of this month''s credits are used',
          case when v_owner then 'Your team has used most of this month''s plan credits. Top up to keep everything running.'
               else 'Your team has used most of this month''s plan credits. The owner can top up to keep everything running.' end,
          case when v_owner then '/settings?tab=subscription' else '/settings?tab=credits-used' end, 'moneyAlerts');
      end loop;
    exception when others then
      null;
    end;
  end if;

  if not new.warned_100 and new.plan_credits + new.topup_credits <= 0 then
    new.warned_100 := true;
    begin
      for v_who in select w from public.credit_wallet_people(new.owner_id) w loop
        v_owner := v_who = new.owner_id;
        -- No switch stops this one: without credits the team's calls, emails and AI stop.
        perform public.reminder_notify(v_who, 'credits_out', 'Your team is out of credits',
          case when v_owner then 'Top up to continue.' else 'The owner can top up to continue.' end,
          case when v_owner then '/settings?tab=subscription' else '/settings?tab=credits-used' end, null);
      end loop;
    exception when others then
      null;
    end;
  end if;
  return new;
end
$$;

-- The people told about a wallet: its owner, and the active admins of the organisations that owner owns.
create or replace function public.credit_wallet_people(p_owner uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_owner where p_owner is not null
  union
  select (m->>'userId')::uuid
    from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
   where o.owner_id = p_owner
     and (m->>'role') = 'admin'
     and coalesce(m->>'status', 'active') = 'active'
     and (m->>'userId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
$$;

revoke all on function public.credit_wallet_people(uuid) from public, anon, authenticated;
grant execute on function public.credit_wallet_people(uuid) to service_role;
revoke all on function public.credit_wallet_notices() from public, anon, authenticated;
