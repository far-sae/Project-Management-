-- 249_hr_clock_safe.sql
-- A clock nobody can cheat, and a record of every fix.
--
-- 1. The time comes from the server. Clock in and Clock out are two database
--    functions, hr_clock_in and hr_clock_out, that write now(). The time on
--    the person's PC is never used, so changing it makes no hours.
-- 2. One open shift per person in a team. Clock in while a shift is open
--    hands back that shift (already_open) instead of starting a second one.
--    If two shifts are open at once today, the older one ends when the newer
--    one began (they would count the same hours twice). The person stays on
--    the clock with the newer one; the change is kept with a reason.
-- 3. No made-up hours. A member can no longer write a shift of their own
--    straight from the app: no insert, no update. A shift is started and
--    ended only through the two functions. A row written straight from the
--    app may never change a time, also not by the owner.
-- 4. The owner (or a member the owner gave all of HR, "manage") fixes a shift
--    through hr_fix_time_entry: never in the future, never ending before it
--    starts, 24 hours at most, and always with a reason. A member with HR
--    cannot fix their own shift; the owner does that.
-- 5. Every fix is kept in time_entry_changes: who, when, the times before and
--    after, and why. A deleted shift is kept there too. Nobody can write to
--    that table from the app; the people who see the shift can read it.
--
-- Nothing here ends anybody's shift by itself: no job, no timer, no limit on
-- how long a shift may stay open (see 225).
--
-- Needs 036 (time_entries), 224 (has_hr_access). Safe to run more than once.

set search_path = public;

-- ── Every fix of a shift ───────────────────────────────────────────────────

create table if not exists public.time_entry_changes (
  change_id          uuid primary key default gen_random_uuid(),
  entry_id           uuid not null,
  organization_id    uuid not null,
  user_id            uuid not null,
  changed_by         uuid,
  changed_by_name    text,
  changed_at         timestamptz not null default now(),
  old_clocked_in_at  timestamptz,
  new_clocked_in_at  timestamptz,
  old_clocked_out_at timestamptz,
  new_clocked_out_at timestamptz,
  reason             text not null,
  kind               text not null default 'fix' check (kind in ('fix', 'delete', 'repair'))
);

create index if not exists idx_time_entry_changes_entry
  on public.time_entry_changes (organization_id, entry_id, changed_at desc);

alter table public.time_entry_changes enable row level security;

revoke all on public.time_entry_changes from public, anon, authenticated;
grant select on public.time_entry_changes to authenticated;
grant all on public.time_entry_changes to service_role;

-- Read by the person whose shift it is, the owner and admins, and a member with HR.
-- Written only by the functions below.
drop policy if exists time_entry_changes_read on public.time_entry_changes;
create policy time_entry_changes_read on public.time_entry_changes
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_org_admin_or_owner(organization_id)
    or public.has_hr_access(organization_id, 'use')
  );

-- ── The old ways a member wrote their own hours ────────────────────────────

drop policy if exists "members_clock_in_own" on public.time_entries;
drop policy if exists "members_clock_out_own_open" on public.time_entries;
revoke insert on public.time_entries from anon, authenticated;

-- Replaced by hr_time_entries_guard below.
drop trigger if exists enforce_clock_out_only_update on public.time_entries;

-- ── One open shift per person in a team ────────────────────────────────────

-- Two shifts open at once: the older one ends when the newer one began.
with ranked as (
  select entry_id,
         lead(clocked_in_at) over (
           partition by organization_id, user_id
           order by clocked_in_at, entry_id
         ) as next_in
  from public.time_entries
  where clocked_out_at is null
),
closed as (
  update public.time_entries t
     set clocked_out_at = greatest(r.next_in, t.clocked_in_at),
         edited_at = now()
    from ranked r
   where t.entry_id = r.entry_id
     and r.next_in is not null
  returning t.entry_id, t.organization_id, t.user_id, t.clocked_in_at, t.clocked_out_at
)
insert into public.time_entry_changes (
  entry_id, organization_id, user_id, changed_by, changed_by_name,
  old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
)
select entry_id, organization_id, user_id, null, 'TaskCalendar',
       clocked_in_at, clocked_in_at, null, clocked_out_at,
       'Two shifts were open at the same time. The older one now ends when the newer one began.',
       'repair'
from closed;

create unique index if not exists time_entries_one_open_shift
  on public.time_entries (organization_id, user_id)
  where clocked_out_at is null;

-- ── No time written straight from the app ──────────────────────────────────

-- current_user is 'authenticated' (or 'anon') for a write straight from the
-- app, and the owner of the function for a write inside hr_clock_in,
-- hr_clock_out or hr_fix_time_entry (security definer). The server
-- (service_role) and the SQL editor are not limited.
create or replace function public.hr_time_entries_guard()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      raise exception 'Use Clock in to start a shift.' using errcode = '42501';
    end if;
    if new.entry_id is distinct from old.entry_id
       or new.organization_id is distinct from old.organization_id
       or new.user_id is distinct from old.user_id
       or new.clocked_in_at is distinct from old.clocked_in_at
       or new.clocked_out_at is distinct from old.clocked_out_at
       or new.created_at is distinct from old.created_at
       or new.edited_by is distinct from old.edited_by
       or new.edited_at is distinct from old.edited_at
       or new.auto_closed is distinct from old.auto_closed
    then
      raise exception 'Times change only through Clock in, Clock out or Fix time.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists hr_time_entries_guard on public.time_entries;
create trigger hr_time_entries_guard before insert or update on public.time_entries
  for each row execute function public.hr_time_entries_guard();

-- A deleted shift is kept in the list of changes.
create or replace function public.hr_time_entries_deleted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.time_entry_changes (
    entry_id, organization_id, user_id, changed_by, changed_by_name,
    old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
  )
  values (
    old.entry_id, old.organization_id, old.user_id, auth.uid(),
    (select coalesce(nullif(btrim(up.display_name), ''), nullif(btrim(up.email), ''))
       from public.user_profiles up where up.id = auth.uid()),
    old.clocked_in_at, null, old.clocked_out_at, null, 'Shift deleted', 'delete'
  );
  return old;
end;
$$;

drop trigger if exists hr_time_entries_deleted on public.time_entries;
create trigger hr_time_entries_deleted after delete on public.time_entries
  for each row execute function public.hr_time_entries_deleted();

-- ── Clock in ───────────────────────────────────────────────────────────────

create or replace function public.hr_clock_in(
  p_org uuid,
  p_user_name text default null,
  p_project_id uuid default null,
  p_project_name text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.time_entries;
  v_name text;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  if p_org is null or not public.is_org_member(p_org) then
    raise exception 'You are not a member of this team.' using errcode = '42501';
  end if;

  -- Already on the clock: hand back that shift.
  select * into v_row
    from public.time_entries
   where organization_id = p_org and user_id = v_uid and clocked_out_at is null
   order by clocked_in_at desc
   limit 1;
  if found then
    return jsonb_build_object('entry', to_jsonb(v_row), 'already_open', true);
  end if;

  v_name := nullif(left(btrim(coalesce(p_user_name, '')), 200), '');
  if v_name is null then
    select coalesce(nullif(btrim(up.display_name), ''), nullif(btrim(up.email), ''))
      into v_name
      from public.user_profiles up
     where up.id = v_uid;
  end if;

  insert into public.time_entries (
    organization_id, user_id, user_name, project_id, project_name, notes, clocked_in_at
  )
  values (
    p_org, v_uid, v_name, p_project_id,
    nullif(left(btrim(coalesce(p_project_name, '')), 300), ''),
    nullif(left(btrim(coalesce(p_notes, '')), 2000), ''),
    now()
  )
  on conflict (organization_id, user_id) where clocked_out_at is null do nothing
  returning * into v_row;

  if not found then
    -- Clocked in at the same moment in another tab: hand back that shift.
    select * into v_row
      from public.time_entries
     where organization_id = p_org and user_id = v_uid and clocked_out_at is null
     limit 1;
    return jsonb_build_object('entry', to_jsonb(v_row), 'already_open', true);
  end if;

  return jsonb_build_object('entry', to_jsonb(v_row), 'already_open', false);
end;
$$;

revoke all on function public.hr_clock_in(uuid, text, uuid, text, text) from public, anon;
grant execute on function public.hr_clock_in(uuid, text, uuid, text, text) to authenticated;

-- ── Clock out ──────────────────────────────────────────────────────────────

-- Only the person's own open shift. Somebody who has left the team can still
-- end the shift they had open.
create or replace function public.hr_clock_out(
  p_org uuid,
  p_entry uuid default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.time_entries;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  update public.time_entries
     set clocked_out_at = now(),
         notes = coalesce(nullif(left(btrim(coalesce(p_notes, '')), 2000), ''), notes)
   where organization_id = p_org
     and user_id = v_uid
     and clocked_out_at is null
     and (p_entry is null or entry_id = p_entry)
  returning * into v_row;

  if not found then
    -- Already ended (in another tab, or fixed by the owner).
    return jsonb_build_object('entry', null);
  end if;
  return jsonb_build_object('entry', to_jsonb(v_row));
end;
$$;

revoke all on function public.hr_clock_out(uuid, uuid, text) from public, anon;
grant execute on function public.hr_clock_out(uuid, uuid, text) to authenticated;

-- ── Fix time ───────────────────────────────────────────────────────────────

-- p_clocked_out_at null keeps an open shift open; a closed shift keeps an end.
-- p_notes null keeps the notes; '' clears them.
create or replace function public.hr_fix_time_entry(
  p_entry uuid,
  p_clocked_in_at timestamptz,
  p_clocked_out_at timestamptz,
  p_notes text,
  p_reason text
)
returns public.time_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.time_entries;
  v_new public.time_entries;
  v_owner boolean;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v_name text;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  select * into v_old from public.time_entries where entry_id = p_entry for update;
  if not found then
    raise exception 'This shift was not found.' using errcode = 'P0002';
  end if;

  v_owner := public.is_org_owner(v_old.organization_id);
  if not v_owner and not public.has_hr_access(v_old.organization_id, 'manage') then
    raise exception 'Only the owner can fix time entries.' using errcode = '42501';
  end if;
  if not v_owner and v_old.user_id = v_uid then
    raise exception 'Ask the owner to fix your own time.' using errcode = '42501';
  end if;

  if v_reason = '' then
    raise exception 'Please say why you are changing the time.' using errcode = '22023';
  end if;
  if p_clocked_in_at is null then
    raise exception 'Enter the time the shift started.' using errcode = '22023';
  end if;
  if p_clocked_in_at > now() then
    raise exception 'A shift cannot start in the future.' using errcode = '22023';
  end if;
  if p_clocked_out_at is null then
    if v_old.clocked_out_at is not null then
      raise exception 'Enter the time the shift ended.' using errcode = '22023';
    end if;
  else
    if p_clocked_out_at > now() then
      raise exception 'A shift cannot end in the future.' using errcode = '22023';
    end if;
    if p_clocked_out_at <= p_clocked_in_at then
      raise exception 'A shift must end after it starts.' using errcode = '22023';
    end if;
    if p_clocked_out_at - p_clocked_in_at > interval '24 hours' then
      raise exception 'A shift can be 24 hours at most.' using errcode = '22023';
    end if;
  end if;

  select coalesce(nullif(btrim(up.display_name), ''), nullif(btrim(up.email), ''))
    into v_name
    from public.user_profiles up
   where up.id = v_uid;

  update public.time_entries
     set clocked_in_at = p_clocked_in_at,
         clocked_out_at = p_clocked_out_at,
         notes = case when p_notes is null then notes else nullif(left(btrim(p_notes), 2000), '') end,
         edited_by = v_uid,
         edited_at = now()
   where entry_id = p_entry
  returning * into v_new;

  if v_old.clocked_in_at is distinct from v_new.clocked_in_at
     or v_old.clocked_out_at is distinct from v_new.clocked_out_at then
    insert into public.time_entry_changes (
      entry_id, organization_id, user_id, changed_by, changed_by_name,
      old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
    )
    values (
      v_old.entry_id, v_old.organization_id, v_old.user_id, v_uid, v_name,
      v_old.clocked_in_at, v_new.clocked_in_at, v_old.clocked_out_at, v_new.clocked_out_at, v_reason, 'fix'
    );
  end if;

  return v_new;
end;
$$;

revoke all on function public.hr_fix_time_entry(uuid, timestamptz, timestamptz, text, text) from public, anon;
grant execute on function public.hr_fix_time_entry(uuid, timestamptz, timestamptz, text, text) to authenticated;

-- Tell the API about the new functions and table straight away.
notify pgrst, 'reload schema';
