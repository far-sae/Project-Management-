-- 273: who made a workspace.
--
-- A workspace keeps the person who made it (created_by): the person signed in,
-- which nobody can fake or change afterwards. When anybody but the owner makes
-- one (an Org admin, 272), the owner gets a notification with their name, so
-- they know it is there and can give it to others on the Team page.
--
-- Safe to run more than once.

alter table public.workspaces add column if not exists created_by uuid;

-- The person signed in made it. A request cannot name somebody else, and the
-- maker cannot be changed later; the database's own work (no one signed in,
-- as when this file fills in the old ones below) can still set it.
create or replace function public.workspaces_made_by()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
begin
  if TG_OP = 'INSERT' then
    if auth.uid() is not null then
      new.created_by := auth.uid();
    end if;
  elsif new.created_by is distinct from old.created_by and auth.uid() is not null then
    new.created_by := old.created_by;
  end if;
  return new;
end
$$;

-- The owner is told when somebody else makes a workspace. A notice that cannot
-- be written is skipped: it never stops the workspace being made.
create or replace function public.workspaces_made_notice()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_owner uuid;
  v_name text;
begin
  if new.created_by is null or new.organization_id is null then
    return new;
  end if;
  begin
    select o.owner_id into v_owner from public.organizations o where o.organization_id = new.organization_id;
    if v_owner is null or v_owner = new.created_by then
      return new;
    end if;
    select coalesce(nullif(btrim(m->>'displayName'), ''), nullif(btrim(m->>'name'), ''), nullif(btrim(m->>'email'), ''))
      into v_name
      from public.organizations o,
           jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
     where o.organization_id = new.organization_id
       and coalesce(m->>'userId', m->>'user_id') = new.created_by::text
     limit 1;
    insert into public.notifications (user_id, type, title, message, link)
    values (
      v_owner, 'workspace_made', 'New workspace',
      coalesce(v_name, 'A team member') || ' made a new workspace: ' || coalesce(nullif(btrim(new.name), ''), 'Untitled') || '.',
      '/team'
    );
  exception when others then
    null;
  end;
  return new;
end
$$;

revoke all on function public.workspaces_made_notice() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.workspaces') is not null then
    drop trigger if exists workspaces_made_by_trg on public.workspaces;
    create trigger workspaces_made_by_trg
      before insert or update on public.workspaces
      for each row execute function public.workspaces_made_by();
    drop trigger if exists workspaces_made_notice_trg on public.workspaces;
    create trigger workspaces_made_notice_trg
      after insert on public.workspaces
      for each row execute function public.workspaces_made_notice();
  end if;
end
$do$;

-- The workspaces an Org admin made before this: 272 gave each one to its
-- maker, with the maker as the giver. Nobody is told about these again.
do $do$
begin
  if to_regclass('public.org_admin_workspaces') is not null then
    update public.workspaces w
       set created_by = a.user_id
      from public.org_admin_workspaces a
     where a.workspace_id = w.workspace_id
       and a.granted_by = a.user_id
       and w.created_by is null;
  end if;
end
$do$;

notify pgrst, 'reload schema';
