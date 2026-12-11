-- Email and CRM: a label on each reply, and "why this lead is hot".
--
-- A reply to an email we sent gets one label: Interested, Question, Not now,
-- Not interested, Out of office, Unsubscribe, Wrong person or Other. The AI
-- gives it when the workspace switched "Label replies with AI" on (Email,
-- Settings tab; off until an owner or admin turns it on), or when a person
-- presses Label on one reply. A person can also choose the label by hand:
-- the hand label wins and is kept.
--
--   email_reply_labels          one row for a labelled reply. The reply is
--                               either an answer to a campaign or sequence
--                               email (email_inbox_events) or an answer to an
--                               email written on a lead's page
--                               (crm_email_replies). For "Interested" it also
--                               keeps the words of the reply that show the
--                               interest: the lead's page shows them as "Why
--                               this lead is hot".
--   email_reply_label_settings  the switch, one row for a workspace.
--   reply_labels_waiting()      what the server asks for on its 5-minute run:
--                               the replies of a workspace that came since the
--                               switch was turned on, have words and no label.
--
-- The stored label is one of exactly: interested, question, not_now,
-- not_interested, out_of_office, unsubscribe, wrong_person, other.
--
-- Who can read a label: the people who can use Email in the workspace of the
-- answered campaign, and the people who can see the lead it is about (the CRM's
-- own rules decide that, "each person sees only their own leads" included).
-- Nobody writes to these tables from a browser: the server does, after it has
-- checked who is asking.
--
-- A label goes when its reply goes, and when its lead is erased.
--
-- Safe to run more than once. It changes nothing while the email tables (152
-- to 168, 217) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.email_inbox_events') is null
     or to_regclass('public.email_reply_texts') is null
     or to_regprocedure('public.can_access_email_scope(uuid, uuid)') is null then
    raise notice 'The email tables are not there yet: run the email files (152 to 168, 217) first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.email_reply_labels (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      -- The workspace of the answered email: it decides who may read the label.
      workspace_id uuid,
      -- 'campaign': an answer to a campaign or sequence email. 'crm': an answer to an email written on a lead's page.
      source text not null check (source in ('campaign', 'crm')),
      event_id uuid unique references public.email_inbox_events(id) on delete cascade,
      crm_reply_id uuid unique,
      -- The lead, when the email went to one.
      contact_id uuid,
      address text not null default '' check (char_length(address) <= 320),
      label text not null check (label in ('interested', 'question', 'not_now', 'not_interested', 'out_of_office', 'unsubscribe', 'wrong_person', 'other')),
      -- Who chose it: the AI, or a person by hand.
      set_by text not null default 'ai' check (set_by in ('ai', 'person')),
      set_by_user uuid references auth.users(id) on delete set null,
      -- For "interested": the words of the reply that show it, cut out of the reply itself.
      quote text check (quote is null or char_length(quote) <= 500),
      -- When the reply came.
      reply_at timestamptz,
      -- When the address was put on the do-not-email list because of this reply.
      suppressed_at timestamptz,
      labelled_at timestamptz not null default now(),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      constraint email_reply_labels_one_reply check (
        (source = 'campaign' and event_id is not null and crm_reply_id is null)
        or (source = 'crm' and crm_reply_id is not null and event_id is null)
      )
    )
  $q$;
  execute 'create index if not exists idx_email_reply_labels_workspace on public.email_reply_labels(workspace_id, labelled_at desc)';
  execute 'create index if not exists idx_email_reply_labels_contact on public.email_reply_labels(contact_id, labelled_at desc) where contact_id is not null';

  -- The CRM's side, when the CRM is there: a label goes with its answer and with its lead.
  if to_regclass('public.crm_email_replies') is not null
     and not exists (select 1 from pg_constraint where conname = 'email_reply_labels_crm_reply_fk') then
    execute 'alter table public.email_reply_labels add constraint email_reply_labels_crm_reply_fk foreign key (crm_reply_id) references public.crm_email_replies(id) on delete cascade';
  end if;
  if to_regclass('public.crm_contacts') is not null
     and not exists (select 1 from pg_constraint where conname = 'email_reply_labels_contact_fk') then
    execute 'alter table public.email_reply_labels add constraint email_reply_labels_contact_fk foreign key (contact_id) references public.crm_contacts(id) on delete cascade';
  end if;

  execute 'alter table public.email_reply_labels enable row level security';
  execute 'revoke all on public.email_reply_labels from public, anon, authenticated';
  execute 'grant select on public.email_reply_labels to authenticated';
  execute 'grant all on public.email_reply_labels to service_role';

  execute 'drop policy if exists email_reply_labels_read on public.email_reply_labels';
  if to_regclass('public.crm_contacts') is not null then
    -- The lead is looked up as the person asking: whoever may see the lead may see why it is hot.
    execute $q$
      create policy email_reply_labels_read on public.email_reply_labels for select to authenticated
        using (
          (source = 'campaign' and public.can_access_email_scope(organization_id, workspace_id))
          or (contact_id is not null and exists (select 1 from public.crm_contacts c where c.id = email_reply_labels.contact_id))
        )
    $q$;
  else
    execute $q$
      create policy email_reply_labels_read on public.email_reply_labels for select to authenticated
        using (source = 'campaign' and public.can_access_email_scope(organization_id, workspace_id))
    $q$;
  end if;

  execute $q$
    create table if not exists public.email_reply_label_settings (
      workspace_id uuid primary key references public.workspaces(workspace_id) on delete cascade,
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      -- Off until an owner or admin turns it on: every label costs credits.
      enabled boolean not null default false,
      -- Since when it is on. Only replies that came after this are labelled by themselves.
      enabled_at timestamptz,
      updated_by uuid references auth.users(id) on delete set null,
      updated_at timestamptz not null default now()
    )
  $q$;
  execute 'alter table public.email_reply_label_settings enable row level security';
  execute 'revoke all on public.email_reply_label_settings from public, anon, authenticated';
  execute 'grant select on public.email_reply_label_settings to authenticated';
  execute 'grant all on public.email_reply_label_settings to service_role';

  execute 'drop policy if exists email_reply_label_settings_read on public.email_reply_label_settings';
  execute $q$
    create policy email_reply_label_settings_read on public.email_reply_label_settings for select to authenticated
      using (public.can_access_email_scope(organization_id, workspace_id))
  $q$;
end
$do$;

-- The replies of one workspace that wait for their label: they came since
-- p_since, their words were kept, and they have no label yet. Oldest first, at
-- most p_limit of each kind. Automatic answers (out of office) are never in
-- it: they are not read by the AI and cost nothing. For the server only.
create or replace function public.reply_labels_waiting(p_workspace uuid, p_since timestamptz, p_limit integer)
returns table (
  source text, reply_id uuid, organization_id uuid, workspace_id uuid, contact_id uuid,
  address text, subject text, body_text text, reply_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
#variable_conflict use_column
declare
  v_limit integer := least(greatest(coalesce(p_limit, 0), 0), 200);
begin
  if p_workspace is null or p_since is null or v_limit = 0 or to_regclass('public.email_reply_labels') is null then
    return;
  end if;

  return query
    select 'campaign'::text, e.id, e.organization_id, t.workspace_id, m.contact_id,
           e.address::text, t.subject::text, t.body_text::text, e.created_at
      from public.email_reply_texts t
      join public.email_inbox_events e on e.id = t.event_id
      left join public.email_messages m on m.id = e.message_id
     where t.workspace_id = p_workspace
       and e.kind = 'reply'
       and e.created_at >= p_since
       and btrim(t.body_text) <> ''
       and not exists (select 1 from public.email_reply_labels l where l.event_id = e.id)
     order by e.created_at asc
     limit v_limit;

  -- Answers to emails written on a lead's page, when the CRM has them (236).
  if to_regclass('public.crm_email_replies') is not null then
    return query execute $q$
      select 'crm'::text, r.id, r.organization_id, r.workspace_id, r.contact_id,
             r.address::text, r.subject::text, r.body_text::text, r.received_at
        from public.crm_email_replies r
       where r.workspace_id = $1
         and r.created_at >= $2
         and btrim(r.body_text) <> ''
         and not exists (select 1 from public.email_reply_labels l where l.crm_reply_id = r.id)
       order by r.created_at asc
       limit $3
    $q$ using p_workspace, p_since, v_limit;
  end if;
end;
$$;

revoke all on function public.reply_labels_waiting(uuid, timestamptz, integer) from public, anon, authenticated;
grant execute on function public.reply_labels_waiting(uuid, timestamptz, integer) to service_role;

-- Tell the API about the new tables straight away.
notify pgrst, 'reload schema';
