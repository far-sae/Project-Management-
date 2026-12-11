-- 277_crm_booking.sql
-- Booking pages: a lead opens a person's link, picks a free time, and the
-- meeting is in the CRM.
--
--   crm_booking_pages   one page for each person in each workspace: its link
--                       name, its words, how long a meeting is, the weekly
--                       hours and their time zone, the time kept free between
--                       meetings, the earliest notice, how many days ahead,
--                       up to three questions, where the meeting happens, and
--                       whether a confirmation is emailed to the booker
--   crm_bookings        one row for each meeting somebody booked: when, with
--                       whom, their answers, and the private link (kept only
--                       as a fingerprint) they cancel or move it with
--
-- Who can do what:
--   - a person makes, changes and deletes their own page, in a workspace
--     whose CRM they can open (never a viewer);
--   - the owner and admins see the pages and the bookings of the workspace;
--   - a booking is seen by the person it is with; it is written by the server
--     only, so a signed-in browser reads and never changes one;
--   - somebody who is not signed in reads nothing here. The public page asks
--     the server, which hands out the page's words and the free times only.
--
-- Two people can never take the same time with one person: the database
-- refuses a second meeting that starts at the same moment (a unique index),
-- and one that overlaps another (a trigger that looks under a lock).
--
-- Safe to run more than once.

set search_path = public;

create table if not exists public.crm_booking_pages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
  -- Whose page it is.
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- The link name: /book/<slug>. Small letters, digits and dashes only.
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  enabled boolean not null default false,
  title text not null default 'Meeting' check (char_length(btrim(title)) between 1 and 80),
  intro text not null default '' check (char_length(intro) <= 600),
  duration_minutes integer not null default 30 check (duration_minutes in (15, 30, 45, 60)),
  time_zone text not null default 'UTC' check (char_length(time_zone) between 1 and 64),
  -- Seven days, Sunday first; each a list of {"from":"09:00","to":"17:00"}.
  hours jsonb not null default '[]'::jsonb check (jsonb_typeof(hours) = 'array' and pg_column_size(hours) <= 4000),
  buffer_minutes integer not null default 0 check (buffer_minutes between 0 and 120),
  notice_minutes integer not null default 240 check (notice_minutes between 0 and 20160),
  max_days integer not null default 30 check (max_days between 1 and 90),
  questions jsonb not null default '[]'::jsonb
    check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) <= 3 and pg_column_size(questions) <= 2000),
  -- phone: the person rings the booker. link: the person's own meeting link.
  location_kind text not null default 'phone' check (location_kind in ('phone', 'link')),
  location_detail text not null default '' check (char_length(location_detail) <= 500),
  -- The person's yes, given once: email a confirmation to everybody who books.
  confirm_email boolean not null default false,
  -- Email the person too when somebody books.
  notify_email boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_booking_pages_link_is_https check (location_kind <> 'link' or location_detail ~ '^https://[^[:space:]<>"]+$'),
  constraint crm_booking_pages_one_each unique (user_id, workspace_id)
);

create unique index if not exists crm_booking_pages_slug_key on public.crm_booking_pages (slug);
create index if not exists idx_crm_booking_pages_workspace on public.crm_booking_pages (workspace_id);

create table if not exists public.crm_bookings (
  id uuid primary key default gen_random_uuid(),
  -- Kept when the page is deleted: the meeting was still booked.
  page_id uuid references public.crm_booking_pages(id) on delete set null,
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
  -- The person the meeting is with.
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The lead it made or found. Kept when the lead is deleted.
  contact_id uuid references public.crm_contacts(id) on delete set null,
  -- The follow-up it put on the person's list (crm_tasks). No link kept by the database: a deleted follow-up changes nothing here.
  task_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  -- What the booker typed. Words from a stranger: shown as text only.
  name text not null check (char_length(btrim(name)) between 1 and 120),
  email text not null check (char_length(email) between 3 and 200),
  phone text check (phone is null or char_length(phone) <= 40),
  answers jsonb not null default '[]'::jsonb check (jsonb_typeof(answers) = 'array' and pg_column_size(answers) <= 6000),
  time_zone text not null default 'UTC' check (char_length(time_zone) between 1 and 64),
  location_kind text not null check (location_kind in ('phone', 'link')),
  location_detail text not null default '' check (char_length(location_detail) <= 500),
  -- The fingerprint (SHA-256) of the private link. The link itself is never kept.
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'booked' check (status in ('booked', 'cancelled')),
  cancelled_at timestamptz,
  cancelled_by text check (cancelled_by is null or cancelled_by in ('booker', 'host')),
  -- Counts up when the meeting moves or is cancelled, so a calendar replaces the old one.
  sequence integer not null default 0 check (sequence >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_bookings_ends_after_start check (ends_at > starts_at and ends_at <= starts_at + interval '8 hours')
);

create unique index if not exists crm_bookings_token_key on public.crm_bookings (token_hash);
-- One person, one meeting at a moment.
create unique index if not exists crm_bookings_one_start on public.crm_bookings (user_id, starts_at) where status = 'booked';
create index if not exists idx_crm_bookings_user on public.crm_bookings (user_id, starts_at);
create index if not exists idx_crm_bookings_workspace on public.crm_bookings (workspace_id, starts_at desc);
create index if not exists idx_crm_bookings_contact on public.crm_bookings (contact_id) where contact_id is not null;

-- Two meetings of one person never overlap, whatever their starts. The lock
-- makes two bookings for the same person wait for each other, so both cannot
-- look, see nothing, and both go in.
create or replace function public.crm_bookings_no_overlap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status <> 'booked' then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('crm_booking:' || new.user_id::text, 0));
  if exists (
    select 1 from public.crm_bookings b
    where b.user_id = new.user_id
      and b.status = 'booked'
      and b.id <> new.id
      and b.starts_at < new.ends_at
      and b.ends_at > new.starts_at
  ) then
    raise exception 'booking_slot_taken' using errcode = '23P01';
  end if;
  return new;
end
$$;

revoke all on function public.crm_bookings_no_overlap() from public, anon, authenticated;

drop trigger if exists crm_bookings_no_overlap_trg on public.crm_bookings;
create trigger crm_bookings_no_overlap_trg
  before insert or update of starts_at, ends_at, status, user_id on public.crm_bookings
  for each row execute function public.crm_bookings_no_overlap();

-- ─── Who can read and write ────────────────────────────────────────────

alter table public.crm_booking_pages enable row level security;
alter table public.crm_bookings enable row level security;

revoke all on public.crm_booking_pages from public, anon, authenticated;
revoke all on public.crm_bookings from public, anon, authenticated;
grant select, insert, update, delete on public.crm_booking_pages to authenticated;
-- Bookings are written by the server only.
grant select on public.crm_bookings to authenticated;
grant all on public.crm_booking_pages to service_role;
grant all on public.crm_bookings to service_role;

drop policy if exists crm_booking_pages_read on public.crm_booking_pages;
create policy crm_booking_pages_read on public.crm_booking_pages for select to authenticated
  using (
    user_id = auth.uid()
    or (public.is_org_admin_or_owner(organization_id) and public.can_access_crm_scope(organization_id, workspace_id))
  );

-- A page must be the person's own, in a workspace of that organisation whose CRM they can open.
drop policy if exists crm_booking_pages_add on public.crm_booking_pages;
create policy crm_booking_pages_add on public.crm_booking_pages for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.can_access_crm_scope(organization_id, workspace_id)
    and not public.is_org_viewer(organization_id)
    and exists (select 1 from public.workspaces w where w.workspace_id = crm_booking_pages.workspace_id and w.organization_id = crm_booking_pages.organization_id)
  );

drop policy if exists crm_booking_pages_change on public.crm_booking_pages;
create policy crm_booking_pages_change on public.crm_booking_pages for update to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and public.can_access_crm_scope(organization_id, workspace_id)
    and not public.is_org_viewer(organization_id)
    and exists (select 1 from public.workspaces w where w.workspace_id = crm_booking_pages.workspace_id and w.organization_id = crm_booking_pages.organization_id)
  );

drop policy if exists crm_booking_pages_remove on public.crm_booking_pages;
create policy crm_booking_pages_remove on public.crm_booking_pages for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists crm_bookings_read on public.crm_bookings;
create policy crm_bookings_read on public.crm_bookings for select to authenticated
  using (
    user_id = auth.uid()
    or (public.is_org_admin_or_owner(organization_id) and public.can_access_crm_scope(organization_id, workspace_id))
  );

-- Tell the API about the new tables straight away.
notify pgrst, 'reload schema';
