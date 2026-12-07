-- 251_hr_self_service.sql
-- My HR: every person's own hours, leave, payslips, documents and expenses,
-- and nobody approves their own leave or expenses.
--
--   my_payslips(org)              A person's own payslips of runs that are
--                                 finalised or paid, with their pay lines and
--                                 the few details a payslip prints (department,
--                                 last digits of bank and tax numbers). Never a
--                                 draft, never somebody else's, never the run's
--                                 notes or the totals of everybody's pay. (A
--                                 member cannot read pay runs, so the payslip
--                                 policies of 037 and 223 never let them in.)
--   cancel_my_leave_request(id)   A person takes back their own leave request
--                                 while it is still waiting.
--   hr_time_fix_requests          "Ask to fix": a note from a person about a
--                                 time of theirs that is wrong. The owner and
--                                 the people with HR are told and read it.
--
--   Nobody approves their own:    approving or refusing one's own leave or
--                                 expense is refused by the database, also for
--                                 admins and people with HR, also by adding it
--                                 already approved or by changing the dates or
--                                 the amount of one that is approved. The
--                                 owner's own are allowed and kept with
--                                 self_recorded = true ("Self-recorded by owner").
--
--   expense-receipts              A private bucket for receipts, read through
--                                 links that run out. Path:
--                                 <organisation>/<person>/<file>. Receipts kept
--                                 before (public links in project-files) keep
--                                 working as they are.
--
-- Clock in and out, pay figures, time zones and currencies are not changed.
--
-- Safe to run more than once. A part whose tables are not there yet is skipped.

set search_path = public;

-- ── The organisation of a storage path (<organisation>/...), or null ─────────
create or replace function public.storage_path_org(p_name text)
returns uuid
language sql
immutable
set search_path = public
as $$
  select case
    when split_part(coalesce(p_name, ''), '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then split_part(p_name, '/', 1)::uuid
  end;
$$;

-- ── Nobody approves their own leave ─────────────────────────────────────────
do $do$
begin
  if to_regclass('public.leave_requests') is null then
    raise notice 'The leave tables are not there yet: run 179_hr_leave_and_documents.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.leave_requests add column if not exists self_recorded boolean not null default false';

  execute $q$
    create or replace function public.leave_requests_no_self_approval()
    returns trigger
    language plpgsql
    set search_path = public
    as $f$
    declare
      me uuid := auth.uid();
      deciding boolean;
    begin
      -- The server and the SQL editor are not a person deciding.
      if me is null then
        return new;
      end if;

      deciding := new.status in ('approved', 'rejected')
        and (tg_op = 'INSERT' or old.status is distinct from new.status or old.user_id is distinct from new.user_id);
      -- Changing what was approved is deciding it again.
      if not deciding and tg_op = 'UPDATE' and new.status = 'approved'
        and (old.start_date, old.end_date, old.days, old.half_day, old.leave_type)
            is distinct from (new.start_date, new.end_date, new.days, new.half_day, new.leave_type) then
        deciding := true;
      end if;

      if deciding then
        if new.user_id = me then
          if public.is_org_owner(new.organization_id) then
            new.self_recorded := true;
          else
            raise exception 'You cannot approve your own leave. Someone else must decide it.' using errcode = '42501';
          end if;
        else
          new.self_recorded := false;
        end if;
        new.decided_by := me;
        new.decided_at := coalesce(new.decided_at, now());
      elsif tg_op = 'INSERT' then
        new.self_recorded := false;
      else
        -- Nobody sets the mark by hand; it goes when the leave is no longer decided.
        new.self_recorded := case when new.status in ('approved', 'rejected') then old.self_recorded else false end;
      end if;
      return new;
    end;
    $f$
  $q$;

  execute 'drop trigger if exists leave_requests_no_self_approval on public.leave_requests';
  execute 'create trigger leave_requests_no_self_approval before insert or update on public.leave_requests
    for each row execute function public.leave_requests_no_self_approval()';

  -- A person takes back their own request while it waits.
  execute $q$
    create or replace function public.cancel_my_leave_request(p_id uuid)
    returns boolean
    language plpgsql
    security definer
    set search_path = public
    as $f$
    begin
      if auth.uid() is null then
        return false;
      end if;
      update public.leave_requests
         set status = 'cancelled'
       where id = p_id and user_id = auth.uid() and status = 'pending';
      return found;
    end;
    $f$
  $q$;
  execute 'revoke all on function public.cancel_my_leave_request(uuid) from public, anon';
  execute 'grant execute on function public.cancel_my_leave_request(uuid) to authenticated, service_role';
end
$do$;

-- ── Nobody approves their own expenses ──────────────────────────────────────
do $do$
begin
  if to_regclass('public.expenses') is null then
    raise notice 'The expenses table is not there yet: run 036_time_tracking_and_expenses.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.expenses add column if not exists self_recorded boolean not null default false';

  execute $q$
    create or replace function public.expenses_no_self_approval()
    returns trigger
    language plpgsql
    set search_path = public
    as $f$
    declare
      me uuid := auth.uid();
      deciding boolean;
    begin
      if me is null then
        return new;
      end if;

      deciding := new.status in ('approved', 'rejected')
        and (tg_op = 'INSERT' or old.status is distinct from new.status or old.user_id is distinct from new.user_id);
      -- Changing the money of what was approved is approving it again.
      if not deciding and tg_op = 'UPDATE' and new.status = 'approved'
        and (old.amount, old.currency, old.incurred_on) is distinct from (new.amount, new.currency, new.incurred_on) then
        deciding := true;
      end if;

      if deciding then
        if new.user_id = me then
          if public.is_org_owner(new.organization_id) then
            new.self_recorded := true;
          else
            raise exception 'You cannot approve your own expense. Someone else must decide it.' using errcode = '42501';
          end if;
        else
          new.self_recorded := false;
        end if;
        new.status_changed_by := me;
        new.status_changed_at := coalesce(new.status_changed_at, now());
      elsif tg_op = 'INSERT' then
        new.self_recorded := false;
      else
        new.self_recorded := case when new.status in ('approved', 'rejected') then old.self_recorded else false end;
      end if;
      return new;
    end;
    $f$
  $q$;

  execute 'drop trigger if exists expenses_no_self_approval on public.expenses';
  execute 'create trigger expenses_no_self_approval before insert or update on public.expenses
    for each row execute function public.expenses_no_self_approval()';
end
$do$;

-- ── My payslips ─────────────────────────────────────────────────────────────
do $do$
declare
  lines_sql text;
begin
  if to_regclass('public.payroll_items') is null or to_regclass('public.payroll_runs') is null then
    raise notice 'The payroll tables are not there yet: run 037_hr_payroll.sql first, then this file again.';
    return;
  end if;

  lines_sql := case
    when to_regclass('public.payroll_lines') is not null then
      $s$coalesce((select jsonb_agg(jsonb_build_object('line_id', l.line_id, 'label', l.label, 'kind', l.kind, 'amount', l.amount, 'position', l.position) order by l.position, l.label)
                   from public.payroll_lines l where l.item_id = i.item_id and l.user_id = i.user_id), '[]'::jsonb)$s$
    else $s$'[]'::jsonb$s$
  end;

  execute format($q$
    create or replace function public.my_payslips(p_org uuid)
    returns jsonb
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select jsonb_build_object(
        'slips', coalesce((
          select jsonb_agg(jsonb_build_object(
            'item', to_jsonb(i),
            'run', jsonb_build_object(
              'run_id', r.run_id, 'organization_id', r.organization_id,
              'period_start', r.period_start, 'period_end', r.period_end, 'pay_date', r.pay_date,
              'status', r.status, 'currency', r.currency,
              'finalized_at', r.finalized_at, 'paid_at', r.paid_at,
              'created_at', r.created_at, 'updated_at', r.updated_at
            ),
            'lines', %s
          ) order by r.period_end desc, r.run_id)
          from public.payroll_items i
          join public.payroll_runs r on r.run_id = i.run_id
          where auth.uid() is not null
            and i.user_id = auth.uid()
            and i.organization_id = p_org
            and r.organization_id = p_org
            and r.status in ('finalized', 'paid')
        ), '[]'::jsonb),
        'profile', (
          select jsonb_build_object('department', p.department, 'bank_last4', p.bank_last4, 'tax_id_last4', p.tax_id_last4)
          from public.employee_profiles p
          where auth.uid() is not null and p.organization_id = p_org and p.user_id = auth.uid()
        )
      );
    $f$
  $q$, lines_sql);
  execute 'revoke all on function public.my_payslips(uuid) from public, anon';
  execute 'grant execute on function public.my_payslips(uuid) to authenticated, service_role';
end
$do$;

-- ── Ask to fix a time ───────────────────────────────────────────────────────
do $do$
declare
  hr_read text;
  hr_change text;
begin
  if to_regclass('public.time_entries') is null then
    raise notice 'The time table is not there yet: run 036_time_tracking_and_expenses.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.hr_time_fix_requests (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      user_id uuid not null default auth.uid(),
      entry_id uuid references public.time_entries(entry_id) on delete set null,
      work_date date not null,
      note text not null check (char_length(btrim(note)) between 1 and 1000),
      status text not null default 'open' check (status in ('open', 'done')),
      resolved_by uuid,
      resolved_at timestamptz,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_hr_time_fix_requests_org on public.hr_time_fix_requests(organization_id, status, created_at desc)';
  execute 'create index if not exists idx_hr_time_fix_requests_user on public.hr_time_fix_requests(user_id)';

  execute 'alter table public.hr_time_fix_requests enable row level security';
  execute 'revoke all on public.hr_time_fix_requests from public, anon';
  execute 'grant select, insert, update on public.hr_time_fix_requests to authenticated';
  execute 'grant all on public.hr_time_fix_requests to service_role';

  -- People with HR (224) read and close the notes, like the owner and admins.
  if to_regprocedure('public.has_hr_access(uuid, text)') is not null then
    hr_read := ' or public.has_hr_access(organization_id, ''use'')';
    hr_change := ' or public.has_hr_access(organization_id, ''use'')';
  else
    hr_read := '';
    hr_change := '';
  end if;

  execute 'drop policy if exists hr_time_fix_read on public.hr_time_fix_requests';
  execute 'create policy hr_time_fix_read on public.hr_time_fix_requests for select to authenticated
    using (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id)' || hr_read || ')';

  -- A person writes about their own time only, in their own name.
  execute 'drop policy if exists hr_time_fix_add on public.hr_time_fix_requests';
  execute $q$create policy hr_time_fix_add on public.hr_time_fix_requests for insert to authenticated
    with check (
      user_id = auth.uid()
      and status = 'open' and resolved_by is null and resolved_at is null
      and public.is_org_member(organization_id)
      and (entry_id is null or exists (
        select 1 from public.time_entries t
        where t.entry_id = hr_time_fix_requests.entry_id and t.user_id = auth.uid() and t.organization_id = hr_time_fix_requests.organization_id
      ))
    )$q$;

  execute 'drop policy if exists hr_time_fix_change on public.hr_time_fix_requests';
  execute 'create policy hr_time_fix_change on public.hr_time_fix_requests for update to authenticated
    using (public.is_org_admin_or_owner(organization_id)' || hr_change || ')
    with check (public.is_org_admin_or_owner(organization_id)' || hr_change || ')';

  -- Tell the owner and the people with HR. A note that cannot be sent does not stop the request.
  execute $q$
    create or replace function public.hr_time_fix_requests_notify()
    returns trigger
    language plpgsql
    security definer
    set search_path = public
    as $f$
    declare
      who uuid;
      sender text;
    begin
      begin
        select coalesce(nullif(btrim(m->>'displayName'), ''), nullif(btrim(m->>'name'), ''), 'A team member')
          into sender
          from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
         where o.organization_id = new.organization_id and (m->>'userId') = new.user_id::text
         limit 1;
        sender := coalesce(sender, 'A team member');

        for who in
          select o.owner_id from public.organizations o
           where o.organization_id = new.organization_id and o.owner_id is not null
          union
          select a.user_id from public.org_member_access a
           where to_regclass('public.org_member_access') is not null
             and a.organization_id = new.organization_id and a.area = 'hr' and a.level in ('use', 'manage')
        loop
          if who is distinct from new.user_id then
            insert into public.notifications (user_id, type, title, message, link)
            values (who, 'hr_time_fix', 'Time to fix', sender || ' asks to fix a time on ' || to_char(new.work_date, 'DD Mon YYYY') || ': ' || left(new.note, 200), '/hr');
          end if;
        end loop;
      exception when others then
        null;
      end;
      return new;
    end;
    $f$
  $q$;
  execute 'revoke all on function public.hr_time_fix_requests_notify() from public, anon, authenticated';

  execute 'drop trigger if exists hr_time_fix_requests_notify on public.hr_time_fix_requests';
  execute 'create trigger hr_time_fix_requests_notify after insert on public.hr_time_fix_requests
    for each row execute function public.hr_time_fix_requests_notify()';

  -- Who closed it and when is written by the database.
  execute $q$
    create or replace function public.hr_time_fix_requests_stamp()
    returns trigger
    language plpgsql
    set search_path = public
    as $f$
    begin
      if new.status = 'done' and old.status is distinct from 'done' then
        new.resolved_by := auth.uid();
        new.resolved_at := now();
      elsif new.status = 'open' then
        new.resolved_by := null;
        new.resolved_at := null;
      end if;
      new.user_id := old.user_id;
      new.organization_id := old.organization_id;
      return new;
    end;
    $f$
  $q$;
  execute 'drop trigger if exists hr_time_fix_requests_stamp on public.hr_time_fix_requests';
  execute 'create trigger hr_time_fix_requests_stamp before update on public.hr_time_fix_requests
    for each row execute function public.hr_time_fix_requests_stamp()';
end
$do$;

-- ── Private expense receipts ────────────────────────────────────────────────
do $do$
declare
  hr_manage text;
  own_expense text;
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'Storage is not there: the receipts bucket was not made.';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit)
  values ('expense-receipts', 'expense-receipts', false, 10485760)   -- 10 MB per file
  on conflict (id) do update set public = false;

  if to_regprocedure('public.has_hr_access(uuid, text)') is not null then
    hr_manage := ' or public.has_hr_access(public.storage_path_org(name), ''manage'')';
  else
    hr_manage := '';
  end if;
  -- A receipt somebody else put on a person's expense (an admin who added it for them) is theirs to open too.
  own_expense := case when to_regclass('public.expenses') is not null then
    ' or exists (select 1 from public.expenses e where e.invoice_path = objects.name and e.user_id = auth.uid() and e.organization_id = public.storage_path_org(objects.name))'
  else '' end;

  -- Path: <organisation>/<person>/<file>.
  execute 'drop policy if exists expense_receipts_read on storage.objects';
  execute 'create policy expense_receipts_read on storage.objects for select to authenticated
    using (
      bucket_id = ''expense-receipts''
      and public.storage_path_org(name) is not null
      and (
        (split_part(name, ''/'', 2) = auth.uid()::text and public.is_org_member(public.storage_path_org(name)))
        or public.is_org_admin_or_owner(public.storage_path_org(name))' || hr_manage || own_expense || '
      )
    )';

  execute 'drop policy if exists expense_receipts_add on storage.objects';
  execute $q$create policy expense_receipts_add on storage.objects for insert to authenticated
    with check (
      bucket_id = 'expense-receipts'
      and public.storage_path_org(name) is not null
      and split_part(name, '/', 2) = auth.uid()::text
      and public.is_org_member(public.storage_path_org(name))
    )$q$;

  execute 'drop policy if exists expense_receipts_remove on storage.objects';
  execute $q$create policy expense_receipts_remove on storage.objects for delete to authenticated
    using (
      bucket_id = 'expense-receipts'
      and public.storage_path_org(name) is not null
      and (split_part(name, '/', 2) = auth.uid()::text or public.is_org_admin_or_owner(public.storage_path_org(name)))
    )$q$;
end
$do$;

-- Tell the API about the new columns, table and functions straight away.
notify pgrst, 'reload schema';
