-- Email and CRM: AI drafts that can be trusted, in the lead's own language.
--
-- Four small things, each on its own:
--
--   crm_contacts.language        the language a lead reads, as a short code
--                                ('it' for Italian). Nothing set means "the
--                                same as mine". When it is set, the AI writes
--                                its drafts for that lead in that language.
--
--   email_sequence_steps.ab_share_b
--                                how many people in a hundred get version B
--                                of an A/B test. Nothing set means half and
--                                half, as before. "Let AI write version B"
--                                starts at 10, so 90 in a hundred still get
--                                the person's own words. The function that
--                                picks A or B (claim_sequence_enrollments,
--                                migration 255) gets one line changed for it.
--
--   email_draft_check_settings   the switch "Check AI drafts for unsupported
--                                claims", one row for a workspace, and the
--                                owner's own words about what the business
--                                offers. On until an owner or admin turns it
--                                off: the check costs no credits.
--
--   email_reply_translations     the translation of a reply into the reader's
--                                language, kept so that it is paid for once.
--                                The reply itself is never changed.
--
-- Who can read: the switch, by the people who can use Email in that
-- workspace. A translation, by nobody from a browser: the server gives it out
-- after it has checked who is asking. Nobody writes to these tables from a
-- browser. A translation goes when its reply goes.
--
-- Safe to run more than once. Each part changes nothing while the tables it
-- needs are not there yet.

set search_path = public;

-- ── The lead's language ────────────────────────────────────────────────
do $do$
begin
  if to_regclass('public.crm_contacts') is not null then
    execute 'alter table public.crm_contacts add column if not exists language text';
    execute 'alter table public.crm_contacts drop constraint if exists crm_contacts_language_check';
    execute $q$alter table public.crm_contacts add constraint crm_contacts_language_check
      check (language is null or language ~ '^[a-z]{2,3}$') not valid$q$;
  else
    raise notice 'The CRM tables are not there yet: the language of a lead is added when this file is run again after them.';
  end if;
end
$do$;

-- ── The share of an A/B test that gets version B ───────────────────────
do $do$
declare
  v_def text;
  -- The line of claim_sequence_enrollments (migration 255) that sends version B to half the people.
  v_old text := $o$when (hashtext(c.id::text || ':' || st.step_index::text) & 1) = 1 then st.campaign_b_id$o$;
  -- With a share: each person has their own number from 0 to 99 for a step (the
  -- same one every time), and gets B when it is under the share. Without a
  -- share: half and half, with the same people in each half as before.
  v_new text := $n$when st.ab_share_b is not null and (((hashtext(c.id::text || ':' || st.step_index::text) % 100) + 100) % 100) < st.ab_share_b then st.campaign_b_id
             when st.ab_share_b is null and (hashtext(c.id::text || ':' || st.step_index::text) & 1) = 1 then st.campaign_b_id$n$;
begin
  if to_regclass('public.email_sequence_steps') is not null then
    execute 'alter table public.email_sequence_steps add column if not exists ab_share_b smallint';
    execute 'alter table public.email_sequence_steps drop constraint if exists email_sequence_steps_ab_share_b_check';
    execute $q$alter table public.email_sequence_steps add constraint email_sequence_steps_ab_share_b_check
      check (ab_share_b is null or ab_share_b between 1 and 99) not valid$q$;

    if to_regprocedure('public.claim_sequence_enrollments(integer)') is null then
      raise notice 'claim_sequence_enrollments is not there yet: run migration 255 first, then this file again. Until then version B goes to half the people.';
    else
      v_def := pg_get_functiondef('public.claim_sequence_enrollments(integer)'::regprocedure);
      if position('st.ab_share_b' in v_def) > 0 then
        -- Already done by an earlier run of this file.
        null;
      else
        if position(v_old in v_def) = 0 then
          raise notice 'The line that picks version A or B was not found in claim_sequence_enrollments: version B keeps going to half the people.';
        else
          -- The same function with that one line changed. Its owner and who may call it stay as they are.
          execute replace(v_def, v_old, v_new);
        end if;
      end if;
    end if;
  else
    raise notice 'The sequence tables are not there yet: run the email files first, then this file again.';
  end if;
end
$do$;

-- ── The check of AI drafts, and the translations of replies ────────────
do $do$
begin
  if to_regclass('public.email_inbox_events') is null
     or to_regprocedure('public.can_access_email_scope(uuid, uuid)') is null then
    raise notice 'The email tables are not there yet: run the email files (152 to 168, 217) first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.email_draft_check_settings (
      workspace_id uuid primary key references public.workspaces(workspace_id) on delete cascade,
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      -- On until an owner or admin turns it off: the check is part of what writing a draft costs.
      enabled boolean not null default true,
      -- What the business offers, in the owner's own words: the first thing a draft is checked against.
      offer text not null default '' check (char_length(offer) <= 4000),
      updated_by uuid references auth.users(id) on delete set null,
      updated_at timestamptz not null default now()
    )
  $q$;
  execute 'alter table public.email_draft_check_settings enable row level security';
  execute 'revoke all on public.email_draft_check_settings from public, anon, authenticated';
  execute 'grant select on public.email_draft_check_settings to authenticated';
  execute 'grant all on public.email_draft_check_settings to service_role';

  execute 'drop policy if exists email_draft_check_settings_read on public.email_draft_check_settings';
  execute $q$
    create policy email_draft_check_settings_read on public.email_draft_check_settings for select to authenticated
      using (public.can_access_email_scope(organization_id, workspace_id))
  $q$;

  execute $q$
    create table if not exists public.email_reply_translations (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid,
      -- 'campaign': an answer to a campaign or sequence email. 'crm': an answer to an email written on a lead's page.
      source text not null check (source in ('campaign', 'crm')),
      event_id uuid references public.email_inbox_events(id) on delete cascade,
      crm_reply_id uuid,
      -- The language it was translated into, and the language the reply is in (as a name: 'Italian').
      to_language text not null check (to_language ~ '^[a-z]{2,3}$'),
      language text not null default '' check (char_length(language) <= 60),
      -- True when the reply was already in that language: there is no translation then.
      same boolean not null default false,
      translation text check (translation is null or char_length(translation) <= 20000),
      created_at timestamptz not null default now(),
      constraint email_reply_translations_one_reply check (
        (source = 'campaign' and event_id is not null and crm_reply_id is null)
        or (source = 'crm' and crm_reply_id is not null and event_id is null)
      ),
      unique (event_id, to_language),
      unique (crm_reply_id, to_language)
    )
  $q$;

  -- The CRM's side, when the CRM is there: a translation goes with its answer.
  if to_regclass('public.crm_email_replies') is not null
     and not exists (select 1 from pg_constraint where conname = 'email_reply_translations_crm_reply_fk') then
    execute 'alter table public.email_reply_translations add constraint email_reply_translations_crm_reply_fk foreign key (crm_reply_id) references public.crm_email_replies(id) on delete cascade';
  end if;

  -- A stranger's words in another language: only the server reads them, after it has checked who is asking.
  execute 'alter table public.email_reply_translations enable row level security';
  execute 'revoke all on public.email_reply_translations from public, anon, authenticated';
  execute 'grant all on public.email_reply_translations to service_role';
end
$do$;

-- Tell the API about the new tables and columns straight away.
notify pgrst, 'reload schema';
