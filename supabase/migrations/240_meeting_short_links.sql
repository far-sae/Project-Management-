-- 240_meeting_short_links.sql
-- Meetings get a short link, like Google Meet: taskcalendar.co.uk/m/abc-defg-hij
--
-- The link a guest opens (crm_meetings.join_url, 221) holds a long signed
-- token: hundreds of letters in an email. Each meeting now also has a short
-- code of ten random letters. The page /m/<code> asks the database for the
-- meeting's join link and opens it, so the guest lands in the same place.
--
--   crm_meetings.short_code    "abc-defg-hij": made by the database for every
--                              new meeting, and given to the meetings there
--                              already. Never the same twice.
--   meeting_join_link(code)    the join link of the meeting with that code,
--                              while the link works (until a day after the
--                              meeting starts) and the meeting is not
--                              cancelled. Null otherwise. Anybody may ask,
--                              signed in or not, as anybody may open the
--                              long link: the code is the invitation. It
--                              answers nothing else about the meeting.
--
-- Ten random letters are 26^10 (about 140 million million) codes, so a code
-- cannot be guessed.
--
-- Safe to run more than once. It changes nothing when the meetings (221) are
-- not there yet.

set search_path = public;

-- Ten random letters as "abc-defg-hij", from the strong random source (the random part of a new uuid).
create or replace function public.meeting_short_code()
returns text
language plpgsql
volatile
set search_path = public, pg_catalog
as $$
declare
  v_bytes bytea := uuid_send(gen_random_uuid());
  v_letters text := '';
  i integer;
begin
  -- Bytes 6 and 8 of a uuid hold its version and variant, not chance: they are left out.
  foreach i in array array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11] loop
    v_letters := v_letters || chr(97 + (get_byte(v_bytes, i) % 26));
  end loop;
  return substr(v_letters, 1, 3) || '-' || substr(v_letters, 4, 4) || '-' || substr(v_letters, 8, 3);
end;
$$;

do $do$
declare
  r record;
begin
  if to_regclass('public.crm_meetings') is null then
    raise notice 'The meetings are not there yet: run 221_crm_meetings.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.crm_meetings add column if not exists short_code text';
  if not exists (select 1 from pg_constraint where conname = 'crm_meetings_short_code_check') then
    execute $q$alter table public.crm_meetings add constraint crm_meetings_short_code_check
      check (short_code is null or short_code ~ '^[a-z]{3}-[a-z]{4}-[a-z]{3}$')$q$;
  end if;
  execute 'create unique index if not exists crm_meetings_short_code_key on public.crm_meetings(short_code) where short_code is not null';

  -- The meetings there already get theirs.
  for r in select id from public.crm_meetings where short_code is null loop
    loop
      begin
        update public.crm_meetings set short_code = public.meeting_short_code() where id = r.id;
        exit;
      exception when unique_violation then
        -- The same code twice: try another.
        null;
      end;
    end loop;
  end loop;
end
$do$;

-- Every new meeting gets a code that is not taken.
create or replace function public.crm_meetings_set_short_code()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_code text;
  n integer := 0;
begin
  -- Always made here: a code is never chosen by the browser.
  loop
    v_code := public.meeting_short_code();
    exit when not exists (select 1 from public.crm_meetings m where m.short_code = v_code);
    n := n + 1;
    if n > 20 then
      raise exception 'No free meeting code was found. Please try again.';
    end if;
  end loop;
  new.short_code := v_code;
  return new;
end;
$$;

revoke all on function public.crm_meetings_set_short_code() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.crm_meetings') is null then
    return;
  end if;
  drop trigger if exists trg_crm_meetings_short_code on public.crm_meetings;
  create trigger trg_crm_meetings_short_code
    before insert on public.crm_meetings
    for each row execute function public.crm_meetings_set_short_code();
end
$do$;

-- The join link of a meeting, from its short code. Nothing else about the meeting.
create or replace function public.meeting_join_link(p_code text)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_url text;
begin
  if p_code is null or p_code !~ '^[a-z]{3}-[a-z]{4}-[a-z]{3}$' or to_regclass('public.crm_meetings') is null then
    return null;
  end if;
  execute $q$
    select m.join_url from public.crm_meetings m
     where m.short_code = $1 and m.cancelled_at is null and m.starts_at > now() - interval '1 day'
     limit 1
  $q$ into v_url using p_code;
  return v_url;
end;
$$;

revoke all on function public.meeting_join_link(text) from public;
grant execute on function public.meeting_join_link(text) to anon, authenticated, service_role;
revoke all on function public.meeting_short_code() from public, anon, authenticated;

notify pgrst, 'reload schema';
