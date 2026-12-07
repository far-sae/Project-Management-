-- 247_slack_notices.sql
-- Slack in Settings → Connectors: task and project notices for the channel an
-- organisation chose.
--
-- When a task is made, moves to another status or is given to other people,
-- and when a project is made, one row is written here, but only for an
-- organisation whose Slack connection is live and has a channel (the
-- `integrations` row of migration 057, metadata.channel_id). The server sends
-- the waiting rows to Slack every minute (api/_connectors/slack.ts) and marks
-- them sent. Locked tasks and projects with a PIN are never sent to Slack.
--
-- Only the server reads or writes the table (service key): no policies.
-- Safe to run more than once.

set search_path = public;

create table if not exists public.slack_notices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  kind text not null check (kind in ('task_created', 'task_moved', 'task_assigned', 'project_created')),
  project_id text,
  task_id text,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  tries integer not null default 0,
  error text
);

create index if not exists slack_notices_waiting_idx on public.slack_notices (created_at) where sent_at is null;

alter table public.slack_notices enable row level security;
revoke all on public.slack_notices from anon, authenticated;

-- True when this organisation has a live Slack connection with a channel chosen.
create or replace function public.slack_org_listening(p_org uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.integrations i
    where i.org_id = p_org
      and i.provider = 'slack'
      and i.status = 'active'
      and coalesce(i.metadata->>'channel_id', '') <> ''
  );
$$;
revoke all on function public.slack_org_listening(uuid) from public, anon, authenticated;

create or replace function public.slack_note_task()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_pin boolean;
begin
  if new.organization_id is null or coalesce(new.is_locked, false) then return new; end if;
  if not public.slack_org_listening(new.organization_id::uuid) then return new; end if;
  select coalesce(p.is_locked, false) and coalesce(btrim(p.lock_pin_hash), '') <> '' into v_pin
    from public.projects p where p.project_id = new.project_id;
  if coalesce(v_pin, false) then return new; end if;

  if tg_op = 'INSERT' then
    insert into public.slack_notices (organization_id, kind, project_id, task_id, detail)
    values (new.organization_id::uuid, 'task_created', new.project_id::text, new.task_id::text,
      jsonb_build_object('title', new.title, 'status', new.status, 'assignees', coalesce(new.assignees, '[]'::jsonb), 'due', new.due_date));
  elsif new.status is distinct from old.status then
    insert into public.slack_notices (organization_id, kind, project_id, task_id, detail)
    values (new.organization_id::uuid, 'task_moved', new.project_id::text, new.task_id::text,
      jsonb_build_object('title', new.title, 'from', old.status, 'to', new.status));
  elsif new.assignees is distinct from old.assignees then
    insert into public.slack_notices (organization_id, kind, project_id, task_id, detail)
    values (new.organization_id::uuid, 'task_assigned', new.project_id::text, new.task_id::text,
      jsonb_build_object('title', new.title, 'assignees', coalesce(new.assignees, '[]'::jsonb)));
  end if;
  return new;
exception when others then
  -- A notice must never stop a task from being saved.
  return new;
end;
$$;

create or replace function public.slack_note_project()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.organization_id is null then return new; end if;
  if coalesce(new.is_locked, false) and coalesce(btrim(new.lock_pin_hash), '') <> '' then return new; end if;
  if not public.slack_org_listening(new.organization_id::uuid) then return new; end if;
  insert into public.slack_notices (organization_id, kind, project_id, detail)
  values (new.organization_id::uuid, 'project_created', new.project_id::text, jsonb_build_object('name', new.name));
  return new;
exception when others then
  return new;
end;
$$;

drop trigger if exists slack_note_task on public.tasks;
create trigger slack_note_task
  after insert or update of status, assignees on public.tasks
  for each row execute function public.slack_note_task();

drop trigger if exists slack_note_project on public.projects;
create trigger slack_note_project
  after insert on public.projects
  for each row execute function public.slack_note_project();
