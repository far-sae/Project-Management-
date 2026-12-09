-- 265_clock_out_requests.sql
-- Forgot to clock out: the person says when they stopped and why, and the
-- owner or HR approves it.
--
-- 1. Nothing here ends a shift by itself. A shift that was left open stays
--    open until the person answers (see 225 and 249: no job, no timer).
-- 2. hr_request_clock_out(entry, stopped_at, reason): the person's own open
--    shift, left open for more than 12 hours. It ends at the time the person
--    gave (after the start, not in the future, 24 hours at most) and the
--    reason is kept. The change is written to time_entry_changes, like every
--    other fix. The request waits: status 'pending'.
-- 3. The owner and the people with HR (224: 'use' or 'manage') are told, read
--    the request, and decide it with hr_decide_clock_out(request, decision,
--    final_out, note): 'approved' or 'declined'. Nobody decides their own;
--    the owner's own is allowed. Declining needs a note. Approving with
--    another time ("Change the time") is for the owner and somebody with all
--    of HR ('manage'), the same people who fix a time in 249, and is kept in
--    time_entry_changes. The person is told what was decided.
-- 4. A declined request can still be approved later. An approved one is final.
-- 5. No row is written straight from the app: the table can only be read
--    (the person's own, or the team's for the owner and HR).
--
-- Needs 036 (time_entries), 224 (has_hr_access) and 249 (time_entry_changes).
-- Safe to run more than once.

set search_path = public;

-- ── The requests ───────────────────────────────────────────────────────────

create table if not exists public.hr_clock_out_requests (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id         uuid not null,
  user_name       text,
  entry_id        uuid not null references public.time_entries(entry_id) on delete cascade,
  clocked_in_at   timestamptz not null,
  -- The time the person said they stopped.
  stated_out_at   timestamptz not null,
  reason          text not null,
  status          text not null default 'pending',
  decided_by      uuid,
  decided_by_name text,
  decided_at      timestamptz,
  decision_note   text,
  -- The end of the shift when it was approved (the stated time, or the one the decider set).
  final_out_at    timestamptz,
  created_at      timestamptz not null default now()
);

-- The whole list of values, each time: a later file that adds one replaces the rule.
alter table public.hr_clock_out_requests drop constraint if exists hr_clock_out_requests_status_check;
alter table public.hr_clock_out_requests add constraint hr_clock_out_requests_status_check
  check (status in ('pending', 'approved', 'declined')) not valid;

alter table public.hr_clock_out_requests drop constraint if exists hr_clock_out_requests_reason_check;
alter table public.hr_clock_out_requests add constraint hr_clock_out_requests_reason_check
  check (char_length(btrim(reason)) between 1 and 500) not valid;

-- One request for a shift.
create unique index if not exists hr_clock_out_requests_one_per_shift
  on public.hr_clock_out_requests (entry_id);
create index if not exists idx_hr_clock_out_requests_org
  on public.hr_clock_out_requests (organization_id, status, created_at desc);
create index if not exists idx_hr_clock_out_requests_user
  on public.hr_clock_out_requests (user_id, created_at desc);

alter table public.hr_clock_out_requests enable row level security;

revoke all on public.hr_clock_out_requests from public, anon, authenticated;
grant select on public.hr_clock_out_requests to authenticated;
grant all on public.hr_clock_out_requests to service_role;

-- Read by the person whose shift it is, the owner, and the people with HR.
-- Written only by the two functions below.
drop policy if exists hr_clock_out_requests_read on public.hr_clock_out_requests;
create policy hr_clock_out_requests_read on public.hr_clock_out_requests
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_org_owner(organization_id)
    or public.has_hr_access(organization_id, 'use')
  );

-- ── Names and days, for the notes ──────────────────────────────────────────

-- A person's name as the team list has it. Used inside the functions below only.
create or replace function public.hr_clock_member_name(p_org uuid, p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(btrim(m->>'displayName'), ''), nullif(btrim(m->>'name'), ''), nullif(btrim(m->>'email'), ''))
    from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
   where o.organization_id = p_org and (m->>'userId') = p_user::text
   limit 1;
$$;

revoke all on function public.hr_clock_member_name(uuid, uuid) from public, anon, authenticated;

-- "Mon 07 Dec, 17:30" on the company's clock (the organisation's saved time
-- zone; the world's clock, UTC, when none is saved or it cannot be read).
create or replace function public.hr_clock_time_text(p_org uuid, p_at timestamptz, p_with_time boolean default true)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_zone text;
  v_format text := case when p_with_time then 'Dy DD Mon, HH24:MI' else 'Dy DD Mon' end;
begin
  begin
    select nullif(btrim(o.settings->>'companyTimeZone'), '') into v_zone
      from public.organizations o where o.organization_id = p_org;
  exception when others then
    v_zone := null;
  end;
  begin
    return to_char(p_at at time zone coalesce(v_zone, 'UTC'), v_format);
  exception when others then
    return to_char(p_at at time zone 'UTC', v_format);
  end;
end;
$$;

revoke all on function public.hr_clock_time_text(uuid, timestamptz, boolean) from public, anon, authenticated;

-- ── The person: "I stopped at ..., because ..." ────────────────────────────

create or replace function public.hr_request_clock_out(
  p_entry uuid,
  p_stopped_at timestamptz,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.time_entries;
  v_new public.time_entries;
  v_request public.hr_clock_out_requests;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_name text;
  v_who uuid;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  -- Only the person's own shift, and only while it is open.
  select * into v_old
    from public.time_entries
   where entry_id = p_entry and user_id = v_uid and clocked_out_at is null
     for update;
  if not found then
    raise exception 'This shift is not open any more.' using errcode = 'P0002';
  end if;

  -- A shift of today ends with Clock out, at the server's time.
  if now() - v_old.clocked_in_at <= interval '12 hours' then
    raise exception 'Use Clock out to end this shift.' using errcode = '22023';
  end if;

  if char_length(v_reason) < 10 then
    raise exception 'Please say why you did not clock out.' using errcode = '22023';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Please keep the reason under 500 letters.' using errcode = '22023';
  end if;
  if p_stopped_at is null then
    raise exception 'Enter the time the shift ended.' using errcode = '22023';
  end if;
  if p_stopped_at <= v_old.clocked_in_at then
    raise exception 'A shift must end after it starts.' using errcode = '22023';
  end if;
  if p_stopped_at > now() then
    raise exception 'A shift cannot end in the future.' using errcode = '22023';
  end if;
  if p_stopped_at - v_old.clocked_in_at > interval '24 hours' then
    raise exception 'A shift can be 24 hours at most.' using errcode = '22023';
  end if;

  v_name := coalesce(public.hr_clock_member_name(v_old.organization_id, v_uid), nullif(btrim(v_old.user_name), ''), 'A team member');

  update public.time_entries
     set clocked_out_at = p_stopped_at,
         edited_by = v_uid,
         edited_at = now()
   where entry_id = v_old.entry_id
  returning * into v_new;

  insert into public.time_entry_changes (
    entry_id, organization_id, user_id, changed_by, changed_by_name,
    old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
  )
  values (
    v_old.entry_id, v_old.organization_id, v_old.user_id, v_uid, v_name,
    v_old.clocked_in_at, v_new.clocked_in_at, null, v_new.clocked_out_at,
    left('Forgot to clock out: ' || v_reason, 300), 'fix'
  );

  insert into public.hr_clock_out_requests (
    organization_id, user_id, user_name, entry_id, clocked_in_at, stated_out_at, reason
  )
  values (
    v_old.organization_id, v_uid, v_name, v_old.entry_id, v_old.clocked_in_at, p_stopped_at, v_reason
  )
  on conflict (entry_id) do update
    set stated_out_at = excluded.stated_out_at,
        reason = excluded.reason,
        user_name = excluded.user_name,
        status = 'pending',
        decided_by = null, decided_by_name = null, decided_at = null, decision_note = null, final_out_at = null,
        created_at = now()
  returning * into v_request;

  -- Tell the owner and the people with HR. A note that cannot be sent does not stop the request.
  begin
    for v_who in
      select o.owner_id from public.organizations o
       where o.organization_id = v_old.organization_id and o.owner_id is not null
      union
      select a.user_id from public.org_member_access a
       where a.organization_id = v_old.organization_id and a.area = 'hr' and a.level in ('use', 'manage')
    loop
      if v_who is distinct from v_uid then
        insert into public.notifications (user_id, type, title, message, link)
        values (
          v_who, 'hr_clock_out', 'Clock-out to approve',
          v_name || ' did not clock out on ' || public.hr_clock_time_text(v_old.organization_id, v_old.clocked_in_at, false)
            || ' and says they stopped at ' || public.hr_clock_time_text(v_old.organization_id, p_stopped_at)
            || '. Why: ' || left(v_reason, 200),
          '/hr?tab=attendance'
        );
      end if;
    end loop;
  exception when others then
    null;
  end;

  return jsonb_build_object('entry', to_jsonb(v_new), 'request', to_jsonb(v_request));
end;
$$;

revoke all on function public.hr_request_clock_out(uuid, timestamptz, text) from public, anon;
grant execute on function public.hr_request_clock_out(uuid, timestamptz, text) to authenticated;

-- ── The owner and HR: approve, change the time, or decline ─────────────────

-- p_final_out null approves the time that is on the shift. A time given
-- ("Change the time") is put on the shift first.
create or replace function public.hr_decide_clock_out(
  p_request uuid,
  p_decision text,
  p_final_out timestamptz default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_request public.hr_clock_out_requests;
  v_entry public.time_entries;
  v_owner boolean;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  v_name text;
  v_final timestamptz;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  select * into v_request from public.hr_clock_out_requests where id = p_request for update;
  -- A request of another team is no different from no request at all.
  if not found
     or not (public.is_org_owner(v_request.organization_id) or public.has_hr_access(v_request.organization_id, 'use')) then
    raise exception 'Only the owner and HR can decide this.' using errcode = '42501';
  end if;
  v_owner := public.is_org_owner(v_request.organization_id);
  if not v_owner and v_request.user_id = v_uid then
    raise exception 'Somebody else must decide your own request.' using errcode = '42501';
  end if;

  if p_decision is null or p_decision not in ('approved', 'declined') then
    raise exception 'Choose Approve or Decline.' using errcode = '22023';
  end if;
  if v_request.status = 'approved' then
    raise exception 'This request is already approved.' using errcode = '22023';
  end if;
  if p_decision = 'declined' and v_note is null then
    raise exception 'Please say why you are declining.' using errcode = '22023';
  end if;

  select * into v_entry from public.time_entries where entry_id = v_request.entry_id for update;
  if not found then
    raise exception 'This shift was not found.' using errcode = 'P0002';
  end if;

  v_name := coalesce(public.hr_clock_member_name(v_request.organization_id, v_uid), 'The owner');
  v_final := coalesce(v_entry.clocked_out_at, v_request.stated_out_at);

  if p_decision = 'approved' and p_final_out is not null and p_final_out is distinct from v_entry.clocked_out_at then
    -- The same people who fix a time (249).
    if not v_owner and not public.has_hr_access(v_request.organization_id, 'manage') then
      raise exception 'Only the owner can change the time.' using errcode = '42501';
    end if;
    if p_final_out <= v_entry.clocked_in_at then
      raise exception 'A shift must end after it starts.' using errcode = '22023';
    end if;
    if p_final_out > now() then
      raise exception 'A shift cannot end in the future.' using errcode = '22023';
    end if;
    if p_final_out - v_entry.clocked_in_at > interval '24 hours' then
      raise exception 'A shift can be 24 hours at most.' using errcode = '22023';
    end if;

    update public.time_entries
       set clocked_out_at = p_final_out, edited_by = v_uid, edited_at = now()
     where entry_id = v_entry.entry_id;

    insert into public.time_entry_changes (
      entry_id, organization_id, user_id, changed_by, changed_by_name,
      old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
    )
    values (
      v_entry.entry_id, v_entry.organization_id, v_entry.user_id, v_uid, v_name,
      v_entry.clocked_in_at, v_entry.clocked_in_at, v_entry.clocked_out_at, p_final_out,
      left('Clock-out approved with another time' || coalesce(': ' || v_note, ''), 300), 'fix'
    );
    v_final := p_final_out;
  end if;

  update public.hr_clock_out_requests
     set status = p_decision,
         decided_by = v_uid,
         decided_by_name = v_name,
         decided_at = now(),
         decision_note = v_note,
         final_out_at = case when p_decision = 'approved' then v_final else null end
   where id = v_request.id
  returning * into v_request;

  -- Tell the person. A note that cannot be sent does not stop the decision.
  begin
    if v_request.user_id is distinct from v_uid then
      insert into public.notifications (user_id, type, title, message, link)
      values (
        v_request.user_id, 'hr_clock_out',
        case when p_decision = 'approved' then 'Clock-out approved' else 'Clock-out declined' end,
        case when p_decision = 'approved'
          then v_name || ' approved your clock-out of ' || public.hr_clock_time_text(v_request.organization_id, v_final) || '.'
          else v_name || ' declined your clock-out of ' || public.hr_clock_time_text(v_request.organization_id, v_request.clocked_in_at, false) || '.'
        end || coalesce(' ' || v_note, ''),
        '/hr?tab=me'
      );
    end if;
  exception when others then
    null;
  end;

  return to_jsonb(v_request);
end;
$$;

revoke all on function public.hr_decide_clock_out(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.hr_decide_clock_out(uuid, text, timestamptz, text) to authenticated;

-- Tell the API about the new functions and table straight away.
notify pgrst, 'reload schema';
