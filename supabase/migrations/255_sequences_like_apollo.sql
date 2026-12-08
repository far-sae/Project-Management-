-- 255_sequences_like_apollo.sql
--
-- Sequences that work and look like Apollo's.
--
--   Part one: the page. Numbers for the list of sequences and for every step,
--   and people who can be paused and picked up again.
--   Part two: more kinds of step. A manual email (written or checked by a
--   person before it goes), a phone call, a to-do and a LinkedIn reminder.
--   The last four are TASKS for a person; doing one moves the person on.
--   Part three: smarter sending. A/B versions of a step, a follow-up that
--   replies to the subject the person actually got, chosen days and hours in
--   the person's own time zone, more stop rules, and clicks.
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
    -- Version A is the step's campaign, version B its second one (part three).
    select st.step_index as idx,
           case when m.campaign_id = st.campaign_b_id then 'b' else 'a' end as which,
           m.status, m.bounced_at, m.replied_at, m.opened_at, m.open_was_prefetch, m.clicked_at,
           m.to_email, m.campaign_id, m.organization_id
      from public.email_sequence_steps st
      join public.email_messages m
        on m.campaign_id = st.campaign_id
        or (st.campaign_b_id is not null and m.campaign_id = st.campaign_b_id)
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

-- ══ Part two: kinds of step, and tasks ═════════════════════════════════

do $do$
begin
  if to_regclass('public.email_sequence_steps') is null or to_regclass('public.email_messages') is null then
    raise notice 'The sequence tables are not there yet: run the email files (152 to 168) first, then this file again.';
    return;
  end if;

  -- Every step that was there is an automatic email, which is the default.
  execute $q$alter table public.email_sequence_steps add column if not exists kind text not null default 'auto_email'$q$;
  execute 'alter table public.email_sequence_steps drop constraint if exists email_sequence_steps_kind_check';
  execute $q$alter table public.email_sequence_steps add constraint email_sequence_steps_kind_check
    check (kind in ('auto_email','manual_email','call','todo','linkedin')) not valid$q$;
  -- What the person doing a task should do: "Ask about the launch date."
  execute $q$alter table public.email_sequence_steps add column if not exists note text not null default ''$q$;
  execute 'alter table public.email_sequence_steps drop constraint if exists email_sequence_steps_note_check';
  execute $q$alter table public.email_sequence_steps add constraint email_sequence_steps_note_check
    check (char_length(note) <= 2000) not valid$q$;

  -- Who gets the tasks of this sequence. Empty: the person who made it.
  execute 'alter table public.email_sequences add column if not exists task_owner uuid';

  -- ── the tasks ──
  execute $q$create table if not exists public.email_sequence_tasks (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null,
    sequence_id uuid not null references public.email_sequences(id) on delete cascade,
    step_id uuid references public.email_sequence_steps(id) on delete set null,
    enrollment_id uuid not null references public.email_sequence_enrollments(id) on delete cascade,
    step_index integer not null,
    kind text not null,
    status text not null default 'open',
    assigned_to uuid,
    due_at timestamptz not null default now(),
    -- The manual email once it was written and sent off.
    message_id uuid references public.email_messages(id) on delete set null,
    -- What the person wrote down: "Left a message", "Wants a call next week".
    outcome_note text,
    completed_at timestamptz,
    completed_by uuid,
    created_at timestamptz not null default now(),
    unique (enrollment_id, step_index)
  )$q$;
  execute 'alter table public.email_sequence_tasks drop constraint if exists email_sequence_tasks_kind_check';
  execute $q$alter table public.email_sequence_tasks add constraint email_sequence_tasks_kind_check
    check (kind in ('manual_email','call','todo','linkedin')) not valid$q$;
  execute 'alter table public.email_sequence_tasks drop constraint if exists email_sequence_tasks_status_check';
  execute $q$alter table public.email_sequence_tasks add constraint email_sequence_tasks_status_check
    check (status in ('open','done','skipped','sent','cancelled')) not valid$q$;
  execute 'alter table public.email_sequence_tasks drop constraint if exists email_sequence_tasks_outcome_note_check';
  execute $q$alter table public.email_sequence_tasks add constraint email_sequence_tasks_outcome_note_check
    check (outcome_note is null or char_length(outcome_note) <= 2000) not valid$q$;
  execute $q$create index if not exists email_sequence_tasks_open
    on public.email_sequence_tasks (organization_id, due_at) where status = 'open'$q$;
  execute $q$create index if not exists email_sequence_tasks_assigned
    on public.email_sequence_tasks (assigned_to) where status = 'open'$q$;

  execute 'alter table public.email_sequence_tasks enable row level security';
  -- Read only from the browser. Doing a task goes through
  -- complete_sequence_task(), which checks who is asking.
  execute 'revoke all on public.email_sequence_tasks from public, anon, authenticated';
  execute 'grant select on public.email_sequence_tasks to authenticated';
  execute 'grant all on public.email_sequence_tasks to service_role';
  execute 'drop policy if exists email_sequence_tasks_read on public.email_sequence_tasks';
  execute $q$create policy email_sequence_tasks_read on public.email_sequence_tasks for select to authenticated using (
    exists (select 1 from public.email_sequences s
             where s.id = sequence_id and public.can_access_email_scope(s.organization_id, s.workspace_id))
  )$q$;

  -- ── the words of one email, when they are not the step's own ──
  --
  -- A manual email is written by a person for one person, and a follow-up to
  -- somebody who got version B of the first email replies to B's subject. The
  -- outbox (152) has no subject and no body: they live on the step's hidden
  -- campaign. So the few emails whose words differ carry them here, and the
  -- mail worker uses them in place of the campaign's.
  execute $q$create table if not exists public.email_message_content (
    message_id uuid primary key references public.email_messages(id) on delete cascade,
    organization_id uuid not null,
    subject text,
    body_html text,
    created_at timestamptz not null default now()
  )$q$;
  execute 'alter table public.email_message_content enable row level security';
  execute 'revoke all on public.email_message_content from public, anon, authenticated';
  execute 'grant select on public.email_message_content to authenticated';
  execute 'grant all on public.email_message_content to service_role';
  execute 'drop policy if exists email_message_content_read on public.email_message_content';
  -- Whoever may read the email may read its words.
  execute $q$create policy email_message_content_read on public.email_message_content for select to authenticated using (
    exists (select 1 from public.email_messages m where m.id = message_id)
  )$q$;
end
$do$;

-- ── stopping closes open tasks too ─────────────────────────────────────
--
-- Re-declared once more (part one has the reasons): a person who replies,
-- bounces or unsubscribes must not be phoned about this sequence either.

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
  ), closed as (
    update public.email_sequence_tasks t
       set status = 'cancelled',
           completed_at = now()
      from stopped
     where t.enrollment_id = stopped.id
       and t.status = 'open'
    returning t.id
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
  ), closed as (
    update public.email_sequence_tasks t
       set status = 'cancelled',
           completed_at = now()
      from stopped
     where t.enrollment_id = stopped.id
       and t.status = 'open'
    returning t.id
  )
  select count(*) into v_stopped from stopped;

  return v_stopped;
end;
$$;

revoke all on function public.stop_enrollment(uuid, text) from public, anon, authenticated;
grant execute on function public.stop_enrollment(uuid, text) to service_role;

-- ── the claim knows the kinds ──────────────────────────────────────────
--
-- Re-declared from 159 (same name, same columns back). What is the same: due
-- people of active sequences, oldest first, FOR UPDATE SKIP LOCKED; an
-- address on the do-not-email list ends; a pinned mailbox that has gone ends
-- the person; an email step with no saved words waits; the advance and the
-- write are one statement; a person past the last step is finished.
--
-- What is new: a TASK step (manual email, call, to-do, LinkedIn) writes a
-- task for a person instead of an email. The person then waits on it, with
-- nothing scheduled, exactly as they wait on a queued email; doing the task
-- (complete_sequence_task) moves them on.
--
-- And from part three: a sequence with a schedule takes a person only on its
-- days and hours, in the person's own time zone when known; an A/B step sends
-- version A or B, half and half, or the winner once one is picked; and a
-- follow-up with no subject of its own replies to the subject the person
-- actually got first (see the end of the function).

create or replace function public.claim_sequence_enrollments(p_limit integer default 50)
returns table (
  enrollment_id uuid,
  message_id uuid,
  step_index integer
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ids uuid[];
begin
  select array_agg(d.id)
    into v_ids
    from (
      select e.id
        from public.email_sequence_enrollments e
        join public.email_sequences s on s.id = e.sequence_id
       where e.status = 'active'
         and e.next_due_at is not null
         and e.next_due_at <= now()
         and s.status = 'active'
         -- Outside its days and hours the person stays due, and is taken
         -- once the window opens. A sequence without a schedule is always open.
         and public.email_sequence_open_now(
               s.schedule_enabled, s.send_days, s.send_start_hour, s.send_end_hour,
               case when s.use_person_time_zone and nullif(btrim(e.time_zone), '') is not null
                         and public.email_safe_timezone(e.time_zone) = e.time_zone
                    then e.time_zone else s.time_zone end,
               now())
       order by e.next_due_at
       limit greatest(p_limit, 0)
         for update of e skip locked
    ) d;

  if v_ids is null then
    return;
  end if;

  update public.email_sequence_enrollments e
     set status = 'stopped',
         stop_reason = 'unsubscribed',
         stopped_at = now(),
         next_due_at = null
   where e.id = any(v_ids)
     and exists (
       select 1
         from public.email_suppressions sup
        where sup.organization_id = e.organization_id
          and lower(sup.email) = lower(e.to_email)
     );

  -- A pinned mailbox that has gone or is out of rotation ends the person
  -- (159). Not for a call, a to-do or a LinkedIn reminder: those send nothing.
  update public.email_sequence_enrollments e
     set status = 'stopped',
         stop_reason = 'failed',
         stopped_at = now(),
         next_due_at = null
   where e.id = any(v_ids)
     and e.status = 'active'
     and not exists (
       select 1 from public.email_sequence_steps st
        where st.sequence_id = e.sequence_id
          and st.step_index = e.current_step
          and st.kind in ('call','todo','linkedin')
     )
     and (
       (
         e.account_id is not null
         and not exists (
           select 1
             from public.email_accounts a
            where a.id = e.account_id
              and a.is_active
              and a.status <> 'error'
         )
       )
       or (e.account_id is null and e.pinned_at is not null)
     );

  -- An email step with no saved words is not sendable yet: the person stays
  -- due and is taken the moment the step is saved (159).
  select array_agg(t.id)
    into v_ids
    from unnest(v_ids) as t(id)
   where not exists (
     select 1
       from public.email_sequence_enrollments e
       join public.email_sequence_steps st
         on st.sequence_id = e.sequence_id
        and st.step_index = e.current_step
      where e.id = t.id
        and st.kind in ('auto_email','manual_email')
        and st.campaign_id is null
   );

  if v_ids is null then
    return;
  end if;

  return query
  with claimed as (
    update public.email_sequence_enrollments e
       set current_step = e.current_step + 1,
           next_due_at = null
     where e.id = any(v_ids)
       and e.status = 'active'
    returning e.id, e.sequence_id, e.organization_id, e.contact_id,
              e.current_step - 1 as taking_step,
              e.account_id, e.to_email, e.to_name, e.merge_data
  ),
  ready as (
    select c.id as enrollment,
           c.sequence_id as seq,
           c.organization_id as org,
           c.contact_id as contact,
           c.to_email as address,
           c.to_name as display_name,
           c.merge_data as merge,
           c.account_id as pin,
           st.id as step,
           st.kind as step_kind,
           -- Version B for half the people (the same half every time for a
           -- given person and step), or the winner once one is picked. A
           -- step without a version B sends A, as every step always has.
           case
             when st.campaign_b_id is null then st.campaign_id
             when st.ab_winner = 'a' then st.campaign_id
             when st.ab_winner = 'b' then st.campaign_b_id
             when (hashtext(c.id::text || ':' || st.step_index::text) & 1) = 1 then st.campaign_b_id
             else st.campaign_id
           end as campaign,
           st.step_index as idx,
           coalesce(s.task_owner, s.created_by) as owner
      from claimed c
      join public.email_sequence_steps st
        on st.sequence_id = c.sequence_id
       and st.step_index = c.taking_step
      join public.email_sequences s on s.id = c.sequence_id
     where st.kind <> 'auto_email' or st.campaign_id is not null
  ),
  queued as (
    insert into public.email_messages (
      campaign_id, organization_id, contact_id, enrollment_id, step_index,
      to_email, to_name, merge_data, pinned_account_id, status, send_after
    )
    select r.campaign, r.org, r.contact, r.enrollment, r.idx,
           r.address, r.display_name, r.merge,
           r.pin,
           'queued',
           now()
      from ready r
     where r.step_kind = 'auto_email'
    returning public.email_messages.id,
              public.email_messages.enrollment_id,
              public.email_messages.step_index
  ),
  tasked as (
    insert into public.email_sequence_tasks as tk (
      organization_id, sequence_id, step_id, enrollment_id, step_index, kind, status, assigned_to, due_at
    )
    select r.org, r.seq, r.step, r.enrollment, r.idx, r.step_kind, 'open', r.owner, now()
      from ready r
     where r.step_kind <> 'auto_email'
    on conflict on constraint email_sequence_tasks_enrollment_id_step_index_key do update
       set status = 'open', due_at = excluded.due_at, completed_at = null, completed_by = null,
           kind = excluded.kind, step_id = excluded.step_id
    returning tk.id
  )
  select q.enrollment_id, q.id, q.step_index from queued q;

  -- A follow-up with no subject of its own replies to the subject the person
  -- actually got first. Saving a step writes "Re: " + version A's subject on
  -- its campaign (saveStep), which is right for everybody who got A; somebody
  -- who got version B, or a first email a person rewrote by hand, gets their
  -- own "Re:" here, kept with the email (email_message_content). Nothing is
  -- written when the campaign's subject is already the right one, so a
  -- sequence without A/B sends exactly as before.
  insert into public.email_message_content (message_id, organization_id, subject)
  select m.id, m.organization_id, public.email_reply_subject(fc.got)
    from public.email_messages m
    join public.email_sequence_enrollments e on e.id = m.enrollment_id
    join public.email_sequence_steps st on st.sequence_id = e.sequence_id and st.step_index = m.step_index
    join public.email_campaigns mc on mc.id = m.campaign_id
    join lateral (
      select coalesce(nullif(btrim(own.subject), ''), c0.subject) as got
        from public.email_messages m0
        join public.email_campaigns c0 on c0.id = m0.campaign_id
        left join public.email_message_content own on own.message_id = m0.id
       where m0.enrollment_id = e.id
         and m0.step_index = 0
         and m0.status = 'sent'
       order by m0.sent_at desc nulls last
       limit 1
    ) fc on true
   where m.enrollment_id = any(v_ids)
     and m.status = 'queued'
     and m.step_index > 0
     and btrim(case when m.campaign_id = st.campaign_b_id then coalesce(st.subject_b, '') else st.subject end) = ''
     and coalesce(btrim(fc.got), '') <> ''
     and public.email_reply_subject(fc.got) is distinct from mc.subject
     and not exists (select 1 from public.email_message_content x where x.message_id = m.id);

  update public.email_sequence_enrollments e
     set status = 'completed',
         next_due_at = null
   where e.id = any(v_ids)
     and e.status = 'active'
     and not exists (
       select 1
         from public.email_sequence_steps st
        where st.sequence_id = e.sequence_id
          and st.step_index = e.current_step - 1
     );
end;
$$;

revoke all on function public.claim_sequence_enrollments(integer) from public, anon, authenticated;
grant execute on function public.claim_sequence_enrollments(integer) to service_role;

-- ── the net under the engine knows about tasks ─────────────────────────
--
-- Re-declared from 159 with one change: a person waiting on an OPEN task is
-- waiting, not stalled, and must not be stopped as 'failed'.

create or replace function public.reconcile_stalled_enrollments()
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_fixed integer;
  v_second integer;
begin
  with latest as (
    select distinct on (m.enrollment_id)
           m.enrollment_id,
           m.status,
           m.to_email,
           m.organization_id
      from public.email_messages m
     where m.enrollment_id is not null
     order by m.enrollment_id, m.step_index desc, m.created_at desc
  )
  update public.email_sequence_enrollments e
     set status = 'stopped',
         stop_reason = case
                         when l.status = 'suppressed' then 'unsubscribed'
                         else 'failed'
                       end,
         stopped_at = now(),
         next_due_at = null
    from latest l
   where l.enrollment_id = e.id
     and e.status = 'active'
     and e.next_due_at is null
     and l.status in ('failed', 'suppressed')
     and not exists (
       select 1 from public.email_sequence_tasks t
        where t.enrollment_id = e.id
          and t.step_index = e.current_step - 1
          and t.status = 'open'
     );

  get diagnostics v_fixed = row_count;

  update public.email_sequence_enrollments e
     set status = 'stopped',
         stop_reason = 'failed',
         stopped_at = now(),
         next_due_at = null
   where e.status = 'active'
     and e.next_due_at is null
     and e.current_step > 0
     and not exists (
       select 1
         from public.email_messages m
        where m.enrollment_id = e.id
          and m.step_index = e.current_step - 1
     )
     and not exists (
       select 1 from public.email_sequence_tasks t
        where t.enrollment_id = e.id
          and t.step_index = e.current_step - 1
          and t.status = 'open'
     );

  get diagnostics v_second = row_count;
  return v_fixed + v_second;
end;
$$;

revoke all on function public.reconcile_stalled_enrollments() from public, anon, authenticated;
grant execute on function public.reconcile_stalled_enrollments() to service_role;

-- ── doing a task ───────────────────────────────────────────────────────
--
--   'done'     the call was made, the to-do done, the LinkedIn reminder seen
--   'skipped'  not done, on purpose
--   'sent'     a manual email, written and checked, handed to the outbox
--
-- 'done' and 'skipped' move the person on at once: the next step is due
-- after its own wait, or the person is finished. 'sent' puts the email in
-- the outbox as an ordinary step of the sequence (pinned to the person's
-- mailbox, in the same thread), and the next step becomes due once it has
-- actually gone out, exactly as for an automatic email (159c).

create or replace function public.complete_sequence_task(
  p_task uuid,
  p_outcome text,
  p_subject text default null,
  p_body text default null,
  p_note text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_task public.email_sequence_tasks%rowtype;
  v_e public.email_sequence_enrollments%rowtype;
  v_org uuid;
  v_workspace uuid;
  v_campaign uuid;
  v_delay integer;
  v_message uuid;
begin
  if p_outcome is null or p_outcome not in ('done', 'skipped', 'sent') then
    raise exception 'Unknown way to finish a task.';
  end if;

  select * into v_task from public.email_sequence_tasks t where t.id = p_task for update;
  if not found then
    raise exception 'This task is not there any more.';
  end if;

  select s.organization_id, s.workspace_id into v_org, v_workspace
    from public.email_sequences s where s.id = v_task.sequence_id;
  if v_org is null or not public.can_access_email_scope(v_org, v_workspace) or public.is_org_viewer(v_org) then
    raise exception 'You cannot change this task.';
  end if;

  if v_task.status <> 'open' then
    raise exception 'This task is already done.';
  end if;

  select * into v_e from public.email_sequence_enrollments e where e.id = v_task.enrollment_id for update;
  if v_e.status = 'paused' then
    raise exception 'This person is paused in the sequence. Pick them up first.';
  end if;
  if v_e.status <> 'active' then
    update public.email_sequence_tasks t set status = 'cancelled', completed_at = now() where t.id = p_task;
    return 'cancelled';
  end if;

  if p_outcome = 'sent' then
    if v_task.kind <> 'manual_email' then
      raise exception 'Only an email task can be sent.';
    end if;
    if coalesce(btrim(p_body), '') = '' then
      raise exception 'Write the email before sending it.';
    end if;
    if coalesce(btrim(p_subject), '') = '' then
      raise exception 'Give the email a subject before sending it.';
    end if;
    if exists (
      select 1 from public.email_suppressions sup
       where sup.organization_id = v_e.organization_id and lower(sup.email) = lower(v_e.to_email)
    ) then
      raise exception 'This address is on the do-not-email list, so nothing was sent.';
    end if;
    select st.campaign_id into v_campaign
      from public.email_sequence_steps st
     where st.sequence_id = v_e.sequence_id and st.step_index = v_task.step_index;
    if v_campaign is null then
      raise exception 'This step has no saved email yet. Open the sequence and save the step.';
    end if;

    insert into public.email_messages (
      campaign_id, organization_id, contact_id, enrollment_id, step_index,
      to_email, to_name, merge_data, pinned_account_id, status, send_after
    ) values (
      v_campaign, v_e.organization_id, v_e.contact_id, v_e.id, v_task.step_index,
      v_e.to_email, v_e.to_name, v_e.merge_data, v_e.account_id, 'queued', now()
    ) returning id into v_message;

    insert into public.email_message_content (message_id, organization_id, subject, body_html)
    values (v_message, v_e.organization_id, btrim(p_subject), p_body);

    update public.email_sequence_tasks t
       set status = 'sent', message_id = v_message, completed_at = now(), completed_by = auth.uid(),
           outcome_note = nullif(btrim(coalesce(p_note, '')), '')
     where t.id = p_task;
    return 'sent';
  end if;

  update public.email_sequence_tasks t
     set status = p_outcome, completed_at = now(), completed_by = auth.uid(),
         outcome_note = nullif(btrim(coalesce(p_note, '')), '')
   where t.id = p_task;

  -- Moved on only if they are still waiting on THIS step.
  if v_e.next_due_at is null and v_e.current_step = v_task.step_index + 1 then
    select st.delay_hours into v_delay
      from public.email_sequence_steps st
     where st.sequence_id = v_e.sequence_id and st.step_index = v_task.step_index + 1;
    if v_delay is null then
      update public.email_sequence_enrollments e
         set status = 'completed', next_due_at = null
       where e.id = v_e.id;
    else
      update public.email_sequence_enrollments e
         set next_due_at = now() + make_interval(hours => v_delay)
       where e.id = v_e.id;
    end if;
  end if;
  return p_outcome;
end;
$$;

revoke all on function public.complete_sequence_task(uuid, text, text, text, text) from public, anon;
grant execute on function public.complete_sequence_task(uuid, text, text, text, text) to authenticated, service_role;

-- ══ Part three: smarter sending ════════════════════════════════════════
--
--   A/B        a step can have a version B (its own subject and words, on
--              its own hidden campaign). People are split 50/50, each
--              version is counted on its own, and once a winner is picked
--              everybody after gets the winner.
--   thread     a follow-up with no subject of its own replies to the subject
--              the person actually got (159 already threads it with
--              In-Reply-To and References; this makes the "Re:" right when
--              the first step was an A/B test).
--   schedule   send only on chosen days and hours, in the person's own time
--              zone when it is known, else the sequence's. Off for every
--              sequence that was there: they send as before.
--   stop rules on reply, bounce and unsubscribe (always, as before), and
--              now also when a meeting is booked with the lead, or the lead
--              moves to a chosen step in the CRM.
--   clicks     counted like opens (161), when the team switches them on.

do $do$
begin
  if to_regclass('public.email_sequence_steps') is null or to_regclass('public.email_campaigns') is null then
    raise notice 'The sequence tables are not there yet: run the email files (152 to 168) first, then this file again.';
    return;
  end if;

  -- ── A/B ──
  execute 'alter table public.email_sequence_steps add column if not exists subject_b text';
  execute 'alter table public.email_sequence_steps add column if not exists body_html_b text';
  execute 'alter table public.email_sequence_steps add column if not exists campaign_b_id uuid';
  if not exists (select 1 from pg_constraint where conname = 'email_sequence_steps_campaign_b_fk') then
    execute 'alter table public.email_sequence_steps add constraint email_sequence_steps_campaign_b_fk
      foreign key (campaign_b_id) references public.email_campaigns(id) on delete set null';
  end if;
  execute 'alter table public.email_sequence_steps add column if not exists ab_winner text';
  execute 'alter table public.email_sequence_steps drop constraint if exists email_sequence_steps_ab_winner_check';
  execute $q$alter table public.email_sequence_steps add constraint email_sequence_steps_ab_winner_check
    check (ab_winner is null or ab_winner in ('a','b')) not valid$q$;

  -- ── schedule ──
  execute 'alter table public.email_sequences add column if not exists schedule_enabled boolean not null default false';
  execute $q$alter table public.email_sequences add column if not exists send_days integer[] not null default '{1,2,3,4,5}'$q$;
  execute 'alter table public.email_sequences add column if not exists send_start_hour integer not null default 9';
  execute 'alter table public.email_sequences add column if not exists send_end_hour integer not null default 17';
  execute $q$alter table public.email_sequences add column if not exists time_zone text not null default 'UTC'$q$;
  execute 'alter table public.email_sequences add column if not exists use_person_time_zone boolean not null default true';
  execute 'alter table public.email_sequences drop constraint if exists email_sequences_send_hours_check';
  execute $q$alter table public.email_sequences add constraint email_sequences_send_hours_check
    check (send_start_hour between 0 and 23 and send_end_hour between 1 and 24 and send_start_hour < send_end_hour) not valid$q$;
  -- ISO days, as the team's own send window has them (156): 1 is Monday, 7 is Sunday.
  execute 'alter table public.email_sequences drop constraint if exists email_sequences_send_days_check';
  execute $q$alter table public.email_sequences add constraint email_sequences_send_days_check
    check (send_days <@ array[1,2,3,4,5,6,7]) not valid$q$;
  execute 'alter table public.email_sequences drop constraint if exists email_sequences_time_zone_check';
  execute $q$alter table public.email_sequences add constraint email_sequences_time_zone_check
    check (char_length(time_zone) between 1 and 64) not valid$q$;

  -- The person's own time zone, when the list or the CRM knows it.
  execute 'alter table public.email_sequence_enrollments add column if not exists time_zone text';
  execute 'alter table public.email_sequence_enrollments drop constraint if exists email_sequence_enrollments_time_zone_check';
  execute $q$alter table public.email_sequence_enrollments add constraint email_sequence_enrollments_time_zone_check
    check (time_zone is null or char_length(time_zone) <= 64) not valid$q$;

  -- ── stop rules ──
  -- Off for every sequence that was there (they stop as before); the app
  -- switches it on for a new one.
  execute 'alter table public.email_sequences add column if not exists stop_on_meeting boolean not null default false';
  -- The CRM steps (crm_contacts.lead_status) that end the sequence for a lead.
  execute $q$alter table public.email_sequences add column if not exists stop_on_lead_statuses text[] not null default '{}'$q$;

  -- ── clicks ──
  -- Off unless the team switches it on, like opens (161): which link a
  -- customer's customer clicked is theirs to decide to record.
  if to_regclass('public.email_settings') is not null then
    execute 'alter table public.email_settings add column if not exists track_clicks boolean not null default false';
  end if;
end
$do$;

-- "Re: " in front, once.
create or replace function public.email_reply_subject(p_subject text)
returns text
language plpgsql
immutable
set search_path = public, pg_catalog
as $$
begin
  if p_subject is null then
    return null;
  end if;
  if p_subject ~* '^\s*re\s*:' then
    return p_subject;
  end if;
  return 'Re: ' || p_subject;
end;
$$;

grant execute on function public.email_reply_subject(text) to authenticated, service_role;

-- Whether a sequence may send now, for one person. A sequence without a
-- schedule always may (the team's own send window still applies to every
-- email, 156). A time zone that is not a real one counts as UTC.
create or replace function public.email_sequence_open_now(
  p_enabled boolean,
  p_days integer[],
  p_start integer,
  p_end integer,
  p_time_zone text,
  p_at timestamptz default now()
)
returns boolean
language plpgsql
stable
set search_path = public, pg_catalog
as $$
declare
  v_local timestamp;
  v_day integer;
  v_hour integer;
begin
  if not coalesce(p_enabled, false) then
    return true;
  end if;
  v_local := p_at at time zone public.email_safe_timezone(p_time_zone);
  v_day := extract(isodow from v_local)::integer;
  v_hour := extract(hour from v_local)::integer;
  return v_day = any(coalesce(p_days, '{}'::integer[]))
     and v_hour >= coalesce(p_start, 0)
     and v_hour < coalesce(p_end, 24);
end;
$$;

grant execute on function public.email_sequence_open_now(boolean, integer[], integer, integer, text, timestamptz) to authenticated, service_role;

-- ── clicks ─────────────────────────────────────────────────────────────
--
-- Called by the link redirect behind every tracked link (api/email/open.ts),
-- which has already checked the link's signature. The same shape as
-- record_email_open (161): the team's switch is checked here, so switching
-- clicks off stops recording them from mail already sent; the first click
-- never moves and is what the campaign counts; every click adds to the count.
create or replace function public.record_email_click(p_message uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_first boolean;
begin
  if not exists (
    select 1
      from public.email_messages m
      join public.email_settings s on s.organization_id = m.organization_id
     where m.id = p_message
       and s.track_clicks
  ) then
    return;
  end if;

  update public.email_messages m
     set clicked_at = now()
   where m.id = p_message
     and m.status = 'sent'
     and m.clicked_at is null;
  v_first := found;

  update public.email_messages m
     set click_count = m.click_count + 1
   where m.id = p_message
     and m.status = 'sent';

  if v_first then
    update public.email_campaigns c
       set clicked_count = c.clicked_count + 1
      from public.email_messages m
     where m.id = p_message
       and c.id = m.campaign_id;
  end if;
end;
$$;

revoke all on function public.record_email_click(uuid) from public, anon, authenticated;
grant execute on function public.record_email_click(uuid) to service_role;

-- ── stop when a meeting is booked ──────────────────────────────────────
--
-- A meeting booked with the lead (221) ends every sequence that says
-- "stop when a meeting is booked", for that lead: by the lead's record, or by
-- the lead's address for somebody enrolled from a list. Never in the way of
-- saving the meeting: any failure here is swallowed.
create or replace function public.email_sequence_stop_on_meeting()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_email text;
begin
  if new.contact_id is null or new.cancelled_at is not null then
    return new;
  end if;
  begin
    select lower(btrim(c.email)) into v_email from public.crm_contacts c where c.id = new.contact_id;
    perform public.stop_enrollment(e.id, 'meeting_booked')
       from public.email_sequence_enrollments e
       join public.email_sequences s on s.id = e.sequence_id
      where e.organization_id = new.organization_id
        and e.status in ('active', 'paused')
        and s.stop_on_meeting
        and (e.contact_id = new.contact_id or (v_email is not null and lower(e.to_email) = v_email));
  exception when others then
    null;
  end;
  return new;
end;
$$;

revoke all on function public.email_sequence_stop_on_meeting() from public, anon, authenticated;

-- ── stop when the lead moves on in the CRM ─────────────────────────────
create or replace function public.email_sequence_stop_on_lead_status()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_email text;
begin
  if new.lead_status is not distinct from old.lead_status then
    return new;
  end if;
  begin
    v_email := lower(btrim(new.email));
    perform public.stop_enrollment(e.id, 'lead_stage')
       from public.email_sequence_enrollments e
       join public.email_sequences s on s.id = e.sequence_id
      where e.organization_id = new.organization_id
        and e.status in ('active', 'paused')
        and new.lead_status::text = any(s.stop_on_lead_statuses)
        and (e.contact_id = new.id or (v_email is not null and v_email <> '' and lower(e.to_email) = v_email));
  exception when others then
    null;
  end;
  return new;
end;
$$;

revoke all on function public.email_sequence_stop_on_lead_status() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.crm_meetings') is not null then
    execute 'drop trigger if exists email_sequence_stop_on_meeting on public.crm_meetings';
    execute 'create trigger email_sequence_stop_on_meeting after insert on public.crm_meetings
      for each row execute function public.email_sequence_stop_on_meeting()';
  end if;
  if to_regclass('public.crm_contacts') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'crm_contacts' and column_name = 'lead_status') then
    execute 'drop trigger if exists email_sequence_stop_on_lead_status on public.crm_contacts';
    execute 'create trigger email_sequence_stop_on_lead_status after update of lead_status on public.crm_contacts
      for each row execute function public.email_sequence_stop_on_lead_status()';
  end if;
end
$do$;

notify pgrst, 'reload schema';
