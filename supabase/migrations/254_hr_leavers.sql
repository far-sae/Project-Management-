-- 254_hr_leavers.sql
-- HR is the owner's. Everybody else sees their own, unless the owner gave them HR.
-- And: "Has left" for somebody who no longer works in the team.
--
-- 1. Only the owner sees everybody's HR
--
--    Before, an admin read and changed everybody's hours, leave, documents,
--    pay, expenses and income, because the HR tables let in "the owner or an
--    admin" (is_org_admin_or_owner). Now every admin is like a member there:
--    they see their own only. The owner sees everybody's. Somebody the owner
--    gave HR on Team -> Pages (org_member_access, area 'hr', 'use' or
--    'manage': 224) sees what that level gives, and this now works for an
--    admin too, not only for a member.
--
--      has_hr_access(org, level)   true for a member OR AN ADMIN with an 'hr' row.
--      Every policy on the HR tables below that let in admins (036, 037, 049,
--      050, 179, 220, 222, 223, 249, 251) is made again with the owner in the
--      admins' place. Each person's own rows stay theirs. The 224 policies of
--      the people with HR stay as they are.
--
--        time_entries, time_entry_changes, hr_time_fix_requests,
--        leave_requests, leave_allowances, public_holidays (changing them;
--        reading them stays open to the team), employee_documents and the
--        files of 'hr-documents', employee_profiles, expenses and the files of
--        'expense-receipts', income_entries, payroll_runs, payroll_items,
--        payroll_lines, payroll_uk_figures.
--
--      Finalising a pay run and marking it paid (or not paid): the owner only.
--      Approving leave and expenses: the owner or somebody with HR, never
--      their own (251 stays).
--
-- 2. Has left
--
--      hr_leavers                  one row for each person who left: their name,
--                                  email and job title at the time, the last
--                                  working day and a note. Read by the owner and
--                                  the people with HR.
--      record_hr_leaver(...)       the owner writes the row (before the person is
--                                  taken out of the team, so the name is kept), and
--                                  their HR profile is marked 'terminated' with the
--                                  last day, so no new pay run picks them up.
--
--    Their payslips, hours, leave and documents are never deleted.
--
-- Safe to run more than once. A part whose tables are not there yet is skipped.

set search_path = public;

-- ── has_hr_access: also for an admin the owner gave HR ──────────────────────
do $do$
begin
  if to_regclass('public.org_member_access') is null or to_regclass('public.organizations') is null then
    raise notice 'The table of people''s pages is not there yet: run 213_member_access.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create or replace function public.has_hr_access(p_org uuid, p_level text default 'use')
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select exists (
        select 1
        from public.org_member_access a
        join public.organizations o on o.organization_id = a.organization_id
        where a.organization_id = p_org
          and a.user_id = auth.uid()
          and a.area = 'hr'
          and ((p_level = 'use' and a.level in ('use', 'manage')) or (p_level = 'manage' and a.level = 'manage'))
          and exists (
            select 1
            from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
            where (m->>'userId') = auth.uid()::text
              and coalesce(m->>'status', 'active') = 'active'
              and (m->>'role') in ('member', 'admin')
          )
      );
    $f$
  $q$;
  execute 'revoke all on function public.has_hr_access(uuid, text) from public, anon';
  execute 'grant execute on function public.has_hr_access(uuid, text) to authenticated, service_role';
end
$do$;

-- ── The HR policies: the owner in the admins' place ─────────────────────────
-- Every policy on an HR table (and on the files of HR documents and expense
-- receipts) that names is_org_admin_or_owner is made again, the same in every
-- other way, with is_org_owner. Run again, there is nothing left to change.
do $do$
declare
  p record;
  who text;
  stmt text;
  hr_tables text[] := array[
    'time_entries', 'time_entry_changes', 'hr_time_fix_requests',
    'leave_requests', 'leave_allowances', 'public_holidays', 'employee_documents',
    'employee_profiles', 'expenses', 'income_entries',
    'payroll_runs', 'payroll_items', 'payroll_lines', 'payroll_uk_figures'
  ];
begin
  for p in
    select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
    from pg_policies
    where (
        (schemaname = 'public' and tablename = any (hr_tables))
        or (schemaname = 'storage' and tablename = 'objects'
            and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ '(hr-documents|expense-receipts)')
      )
      and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) like '%is_org_admin_or_owner(%'
  loop
    select string_agg(case when r = 'public' then 'public' else quote_ident(r) end, ', ')
      into who
      from unnest(p.roles) r;
    stmt := format('create policy %I on %I.%I as %s for %s to %s',
      p.policyname, p.schemaname, p.tablename, p.permissive, p.cmd, coalesce(who, 'public'));
    if p.qual is not null then
      stmt := stmt || ' using (' || replace(p.qual, 'is_org_admin_or_owner(', 'is_org_owner(') || ')';
    end if;
    if p.with_check is not null then
      stmt := stmt || ' with check (' || replace(p.with_check, 'is_org_admin_or_owner(', 'is_org_owner(') || ')';
    end if;
    execute format('drop policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    execute stmt;
  end loop;
end
$do$;

-- ── Finalising and paying a pay run: the owner only ─────────────────────────
do $do$
begin
  if to_regclass('public.payroll_runs') is null then
    raise notice 'The payroll tables are not there yet: run 037_hr_payroll.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create or replace function public.payroll_runs_guard_status_change()
    returns trigger
    language plpgsql
    security definer
    set search_path = public, pg_catalog
    as $f$
    begin
      if new.status is distinct from old.status then
        -- Finalising, marking paid, and taking either back: the owner only.
        if auth.uid() is not null
          and (new.status in ('finalized', 'paid') or old.status in ('finalized', 'paid'))
          and not public.is_org_owner(new.organization_id) then
          raise exception 'Only the owner can finalise a pay run or mark it paid.' using errcode = '42501';
        end if;

        -- Paid -> finalised: the paid stamp goes, so the next "Mark as paid" writes it again.
        if old.status = 'paid' and new.status = 'finalized' then
          new.paid_at := null;
          new.paid_by := null;
          new.paid_by_name := null;
        end if;
      end if;
      return new;
    end;
    $f$
  $q$;

  execute 'drop trigger if exists trg_payroll_runs_guard_status_change on public.payroll_runs';
  execute 'create trigger trg_payroll_runs_guard_status_change before update on public.payroll_runs
    for each row execute function public.payroll_runs_guard_status_change()';
end
$do$;

-- ── Has left ────────────────────────────────────────────────────────────────
create table if not exists public.hr_leavers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  user_id uuid not null,
  display_name text not null default '',
  email text,
  job_title text,
  left_on date not null default current_date,
  note text check (note is null or char_length(note) <= 1000),
  recorded_by uuid,
  recorded_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index if not exists idx_hr_leavers_org on public.hr_leavers (organization_id, left_on desc);

alter table public.hr_leavers enable row level security;
revoke all on public.hr_leavers from public, anon, authenticated;
grant select on public.hr_leavers to authenticated;
grant all on public.hr_leavers to service_role;

-- Read by the owner and the people with HR. Written only by record_hr_leaver.
do $do$
begin
  execute 'drop policy if exists hr_leavers_read on public.hr_leavers';
  if to_regprocedure('public.has_hr_access(uuid, text)') is not null then
    execute 'create policy hr_leavers_read on public.hr_leavers for select to authenticated
      using (public.is_org_owner(organization_id) or public.has_hr_access(organization_id, ''use''))';
  else
    execute 'create policy hr_leavers_read on public.hr_leavers for select to authenticated
      using (public.is_org_owner(organization_id))';
  end if;
end
$do$;

create or replace function public.record_hr_leaver(
  p_org uuid,
  p_user uuid,
  p_left_on date default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_name text;
  v_email text;
  v_title text;
  v_profile_name text;
  v_left date := coalesce(p_left_on, current_date);
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 1000), '');
  v_row public.hr_leavers;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  select owner_id into v_owner from public.organizations where organization_id = p_org;
  if not found or v_owner is distinct from v_uid then
    raise exception 'Only the owner can say that somebody has left.' using errcode = '42501';
  end if;
  if p_user = v_owner then
    raise exception 'The owner cannot leave their own team.' using errcode = '42501';
  end if;

  -- The name and email as the team list has them now, before the person is taken out of it.
  select coalesce(nullif(btrim(m->>'displayName'), ''), nullif(btrim(m->>'name'), '')),
         nullif(lower(btrim(coalesce(m->>'email', ''))), '')
    into v_name, v_email
    from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
   where o.organization_id = p_org
     and coalesce(m->>'userId', m->>'user_id', '') = p_user::text
   limit 1;
  if not found then
    raise exception 'This person is not in your team.' using errcode = 'P0002';
  end if;

  -- The job title (and a name, when the team list has none) from the HR profile.
  if to_regclass('public.employee_profiles') is not null then
    execute 'select job_title, nullif(btrim(display_name), '''') from public.employee_profiles where organization_id = $1 and user_id = $2'
      into v_title, v_profile_name
      using p_org, p_user;
  end if;
  v_name := coalesce(v_name, v_profile_name, v_email, '');

  insert into public.hr_leavers (organization_id, user_id, display_name, email, job_title, left_on, note, recorded_by, recorded_at)
  values (p_org, p_user, coalesce(v_name, ''), v_email, nullif(btrim(coalesce(v_title, '')), ''), v_left, v_note, v_uid, now())
  on conflict (organization_id, user_id) do update
    set display_name = excluded.display_name,
        email = excluded.email,
        job_title = excluded.job_title,
        left_on = excluded.left_on,
        note = excluded.note,
        recorded_by = excluded.recorded_by,
        recorded_at = excluded.recorded_at
  returning * into v_row;

  -- No new pay run picks them up. The profile itself is kept.
  if to_regclass('public.employee_profiles') is not null then
    execute 'update public.employee_profiles set status = ''terminated'', termination_date = $3 where organization_id = $1 and user_id = $2'
      using p_org, p_user, v_left;
  end if;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.record_hr_leaver(uuid, uuid, date, text) from public, anon;
grant execute on function public.record_hr_leaver(uuid, uuid, date, text) to authenticated, service_role;

-- Tell the API about the new table and function straight away.
notify pgrst, 'reload schema';
