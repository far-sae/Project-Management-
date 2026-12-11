-- 285: reminders. The groundwork every reminder stands on, and email for
-- notices that are not about a task.
--
--   reminder_log             exactly once. One row for a kind of reminder, the
--                            thing it is about, the person and a slot (a day,
--                            a week, a moment). A reminder is sent only by the
--                            call that wrote its row (claim_reminder), so it
--                            goes out once however often the scheduled run
--                            looks, and it does not come back when the person
--                            deletes the notice in the app.
--
--   notification_email_types which notices are emailed as well as shown in the
--                            bell, and the switch of the person's own settings
--                            each one obeys (Settings, Notifications). The
--                            seven task notices are emailed as before; a notice
--                            of a type listed here is now emailed too. A new
--                            reminder adds its row here and needs nothing else
--                            from the database.
--
--   notifications.details    what the email lists under the message: groups of
--                            lines, each with the page of the app it opens
--                            (the morning summary, the deals going cold).
--
--   claim_notification_emails()
--                            also gives the notice's page (link), its lists
--                            (details) and its switch (pref_key), so the email
--                            of a reminder opens the right page and says
--                            honestly why it came.
--
--   reminder_time_zones(), reminder_people_to_serve()
--                            how the scheduled run finds the people whose
--                            morning (or Monday) has come and who were not
--                            looked at yet. The time itself is worked out by
--                            the server (api/_reminders/times.ts).
--
-- Who can do what: reminder_log and notification_email_types have row level
-- security ON and no policy, and nothing is granted to anon or authenticated.
-- Only the server (service role) reads and writes them. The functions are for
-- the service role only.
--
-- Until this file is run the app works as before: the follow-up reminders of
-- before go on, and no new reminder is sent.
--
-- Safe to run more than once.

set search_path = public;

-- ── exactly once ────────────────────────────────────────────────────────────

create table if not exists public.reminder_log (
  -- What reminder it is: 'crm_follow_up_due', 'morning', 'crm_deals_cold'.
  kind text not null check (char_length(kind) between 1 and 60),
  -- The thing it is about: a follow-up's id, a reply's id; the person's own id for a summary.
  subject_id text not null check (char_length(subject_id) between 1 and 200),
  -- The person it is for. All zeros: looked at, and there was nobody to tell.
  user_id uuid not null,
  -- When it counts for: a day '2026-12-11', a week '2026-W50', a moment, or 'once'.
  slot text not null check (char_length(slot) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (kind, subject_id, user_id, slot)
);

create index if not exists reminder_log_created_idx on public.reminder_log (created_at);

alter table public.reminder_log enable row level security;
revoke all on public.reminder_log from public, anon, authenticated;
grant all on public.reminder_log to service_role;

-- Takes the one chance to send a reminder. True only for the call that wrote
-- the row: send then, and only then.
create or replace function public.claim_reminder(p_kind text, p_subject text, p_user uuid, p_slot text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(p_kind, '')), '') is null or nullif(btrim(coalesce(p_subject, '')), '') is null
     or p_user is null or nullif(btrim(coalesce(p_slot, '')), '') is null then
    return false;
  end if;
  insert into public.reminder_log (kind, subject_id, user_id, slot)
  values (p_kind, p_subject, p_user, p_slot)
  on conflict do nothing;
  return found;
end;
$$;

revoke all on function public.claim_reminder(text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_reminder(text, text, uuid, text) to service_role;

-- ── which notices are emailed ───────────────────────────────────────────────

create table if not exists public.notification_email_types (
  type text primary key check (char_length(type) between 1 and 60),
  -- The key of user_profiles.notification_preferences that switches it off. A key that is missing there counts as on.
  pref_key text not null check (pref_key ~ '^[a-zA-Z][a-zA-Z0-9]{1,39}$'),
  created_at timestamptz not null default now()
);

alter table public.notification_email_types enable row level security;
revoke all on public.notification_email_types from public, anon, authenticated;
grant all on public.notification_email_types to service_role;

-- The same list as api/_reminders/shared/types.ts (a test keeps them the same).
insert into public.notification_email_types (type, pref_key) values
  ('crm_follow_up', 'crmReminders'),
  ('crm_lead_reply', 'crmReminders'),
  ('crm_lead_waiting', 'crmReminders'),
  ('crm_deals_cold', 'crmReminders'),
  ('daily_summary', 'dailySummary'),
  ('crm_reminder', 'crmReminders'),
  ('hr_reminder', 'hrReminders'),
  ('money_alert', 'moneyAlerts')
on conflict (type) do update set pref_key = excluded.pref_key;

-- ── what a notice carries ───────────────────────────────────────────────────

do $$
begin
  if to_regclass('public.notifications') is null then
    return;
  end if;
  -- 270 adds this one too; here so this file stands on its own.
  alter table public.notifications add column if not exists workspace_id uuid;
  alter table public.notifications add column if not exists details jsonb;
end;
$$;

-- ── queueing the email of a notice ──────────────────────────────────────────

-- As 175 left it, with one more way in: a type listed in
-- notification_email_types. Never an email about a person's own action; chat
-- messages stay in the app.
create or replace function public.notifications_enqueue_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.type in ('task_assigned', 'task_updated', 'task_completed', 'task_reminder',
                   'task_overdue', 'comment_mention', 'comment_added')
      or exists (select 1 from public.notification_email_types t where t.type = new.type))
     and (new.actor_user_id is null or new.actor_user_id <> new.user_id) then
    if new.type = 'task_updated' and new.task_id is not null then
      update public.notification_email_outbox o
        set status = 'skipped', last_error = 'superseded by a newer update'
        from public.notifications n
        where n.notification_id = o.notification_id
          and o.status = 'pending'
          and n.user_id = new.user_id
          and n.task_id = new.task_id
          and n.type = 'task_updated'
          and n.notification_id <> new.notification_id;
    end if;
    insert into public.notification_email_outbox (notification_id)
    values (new.notification_id)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.notifications_enqueue_email() from public, anon, authenticated;

-- The return type changes, so drop and make again. As 175 left it, with three
-- more columns at the end: link, details and pref_key.
drop function if exists public.claim_notification_emails(integer);

create or replace function public.claim_notification_emails(p_limit integer default 50)
returns table (
  notification_id uuid,
  type text,
  title text,
  message text,
  task_id uuid,
  project_id uuid,
  recipient_email text,
  recipient_name text,
  prefs jsonb,
  timezone text,
  task_title text,
  task_due_date timestamptz,
  task_priority text,
  task_urgent boolean,
  task_status_label text,
  project_name text,
  task_meeting_at timestamptz,
  task_meeting_minutes integer,
  link text,
  details jsonb,
  pref_key text
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  return query
  with picked as (
    select o.notification_id
    from public.notification_email_outbox o
    join public.notifications nn on nn.notification_id = o.notification_id
    where (
         o.status = 'pending'
         or (o.status = 'failed' and o.attempts < 5 and o.claimed_at < now() - interval '5 minutes')
         or (o.status = 'sending' and o.claimed_at < now() - interval '10 minutes')
      )
      -- "Task updated" waits 90 s so a burst of edits (the task form
      -- auto-saves) becomes one email about the latest state.
      and (nn.type <> 'task_updated' or o.created_at < now() - interval '90 seconds')
    order by o.created_at
    limit greatest(1, least(coalesce(p_limit, 50), 200))
    for update of o skip locked
  ),
  claimed as (
    update public.notification_email_outbox o
      set status = 'sending', attempts = o.attempts + 1, claimed_at = now()
      from picked
      where o.notification_id = picked.notification_id
      returning o.notification_id
  )
  select
    n.notification_id,
    n.type,
    n.title,
    n.message,
    n.task_id,
    n.project_id,
    coalesce(nullif(trim(up.email), ''), u.email)::text,
    coalesce(nullif(trim(up.display_name), ''), split_part(u.email, '@', 1))::text,
    coalesce(up.notification_preferences, '{}'::jsonb),
    coalesce(nullif(trim(up.timezone), ''), 'UTC')::text,
    t.title,
    t.due_date,
    t.priority,
    coalesce(t.urgent, false),
    coalesce(
      (select c->>'title' from jsonb_array_elements(coalesce(p.columns, '[]'::jsonb)) c
        where c->>'id' = t.status limit 1),
      case t.status
        when 'undefined' then 'Undefined task'
        when 'todo' then 'To-do'
        when 'inprogress' then 'On-Progress'
        when 'done' then 'Done'
        when 'needreview' then 'Need review'
        else t.status
      end
    )::text,
    p.name,
    t.meeting_starts_at,
    t.meeting_duration_minutes,
    n.link,
    n.details,
    et.pref_key
  from claimed cl
  join public.notifications n on n.notification_id = cl.notification_id
  left join auth.users u on u.id = n.user_id
  left join public.user_profiles up on up.id = n.user_id
  left join public.tasks t on t.task_id = n.task_id
  left join public.projects p on p.project_id = coalesce(n.project_id, t.project_id)
  left join public.notification_email_types et on et.type = n.type;
end;
$$;

revoke all on function public.claim_notification_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_notification_emails(integer) to service_role;

-- ── the people whose time has come ──────────────────────────────────────────

-- Every time zone people have stored, as stored ('' for none).
create or replace function public.reminder_time_zones()
returns setof text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return query select distinct coalesce(btrim(up.timezone), '') from public.user_profiles up;
end;
$$;

revoke all on function public.reminder_time_zones() from public, anon, authenticated;
grant execute on function public.reminder_time_zones() to service_role;

-- The people whose stored zone is one of p_zones ([{"zone": "Europe/London",
-- "slot": "2026-12-11"}, ...]) and who have no row of p_kind for themselves in
-- that zone's slot yet. In a steady order, so every person's turn comes.
create or replace function public.reminder_people_to_serve(p_kind text, p_zones jsonb, p_limit integer)
returns table (user_id uuid, time_zone text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(p_kind, '')), '') is null or p_zones is null or jsonb_typeof(p_zones) <> 'array' then
    return;
  end if;
  return query
    select up.id, z.zone
      from public.user_profiles up
      join jsonb_to_recordset(p_zones) as z(zone text, slot text)
        on z.zone = coalesce(btrim(up.timezone), '')
     where z.slot is not null
       and not exists (
         select 1 from public.reminder_log l
          where l.kind = p_kind and l.subject_id = up.id::text and l.user_id = up.id and l.slot = z.slot
       )
     order by up.id
     limit least(greatest(coalesce(p_limit, 0), 0), 500);
end;
$$;

revoke all on function public.reminder_people_to_serve(text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.reminder_people_to_serve(text, jsonb, integer) to service_role;

-- ── a person's switches ─────────────────────────────────────────────────────

-- The four new switches in what somebody with no saved choices gets. A key
-- that is missing counts as on everywhere, so saved choices need no change.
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
          "dailySummary": true
        }'::jsonb
      );
    $fn$
  $f$;
  execute 'revoke all on function public.get_notification_preferences(uuid) from public';
  execute 'grant execute on function public.get_notification_preferences(uuid) to authenticated, service_role';
end;
$$;

-- ── the follow-ups that were already announced ──────────────────────────────

-- Until now a follow-up's "due" notice was remembered by the notice itself.
-- The ones sent in the last days are written into the log, so the first run
-- after this file does not announce today's follow-ups a second time. The day
-- is the person's own (the written day for a follow-up with no time), exactly
-- as the server works it out. A failure here loses nothing but that courtesy.
do $$
begin
  if to_regclass('public.notifications') is null or to_regclass('public.crm_tasks') is null
     or to_regclass('public.user_profiles') is null then
    return;
  end if;
  begin
    insert into public.reminder_log (kind, subject_id, user_id, slot)
    select distinct 'crm_follow_up_due', t.id::text, n.user_id,
           'due:' || to_char(
             case when t.due_date = date_trunc('day', t.due_date at time zone 'UTC') at time zone 'UTC'
                  then (t.due_date at time zone 'UTC')::date
                  else (t.due_date at time zone coalesce(tz.name, 'UTC'))::date
             end, 'YYYY-MM-DD')
      from public.notifications n
      join public.crm_tasks t on n.link = '/crm/tasks?follow-up=' || t.id::text
      left join public.user_profiles up on up.id = n.user_id
      left join pg_timezone_names tz on tz.name = nullif(btrim(up.timezone), '')
     where n.type = 'task_reminder'
       and n.created_at > now() - interval '3 days'
       and t.due_date is not null
    on conflict do nothing;
  exception when others then
    null;
  end;
end;
$$;

-- Tell the API about the new tables, columns and functions straight away.
notify pgrst, 'reload schema';
