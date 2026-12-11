-- 281_crm_booking_form_dates_video.sql
-- Booking pages, the second part: the person who sends the link chooses what
-- people fill in and which dates can be booked, and a meeting can be a video
-- call in TaskCalendar. It adds to the tables of 277; nothing is taken away.
--
--   crm_booking_pages
--     form         what a booker fills in besides the name and the email:
--                  {"phone":"optional","company":"hidden","about":"hidden",
--                   "questions":[{"id","label","kind","required","options"}]}
--                  phone, company and about ("What is this meeting about?")
--                  are each required, optional or hidden; up to eight
--                  questions of the person's own (short text, long text, one
--                  choice, yes or no). Empty ({}) for a page saved before
--                  this: its old plain questions (the column `questions`)
--                  are then asked as optional short texts.
--     days_off     dates when nothing can be booked:
--                  [{"from":"2026-12-24","to":"2027-01-02"}]
--     extra_days   single dates with hours of their own, used on that date in
--                  place of the weekly hours:
--                  [{"date":"2026-12-19","ranges":[{"from":"10:00","to":"12:00"}]}]
--     slot_step    start times every 15, 30 or 60 minutes; empty: the
--                  meeting's own length, up to half an hour
--     daily_max    the most bookings in one day; empty: no limit
--     location_kind may now also be 'video': a video call in TaskCalendar
--
--   crm_bookings
--     location_kind may now also be 'video'
--     room_name    the call room of a video booking: crm:<workspace>:<id>
--     join_url     the link the booker joins with (the short meeting link, or
--                  the long signed one)
--     meeting_id   the meeting it is written down as (crm_meetings), so the
--                  person finds it on the lead and joins the same room. No
--                  link kept by the database: a deleted meeting changes
--                  nothing here.
--     answers      may be larger: a longer form has more answers
--
-- Who can read and write is as in 277: a person their own page; a booking is
-- written by the server only. Two meetings of one person still never overlap:
-- the unique index and the trigger of 277 are not touched.
--
-- Safe to run more than once. It changes nothing when the booking pages (277)
-- are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_booking_pages') is null or to_regclass('public.crm_bookings') is null then
    raise notice 'Booking pages are not there yet: run 277_crm_booking.sql first, then this file again.';
    return;
  end if;

  -- ─── The page ─────────────────────────────────────────────────────────
  execute $q$alter table public.crm_booking_pages add column if not exists form jsonb not null default '{}'::jsonb$q$;
  execute $q$alter table public.crm_booking_pages add column if not exists days_off jsonb not null default '[]'::jsonb$q$;
  execute $q$alter table public.crm_booking_pages add column if not exists extra_days jsonb not null default '[]'::jsonb$q$;
  execute $q$alter table public.crm_booking_pages add column if not exists slot_step integer$q$;
  execute $q$alter table public.crm_booking_pages add column if not exists daily_max integer$q$;

  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_form_shape') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_form_shape
      check (jsonb_typeof(form) = 'object' and pg_column_size(form) <= 24000)$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_days_off_shape') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_days_off_shape
      check (jsonb_typeof(days_off) = 'array' and jsonb_array_length(days_off) <= 30 and pg_column_size(days_off) <= 4000)$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_extra_days_shape') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_extra_days_shape
      check (jsonb_typeof(extra_days) = 'array' and jsonb_array_length(extra_days) <= 30 and pg_column_size(extra_days) <= 8000)$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_slot_step_known') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_slot_step_known
      check (slot_step is null or slot_step in (15, 30, 60))$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_daily_max_range') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_daily_max_range
      check (daily_max is null or daily_max between 1 and 50)$q$;
  end if;

  -- Where the meeting happens: a video call in TaskCalendar is the third kind.
  -- (The person's own meeting link must still be https: that rule of 277 stays.)
  execute 'alter table public.crm_booking_pages drop constraint if exists crm_booking_pages_location_kind_check';
  execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_location_kind_check
    check (location_kind in ('phone', 'link', 'video'))$q$;

  -- ─── The booking ──────────────────────────────────────────────────────
  execute 'alter table public.crm_bookings add column if not exists meeting_id uuid';
  execute 'alter table public.crm_bookings add column if not exists room_name text';
  execute 'alter table public.crm_bookings add column if not exists join_url text';

  execute 'alter table public.crm_bookings drop constraint if exists crm_bookings_location_kind_check';
  execute $q$alter table public.crm_bookings add constraint crm_bookings_location_kind_check
    check (location_kind in ('phone', 'link', 'video'))$q$;

  if not exists (select 1 from pg_constraint where conname = 'crm_bookings_room_name_shape') then
    execute $q$alter table public.crm_bookings add constraint crm_bookings_room_name_shape
      check (room_name is null or room_name ~ '^crm:[A-Za-z0-9-]{1,64}:[A-Za-z0-9-]{1,64}$')$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_bookings_join_url_is_https') then
    execute $q$alter table public.crm_bookings add constraint crm_bookings_join_url_is_https
      check (join_url is null or (char_length(join_url) <= 5000 and join_url ~ '^https://[^[:space:]<>"]+$'))$q$;
  end if;

  -- A longer form has more answers: up to eight of the person's own questions, the company and what the meeting is about.
  execute 'alter table public.crm_bookings drop constraint if exists crm_bookings_answers_check';
  execute $q$alter table public.crm_bookings add constraint crm_bookings_answers_check
    check (jsonb_typeof(answers) = 'array' and pg_column_size(answers) <= 24000)$q$;
end
$do$;

-- Tell the API about the new columns straight away.
notify pgrst, 'reload schema';
