-- 287: more reminders, on the groundwork of 285 (reminder_log, claim_reminder,
-- notification_email_types). What this file adds to the database:
--
--   crm_meetings.remind_lead  the switch "Remind the lead by email" of one
--                             meeting planned by hand. Off unless somebody
--                             ticks it. Only then does the lead get one email
--                             the day before (api/_automation/meetingReminders.ts).
--
-- Everything else the new reminders need is read by the server from tables
-- that are already there (api/_reminders).
--
-- Until this file is run the app works as before: the switch is not offered,
-- and nothing new is written by the database.
--
-- Safe to run more than once.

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
