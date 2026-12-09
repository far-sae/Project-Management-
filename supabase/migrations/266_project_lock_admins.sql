-- 266_project_lock_admins.sql
-- Who may put a PIN on a project, and who may change or take off a PIN that
-- is set (decided by the owner on 2026-12-09). Before (020) only the person
-- who made the project could do either.
--
--   Put a PIN on a project that has none:
--     the person who made the project, a project admin (their project role),
--     the organisation's owner and every Org admin.
--   Change or take off a PIN that is set, also a forgotten one:
--     the person who made the project, the organisation's owner and every
--     Org admin. Not a project admin: they could otherwise open a project
--     somebody else locked.
--
-- The page says the same (src/lib/adminPowers.ts). The row rules of projects
-- (166) already let these people change the project; this is the rule for the
-- lock columns alone.
--
-- Safe to run more than once.

set search_path = public;

do $do$
begin
  if to_regclass('public.projects') is null then
    raise notice 'projects is not there yet: nothing was changed.';
    return;
  end if;

  execute $fn$
    create or replace function public.projects_enforce_lock_owner_only()
    returns trigger
    language plpgsql
    security invoker
    set search_path = public, pg_catalog
    as $body$
    declare
      v_me text := (auth.uid())::text;
      v_runs_team boolean;
      v_project_admin boolean;
      v_had_pin boolean;
    begin
      if TG_OP = 'INSERT' then
        if new.is_locked is true
          or (new.lock_pin_hash is not null and btrim(new.lock_pin_hash) <> '') then
          if v_me is null then
            raise exception 'Authentication required to set project lock or PIN.';
          end if;
          if (new.owner_id)::text is distinct from v_me
            and not coalesce(public.is_org_admin_or_owner(new.organization_id), false) then
            raise exception 'Only the person who made the project, the owner or an Org admin can set a lock or PIN.';
          end if;
        end if;
        return new;
      end if;

      if TG_OP = 'UPDATE' then
        if new.is_locked is distinct from old.is_locked
          or new.lock_pin_hash is distinct from old.lock_pin_hash then
          if v_me is null then
            raise exception 'Authentication required to change project lock or PIN.';
          end if;
          v_runs_team := (old.owner_id)::text is not distinct from v_me
            or coalesce(public.is_org_admin_or_owner(old.organization_id), false);
          if not v_runs_team then
            v_had_pin := old.is_locked is true
              or (old.lock_pin_hash is not null and btrim(old.lock_pin_hash) <> '');
            v_project_admin := exists (
              select 1 from jsonb_array_elements(coalesce(old.members, '[]'::jsonb)) m
              where coalesce(m->>'userId', m->>'user_id') = v_me
                and m->>'role' = 'admin'
            );
            if v_had_pin or not v_project_admin then
              raise exception 'Only the person who made the project, the owner or an Org admin can change this lock or PIN.';
            end if;
          end if;
        end if;
        return new;
      end if;

      return new;
    end;
    $body$
  $fn$;

  comment on function public.projects_enforce_lock_owner_only() is
    'Lock and PIN of a project: set by its maker, a project admin, the owner or an Org admin; a PIN that is set is changed only by its maker, the owner or an Org admin (266).';

  drop trigger if exists projects_enforce_lock_owner_only_trg on public.projects;
  create trigger projects_enforce_lock_owner_only_trg
  before insert or update on public.projects
  for each row
  execute function public.projects_enforce_lock_owner_only();
end
$do$;
