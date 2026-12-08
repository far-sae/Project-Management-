-- 255_sequences_like_apollo.sql
--
-- Sequences that work and look like Apollo's.
--
--   Part one: the page. Numbers for the list of sequences and for every step,
--   and people who can be paused and picked up again.
--
-- Every sequence that exists keeps sending exactly as before: its steps are
-- automatic emails, its delays are what they were, and nothing new switches
-- on by itself.
--
-- Safe to run more than once. Every check added or replaced here carries the
-- COMPLETE list of values and is added "not valid", so running the whole
-- set-up file again never fails on rows that exist. It changes nothing while
-- the sequence tables (158, 159) are not there yet.

set search_path = public;

-- ── 1. people: paused, and why they stopped ────────────────────────────

do $do$
begin
  if to_regclass('public.email_sequence_enrollments') is null or to_regclass('public.email_messages') is null then
    raise notice 'The sequence tables are not there yet: run the email files (152 to 168) first, then this file again.';
    return;
  end if;

  -- 'paused': one person held where they are, while the rest of the sequence goes on.
  execute 'alter table public.email_sequence_enrollments drop constraint if exists email_sequence_enrollments_status_check';
  execute $q$alter table public.email_sequence_enrollments add constraint email_sequence_enrollments_status_check
    check (status in ('active','paused','stopped','completed')) not valid$q$;

  -- 'meeting_booked' and 'lead_stage' are the two new stop rules (part three).
  execute 'alter table public.email_sequence_enrollments drop constraint if exists email_sequence_enrollments_stop_reason_check';
  execute $q$alter table public.email_sequence_enrollments add constraint email_sequence_enrollments_stop_reason_check
    check (stop_reason is null or stop_reason in
      ('replied','bounced','unsubscribed','failed','manual','meeting_booked','lead_stage')) not valid$q$;

  execute 'alter table public.email_sequence_enrollments add column if not exists paused_at timestamptz';

  -- One OPEN enrollment per address per sequence: a paused person is still in
  -- it, and enrolling them again would send them every step twice. The index
  -- from 158 (active only) stays; this one covers paused people as well.
  execute $q$create unique index if not exists email_enrollments_one_open
    on public.email_sequence_enrollments (sequence_id, lower(to_email))
    where status in ('active','paused')$q$;

  -- Clicks, counted the way opens are (161): the first one never moves, and
  -- every one after it adds to the count. Tracking them is part three.
  execute 'alter table public.email_messages add column if not exists clicked_at timestamptz';
  execute 'alter table public.email_messages add column if not exists click_count integer not null default 0';
  -- 161 is optional; the numbers below read these, so they are made sure of here.
  execute 'alter table public.email_messages add column if not exists opened_at timestamptz';
  execute 'alter table public.email_messages add column if not exists open_was_prefetch boolean not null default false';
  if to_regclass('public.email_campaigns') is not null then
    execute 'alter table public.email_campaigns add column if not exists clicked_count integer not null default 0';
  end if;
end
$do$;

-- ── 2. stopping also reaches paused people ─────────────────────────────
--
-- Re-declared from 159 with one change: a PAUSED enrollment is stopped too.
-- Somebody paused who then replies, bounces or unsubscribes has still done
-- that, and picking them up again later must not start the follow-ups again.
-- Everything else is exactly as 159 has it: the first reason wins, and a step
-- already waiting in the queue is taken back in the same statement.

create or replace function public.stop_enrollments_for_address(
  p_org uuid,
  p_address text,
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_stopped integer;
begin
  with stopped as (
    update public.email_sequence_enrollments e
       set status = 'stopped',
           stop_reason = p_reason,
           stopped_at = now(),
           next_due_at = null,
           paused_at = null
     where e.organization_id = p_org
       and lower(e.to_email) = lower(trim(p_address))
       and e.status in ('active', 'paused')
    returning e.id
  ), cancelled as (
    update public.email_messages m
       set status = 'failed',
           last_error = 'Cancelled: the sequence stopped (' || p_reason || ') before this step was sent.'
      from stopped
     where m.enrollment_id = stopped.id
       and m.status = 'queued'
    returning m.id
  )
  select count(*) into v_stopped from stopped;

  return v_stopped;
end;
$$;

revoke all on function public.stop_enrollments_for_address(uuid, text, text) from public, anon, authenticated;
grant execute on function public.stop_enrollments_for_address(uuid, text, text) to service_role;

create or replace function public.stop_enrollment(
  p_enrollment uuid,
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_stopped integer;
begin
  with stopped as (
    update public.email_sequence_enrollments e
       set status = 'stopped',
           stop_reason = p_reason,
           stopped_at = now(),
           next_due_at = null,
           paused_at = null
     where e.id = p_enrollment
       and e.status in ('active', 'paused')
    returning e.id
  ), cancelled as (
    update public.email_messages m
       set status = 'failed',
           last_error = 'Cancelled: the sequence stopped (' || p_reason || ') before this step was sent.'
      from stopped
     where m.enrollment_id = stopped.id
       and m.status = 'queued'
    returning m.id
  )
  select count(*) into v_stopped from stopped;

  return v_stopped;
end;
$$;

revoke all on function public.stop_enrollment(uuid, text) from public, anon, authenticated;
grant execute on function public.stop_enrollment(uuid, text) to service_role;

-- ── 3. pause, pick up, remove: many people at once ─────────────────────
--
-- The People tab's three buttons. Definer functions with their own check,
-- because pausing has to take back a step already in the queue, and the
-- browser has no UPDATE on email_messages at all (152), by design.
--
-- Each one skips, quietly, every row the caller may not change: a person of
-- another workspace, a viewer, a row that does not exist. It raises only when
-- the caller may change NONE of what they asked for, so a stranger learns
-- nothing and gets an error, and a mixed list does what it can.

create or replace function public.email_sequence_may_change(p_enrollment uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_org uuid;
  v_workspace uuid;
begin
  select s.organization_id, s.workspace_id
    into v_org, v_workspace
    from public.email_sequence_enrollments e
    join public.email_sequences s on s.id = e.sequence_id
   where e.id = p_enrollment;
  if v_org is null then
    return false;
  end if;
  return public.can_access_email_scope(v_org, v_workspace) and not public.is_org_viewer(v_org);
end;
$$;

revoke all on function public.email_sequence_may_change(uuid) from public, anon, authenticated;

create or replace function public.pause_sequence_enrollments(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_id uuid;
  v_allowed integer := 0;
  v_paused integer := 0;
  v_step integer;
begin
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    if not public.email_sequence_may_change(v_id) then
      continue;
    end if;
    v_allowed := v_allowed + 1;

    -- A step already in the queue is taken back, and the person is set back
    -- to it, due at once: picking them up sends it then, not never. A step
    -- the mail server already has ('sending') cannot be taken back; picking
    -- them up deals with what came of it.
    with taken as (
      update public.email_messages m
         set status = 'failed',
             last_error = 'Cancelled: this person was paused before this step was sent.'
       where m.enrollment_id = v_id
         and m.status = 'queued'
      returning m.step_index
    )
    select min(t.step_index) into v_step from taken t;

    update public.email_sequence_enrollments e
       set status = 'paused',
           paused_at = now(),
           current_step = coalesce(v_step, e.current_step),
           next_due_at = case when v_step is not null then now() else e.next_due_at end
     where e.id = v_id
       and e.status = 'active';
    if found then
      v_paused := v_paused + 1;
    end if;
  end loop;

  if v_allowed = 0 and coalesce(array_length(p_ids, 1), 0) > 0 then
    raise exception 'You cannot change these people.';
  end if;
  return v_paused;
end;
$$;

revoke all on function public.pause_sequence_enrollments(uuid[]) from public, anon;
grant execute on function public.pause_sequence_enrollments(uuid[]) to authenticated, service_role;

create or replace function public.resume_sequence_enrollments(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_id uuid;
  v_allowed integer := 0;
  v_resumed integer := 0;
  v_e public.email_sequence_enrollments%rowtype;
  v_sent_at timestamptz;
  v_delay integer;
begin
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    if not public.email_sequence_may_change(v_id) then
      continue;
    end if;
    v_allowed := v_allowed + 1;

    select * into v_e from public.email_sequence_enrollments e where e.id = v_id and e.status = 'paused' for update;
    if not found then
      continue;
    end if;

    -- Nothing scheduled, and the step before went out while they were paused:
    -- record_send_result() leaves a paused person alone, so the next step is
    -- scheduled here instead, from the moment that step was sent.
    if v_e.next_due_at is null and v_e.current_step > 0 then
      select m.sent_at into v_sent_at
        from public.email_messages m
       where m.enrollment_id = v_id
         and m.step_index = v_e.current_step - 1
         and m.status = 'sent'
       order by m.sent_at desc nulls last
       limit 1;
      if v_sent_at is not null then
        select st.delay_hours into v_delay
          from public.email_sequence_steps st
         where st.sequence_id = v_e.sequence_id
           and st.step_index = v_e.current_step;
        if v_delay is null then
          update public.email_sequence_enrollments e
             set status = 'completed', paused_at = null, next_due_at = null
           where e.id = v_id;
          v_resumed := v_resumed + 1;
          continue;
        end if;
        v_e.next_due_at := greatest(now(), v_sent_at + make_interval(hours => v_delay));
      end if;
    end if;

    update public.email_sequence_enrollments e
       set status = 'active',
           paused_at = null,
           next_due_at = v_e.next_due_at
     where e.id = v_id;
    v_resumed := v_resumed + 1;
  end loop;

  if v_allowed = 0 and coalesce(array_length(p_ids, 1), 0) > 0 then
    raise exception 'You cannot change these people.';
  end if;
  return v_resumed;
end;
$$;

revoke all on function public.resume_sequence_enrollments(uuid[]) from public, anon;
grant execute on function public.resume_sequence_enrollments(uuid[]) to authenticated, service_role;

create or replace function public.stop_sequence_enrollments(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_id uuid;
  v_allowed integer := 0;
  v_stopped integer := 0;
begin
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    if not public.email_sequence_may_change(v_id) then
      continue;
    end if;
    v_allowed := v_allowed + 1;
    v_stopped := v_stopped + public.stop_enrollment(v_id, 'manual');
  end loop;

  if v_allowed = 0 and coalesce(array_length(p_ids, 1), 0) > 0 then
    raise exception 'You cannot change these people.';
  end if;
  return v_stopped;
end;
$$;

revoke all on function public.stop_sequence_enrollments(uuid[]) from public, anon;
grant execute on function public.stop_sequence_enrollments(uuid[]) to authenticated, service_role;

-- ── 4. the numbers ─────────────────────────────────────────────────────
--
-- Counted in the database, not in the browser: a sequence sent to ten
-- thousand people must not pull ten thousand rows onto the screen to say
-- "31% opened". Both read as the caller (security invoker), so the rows a
-- person may not see are not counted for them either.
--
--   sent        handed to the mail server
--   delivered   sent, and did not come back
--   opened      opened by something that looked like a person (161)
--   opened_auto opened by a mail client or scanner on its own; kept apart
--   clicked     a link in it was clicked (part three)
--   replied     answered
--   bounced     came back, now or later
--   unsubscribed the person asked for no more mail from it

create or replace function public.email_sequence_step_stats(p_sequence uuid)
returns table (
  step_index integer,
  variant text,
  sent integer,
  delivered integer,
  opened integer,
  opened_auto integer,
  clicked integer,
  replied integer,
  bounced integer,
  unsubscribed integer
)
language plpgsql
stable
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_org uuid;
  v_workspace uuid;
begin
  select s.organization_id, s.workspace_id into v_org, v_workspace
    from public.email_sequences s where s.id = p_sequence;
  if v_org is null or not public.can_access_email_scope(v_org, v_workspace) then
    raise exception 'You cannot see this sequence.';
  end if;

  return query
  with msgs as (
    select st.step_index as idx,
           'a'::text as which,
           m.status, m.bounced_at, m.replied_at, m.opened_at, m.open_was_prefetch, m.clicked_at,
           m.to_email, m.campaign_id, m.organization_id
      from public.email_sequence_steps st
      join public.email_messages m on m.campaign_id = st.campaign_id
     where st.sequence_id = p_sequence
       and m.status = 'sent'
  )
  select x.idx,
         x.which,
         count(*)::integer,
         count(*) filter (where x.bounced_at is null and not x.bounce_suppressed)::integer,
         count(*) filter (where x.opened_at is not null and not coalesce(x.open_was_prefetch, false))::integer,
         count(*) filter (where x.opened_at is not null and coalesce(x.open_was_prefetch, false))::integer,
         count(*) filter (where x.clicked_at is not null)::integer,
         count(*) filter (where x.replied_at is not null)::integer,
         count(*) filter (where x.bounced_at is not null or x.bounce_suppressed)::integer,
         count(*) filter (where x.unsub)::integer
    from (
      select msgs.*,
             exists (
               select 1 from public.email_suppressions sup
                where sup.organization_id = msgs.organization_id
                  and lower(sup.email) = lower(msgs.to_email)
                  and sup.campaign_id = msgs.campaign_id
                  and sup.reason = 'bounced'
             ) as bounce_suppressed,
             exists (
               select 1 from public.email_suppressions sup
                where sup.organization_id = msgs.organization_id
                  and lower(sup.email) = lower(msgs.to_email)
                  and sup.campaign_id = msgs.campaign_id
                  and sup.reason = 'unsubscribed'
             ) as unsub
        from msgs
    ) x
   group by x.idx, x.which;
end;
$$;

revoke all on function public.email_sequence_step_stats(uuid) from public, anon;
grant execute on function public.email_sequence_step_stats(uuid) to authenticated, service_role;

create or replace function public.email_sequence_list_stats(p_org uuid, p_workspace uuid default null)
returns table (
  sequence_id uuid,
  steps integer,
  people integer,
  active integer,
  paused integer,
  finished integer,
  replied integer,
  bounced integer,
  unsubscribed integer,
  stopped integer,
  sent integer,
  delivered integer,
  opened integer,
  clicked integer,
  replied_messages integer
)
language plpgsql
stable
security invoker
set search_path = public, pg_catalog
as $$
begin
  if not public.can_access_email_scope(p_org, p_workspace) then
    raise exception 'You cannot see these sequences.';
  end if;

  return query
  with seqs as (
    select s.id from public.email_sequences s
     where s.organization_id = p_org
       and (p_workspace is null or s.workspace_id = p_workspace)
  ),
  st as (
    select x.sequence_id as sid, count(*)::integer as n
      from public.email_sequence_steps x join seqs on seqs.id = x.sequence_id
     group by x.sequence_id
  ),
  ppl as (
    select e.sequence_id as sid,
           count(*)::integer as n,
           count(*) filter (where e.status = 'active')::integer as act,
           count(*) filter (where e.status = 'paused')::integer as pau,
           count(*) filter (where e.status = 'completed')::integer as fin,
           count(*) filter (where e.status = 'stopped' and e.stop_reason = 'replied')::integer as rep,
           count(*) filter (where e.status = 'stopped' and e.stop_reason = 'bounced')::integer as bou,
           count(*) filter (where e.status = 'stopped' and e.stop_reason = 'unsubscribed')::integer as uns,
           count(*) filter (where e.status = 'stopped' and coalesce(e.stop_reason, '') not in ('replied','bounced','unsubscribed'))::integer as sto
      from public.email_sequence_enrollments e join seqs on seqs.id = e.sequence_id
     group by e.sequence_id
  ),
  msg as (
    select e.sequence_id as sid,
           count(*)::integer as n,
           count(*) filter (where m.bounced_at is null)::integer as del,
           count(*) filter (where m.opened_at is not null and not coalesce(m.open_was_prefetch, false))::integer as ope,
           count(*) filter (where m.clicked_at is not null)::integer as cli,
           count(*) filter (where m.replied_at is not null)::integer as rep
      from public.email_messages m
      join public.email_sequence_enrollments e on e.id = m.enrollment_id
      join seqs on seqs.id = e.sequence_id
     where m.status = 'sent'
     group by e.sequence_id
  )
  select seqs.id,
         coalesce(st.n, 0), coalesce(ppl.n, 0), coalesce(ppl.act, 0), coalesce(ppl.pau, 0),
         coalesce(ppl.fin, 0), coalesce(ppl.rep, 0), coalesce(ppl.bou, 0), coalesce(ppl.uns, 0),
         coalesce(ppl.sto, 0), coalesce(msg.n, 0), coalesce(msg.del, 0), coalesce(msg.ope, 0),
         coalesce(msg.cli, 0), coalesce(msg.rep, 0)
    from seqs
    left join st on st.sid = seqs.id
    left join ppl on ppl.sid = seqs.id
    left join msg on msg.sid = seqs.id;
end;
$$;

revoke all on function public.email_sequence_list_stats(uuid, uuid) from public, anon;
grant execute on function public.email_sequence_list_stats(uuid, uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
