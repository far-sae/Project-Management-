-- 286_booking_link_emailed.sql
-- Booking, "Email this link": the Share box of the Booking page sends the
-- person's booking link from the CRM's mailbox. Each send is one line of the
-- Activity tab ("Sam emailed the booking link to 12 people").
--
--   crm_booking_events
--     kind   one more kind of line: 'link_emailed'. Its detail is two
--            numbers (how many were sent, how many wait for the sending
--            hours). It holds nobody's address and belongs to no booking.
--
-- Nothing else changes: who may read the log stays as 284 made it, and the
-- log is still written by the server only.
--
-- Before this file is run the link is emailed all the same; only the line in
-- the Activity tab is not written.
--
-- Safe to run more than once. It changes nothing when the log (284) is not
-- there yet.

set search_path = public;

do $do$
declare
  v_old text;
begin
  if to_regclass('public.crm_booking_events') is null then
    raise notice 'The booking activity log is not there yet: run 284_booking_page_activity_reminders.sql first, then this file again.';
    return;
  end if;

  -- The list of kinds is a check on the column. Every check that names the kinds is taken away
  -- (the one 284 made, and the one this file made before), then the full list is put back.
  for v_old in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.crm_booking_events'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%page_created%'
  loop
    execute format('alter table public.crm_booking_events drop constraint %I', v_old);
  end loop;

  execute $q$
    alter table public.crm_booking_events add constraint crm_booking_events_kind_check
      check (kind in (
        'page_created', 'page_on', 'page_off', 'link_changed', 'settings_changed',
        'booked', 'moved', 'cancelled', 'reminder_sent', 'reminder_failed',
        'link_emailed'))
  $q$;
end
$do$;

-- Tell the API straight away.
notify pgrst, 'reload schema';
