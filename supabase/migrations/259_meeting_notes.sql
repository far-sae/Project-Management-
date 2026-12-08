-- 259_meeting_notes.sql
-- Meetings are free. Recording, the transcript, the AI summary and the action
-- items never cost credits, and are never refused for lack of credits.
--
--   meeting_note_uses   how many meeting summaries and transcript parts each
--                       person made today. The free path has a daily limit
--                       per person so nobody can use it for other work
--                       (supabase/functions/_shared/meetingNotes.ts). Only
--                       the server reads and writes it.
--   meeting_notes_take  adds one use and says whether it is still within the
--                       limit. Only the server (service role) may call it.
--   crm_meetings        call_notes: the notes of a meeting with a lead that
--                       was recorded in the app (title, when, who, summary,
--                       key points, action items, full transcript), so the
--                       PDF can be downloaded again from the lead's page.
--   credit_costs        'meeting_minute' is taken out: it is not charged any
--                       more and is no longer in the price list. Old lines in
--                       the usage history keep their name (in the code).
--
-- Safe to run more than once. A part is skipped when its table is not there yet.

set search_path = public;

create table if not exists public.meeting_note_uses (
  user_id uuid not null,
  day date not null,
  kind text not null,
  uses integer not null default 0,
  primary key (user_id, day, kind)
);

-- "not valid": rows already there are not looked at; every row written from now on is.
do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'meeting_note_uses_kind_check' and conrelid = 'public.meeting_note_uses'::regclass) then
    alter table public.meeting_note_uses add constraint meeting_note_uses_kind_check
      check (kind in ('summary', 'transcribe')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'meeting_note_uses_uses_check' and conrelid = 'public.meeting_note_uses'::regclass) then
    alter table public.meeting_note_uses add constraint meeting_note_uses_uses_check
      check (uses >= 0) not valid;
  end if;
end
$do$;

alter table public.meeting_note_uses enable row level security;
revoke all on public.meeting_note_uses from public, anon, authenticated;
grant all on public.meeting_note_uses to service_role;

create or replace function public.meeting_notes_take(p_user uuid, p_kind text, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_uses integer;
  v_day date := (now() at time zone 'utc')::date;
begin
  if p_user is null or p_kind is null or p_kind not in ('summary', 'transcribe') then
    return false;
  end if;
  insert into public.meeting_note_uses (user_id, day, kind, uses)
  values (p_user, v_day, p_kind, 1)
  on conflict (user_id, day, kind) do update set uses = public.meeting_note_uses.uses + 1
  returning uses into v_uses;
  -- Old days are not needed: a small clean-up now and then.
  if random() < 0.01 then
    delete from public.meeting_note_uses where day < v_day - 7;
  end if;
  return v_uses <= greatest(coalesce(p_limit, 0), 0);
end
$fn$;

revoke all on function public.meeting_notes_take(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.meeting_notes_take(uuid, text, integer) to service_role;

do $do$
begin
  if to_regclass('public.crm_meetings') is null then
    raise notice 'crm_meetings is not there yet: run the CRM files first, then this file again.';
  else
    alter table public.crm_meetings add column if not exists call_notes jsonb;
    if not exists (select 1 from pg_constraint where conname = 'crm_meetings_call_notes_check' and conrelid = 'public.crm_meetings'::regclass) then
      alter table public.crm_meetings add constraint crm_meetings_call_notes_check
        check (call_notes is null or (jsonb_typeof(call_notes) = 'object' and octet_length(call_notes::text) <= 2000000)) not valid;
    end if;
  end if;

  if to_regclass('public.credit_costs') is null then
    raise notice 'Credits (228) are not there yet: nothing to take out.';
  else
    execute $q$delete from public.credit_costs where action = 'meeting_minute'$q$;
  end if;
end
$do$;

-- Tell the API about the new column straight away.
notify pgrst, 'reload schema';
