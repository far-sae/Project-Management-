-- 239_crm_email_templates.sql
-- CRM: email templates for what the CRM sends. An invoice, a receipt, an
-- agreement, an email to a lead and a meeting invite can each start from a
-- template the team wrote, and the person sending can still change every word.
--
--   crm_email_templates   one template: what it is for (kind), its name, its
--                         subject and its words. Words like {{name}},
--                         {{number}} or {{total}} are filled in by the screen
--                         when the template is chosen.
--
-- These are not the Email area's templates (email_templates, 152): those are
-- for campaigns and sequences, and the two lists are kept apart.
--
-- Who can use them: the people who can open that workspace's CRM, the same
-- rule as every other CRM table (can_access_crm_scope, 165). Every template
-- belongs to one workspace, and that workspace must be the organisation's own.
-- Anybody who can open the CRM can add, change and remove templates.
--
-- Safe to run more than once. It changes nothing while the CRM (144, 165) is
-- not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_contacts') is null
     or to_regprocedure('public.can_access_crm_scope(uuid, uuid)') is null then
    raise notice 'The CRM is not there yet: run the CRM files first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.crm_email_templates (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      kind text not null check (kind in ('invoice', 'receipt', 'agreement', 'lead', 'meeting')),
      name text not null check (char_length(btrim(name)) between 1 and 120),
      subject text not null default '' check (char_length(subject) <= 200),
      body text not null default '' check (char_length(body) <= 20000),
      created_by uuid references auth.users(id) on delete set null,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_crm_email_templates_scope on public.crm_email_templates(organization_id, workspace_id, kind)';

  execute 'alter table public.crm_email_templates enable row level security';
  execute 'revoke all on public.crm_email_templates from public, anon, authenticated';
  execute 'grant select, insert, update, delete on public.crm_email_templates to authenticated';
  execute 'grant all on public.crm_email_templates to service_role';

  execute 'drop policy if exists crm_email_templates_read on public.crm_email_templates';
  execute $q$
    create policy crm_email_templates_read on public.crm_email_templates for select to authenticated
      using (public.can_access_crm_scope(organization_id, workspace_id))
  $q$;
  execute 'drop policy if exists crm_email_templates_insert on public.crm_email_templates';
  execute $q$
    create policy crm_email_templates_insert on public.crm_email_templates for insert to authenticated
      with check (
        public.can_access_crm_scope(organization_id, workspace_id)
        and exists (select 1 from public.workspaces w where w.workspace_id = crm_email_templates.workspace_id and w.organization_id = crm_email_templates.organization_id)
        and created_by = auth.uid()
      )
  $q$;
  execute 'drop policy if exists crm_email_templates_update on public.crm_email_templates';
  execute $q$
    create policy crm_email_templates_update on public.crm_email_templates for update to authenticated
      using (public.can_access_crm_scope(organization_id, workspace_id))
      with check (
        public.can_access_crm_scope(organization_id, workspace_id)
        and exists (select 1 from public.workspaces w where w.workspace_id = crm_email_templates.workspace_id and w.organization_id = crm_email_templates.organization_id)
      )
  $q$;
  execute 'drop policy if exists crm_email_templates_delete on public.crm_email_templates';
  execute $q$
    create policy crm_email_templates_delete on public.crm_email_templates for delete to authenticated
      using (public.can_access_crm_scope(organization_id, workspace_id))
  $q$;
end
$do$;
