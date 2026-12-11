-- 284_booking_page_activity_reminders.sql
-- Booking, the third part: Booking is a page of its own (no longer a part of
-- the CRM), it keeps a log of what happened, and it reminds people before a
-- booked meeting. It adds to the tables of 277 and 281; nothing is taken away.
--
--   crm_booking_pages
--     send_reminders   the person's yes to reminders before the meeting. On
--                      for every page (also the ones made before this) until
--                      its person switches it off on the set-up page.
--
--   crm_bookings
--     moved_at           when the booker last moved the meeting. A reminder
--                        is planned from when the meeting got its time.
--     remind_token_hash  the fingerprint (SHA-256) of the private link the
--                        reminder emails carry. The link of the confirmation
--                        cannot be sent again (only its fingerprint was ever
--                        kept), so a reminder has a second one. As with the
--                        first, the link itself is never kept.
--
--   crm_booking_events   the Activity tab: one row for each thing that
--                        happened. A page was created, switched on or off,
--                        its link name or its settings were changed (written
--                        by the database itself when the page is saved, with
--                        the account that saved it); somebody booked, moved
--                        or cancelled, a reminder was sent or could not be
--                        (written by the server). It holds no words of a
--                        stranger: the booker's name is read from the booking.
--
--   crm_booking_reminders  one row for each reminder: which meeting and which
--                        of its times, which reminder (a day or an hour
--                        before), and to whom (the booker, the person in the
--                        app, the person by email). Only ONE such row can
--                        exist, so two runs of the timer can never both send
--                        the same reminder. Server only.
--
-- Who can read and write:
--   - the log is read like the bookings: a person their own, the owner and
--     admins the workspace's. Nobody writes it from a browser: who did what
--     is decided by the database (auth.uid()) and the server, never by a page;
--   - the reminders are read and written by the server only.
--
-- People who had Booking yesterday still have it: Booking was a part of the
-- CRM ("crm_booking" in org_member_access), so every person's choice for the
-- CRM is copied to the new page "booking", once. A person whose CRM is closed,
-- or whose "Booking page" part was closed, has Booking closed. The old part's
-- rows are then taken away.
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

  -- ─── 1. New columns ───────────────────────────────────────────────────
  execute 'alter table public.crm_booking_pages add column if not exists send_reminders boolean not null default true';
  execute 'alter table public.crm_bookings add column if not exists moved_at timestamptz';
  execute 'alter table public.crm_bookings add column if not exists remind_token_hash text';
  if not exists (select 1 from pg_constraint where conname = 'crm_bookings_remind_token_shape') then
    execute $q$alter table public.crm_bookings add constraint crm_bookings_remind_token_shape
      check (remind_token_hash is null or remind_token_hash ~ '^[0-9a-f]{64}$')$q$;
  end if;
  execute 'create unique index if not exists crm_bookings_remind_token_key on public.crm_bookings (remind_token_hash) where remind_token_hash is not null';

  -- ─── 2. The log of what happened ──────────────────────────────────────
  execute $q$
    create table if not exists public.crm_booking_events (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      -- Whose page or meeting it is: the log is theirs to read.
      user_id uuid not null references auth.users(id) on delete cascade,
      -- Kept when the page is deleted: it still happened.
      page_id uuid references public.crm_booking_pages(id) on delete set null,
      -- Gone with the booking: the log names nobody by itself.
      booking_id uuid references public.crm_bookings(id) on delete cascade,
      kind text not null check (kind in (
        'page_created', 'page_on', 'page_off', 'link_changed', 'settings_changed',
        'booked', 'moved', 'cancelled', 'reminder_sent', 'reminder_failed')),
      -- Who did it: a member of the team (actor_id), the person who booked, or the app itself.
      actor_kind text not null default 'system' check (actor_kind in ('member', 'booker', 'system')),
      actor_id uuid,
      detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4000),
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_crm_booking_events_workspace on public.crm_booking_events (workspace_id, created_at desc)';
  execute 'create index if not exists idx_crm_booking_events_user on public.crm_booking_events (user_id, created_at desc)';
  execute 'create index if not exists idx_crm_booking_events_booking on public.crm_booking_events (booking_id) where booking_id is not null';

  execute 'alter table public.crm_booking_events enable row level security';
  execute 'revoke all on public.crm_booking_events from public, anon, authenticated';
  -- Read only: nobody writes the log from a browser.
  execute 'grant select on public.crm_booking_events to authenticated';
  execute 'grant all on public.crm_booking_events to service_role';

  execute 'drop policy if exists crm_booking_events_read on public.crm_booking_events';
  execute $q$
    create policy crm_booking_events_read on public.crm_booking_events for select to authenticated
      using (
        user_id = auth.uid()
        or (public.is_org_admin_or_owner(organization_id) and public.can_access_crm_scope(organization_id, workspace_id))
      )
  $q$;

  -- ─── 3. The reminders, each written down once ─────────────────────────
  execute $q$
    create table if not exists public.crm_booking_reminders (
      id uuid primary key default gen_random_uuid(),
      booking_id uuid not null references public.crm_bookings(id) on delete cascade,
      -- day: a day before the meeting. hour: an hour before.
      kind text not null check (kind in ('day', 'hour')),
      -- booker: an email to the person who booked. host: a notice in the app. host_email: an email to the person the meeting is with.
      recipient text not null check (recipient in ('booker', 'host', 'host_email')),
      -- The time of the meeting it is for. A meeting that moves gets reminders of its own for the new time.
      starts_at timestamptz not null,
      -- claimed: a run is sending it. sent. failed: it will be tried again. skipped: not to be sent (no more email asked, no address).
      status text not null default 'claimed' check (status in ('claimed', 'sent', 'failed', 'skipped')),
      attempts integer not null default 1 check (attempts between 0 and 100),
      -- A short word for what went wrong. Never an address or the text of a message.
      problem text check (problem is null or char_length(problem) <= 60),
      claimed_at timestamptz not null default now(),
      sent_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      -- The rule that makes a reminder go once: one row for a meeting, its time, the reminder and the reader.
      constraint crm_booking_reminders_once unique (booking_id, kind, recipient, starts_at)
    )
  $q$;
  execute 'alter table public.crm_booking_reminders enable row level security';
  -- The server only: no policy, and nothing granted to a browser.
  execute 'revoke all on public.crm_booking_reminders from public, anon, authenticated';
  execute 'grant all on public.crm_booking_reminders to service_role';

  -- ─── 4. A saved page writes its own lines ─────────────────────────────
  -- Who saved it is the signed-in account as the database knows it. A page
  -- cannot say it was somebody else, and cannot leave the line out.
  execute $q$
    create or replace function public.crm_booking_pages_log()
    returns trigger
    language plpgsql
    security definer
    set search_path = public
    as $f$
    declare
      v_actor uuid := auth.uid();
      v_kind text := case when auth.uid() is null then 'system' else 'member' end;
      v_changed jsonb;
    begin
      if tg_op = 'INSERT' then
        insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id, detail)
        values (new.organization_id, new.workspace_id, new.user_id, new.id, 'page_created', v_kind, v_actor,
                jsonb_build_object('slug', new.slug, 'enabled', new.enabled));
        return new;
      end if;

      if new.enabled is distinct from old.enabled then
        insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id)
        values (new.organization_id, new.workspace_id, new.user_id, new.id, case when new.enabled then 'page_on' else 'page_off' end, v_kind, v_actor);
      end if;

      if new.slug is distinct from old.slug then
        insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id, detail)
        values (new.organization_id, new.workspace_id, new.user_id, new.id, 'link_changed', v_kind, v_actor,
                jsonb_build_object('from', old.slug, 'to', new.slug));
      end if;

      -- Everything else that is not the same as before, by the name of its column.
      select coalesce(jsonb_agg(n.key order by n.key), '[]'::jsonb) into v_changed
      from jsonb_each(to_jsonb(new)) n
      where n.key not in ('id', 'organization_id', 'workspace_id', 'user_id', 'slug', 'enabled', 'created_at', 'updated_at')
        and n.value is distinct from (to_jsonb(old) -> n.key);
      if jsonb_array_length(v_changed) > 0 then
        insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id, detail)
        values (new.organization_id, new.workspace_id, new.user_id, new.id, 'settings_changed', v_kind, v_actor,
                jsonb_build_object('changed', v_changed));
      end if;
      return new;
    end
    $f$
  $q$;
  execute 'revoke all on function public.crm_booking_pages_log() from public, anon, authenticated';
  execute 'drop trigger if exists crm_booking_pages_log_trg on public.crm_booking_pages';
  execute $q$
    create trigger crm_booking_pages_log_trg
      after insert or update on public.crm_booking_pages
      for each row execute function public.crm_booking_pages_log()
  $q$;

  -- ─── 5. What happened before this file ────────────────────────────────
  -- So the Activity tab is not empty: each page was created by its person
  -- when the page says so, and each booking was booked (and cancelled) when
  -- the booking says so. Written once: a line that is there is not added again.
  execute $q$
    insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id, detail, created_at)
    select p.organization_id, p.workspace_id, p.user_id, p.id, 'page_created', 'member', p.user_id, jsonb_build_object('slug', p.slug), p.created_at
    from public.crm_booking_pages p
    where not exists (select 1 from public.crm_booking_events e where e.page_id = p.id and e.kind = 'page_created')
  $q$;
  execute $q$
    insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, booking_id, kind, actor_kind, detail, created_at)
    select b.organization_id, b.workspace_id, b.user_id, b.page_id, b.id, 'booked', 'booker', '{}'::jsonb, b.created_at
    from public.crm_bookings b
    where not exists (select 1 from public.crm_booking_events e where e.booking_id = b.id and e.kind = 'booked')
  $q$;
  execute $q$
    insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, booking_id, kind, actor_kind, detail, created_at)
    select b.organization_id, b.workspace_id, b.user_id, b.page_id, b.id, 'cancelled',
           -- Which member of the team cancelled was not kept before this file: only that it was done from the app.
           case when b.cancelled_by = 'booker' then 'booker' else 'system' end,
           jsonb_build_object('by', coalesce(b.cancelled_by, 'host'), 'startsAt', b.starts_at),
           coalesce(b.cancelled_at, b.updated_at)
    from public.crm_bookings b
    where b.status = 'cancelled'
      and not exists (select 1 from public.crm_booking_events e where e.booking_id = b.id and e.kind = 'cancelled')
  $q$;
end
$do$;

-- ─── 6. Booking is a page of its own: who has it ──────────────────────────
-- Until now Booking was a part of the CRM. Each person's choice for the CRM is
-- copied to the page "booking", so whoever could use Booking still can and
-- nobody else gets it:
--   CRM open (use, manage)                      -> Booking open
--   CRM closed (off)                            -> Booking closed
--   the part "Booking page" closed (crm_booking) -> Booking closed
-- A person with no choice for the CRM gets no row: an admin has Booking until
-- the owner closes it, like every page. A row for "booking" that is already
-- there (the owner chose) is never changed, so running this again is safe.
do $do$
begin
  if to_regclass('public.org_member_access') is null then
    return;
  end if;

  insert into public.org_member_access (organization_id, user_id, area, level, granted_by, updated_at)
  select a.organization_id, a.user_id, 'booking',
         case
           when a.level = 'off' then 'off'
           when exists (
             select 1 from public.org_member_access p
             where p.organization_id = a.organization_id and p.user_id = a.user_id and p.area = 'crm_booking' and p.level = 'off'
           ) then 'off'
           else 'use'
         end,
         a.granted_by, now()
  from public.org_member_access a
  where a.area = 'crm'
  on conflict (organization_id, user_id, area) do nothing;

  -- Somebody with no choice for the CRM whose "Booking page" part was closed (an admin, mostly).
  insert into public.org_member_access (organization_id, user_id, area, level, granted_by, updated_at)
  select p.organization_id, p.user_id, 'booking', 'off', p.granted_by, now()
  from public.org_member_access p
  where p.area = 'crm_booking' and p.level = 'off'
  on conflict (organization_id, user_id, area) do nothing;

  -- The old part says nothing any more.
  delete from public.org_member_access where area = 'crm_booking';
end
$do$;

-- Tell the API about the new tables and columns straight away.
notify pgrst, 'reload schema';
