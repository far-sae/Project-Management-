-- 235_email_prospects.sql
-- Prospects live on the Email page; leads live in the CRM.
--
-- Everybody is still a row of crm_contacts. A new column says which side a
-- person is on:
--   * is_prospect = true:  a prospect. Shown on the Email page (Prospects tab,
--     campaign and sequence audiences) and nowhere in the CRM. People found
--     with Find leads, and people added on the Email page, start here.
--   * is_prospect = false: a CRM lead (the default). Shown in the CRM, and not
--     on the Email page. "Move to CRM" on a prospect sets it to false.
-- The duplicate checks ("already added") still look at both, so nobody is
-- added twice.
--
-- People who are there already: the first time this runs, these become
-- prospects:
--   * people found with Find leads (source "Lead search", or the older
--     "People Data Labs" and "Apollo");
--   * people of the Email page. It never wrote a source, so: no source, and
--     in an email group, or with a pain point (only the Email page writes
--     those), or added there (no owner, and no "added" line on a timeline,
--     which the CRM writes for everybody it adds);
-- but only when nobody has worked on them in the CRM:
--   * no deal, follow-up, note or call;
--   * nothing on their timeline but being added and campaign emails sent to
--     them (or bounced). A reply, a call, a note or a meeting keeps them a lead;
--   * stage still "lead" or "subscriber", and status still "new".
-- Everybody else stays a CRM lead. A person with a deal is never moved.
--
-- Nobody loses an email: a campaign already made, and a sequence somebody is
-- in, keep their own list of addresses. A CRM lead that stays a lead but is
-- in an email group stays in that group on the Email page (the Email page
-- shows prospects and the members of its groups), so new campaigns to the
-- group still reach them.
--
-- Safe to run more than once: the people above are only moved the first time,
-- when the column is added. Running it again changes nothing, so nobody who
-- was moved to the CRM by hand comes back as a prospect.
-- It changes nothing when the CRM's leads table has not been made yet.

set search_path = public;

do $do$
declare
  v_sql text;
  v_added_in_crm text := '';
begin
  if to_regclass('public.crm_contacts') is null then
    raise notice 'The CRM leads are not there yet: nothing was changed.';
    return;
  end if;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'crm_contacts' and column_name = 'is_prospect'
  ) then
    raise notice 'Prospects are set up already: nobody was moved.';
  else
    alter table public.crm_contacts add column is_prospect boolean not null default false;

    if to_regclass('public.crm_activities') is not null then
      v_added_in_crm := $sql$
        or exists (select 1 from public.crm_activities x where x.contact_id = c.id and x.type::text = 'contact_created')
      $sql$;
    end if;

    -- Columns that may not be there on an older database are read from the
    -- row as JSON, which is null when the column is missing.
    v_sql := $sql$
      update public.crm_contacts c
      set is_prospect = true
      where (
          c.source in ('Lead search', 'People Data Labs', 'Apollo', 'Email page')
          or (
            coalesce(btrim(c.source), '') = ''
            and (
              coalesce(to_jsonb(c) ->> 'group_id', '') <> ''
              or coalesce(btrim(to_jsonb(c) ->> 'pain_point'), '') <> ''
              or not (coalesce(to_jsonb(c) ->> 'owner_id', '') <> '' $sql$ || v_added_in_crm || $sql$)
            )
          )
        )
        and c.lifecycle_stage::text in ('lead', 'subscriber')
        and coalesce(c.lead_status::text, 'new') = 'new'
    $sql$;

    if to_regclass('public.crm_deals') is not null then
      v_sql := v_sql || ' and not exists (select 1 from public.crm_deals d where d.contact_id = c.id)';
    end if;
    if to_regclass('public.crm_tasks') is not null then
      v_sql := v_sql || ' and not exists (select 1 from public.crm_tasks t where t.contact_id = c.id)';
    end if;
    if to_regclass('public.crm_notes') is not null then
      v_sql := v_sql || ' and not exists (select 1 from public.crm_notes n where n.contact_id = c.id)';
    end if;
    if to_regclass('public.crm_calls') is not null then
      v_sql := v_sql || ' and not exists (select 1 from public.crm_calls k where k.contact_id = c.id)';
    end if;
    if to_regclass('public.crm_activities') is not null then
      -- Being added, and campaign emails sent or bounced, are not work in the CRM.
      v_sql := v_sql || $sql$
        and not exists (
          select 1 from public.crm_activities a
          where a.contact_id = c.id
            and a.type::text <> 'contact_created'
            and not (
              a.type::text = 'email'
              and coalesce(a.metadata ->> 'source', '') = 'email'
              and coalesce(a.metadata ->> 'direction', '') in ('out', 'bounce')
            )
        )
      $sql$;
    end if;

    execute v_sql;
  end if;

  -- The CRM lists leads and the Email page lists prospects, one workspace at a time.
  create index if not exists idx_crm_contacts_prospect
    on public.crm_contacts (organization_id, workspace_id, is_prospect);
end
$do$;
