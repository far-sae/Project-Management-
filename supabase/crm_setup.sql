-- ============================================================================
-- CRM set-up: every database file from 188 on, in one file.
--
-- How to use it: open the Supabase SQL editor, paste this whole file, press Run.
-- Every part is safe to run more than once, so running this file again does no
-- harm, also when you have already run some of the parts on their own.
--
-- It is built from the files in supabase/migrations by
-- scripts/build-crm-setup-sql.mjs. Do not edit it by hand.
--
-- What is inside:
--   188_crm_calls.sql
--   189_email_warmup.sql
--   190_email_on_lead_timeline.sql
--   191_documents_on_deal_timeline.sql
--   192_crm_lead_forms.sql
--   193_crm_merge_leads.sql
--   194_crm_follow_up_kinds.sql
--   195_crm_erase_person.sql
--   196_crm_lead_form_sharing.sql
--   197_crm_recycle_bin_and_changes.sql
--   198_crm_own_records_only.sql
--   199_crm_deal_quote.sql
--   200_crm_custom_field_types.sql
--   201_crm_rules.sql
--   202_crm_shared_views.sql
--   203_social_composer.sql
--   204_merge_workspace.sql
--   205_delete_workspace_with_data.sql
--   206_social_campaign_can_be_made.sql
--   207_social_autopilot.sql
--   208_social_autopilot_second_try.sql
--   209_crm_note_history.sql
--   210_crm_accounts_collections.sql
--   211_crm_call_backs.sql
--   212_social_autopilot_custom.sql
--   213_member_access.sql
--   214_member_page_access.sql
--   215_claude_connector.sql
--   216_email_mailboxes_take_turns.sql
--   217_email_reply_texts.sql
--   218_clock_runs_24_hours.sql
--   219_service_currency.sql
--   220_income.sql
--   221_crm_meetings.sql
--   222_payroll_uk_figures.sql
--   223_payroll_lines.sql
--   224_hr_area_access.sql
--   225_clock_never_closes_by_itself.sql
--   226_lead_searches.sql
--   227_crm_note_attachments.sql
--   228_credits.sql
--   229_subscriptions_server_owned.sql
--   230_plans_and_seats.sql
--   231_lead_source_label.sql
--   232_phone_numbers.sql
--   233_email_bounce_refund.sql
--   234_credit_usage.sql
--   235_email_prospects.sql
--   236_crm_email_replies.sql
--   237_prospect_triggers.sql
--   238_social_performance.sql
--   239_crm_email_templates.sql
--   240_meeting_short_links.sql
--   241_every_plan_opens_everything.sql
--   242_owner_controls_access.sql
--   243_agents_pay_credits.sql
--   244_crm_email.sql
--   245_no_free_trial.sql
--   246_basic_ten_projects.sql
--   247_slack_notices.sql
--   248_project_ai.sql
--   249_hr_clock_safe.sql
--   250_hr_hours_payroll.sql
--   251_hr_self_service.sql
--   252_currency_per_item.sql
--   253_ai_chat.sql
--   254_hr_leavers.sql
--   255_sequences_like_apollo.sql
--   256_phone_check.sql
--   257_number_requests.sql
--   258_messages_access.sql
--   259_meeting_notes.sql
--   260_invite_team_role.sql
--   261_admin_powers.sql
--   262_ai_access_by_admins.sql
--   263_agreement_no_signature.sql
--   264_email_check.sql
--   265_clock_out_requests.sql
--   266_project_lock_admins.sql
--   267_org_admin_own_workspace.sql
--   268_org_admin_own_people.sql
--   269_two_factor_in_database.sql
--   270_workspace_follow.sql
--   271_agreement_edits.sql
--   272_org_admin_workspaces.sql
--   273_workspace_made_by.sql
--   274_video_price.sql
--   275_buyer_groups.sql
--   276_email_reply_labels.sql
--   277_crm_booking.sql
--   278_payroll_tax.sql
--   279_buying_signals_and_erasure.sql
--   280_ai_drafts.sql
--   281_crm_booking_form_dates_video.sql
--   282_document_reminders.sql
--   283_free_plan_one_person.sql
--   284_booking_page_activity_reminders.sql
--   285_reminders.sql
--   286_booking_link_emailed.sql
--   287_more_reminders.sql
--   288_social_ad_views.sql
--   289_agreement_deadline.sql
--   290_invoice_due_date.sql
--   291_ai_social_agent.sql
-- ============================================================================

-- ▼▼▼ 188_crm_calls.sql ▼▼▼

-- ============================================================================
-- 188: Calls placed from the CRM.
--
-- Safe to run more than once. Run it once in the Supabase SQL editor; until
-- then the Call window says "run supabase/migrations/188_crm_calls.sql".
--
-- What it adds, in plain words:
--   * One table, crm_calls: one row for every call an owner or admin places
--     from a lead or a company. It keeps who called, which number was rung and
--     from which of your numbers, how the call ended, how long it lasted, the
--     phone provider's ids for the call and its recording, and the caller's
--     own outcome and note.
--   * Nothing is added to the existing CRM tables. A finished call also leaves
--     an ordinary "call" entry on the lead's or company's timeline
--     (crm_activities), written by the server.
--
-- Who can read it: nobody from the browser. The table has row level security
-- on and no policy, so only the server (the service role) reads and writes it.
-- Recordings stay with the phone provider and are fetched by the server for an
-- owner or admin who asks to hear one.
-- ============================================================================

create table if not exists public.crm_calls (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  workspace_id uuid,
  user_id uuid not null references auth.users(id) on delete cascade,
  contact_id uuid references public.crm_contacts(id) on delete set null,
  company_id uuid references public.crm_companies(id) on delete set null,
  to_number text not null,
  from_number text not null,
  country text not null check (country in ('US', 'GB')),
  status text not null default 'starting'
    check (status in ('starting', 'ringing', 'completed', 'no_answer', 'busy', 'failed', 'canceled')),
  twilio_call_sid text,
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  recording_sid text,
  recording_seconds integer not null default 0 check (recording_seconds >= 0),
  outcome text check (outcome is null or outcome in ('connected', 'no_answer', 'voicemail', 'busy', 'wrong_number')),
  note text not null default '',
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists idx_crm_calls_user_created on public.crm_calls(user_id, created_at desc);
create index if not exists idx_crm_calls_org_created on public.crm_calls(organization_id, created_at desc);
create index if not exists idx_crm_calls_contact on public.crm_calls(contact_id) where contact_id is not null;
create index if not exists idx_crm_calls_company on public.crm_calls(company_id) where company_id is not null;

alter table public.crm_calls enable row level security;

revoke all on public.crm_calls from public, anon, authenticated;
grant all on public.crm_calls to service_role;

-- ▲▲▲ 188_crm_calls.sql ▲▲▲

-- ▼▼▼ 189_email_warmup.sql ▼▼▼

-- ============================================================================
-- 189: Mailbox warm-up through a warm-up service (MailReach).
--
-- Safe to run more than once. Run it once in the Supabase SQL editor; until
-- then Email, Settings says "run supabase/migrations/189_email_warmup.sql".
--
-- What it adds, in plain words:
--   * One table, email_warmup_keys: one row per organisation, holding that
--     organisation's own API key for the warm-up service. The key is stored
--     encrypted (with the same server key as the mailbox passwords), together
--     with who saved it and when.
--   * Nothing else. Which mailbox is warming, its reputation score and how
--     much of its warm-up mail lands in spam are read from the warm-up service
--     when the page asks; none of it is copied here.
--
-- Who can read it: nobody from the browser. The table has row level security
-- on and no policy, so only the server (the service role) reads and writes it.
-- ============================================================================

create table if not exists public.email_warmup_keys (
  organization_id uuid primary key references public.organizations(organization_id) on delete cascade,
  key_encrypted text not null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.email_warmup_keys enable row level security;

revoke all on public.email_warmup_keys from public, anon, authenticated;
grant all on public.email_warmup_keys to service_role;

-- ▲▲▲ 189_email_warmup.sql ▲▲▲

-- ▼▼▼ 190_email_on_lead_timeline.sql ▼▼▼

-- ============================================================================
-- 190: Bulk email shows on the lead's timeline.
--
-- Safe to run more than once. Run it once in the Supabase SQL editor, after
-- the email migrations (152 to 168). If those have not been run, this file
-- does nothing and can be run again later.
--
-- What it adds, in plain words:
--   * One trigger on email_messages (the outbox of the Email area). When a
--     campaign or sequence email to a lead is SENT, when the lead REPLIES, or
--     when the email BOUNCES, one line is written on that lead's timeline
--     (crm_activities, type "email"):
--         Sent “<subject>”
--         Replied to “<subject>”
--         The email “<subject>” bounced
--     A sent email also stamps the lead's "last contacted" date. A reply also
--     moves a lead that was still New (or only "attempted") to Contacted.
--   * Nothing else: no new table and no new column.
--
-- Until now the Email area and the CRM kept two separate histories: the lead's
-- page showed nothing of what the lead had been sent, or that it had answered.
--
-- It can never make an email fail: everything the trigger does is inside one
-- block that catches every error, and it only writes when the message belongs
-- to a lead (email_messages.contact_id) that is in a workspace.
--
-- The automation: a "Sent" or "bounced" line is marked as written by the
-- system, so the AI agents do not mistake it for the lead getting in touch. A
-- "Replied" line is not marked, so they do see a real reply.
-- ============================================================================

create or replace function public.email_note_on_lead()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  v_org uuid;
  v_workspace uuid;
  v_subject text;
  v_sent boolean;
  v_replied boolean;
  v_bounced boolean;
begin
  begin
    if new.contact_id is null then
      return null;
    end if;

    -- Read through jsonb, so a database that has not added the reply and
    -- bounce columns yet (migration 157) still records what was sent.
    v_sent := (v_new ->> 'status') = 'sent' and coalesce(v_old ->> 'status', '') <> 'sent';
    v_replied := (v_new ->> 'replied_at') is not null and (v_old ->> 'replied_at') is null;
    v_bounced := (v_new ->> 'bounced_at') is not null and (v_old ->> 'bounced_at') is null;
    if not (v_sent or v_replied or v_bounced) then
      return null;
    end if;

    select c.organization_id, c.workspace_id into v_org, v_workspace
    from public.crm_contacts c
    where c.id = new.contact_id;
    -- A timeline line needs the lead's workspace.
    if v_org is null or v_workspace is null then
      return null;
    end if;

    select left(regexp_replace(coalesce(c.subject, ''), '\{\{[^}]*\}\}', '…', 'g'), 200) into v_subject
    from public.email_campaigns c
    where c.id = new.campaign_id;
    v_subject := coalesce(nullif(btrim(v_subject), ''), 'an email');

    if v_sent then
      insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)
      values (
        v_org, v_workspace, null, 'email', 'Sent “' || v_subject || '”', new.contact_id,
        jsonb_build_object('automation', 'true', 'source', 'email', 'direction', 'out', 'emailMessageId', new.id::text)
      );
      update public.crm_contacts set last_contacted_at = now() where id = new.contact_id;
    end if;

    if v_replied then
      insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)
      values (
        v_org, v_workspace, null, 'email', 'Replied to “' || v_subject || '”', new.contact_id,
        jsonb_build_object('source', 'email', 'direction', 'in', 'emailMessageId', new.id::text)
      );
      update public.crm_contacts
      set lead_status = 'connected'
      where id = new.contact_id and lead_status in ('new', 'open', 'attempted_to_contact');
    end if;

    if v_bounced then
      insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)
      values (
        v_org, v_workspace, null, 'email', 'The email “' || v_subject || '” bounced', new.contact_id,
        jsonb_build_object('automation', 'true', 'source', 'email', 'direction', 'bounce', 'emailMessageId', new.id::text)
      );
    end if;
  exception
    when others then
      null;
  end;
  return null;
end;
$$;

revoke all on function public.email_note_on_lead() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.email_messages') is not null and to_regclass('public.crm_activities') is not null then
    drop trigger if exists trg_email_messages_lead_timeline on public.email_messages;
    create trigger trg_email_messages_lead_timeline
      after insert or update on public.email_messages
      for each row execute function public.email_note_on_lead();
  end if;
end $$;

-- ▲▲▲ 190_email_on_lead_timeline.sql ▲▲▲

-- ▼▼▼ 191_documents_on_deal_timeline.sql ▼▼▼

-- ============================================================================
-- 191: Agreements and invoices show on the deal's timeline.
--
-- Safe to run more than once. Run it once in the Supabase SQL editor, after
-- the documents migrations (184 and 186). If those have not been run, this
-- file does nothing and can be run again later.
--
-- What it adds, in plain words:
--   * Two triggers, one on agreements (sr_agreements) and one on invoices
--     (sr_invoices). When a document that was made for a deal changes state,
--     one line is written on that deal's timeline, and so on the timeline of
--     the deal's lead and company (crm_activities, type "deal_updated"):
--         Agreement “<title>” was sent for signature
--         Agreement “<title>” was signed by everyone
--         Agreement “<title>” was declined
--         Invoice <number> was issued
--         A payment was recorded on invoice <number>
--         Invoice <number> was paid in full
--   * Nothing else: no new table and no new column, and the deal's stage is
--     not moved for you.
--
-- Until now signing an agreement or paying an invoice left no trace on the
-- deal: someone had to remember to look in two places.
--
-- It can never make a signature or a payment fail: everything each trigger
-- does is inside one block that catches every error. It reads and writes
-- nothing of the document itself, and it only acts for a document that is
-- linked to a deal (crm_deal_id).
-- ============================================================================

-- Writes one line on the deal a document belongs to. Never raises.
create or replace function public.sr_note_on_deal(p_deal uuid, p_line text, p_kind text, p_document uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_workspace uuid;
  v_contact uuid;
  v_company uuid;
begin
  if p_deal is null or p_line is null then
    return;
  end if;
  select d.organization_id, d.workspace_id, d.contact_id, d.company_id
    into v_org, v_workspace, v_contact, v_company
  from public.crm_deals d
  where d.id = p_deal;
  -- A timeline line needs the deal's workspace.
  if v_org is null or v_workspace is null then
    return;
  end if;
  insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, deal_id, contact_id, company_id, metadata)
  values (
    v_org, v_workspace, null, 'deal_updated', left(p_line, 300), p_deal, v_contact, v_company,
    jsonb_build_object('automation', 'true', 'source', 'documents', 'kind', p_kind, 'documentId', p_document::text)
  );
end;
$$;

create or replace function public.sr_agreement_note_on_deal()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_title text;
  v_line text;
begin
  begin
    if new.crm_deal_id is null then
      return null;
    end if;
    if tg_op = 'UPDATE' and new.status is not distinct from old.status then
      return null;
    end if;
    v_title := coalesce(nullif(btrim(left(new.title, 160)), ''), 'Untitled');
    v_line := case new.status
      when 'Awaiting signatures' then 'Agreement “' || v_title || '” was sent for signature'
      when 'Completed' then 'Agreement “' || v_title || '” was signed by everyone'
      when 'Declined' then 'Agreement “' || v_title || '” was declined'
      else null
    end;
    if v_line is not null then
      perform public.sr_note_on_deal(new.crm_deal_id, v_line, 'agreement', new.id);
    end if;
  exception
    when others then
      null;
  end;
  return null;
end;
$$;

create or replace function public.sr_invoice_note_on_deal()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_number text;
  v_line text;
begin
  begin
    if new.crm_deal_id is null then
      return null;
    end if;
    if tg_op = 'UPDATE' and new.status is not distinct from old.status then
      return null;
    end if;
    v_number := coalesce(nullif(btrim(left(new.number, 60)), ''), '(no number yet)');
    v_line := case new.status
      when 'Issued' then 'Invoice ' || v_number || ' was issued'
      when 'Part paid' then 'A payment was recorded on invoice ' || v_number
      when 'Paid' then 'Invoice ' || v_number || ' was paid in full'
      else null
    end;
    if v_line is not null then
      perform public.sr_note_on_deal(new.crm_deal_id, v_line, 'invoice', new.id);
    end if;
  exception
    when others then
      null;
  end;
  return null;
end;
$$;

revoke all on function public.sr_note_on_deal(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function public.sr_agreement_note_on_deal() from public, anon, authenticated;
revoke all on function public.sr_invoice_note_on_deal() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.sr_agreements') is not null and to_regclass('public.crm_activities') is not null then
    drop trigger if exists trg_sr_agreements_deal_timeline on public.sr_agreements;
    create trigger trg_sr_agreements_deal_timeline
      after insert or update on public.sr_agreements
      for each row execute function public.sr_agreement_note_on_deal();
  end if;
  if to_regclass('public.sr_invoices') is not null and to_regclass('public.crm_activities') is not null then
    drop trigger if exists trg_sr_invoices_deal_timeline on public.sr_invoices;
    create trigger trg_sr_invoices_deal_timeline
      after insert or update on public.sr_invoices
      for each row execute function public.sr_invoice_note_on_deal();
  end if;
end $$;

-- ▲▲▲ 191_documents_on_deal_timeline.sql ▲▲▲

-- ▼▼▼ 192_crm_lead_forms.sql ▼▼▼

-- ============================================================================
-- 192: Web forms that create leads.
--
-- Safe to run more than once. Run it once in the Supabase SQL editor; until
-- then the "Web form" window on the Leads page says
-- "run supabase/migrations/192_crm_lead_forms.sql".
--
-- What it adds, in plain words:
--   * crm_lead_forms: one row per form a workspace has made. It keeps the
--     form's name, whether it is switched on, which extra questions it asks
--     (phone, company, message), its wording (heading, introduction, button,
--     thank-you sentence), the source written on the leads it creates, and who
--     those leads are given to.
--   * crm_lead_form_submissions: one row each time somebody sends a form: which
--     form, when, the lead it became, and a one-way fingerprint of the sender's
--     network address. It is the form's history and what the spam limit counts.
--     The address itself is never stored.
--   * Nothing is added to the existing CRM tables. A lead from a form is an
--     ordinary lead.
--
-- Who can read what:
--   * crm_lead_forms follows the CRM's own rule: people who can use the CRM of
--     that workspace can read its forms, and everyone but viewers can change
--     them.
--   * crm_lead_form_submissions has row level security on and no policy: only
--     the server (the service role) reads and writes it.
--   * The public never reads either table. A visitor's browser talks to the
--     server only, which hands out a form's wording and nothing else.
-- ============================================================================

create table if not exists public.crm_lead_forms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  enabled boolean not null default true,
  ask_phone boolean not null default true,
  ask_company boolean not null default true,
  ask_message boolean not null default true,
  heading text not null default '' check (char_length(heading) <= 160),
  intro text not null default '' check (char_length(intro) <= 600),
  button_label text not null default 'Send' check (char_length(button_label) between 1 and 40),
  thank_you text not null default 'Thank you. We will be in touch soon.' check (char_length(thank_you) between 1 and 400),
  source text not null default 'Website form' check (char_length(source) between 1 and 80),
  owner_id uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_crm_lead_forms_workspace on public.crm_lead_forms(workspace_id, created_at desc);

create table if not exists public.crm_lead_form_submissions (
  id bigint generated always as identity primary key,
  form_id uuid not null references public.crm_lead_forms(id) on delete cascade,
  contact_id uuid references public.crm_contacts(id) on delete set null,
  sender_hash text not null,
  -- 'lead' a new lead was added; 'again' the email already belonged to a lead; 'refused' it was not accepted
  result text not null default 'lead' check (result in ('lead', 'again', 'refused')),
  created_at timestamptz not null default now()
);

create index if not exists idx_crm_lead_form_submissions_form on public.crm_lead_form_submissions(form_id, created_at desc);
create index if not exists idx_crm_lead_form_submissions_sender on public.crm_lead_form_submissions(sender_hash, created_at desc);

alter table public.crm_lead_forms enable row level security;
alter table public.crm_lead_form_submissions enable row level security;

grant select, insert, update, delete on public.crm_lead_forms to authenticated;
grant all on public.crm_lead_forms to service_role;
revoke all on public.crm_lead_forms from public, anon;

revoke all on public.crm_lead_form_submissions from public, anon, authenticated;
grant all on public.crm_lead_form_submissions to service_role;

drop policy if exists "crm_lead_forms_workspace_select" on public.crm_lead_forms;
create policy "crm_lead_forms_workspace_select" on public.crm_lead_forms
  for select to authenticated
  using (public.can_access_crm_scope(organization_id, workspace_id));

drop policy if exists "crm_lead_forms_workspace_write" on public.crm_lead_forms;
create policy "crm_lead_forms_workspace_write" on public.crm_lead_forms
  for all to authenticated
  using (public.can_access_crm_scope(organization_id, workspace_id) and not public.is_org_viewer(organization_id))
  with check (public.can_access_crm_scope(organization_id, workspace_id) and not public.is_org_viewer(organization_id));

-- ▲▲▲ 192_crm_lead_forms.sql ▲▲▲

-- ▼▼▼ 193_crm_merge_leads.sql ▼▼▼

-- ============================================================================
-- 193: Merging two leads that are the same person.
--
-- Safe to run more than once. Run it once in the Supabase SQL editor; until
-- then "Merge" in the Duplicates window says
-- "run supabase/migrations/193_crm_merge_leads.sql".
--
-- What it adds, in plain words:
--   * One function, crm_merge_contacts(keep, drop). It makes one lead out of
--     two: everything that belonged to the lead being dropped (its deals,
--     follow-ups, notes, timeline, calls, emails, tags, automation runs and
--     anything else that points at a lead) is moved to the lead being kept,
--     the kept lead's empty fields are filled from the other one, one line
--     "Merged with ..." is written on its timeline, and the other lead is
--     deleted. It all happens together or not at all.
--   * No new table and no new column.
--
-- Who may use it: a person who can change that workspace's CRM (the same rule
-- as editing a lead; viewers cannot). Both leads must be in the same
-- workspace.
--
-- It finds the tables to move by asking the database which ones point at a
-- lead, so tables added later (calls, emails, web forms) are covered without
-- changing this file.
-- ============================================================================

create or replace function public.crm_merge_contacts(p_keep uuid, p_drop uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  k public.crm_contacts%rowtype;
  d public.crm_contacts%rowtype;
  r record;
  v_name text;
begin
  if p_keep is null or p_drop is null or p_keep = p_drop then
    raise exception 'Choose two different leads to merge.' using errcode = '22023';
  end if;

  -- Locked in id order, so two people merging the same pair the other way round cannot block each other for ever.
  perform 1 from public.crm_contacts where id in (p_keep, p_drop) order by id for update;
  select * into k from public.crm_contacts where id = p_keep;
  select * into d from public.crm_contacts where id = p_drop;
  if k.id is null or d.id is null then
    raise exception 'One of the leads no longer exists.' using errcode = 'P0002';
  end if;
  if k.organization_id <> d.organization_id or k.workspace_id is distinct from d.workspace_id then
    raise exception 'Both leads must be in the same workspace.' using errcode = '22023';
  end if;
  if not public.can_access_crm_scope(k.organization_id, k.workspace_id) or public.is_org_viewer(k.organization_id) then
    raise exception 'You may not change leads in this workspace.' using errcode = '42501';
  end if;

  -- The tags of both, without doubles.
  insert into public.crm_contact_tags (contact_id, tag_id)
  select p_keep, t.tag_id from public.crm_contact_tags t where t.contact_id = p_drop
  on conflict do nothing;
  delete from public.crm_contact_tags where contact_id = p_drop;

  -- Everything else that points at the lead being dropped now points at the one kept.
  for r in
    select c.relname as table_name, a.attname as column_name
    from pg_constraint f
    join pg_class c on c.oid = f.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = f.conrelid and a.attnum = f.conkey[1]
    where f.contype = 'f'
      and f.confrelid = 'public.crm_contacts'::regclass
      and array_length(f.conkey, 1) = 1
      and n.nspname = 'public'
      and c.relname <> 'crm_contact_tags'
  loop
    begin
      execute format('update public.%I set %I = $1 where %I = $2', r.table_name, r.column_name, r.column_name)
        using p_keep, p_drop;
    exception
      -- The kept lead already has the same row there (one row per lead is allowed): the other one goes with the dropped lead.
      when unique_violation then
        null;
    end;
  end loop;

  -- What the kept lead does not know yet, it learns from the other one. What it knows, it keeps.
  update public.crm_contacts set
    last_name = coalesce(nullif(btrim(last_name), ''), d.last_name),
    email = coalesce(nullif(btrim(email), ''), d.email),
    phone = coalesce(nullif(btrim(phone), ''), d.phone),
    job_title = coalesce(nullif(btrim(job_title), ''), d.job_title),
    company_id = coalesce(company_id, d.company_id),
    owner_id = coalesce(owner_id, d.owner_id),
    source = coalesce(nullif(btrim(source), ''), d.source),
    notes = case
      when nullif(btrim(coalesce(d.notes, '')), '') is null then notes
      when nullif(btrim(coalesce(notes, '')), '') is null then d.notes
      when notes = d.notes then notes
      else notes || E'\n\n' || d.notes
    end,
    last_contacted_at = greatest(last_contacted_at, d.last_contacted_at)
  where id = p_keep;

  -- Columns that later migrations added: only where this database has them.
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'crm_contacts' and column_name = 'custom_fields') then
    execute 'update public.crm_contacts k set custom_fields = coalesce(o.custom_fields, ''{}''::jsonb) || coalesce(k.custom_fields, ''{}''::jsonb) from public.crm_contacts o where k.id = $1 and o.id = $2'
      using p_keep, p_drop;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'crm_contacts' and column_name = 'category') then
    execute 'update public.crm_contacts k set category = coalesce(nullif(btrim(k.category), ''''), o.category) from public.crm_contacts o where k.id = $1 and o.id = $2'
      using p_keep, p_drop;
  end if;

  v_name := btrim(coalesce(d.first_name, '') || ' ' || coalesce(d.last_name, ''));
  insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)
  values (
    k.organization_id, k.workspace_id, auth.uid(), 'note',
    'Merged with ' || coalesce(nullif(v_name, ''), 'another lead') || coalesce(' (' || nullif(btrim(d.email), '') || ')', '') || '. Its deals, follow-ups and history are now here.',
    p_keep,
    jsonb_build_object('automation', 'true', 'source', 'merge', 'mergedContactId', p_drop::text)
  );

  delete from public.crm_contacts where id = p_drop;
end;
$$;

revoke all on function public.crm_merge_contacts(uuid, uuid) from public, anon;
grant execute on function public.crm_merge_contacts(uuid, uuid) to authenticated, service_role;

-- ▲▲▲ 193_crm_merge_leads.sql ▲▲▲

-- ▼▼▼ 194_crm_follow_up_kinds.sql ▼▼▼

-- Follow-ups: what kind of thing each one is (to-do, call, email, meeting), and
-- follow-ups that repeat (every day, week or month).
--
-- Only two columns are added to public.crm_tasks. Follow-ups that exist already
-- become plain to-dos that do not repeat, which is what they were.
--
-- Safe to run more than once.

alter table public.crm_tasks add column if not exists kind text not null default 'todo';
alter table public.crm_tasks add column if not exists repeat_every text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'crm_tasks_kind_check') then
    alter table public.crm_tasks
      add constraint crm_tasks_kind_check check (kind in ('todo', 'call', 'email', 'meeting'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_tasks_repeat_every_check') then
    alter table public.crm_tasks
      add constraint crm_tasks_repeat_every_check
      check (repeat_every is null or repeat_every in ('daily', 'weekly', 'monthly'));
  end if;
end $$;

comment on column public.crm_tasks.kind is 'What the follow-up is: todo, call, email or meeting.';
comment on column public.crm_tasks.repeat_every is 'daily, weekly or monthly: when it is completed the next one is made. Null = does not repeat.';

-- Tell the API about the new columns straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 194_crm_follow_up_kinds.sql ▲▲▲

-- ▼▼▼ 195_crm_erase_person.sql ▼▼▼

-- Privacy: erasing one person.
--
-- When somebody asks for their data to be removed, deleting the lead is not
-- enough: the emails sent to them, the replies and bounces seen from them,
-- their follow-ups and their calls stay behind with their address or number.
-- public.crm_erase_person(lead) removes all of it in one step, or nothing.
--
-- What it removes
--   * the lead itself, and with it the notes, timeline, tags and automation
--     history that belong to it (the database removes those with the lead);
--   * the follow-ups about the lead;
--   * every email sent to the lead or to the same address in the organisation,
--     the record of replies and bounces from that address, and the lead's place
--     in any sequence;
--   * the calls made to the lead.
--
-- What it keeps
--   * deals, agreements and invoices: they are business records. They only lose
--     their link to the lead;
--   * the email address on the do-not-email list (it is added when not there),
--     so the person is never emailed again by a later import or campaign.
--
-- Who may run it: the organisation's owner only.
--
-- Call recordings live at the phone provider, where the database cannot reach.
-- The app deletes them first (DELETE /api/voice/contacts/<id>/calls). If a
-- recording is still on record here, this function stops and changes nothing.
--
-- Safe to run more than once.

create or replace function public.crm_erase_person(p_contact uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  c public.crm_contacts%rowtype;
  v_email text;
  n integer;
  v_done jsonb := '{}'::jsonb;
begin
  if p_contact is null then
    raise exception 'Choose a lead.' using errcode = '22023';
  end if;

  select * into c from public.crm_contacts where id = p_contact for update;
  if not found then
    raise exception 'This lead was not found.' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.organizations o
    where o.organization_id = c.organization_id and o.owner_id = auth.uid()
  ) then
    raise exception 'Only the owner can erase a person.' using errcode = '42501';
  end if;

  v_email := nullif(lower(btrim(coalesce(c.email, ''))), '');

  -- Nothing of this person goes to the recycle bin (migration 197): erased means no copy is kept.
  perform set_config('crm.skip_trash', 'on', true);

  -- Calls. Tables from later migrations are touched only where they exist.
  if to_regclass('public.crm_calls') is not null then
    execute 'select count(*) from public.crm_calls where contact_id = $1 and recording_sid is not null' into n using p_contact;
    if n > 0 then
      raise exception 'This person still has call recordings. Delete the recordings first, then erase the person.' using errcode = '23503';
    end if;
    execute 'delete from public.crm_calls where contact_id = $1' using p_contact;
    get diagnostics n = row_count;
    v_done := v_done || jsonb_build_object('calls', n);
  end if;

  delete from public.crm_tasks where contact_id = p_contact;
  get diagnostics n = row_count;
  v_done := v_done || jsonb_build_object('followUps', n);

  if to_regclass('public.email_sequence_enrollments') is not null then
    execute 'delete from public.email_sequence_enrollments where contact_id = $1 or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      using p_contact, c.organization_id, v_email;
  end if;

  if to_regclass('public.email_messages') is not null then
    execute 'delete from public.email_messages where contact_id = $1 or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      using p_contact, c.organization_id, v_email;
    get diagnostics n = row_count;
    v_done := v_done || jsonb_build_object('emails', n);
  end if;

  if v_email is not null and to_regclass('public.email_inbox_events') is not null then
    execute 'delete from public.email_inbox_events where organization_id = $1 and lower(address) = $2' using c.organization_id, v_email;
  end if;

  -- Kept on purpose: the address alone, so nothing is ever sent to it again.
  if v_email is not null and to_regclass('public.email_suppressions') is not null then
    execute 'insert into public.email_suppressions (organization_id, email, reason) values ($1, $2, ''manual'') on conflict (organization_id, email) do nothing'
      using c.organization_id, v_email;
  end if;

  -- The change log and the recycle bin (migration 197) hold this person's details too.
  if to_regclass('public.crm_changes') is not null then
    execute 'delete from public.crm_changes where record_id = $1' using p_contact;
  end if;
  if to_regclass('public.crm_trash') is not null then
    execute 'delete from public.crm_trash where record_id = $1' using p_contact;
  end if;

  -- Last: the lead. Its notes, timeline, tags and automation history go with it.
  delete from public.crm_contacts where id = p_contact;

  return v_done || jsonb_build_object('keptOnDoNotEmailList', v_email is not null);
end;
$$;

revoke all on function public.crm_erase_person(uuid) from public, anon;
grant execute on function public.crm_erase_person(uuid) to authenticated, service_role;

comment on function public.crm_erase_person(uuid) is
  'Erases one person: the lead, its follow-ups, emails, replies, sequence places and calls. Owner only. Keeps deals and the address on the do-not-email list.';

-- Tell the API about the new function straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 195_crm_erase_person.sql ▲▲▲

-- ▼▼▼ 196_crm_lead_form_sharing.sql ▼▼▼

-- Web forms: share the leads between several people, in turn.
--
-- A form gave every lead to one owner, or to nobody. It can now list several
-- people: the first lead goes to the first of them, the next lead to the next,
-- and round again. A person who has left the organisation is passed over.
--
-- Only two columns are added to public.crm_lead_forms. Forms that exist already
-- keep giving their leads to their one owner, as before.
--
-- Safe to run more than once.

alter table public.crm_lead_forms add column if not exists share_with uuid[] not null default '{}';
alter table public.crm_lead_forms add column if not exists share_next integer not null default 0;

comment on column public.crm_lead_forms.share_with is 'The people who take this form''s leads in turn. Empty = every lead goes to owner_id.';
comment on column public.crm_lead_forms.share_next is 'How many leads have been shared out, which says whose turn is next.';

-- Tell the API about the new columns straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 196_crm_lead_form_sharing.sql ▲▲▲

-- ▼▼▼ 197_crm_recycle_bin_and_changes.sql ▼▼▼

-- CRM: a recycle bin and a change log.
--
-- 1. Recycle bin. A deleted lead, company or deal was gone for good, with its
--    notes and timeline. A copy is now kept for 30 days in public.crm_trash,
--    with the notes, timeline entries and tags that went with it, and
--    public.crm_restore(id) puts it all back.
--
-- 2. Change log. Nothing recorded who changed what. Every change to a lead, a
--    company or a deal now writes one row in public.crm_changes: which fields,
--    from what, to what, by whom. Kept for 180 days.
--
-- Both are read by the organisation's owner and admins only. Neither can stop
-- a delete or a change: if keeping the copy or the log line fails, the delete
-- or the change still happens.
--
-- An erased person (public.crm_erase_person, migration 195) is never kept:
-- that function says so and the bin steps aside.
--
-- Safe to run more than once.

-- ── 1. Recycle bin ──────────────────────────────────────────────────────────

-- No foreign key to the organisation on purpose: when a whole organisation is
-- deleted its leads go with it, and a copy pointing at a row that is being
-- removed would stop that delete.
create table if not exists public.crm_trash (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  workspace_id uuid,
  kind text not null check (kind in ('lead', 'company', 'deal')),
  record_id uuid not null,
  name text not null default '',
  record jsonb not null,
  children jsonb not null default '{}'::jsonb,
  deleted_by uuid,
  deleted_at timestamptz not null default now()
);

create index if not exists idx_crm_trash_org on public.crm_trash (organization_id, deleted_at desc);
create index if not exists idx_crm_trash_age on public.crm_trash (deleted_at);

alter table public.crm_trash enable row level security;
revoke all on public.crm_trash from anon, authenticated;
grant select on public.crm_trash to authenticated;
grant all on public.crm_trash to service_role;

drop policy if exists "crm_trash_read" on public.crm_trash;
create policy "crm_trash_read" on public.crm_trash
  for select to authenticated
  using (public.is_org_admin_or_owner(organization_id));

create or replace function public.crm_keep_deleted()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  j jsonb := to_jsonb(old);
  v_kind text;
  v_column text;
  v_children jsonb := '{}'::jsonb;
begin
  begin
    -- An erased person leaves no copy behind.
    if current_setting('crm.skip_trash', true) = 'on' then
      return old;
    end if;
    -- The organisation itself is being deleted: there is nobody to keep it for.
    if not exists (select 1 from public.organizations o where o.organization_id = (j->>'organization_id')::uuid) then
      return old;
    end if;

    if tg_table_name = 'crm_contacts' then
      v_kind := 'lead';
      v_column := 'contact_id';
    elsif tg_table_name = 'crm_companies' then
      v_kind := 'company';
      v_column := 'company_id';
    else
      v_kind := 'deal';
      v_column := 'deal_id';
    end if;

    -- What the database removes together with it, so it can come back too.
    execute format(
      'select jsonb_build_object(
         ''activities'', coalesce((select jsonb_agg(to_jsonb(a)) from public.crm_activities a where a.%1$I = $1), ''[]''::jsonb),
         ''notes'', coalesce((select jsonb_agg(to_jsonb(n)) from public.crm_notes n where n.%1$I = $1), ''[]''::jsonb))',
      v_column)
      into v_children using (j->>'id')::uuid;
    if v_kind = 'lead' then
      v_children := v_children || jsonb_build_object(
        'tags', coalesce((select jsonb_agg(to_jsonb(t)) from public.crm_contact_tags t where t.contact_id = (j->>'id')::uuid), '[]'::jsonb));
    end if;

    insert into public.crm_trash (organization_id, workspace_id, kind, record_id, name, record, children, deleted_by)
    values (
      (j->>'organization_id')::uuid,
      (j->>'workspace_id')::uuid,
      v_kind,
      (j->>'id')::uuid,
      coalesce(
        nullif(btrim(coalesce(j->>'first_name', '') || ' ' || coalesce(j->>'last_name', '')), ''),
        nullif(btrim(coalesce(j->>'name', '')), ''),
        'No name'),
      j,
      v_children,
      auth.uid());

    delete from public.crm_trash where deleted_at < now() - interval '30 days';
  exception when others then
    -- Keeping a copy must never be the reason a delete fails.
    null;
  end;
  return old;
end;
$$;

revoke all on function public.crm_keep_deleted() from public, anon, authenticated;

drop trigger if exists trg_crm_contacts_keep_deleted on public.crm_contacts;
create trigger trg_crm_contacts_keep_deleted
  before delete on public.crm_contacts
  for each row execute function public.crm_keep_deleted();

drop trigger if exists trg_crm_companies_keep_deleted on public.crm_companies;
create trigger trg_crm_companies_keep_deleted
  before delete on public.crm_companies
  for each row execute function public.crm_keep_deleted();

drop trigger if exists trg_crm_deals_keep_deleted on public.crm_deals;
create trigger trg_crm_deals_keep_deleted
  before delete on public.crm_deals
  for each row execute function public.crm_keep_deleted();

-- Puts one thing from the bin back, with its notes, timeline and tags.
-- Returns the id of the restored lead, company or deal.
create or replace function public.crm_restore(p_trash uuid)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  t public.crm_trash%rowtype;
  r jsonb;
  v_stage uuid;
  child jsonb;
begin
  if p_trash is null then
    raise exception 'Choose what to restore.' using errcode = '22023';
  end if;

  select * into t from public.crm_trash where id = p_trash for update;
  if not found then
    raise exception 'This is no longer in the recycle bin.' using errcode = 'P0002';
  end if;
  if not public.is_org_admin_or_owner(t.organization_id) then
    raise exception 'Only the owner and admins can restore.' using errcode = '42501';
  end if;

  r := t.record;

  -- What it was linked to may have been deleted since. Those links are dropped; the record still comes back.
  if r->>'workspace_id' is not null and not exists (select 1 from public.workspaces w where w.workspace_id = (r->>'workspace_id')::uuid) then
    raise exception 'The workspace this belonged to was deleted, so it cannot be restored.' using errcode = '23503';
  end if;
  if r->>'company_id' is not null and not exists (select 1 from public.crm_companies x where x.id = (r->>'company_id')::uuid) then
    r := r || jsonb_build_object('company_id', null);
  end if;
  if r->>'contact_id' is not null and not exists (select 1 from public.crm_contacts x where x.id = (r->>'contact_id')::uuid) then
    r := r || jsonb_build_object('contact_id', null);
  end if;
  if r->>'owner_id' is not null and not exists (select 1 from auth.users u where u.id = (r->>'owner_id')::uuid) then
    r := r || jsonb_build_object('owner_id', null);
  end if;
  if r->>'project_id' is not null and not exists (select 1 from public.projects p where p.project_id = (r->>'project_id')::uuid) then
    r := r || jsonb_build_object('project_id', null);
  end if;
  if t.kind = 'deal' and not exists (select 1 from public.crm_deal_stages s where s.id = (r->>'stage_id')::uuid) then
    -- Its stage was deleted: it comes back in the first stage of its pipeline.
    select s.id into v_stage
      from public.crm_deal_stages s
     where s.organization_id = t.organization_id and s.workspace_id is not distinct from t.workspace_id
     order by s.sort_order
     limit 1;
    if v_stage is null then
      raise exception 'Add a pipeline stage first, then restore this deal.' using errcode = '23503';
    end if;
    r := r || jsonb_build_object('stage_id', v_stage);
  end if;

  begin
    if t.kind = 'lead' then
      insert into public.crm_contacts select * from jsonb_populate_record(null::public.crm_contacts, r);
    elsif t.kind = 'company' then
      insert into public.crm_companies select * from jsonb_populate_record(null::public.crm_companies, r);
    else
      insert into public.crm_deals select * from jsonb_populate_record(null::public.crm_deals, r);
    end if;
  exception
    when unique_violation then
      raise exception 'This is already back in the CRM.' using errcode = '23505';
    when foreign_key_violation then
      raise exception 'It cannot be restored because something it was linked to was deleted too.' using errcode = '23503';
    when not_null_violation then
      raise exception 'It cannot be restored: the CRM has changed since it was deleted.' using errcode = '23502';
  end;

  -- Its timeline, notes and tags, one at a time: one that no longer fits is left out, the rest come back.
  for child in select * from jsonb_array_elements(coalesce(t.children->'activities', '[]'::jsonb)) loop
    begin
      insert into public.crm_activities select * from jsonb_populate_record(null::public.crm_activities, child) on conflict (id) do nothing;
    exception when others then
      null;
    end;
  end loop;
  for child in select * from jsonb_array_elements(coalesce(t.children->'notes', '[]'::jsonb)) loop
    begin
      insert into public.crm_notes select * from jsonb_populate_record(null::public.crm_notes, child) on conflict (id) do nothing;
    exception when others then
      null;
    end;
  end loop;
  for child in select * from jsonb_array_elements(coalesce(t.children->'tags', '[]'::jsonb)) loop
    begin
      insert into public.crm_contact_tags select * from jsonb_populate_record(null::public.crm_contact_tags, child) on conflict do nothing;
    exception when others then
      null;
    end;
  end loop;

  -- Putting old things back is not news: the automation must not treat a restored
  -- lead as a new one, or an old call as a fresh reply. Everything this step
  -- wrote for the automation is marked as already dealt with.
  begin
    if to_regclass('public.auto_events') is not null then
      execute 'update public.auto_events set own = true, processed_at = now()
                where processed_at is null and created_at = now() and workspace_id is not distinct from $1'
        using t.workspace_id;
    end if;
  exception when others then
    null;
  end;

  delete from public.crm_trash where id = p_trash;
  return t.record_id;
end;
$$;

revoke all on function public.crm_restore(uuid) from public, anon;
grant execute on function public.crm_restore(uuid) to authenticated, service_role;

-- ── 2. Change log ───────────────────────────────────────────────────────────

create table if not exists public.crm_changes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  workspace_id uuid,
  kind text not null check (kind in ('lead', 'company', 'deal')),
  record_id uuid not null,
  name text not null default '',
  changes jsonb not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

create index if not exists idx_crm_changes_org on public.crm_changes (organization_id, changed_at desc);
create index if not exists idx_crm_changes_record on public.crm_changes (record_id, changed_at desc);

alter table public.crm_changes enable row level security;
revoke all on public.crm_changes from anon, authenticated;
grant select on public.crm_changes to authenticated;
grant all on public.crm_changes to service_role;

drop policy if exists "crm_changes_read" on public.crm_changes;
create policy "crm_changes_read" on public.crm_changes
  for select to authenticated
  using (public.is_org_admin_or_owner(organization_id));

create or replace function public.crm_log_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  j jsonb := to_jsonb(new);
  v_changes jsonb;
begin
  begin
    -- The fields that are different, without the ones that change by themselves.
    select jsonb_object_agg(n.key, jsonb_build_object('from', o.value, 'to', n.value))
      into v_changes
      from jsonb_each(j) n
      join jsonb_each(to_jsonb(old)) o on o.key = n.key
     where n.value is distinct from o.value
       and n.key not in ('updated_at', 'last_contacted_at', 'sort_order');
    if v_changes is null then
      return new;
    end if;

    insert into public.crm_changes (organization_id, workspace_id, kind, record_id, name, changes, changed_by)
    values (
      (j->>'organization_id')::uuid,
      (j->>'workspace_id')::uuid,
      case tg_table_name when 'crm_contacts' then 'lead' when 'crm_companies' then 'company' else 'deal' end,
      (j->>'id')::uuid,
      coalesce(
        nullif(btrim(coalesce(j->>'first_name', '') || ' ' || coalesce(j->>'last_name', '')), ''),
        nullif(btrim(coalesce(j->>'name', '')), ''),
        'No name'),
      v_changes,
      auth.uid());

    -- Old lines are cleared now and then, not on every change.
    if random() < 0.01 then
      delete from public.crm_changes where changed_at < now() - interval '180 days';
    end if;
  exception when others then
    -- Writing the log must never be the reason a change fails.
    null;
  end;
  return new;
end;
$$;

revoke all on function public.crm_log_change() from public, anon, authenticated;

drop trigger if exists trg_crm_contacts_log_change on public.crm_contacts;
create trigger trg_crm_contacts_log_change
  after update on public.crm_contacts
  for each row execute function public.crm_log_change();

drop trigger if exists trg_crm_companies_log_change on public.crm_companies;
create trigger trg_crm_companies_log_change
  after update on public.crm_companies
  for each row execute function public.crm_log_change();

drop trigger if exists trg_crm_deals_log_change on public.crm_deals;
create trigger trg_crm_deals_log_change
  after update on public.crm_deals
  for each row execute function public.crm_log_change();

-- Tell the API about the new tables and the function straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 197_crm_recycle_bin_and_changes.sql ▲▲▲

-- ▼▼▼ 198_crm_own_records_only.sql ▼▼▼

-- CRM: "each person sees only their own leads and deals", per workspace.
--
-- Everybody who can open a workspace's CRM saw every lead and deal in it. A
-- workspace can now be switched to "own only": a member then sees the leads
-- and deals they own, the follow-ups given to them, and the timeline of those.
-- The organisation's owner and admins still see everything.
--
-- How it is done: one small table holds the switch, and one extra rule on each
-- of four tables narrows what is shown. The rules are RESTRICTIVE: they can
-- only hide rows, never show a row the existing rules do not already allow.
-- While the switch is off (the default) they hide nothing.
--
-- Not covered: companies stay visible to everybody in the workspace, and the
-- server (web forms, automation, email) is not affected.
--
-- Safe to run more than once.

create table if not exists public.crm_visibility (
  workspace_id uuid primary key references public.workspaces (workspace_id) on delete cascade,
  organization_id uuid not null references public.organizations (organization_id) on delete cascade,
  own_only boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.crm_visibility enable row level security;
revoke all on public.crm_visibility from anon, authenticated;
grant select, insert, update on public.crm_visibility to authenticated;
grant all on public.crm_visibility to service_role;

drop policy if exists "crm_visibility_read" on public.crm_visibility;
create policy "crm_visibility_read" on public.crm_visibility
  for select to authenticated
  using (public.is_org_member(organization_id));

drop policy if exists "crm_visibility_insert" on public.crm_visibility;
create policy "crm_visibility_insert" on public.crm_visibility
  for insert to authenticated
  with check (public.is_org_admin_or_owner(organization_id));

drop policy if exists "crm_visibility_update" on public.crm_visibility;
create policy "crm_visibility_update" on public.crm_visibility
  for update to authenticated
  using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

-- True when the person asking may see every lead and deal of the workspace:
-- the switch is off, or they are the owner or an admin.
create or replace function public.crm_sees_all(p_org uuid, p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not coalesce((select v.own_only from public.crm_visibility v where v.workspace_id = p_workspace), false)
      or public.is_org_admin_or_owner(p_org);
$$;

revoke all on function public.crm_sees_all(uuid, uuid) from public, anon;
grant execute on function public.crm_sees_all(uuid, uuid) to authenticated, service_role;

drop policy if exists "crm_contacts_own_only" on public.crm_contacts;
create policy "crm_contacts_own_only" on public.crm_contacts
  as restrictive for select to authenticated
  using (public.crm_sees_all(organization_id, workspace_id) or owner_id = auth.uid());

drop policy if exists "crm_deals_own_only" on public.crm_deals;
create policy "crm_deals_own_only" on public.crm_deals
  as restrictive for select to authenticated
  using (public.crm_sees_all(organization_id, workspace_id) or owner_id = auth.uid());

drop policy if exists "crm_tasks_own_only" on public.crm_tasks;
create policy "crm_tasks_own_only" on public.crm_tasks
  as restrictive for select to authenticated
  using (public.crm_sees_all(organization_id, workspace_id) or assigned_to = auth.uid() or owner_id = auth.uid());

-- A timeline entry is shown to the person who wrote it, and to the owner of the
-- lead or the deal it is about.
drop policy if exists "crm_activities_own_only" on public.crm_activities;
create policy "crm_activities_own_only" on public.crm_activities
  as restrictive for select to authenticated
  using (
    public.crm_sees_all(organization_id, workspace_id)
    or user_id = auth.uid()
    or exists (select 1 from public.crm_contacts c where c.id = crm_activities.contact_id and c.owner_id = auth.uid())
    or exists (select 1 from public.crm_deals d where d.id = crm_activities.deal_id and d.owner_id = auth.uid())
  );

-- Tell the API about the new table and function straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 198_crm_own_records_only.sql ▲▲▲

-- ▼▼▼ 199_crm_deal_quote.sql ▼▼▼

-- Deals: a quote with lines.
--
-- A deal had one number, its value. It can now hold the lines of a quote: what
-- is offered, how many, at what price each. The deal page adds them up, can set
-- the deal value to the total, and opens the quote as a page to print or save
-- as a PDF.
--
-- One column is added to public.crm_deals. Deals that exist already simply have
-- no lines.
--
-- Safe to run more than once.

alter table public.crm_deals add column if not exists line_items jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'crm_deals_line_items_is_list') then
    alter table public.crm_deals
      add constraint crm_deals_line_items_is_list check (jsonb_typeof(line_items) = 'array');
  end if;
end $$;

comment on column public.crm_deals.line_items is 'The lines of the deal''s quote: [{description, quantity, unitPrice}]. Empty = no quote.';

-- Tell the API about the new column straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 199_crm_deal_quote.sql ▲▲▲

-- ▼▼▼ 200_crm_custom_field_types.sql ▼▼▼

-- Leads: custom fields with a type.
--
-- A custom field on a lead was a name and a line of text. A workspace can now
-- say what kind of thing a field is: text, a number, a date, or one of a list
-- of choices. The lead form then shows the right kind of box and checks what is
-- typed. The values themselves stay where they were (crm_contacts.custom_fields),
-- so nothing that is already written changes.
--
-- One table is added, with the CRM's own access rule: people who can open the
-- workspace's CRM read it, and everybody but viewers can change it.
--
-- Safe to run more than once.

create table if not exists public.crm_field_defs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces (workspace_id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  kind text not null default 'text' check (kind in ('text', 'number', 'date', 'choice')),
  options jsonb not null default '[]'::jsonb check (jsonb_typeof(options) = 'array'),
  created_at timestamptz not null default now()
);

-- One field of a name per workspace, whatever the capitals.
create unique index if not exists crm_field_defs_name on public.crm_field_defs (workspace_id, lower(btrim(name)));

alter table public.crm_field_defs enable row level security;
revoke all on public.crm_field_defs from anon, authenticated;
grant select, insert, update, delete on public.crm_field_defs to authenticated;
grant all on public.crm_field_defs to service_role;

drop policy if exists "crm_field_defs_read" on public.crm_field_defs;
create policy "crm_field_defs_read" on public.crm_field_defs
  for select to authenticated
  using (public.can_access_crm_scope(organization_id, workspace_id));

drop policy if exists "crm_field_defs_write" on public.crm_field_defs;
create policy "crm_field_defs_write" on public.crm_field_defs
  for all to authenticated
  using (public.can_access_crm_scope(organization_id, workspace_id) and not public.is_org_viewer(organization_id))
  with check (public.can_access_crm_scope(organization_id, workspace_id) and not public.is_org_viewer(organization_id));

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 200_crm_custom_field_types.sql ▲▲▲

-- ▼▼▼ 201_crm_rules.sql ▼▼▼

-- CRM: simple rules. "When this happens, do that."
--
-- A workspace can set up rules such as:
--   * when a lead comes in, add a follow-up "Call within a day" for its owner;
--   * when a lead comes in from "Website form", give it to Dana;
--   * when a deal reaches "Negotiation", tell the owner;
--   * when a deal is won, add a follow-up "Send the welcome pack".
--
-- The rules run inside the database, on the change itself, so they work the
-- same for a lead typed in by hand, one from an import, and one from a web
-- form. A rule that fails never stops the change that set it off: the lead is
-- still added, the deal is still moved.
--
-- What can set a rule off (event):
--   lead_created, deal_created, deal_stage (a deal enters one stage), deal_won, deal_lost
-- What a rule can do (action):
--   follow_up (add a follow-up), notify (send a notice to the bell), assign (give the lead or deal to a person)
--
-- Safe to run more than once.

create table if not exists public.crm_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces (workspace_id) on delete cascade,
  enabled boolean not null default true,
  event text not null check (event in ('lead_created', 'deal_created', 'deal_stage', 'deal_won', 'deal_lost')),
  -- For deal_stage: the stage the deal must enter.
  stage_id uuid references public.crm_deal_stages (id) on delete cascade,
  -- For lead_created: only leads whose source holds this text. Empty = every lead.
  source_contains text not null default '',
  action text not null check (action in ('follow_up', 'notify', 'assign')),
  -- Who the follow-up or the notice is for, or who gets the record. Null = the record's own owner.
  person_id uuid references auth.users (id) on delete set null,
  -- The follow-up's title or the notice's words. {name} becomes the lead's or the deal's name.
  body text not null default '' check (char_length(body) <= 300),
  due_days integer not null default 1 check (due_days between 0 and 365),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check (event <> 'deal_stage' or stage_id is not null),
  check (action <> 'assign' or person_id is not null),
  check (action = 'assign' or char_length(btrim(body)) > 0),
  -- Giving a record to somebody only makes sense at the moment it is made.
  check (action <> 'assign' or event in ('lead_created', 'deal_created'))
);

create index if not exists idx_crm_rules_workspace on public.crm_rules (workspace_id, event) where enabled;

alter table public.crm_rules enable row level security;
revoke all on public.crm_rules from anon, authenticated;
grant select, insert, update, delete on public.crm_rules to authenticated;
grant all on public.crm_rules to service_role;

drop policy if exists "crm_rules_read" on public.crm_rules;
create policy "crm_rules_read" on public.crm_rules
  for select to authenticated
  using (public.can_access_crm_scope(organization_id, workspace_id));

-- Rules act for everybody in the workspace, so the owner and admins make them.
drop policy if exists "crm_rules_write" on public.crm_rules;
create policy "crm_rules_write" on public.crm_rules
  for all to authenticated
  using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

-- Runs the rules of one event for one lead or deal.
create or replace function public.crm_run_rules(
  p_event text,
  p_org uuid,
  p_workspace uuid,
  p_contact uuid,
  p_deal uuid,
  p_name text,
  p_owner uuid,
  p_stage uuid,
  p_source text
)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  r public.crm_rules%rowtype;
  v_text text;
  v_person uuid;
  v_link text;
begin
  if p_workspace is null then
    return;
  end if;
  v_link := case when p_deal is not null then '/crm/deals/' || p_deal::text else '/crm/contacts/' || p_contact::text end;

  for r in
    select * from public.crm_rules x
     where x.workspace_id = p_workspace
       and x.enabled
       and x.event = p_event
       and (x.event <> 'deal_stage' or x.stage_id = p_stage)
       and (x.event <> 'lead_created' or btrim(x.source_contains) = '' or position(lower(btrim(x.source_contains)) in lower(coalesce(p_source, ''))) > 0)
     order by x.created_at
  loop
    -- Each rule on its own: one that fails does not stop the next.
    begin
      v_text := replace(r.body, '{name}', coalesce(nullif(btrim(p_name), ''), 'this record'));
      v_person := coalesce(r.person_id, p_owner);

      if r.action = 'assign' then
        if p_deal is not null then
          update public.crm_deals set owner_id = r.person_id where id = p_deal and owner_id is distinct from r.person_id;
        else
          update public.crm_contacts set owner_id = r.person_id where id = p_contact and owner_id is distinct from r.person_id;
        end if;
        -- Later rules for the same event see the new owner.
        p_owner := r.person_id;

      elsif r.action = 'follow_up' then
        insert into public.crm_tasks (organization_id, workspace_id, owner_id, assigned_to, contact_id, deal_id, title, due_date, priority, status)
        values (p_org, p_workspace, v_person, v_person, p_contact, p_deal, left(v_text, 300), now() + make_interval(days => r.due_days), 'medium', 'pending');

      elsif r.action = 'notify' then
        -- With nobody to tell (no owner, no person chosen), the organisation's owner is told.
        if v_person is null then
          select o.owner_id into v_person from public.organizations o where o.organization_id = p_org;
        end if;
        if v_person is not null then
          insert into public.notifications (user_id, type, title, message, read, link)
          values (v_person, 'crm_rule', 'CRM rule', left(v_text, 300), false, v_link);
        end if;
      end if;
    exception when others then
      null;
    end;
  end loop;
end;
$$;

revoke all on function public.crm_run_rules(text, uuid, uuid, uuid, uuid, text, uuid, uuid, text) from public, anon, authenticated;

create or replace function public.crm_rules_on_contact()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  begin
    perform public.crm_run_rules(
      'lead_created', new.organization_id, new.workspace_id, new.id, null,
      btrim(coalesce(new.first_name, '') || ' ' || coalesce(new.last_name, '')), new.owner_id, null, new.source);
  exception when others then
    -- A rule must never be the reason a lead is not added.
    null;
  end;
  return new;
end;
$$;

create or replace function public.crm_rules_on_deal()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  begin
    if tg_op = 'INSERT' then
      perform public.crm_run_rules('deal_created', new.organization_id, new.workspace_id, new.contact_id, new.id, new.name, new.owner_id, new.stage_id, new.source);
      perform public.crm_run_rules('deal_stage', new.organization_id, new.workspace_id, new.contact_id, new.id, new.name, new.owner_id, new.stage_id, new.source);
    else
      if new.stage_id is distinct from old.stage_id then
        perform public.crm_run_rules('deal_stage', new.organization_id, new.workspace_id, new.contact_id, new.id, new.name, new.owner_id, new.stage_id, new.source);
      end if;
      if new.status is distinct from old.status and new.status::text = 'won' then
        perform public.crm_run_rules('deal_won', new.organization_id, new.workspace_id, new.contact_id, new.id, new.name, new.owner_id, new.stage_id, new.source);
      elsif new.status is distinct from old.status and new.status::text = 'lost' then
        perform public.crm_run_rules('deal_lost', new.organization_id, new.workspace_id, new.contact_id, new.id, new.name, new.owner_id, new.stage_id, new.source);
      end if;
    end if;
  exception when others then
    -- A rule must never be the reason a deal is not saved.
    null;
  end;
  return new;
end;
$$;

revoke all on function public.crm_rules_on_contact() from public, anon, authenticated;
revoke all on function public.crm_rules_on_deal() from public, anon, authenticated;

drop trigger if exists trg_crm_contacts_rules on public.crm_contacts;
create trigger trg_crm_contacts_rules
  after insert on public.crm_contacts
  for each row execute function public.crm_rules_on_contact();

drop trigger if exists trg_crm_deals_rules on public.crm_deals;
create trigger trg_crm_deals_rules
  after insert or update on public.crm_deals
  for each row execute function public.crm_rules_on_deal();

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 201_crm_rules.sql ▲▲▲

-- ▼▼▼ 202_crm_shared_views.sql ▼▼▼

-- Leads: saved views the whole team can use.
--
-- A saved view (a name for a search, filters and sorting) was kept in one
-- person's browser. A view can now be shared: it is kept here, and everybody
-- who can open the workspace's CRM finds it in their list.
--
-- One table is added. Views kept in a browser stay where they are.
--
-- Who can do what: everybody in the workspace's CRM reads the shared views;
-- everybody but viewers can add one; the person who made a view, or the owner
-- or an admin, can remove it.
--
-- Safe to run more than once.

create table if not exists public.crm_saved_views (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces (workspace_id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object'),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

-- One shared view of a name per workspace, whatever the capitals.
create unique index if not exists crm_saved_views_name on public.crm_saved_views (workspace_id, lower(btrim(name)));

alter table public.crm_saved_views enable row level security;
revoke all on public.crm_saved_views from anon, authenticated;
grant select, insert, delete on public.crm_saved_views to authenticated;
grant all on public.crm_saved_views to service_role;

drop policy if exists "crm_saved_views_read" on public.crm_saved_views;
create policy "crm_saved_views_read" on public.crm_saved_views
  for select to authenticated
  using (public.can_access_crm_scope(organization_id, workspace_id));

drop policy if exists "crm_saved_views_add" on public.crm_saved_views;
create policy "crm_saved_views_add" on public.crm_saved_views
  for insert to authenticated
  with check (public.can_access_crm_scope(organization_id, workspace_id) and not public.is_org_viewer(organization_id));

drop policy if exists "crm_saved_views_remove" on public.crm_saved_views;
create policy "crm_saved_views_remove" on public.crm_saved_views
  for delete to authenticated
  using (
    public.can_access_crm_scope(organization_id, workspace_id)
    and (created_by = auth.uid() or public.is_org_admin_or_owner(organization_id))
  );

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 202_crm_shared_views.sql ▲▲▲

-- ▼▼▼ 203_social_composer.sql ▼▼▼

-- Post to every platform from one place.
--
-- One press in the composer makes one row in social_content for each account
-- the post goes to. This file adds what those rows need:
--   post_group_id  the rows of one press belong together
--   options        what that platform needs (a YouTube title, who can see a TikTok, ...)
--   media          the picture or video of the post, uploaded once
-- and a public place to keep the uploaded file, because Instagram, Facebook
-- and the other platforms fetch it by its address.
--
-- Safe to run more than once. It changes nothing when the social tables
-- (167_workspace_social_marketing.sql) have not been made yet.

set search_path = public;

do $$
begin
  if to_regclass('public.social_content') is null then
    raise notice 'social_content is not there yet: run 167_workspace_social_marketing.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.social_content add column if not exists post_group_id uuid';
  execute $col$alter table public.social_content add column if not exists options jsonb not null default '{}'::jsonb$col$;
  execute $col$alter table public.social_content add column if not exists media jsonb not null default '[]'::jsonb$col$;

  execute 'create index if not exists social_content_group_idx on public.social_content(post_group_id) where post_group_id is not null';

  -- Claim the posts that are due. A post that has said "publishing" for twenty
  -- minutes was cut off half-way (the server stopped): it is marked as failed
  -- with a sentence the person can act on, instead of staying stuck for ever.
  execute $fn$
    create or replace function public.claim_social_posts(p_limit int default 25)
    returns setof public.social_content
    language plpgsql security definer set search_path = public as $body$
    begin
      update public.social_content
         set status = 'failed', last_error = 'Posting took too long and was stopped. Try again.'
       where status = 'publishing' and updated_at < now() - interval '20 minutes';

      return query
      with due as (
        select id from public.social_content
        where status = 'scheduled' and scheduled_at <= now()
        order by scheduled_at for update skip locked limit greatest(1, least(p_limit, 100))
      ), claimed as (
        update public.social_content c set status = 'publishing', updated_at = now()
        from due where c.id = due.id returning c.*
      ) select * from claimed;
    end $body$
  $fn$;
  execute 'revoke execute on function public.claim_social_posts(int) from public, anon, authenticated';
  execute 'grant execute on function public.claim_social_posts(int) to service_role';
end $$;

-- ---------------------------------------------------------------------------
-- social-media Storage bucket. Public on purpose: a platform fetches the file
-- by its address when the post is made, and what is in here is meant to be
-- published. A file's address holds a random part, so it cannot be guessed.
-- Path: <workspace_id>/<random>-<file name>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
  values ('social-media', 'social-media', true, 1073741824)   -- 1 GB per file
  on conflict (id) do update set public = true;

drop policy if exists "social_media_read"   on storage.objects;
drop policy if exists "social_media_write"  on storage.objects;
drop policy if exists "social_media_delete" on storage.objects;

-- The first part of the path is the workspace. A path that does not start with
-- a workspace id simply matches nobody.
create policy "social_media_read"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'social-media'
    and (string_to_array(name, '/'))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.can_access_workspace(((string_to_array(name, '/'))[1])::uuid)
  );

create policy "social_media_write"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'social-media'
    and (string_to_array(name, '/'))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.can_access_workspace(((string_to_array(name, '/'))[1])::uuid)
  );

create policy "social_media_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'social-media'
    and (string_to_array(name, '/'))[1] ~ '^[0-9a-fA-F-]{36}$'
    and public.can_access_workspace(((string_to_array(name, '/'))[1])::uuid)
  );

notify pgrst, 'reload schema';

-- ▲▲▲ 203_social_composer.sql ▲▲▲

-- ▼▼▼ 204_merge_workspace.sql ▼▼▼

-- Put one workspace into another, then remove it.
--
-- For an organisation that still has the old "General" workspace next to the
-- workspace it really uses: everything in the first is moved into the second
-- (projects, leads, companies, deals, follow-ups, emails, people, ...), and the
-- first is then removed.
--
-- It is all or nothing. The whole merge runs as one step: when any part of it
-- cannot be done, an error says why and NOTHING is changed. Nothing is ever
-- deleted to make room, with these exceptions, which hold no records of work:
--   * a tag or a deal stage with the same name in both workspaces becomes one
--     (the leads and deals that used the first now use the second);
--   * settings that exist once for each workspace keep the target's own.
-- Agreements and invoices are legal records with their own numbering. A
-- workspace that holds any is not merged: the function refuses.
--
-- Only the organisation's owner and admins may run it.
-- Safe to run more than once.

set search_path = public;

create or replace function public.merge_workspace(p_from uuid, p_into uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_org_into uuid;
  v_from_name text;
  v_from_default boolean;
  v_suffix text;
  v_table text;
  v_tables text[];
  v_pending text[];
  v_next text[];
  v_progress boolean;
  v_last_error text;
  v_count bigint;
  v_moved bigint := 0;
  v_only_key boolean;
  v_what text;
  v_came_stages uuid[] := '{}';
  v_renamed_tags uuid[] := '{}';
  r record;
  v_target uuid;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  if p_from is null or p_into is null or p_from = p_into then
    raise exception 'Choose two different workspaces.' using errcode = 'P0001';
  end if;

  -- Both rows are held until the merge is over, so nothing else changes them half-way.
  select organization_id, name, coalesce(is_default, false)
    into v_org, v_from_name, v_from_default
    from public.workspaces where workspace_id = p_from for update;
  if not found then
    raise exception 'That workspace no longer exists.' using errcode = 'P0002';
  end if;
  select organization_id into v_org_into
    from public.workspaces where workspace_id = p_into for update;
  if not found then
    raise exception 'The workspace to move into no longer exists.' using errcode = 'P0002';
  end if;
  if v_org is distinct from v_org_into then
    raise exception 'Both workspaces must belong to the same organisation.' using errcode = 'P0001';
  end if;
  if not public.is_org_admin_or_owner(v_org) then
    raise exception 'Only the owner and admins can merge workspaces.' using errcode = '42501';
  end if;

  v_suffix := ' (' || coalesce(nullif(btrim(v_from_name), ''), 'merged') || ')';

  -- ── Agreements and invoices stay where they are ───────────────────────────
  -- The documents area keeps its records by workspace in tables of its own.
  -- They are not moved, so a workspace that holds any is not merged.
  foreach v_table in array array['sr_invoices', 'sr_agreements', 'sr_projects', 'sr_agreement_templates'] loop
    if to_regclass(format('public.%I', v_table)) is not null then
      execute format('select count(*) from public.%I where workspace_id = $1', v_table) into v_count using p_from;
      if v_count > 0 then
        raise exception 'This workspace has agreements, invoices or billing plans. They are legal records and keep their own numbers, so the workspace cannot be put into another one.'
          using errcode = 'P0001';
      end if;
    end if;
  end loop;

  -- ── The tables to move: every table that says which workspace a row is in ─
  select coalesce(array_agg(c.table_name::text order by c.table_name::text), '{}')
    into v_tables
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
   where c.table_schema = 'public' and c.column_name = 'workspace_id' and c.udt_name = 'uuid'
     and t.table_type = 'BASE TABLE'
     and c.table_name <> 'workspaces'
     and c.table_name not like 'sr\_%' escape '\';

  -- ── Names that must be different within one workspace ─────────────────────
  -- A row of the first workspace whose name the second already uses gets the
  -- first workspace's name in brackets, so both can live side by side. Tags
  -- are made one again further down; the others keep the brackets, so nothing
  -- is lost and a person can tidy them later.
  if to_regclass('public.crm_tags') is not null then
    with clash as (
      update public.crm_tags a set name = a.name || v_suffix
       where a.workspace_id = p_from
         and exists (select 1 from public.crm_tags b where b.workspace_id = p_into and lower(b.name) = lower(a.name))
      returning a.id
    ) select coalesce(array_agg(id), '{}') into v_renamed_tags from clash;
  end if;
  if to_regclass('public.client_categories') is not null then
    update public.client_categories a set name = a.name || v_suffix
     where a.workspace_id = p_from
       and exists (select 1 from public.client_categories b where b.workspace_id = p_into and lower(b.name) = lower(a.name));
  end if;
  if to_regclass('public.crm_field_defs') is not null then
    update public.crm_field_defs a set name = a.name || v_suffix
     where a.workspace_id = p_from
       and exists (select 1 from public.crm_field_defs b where b.workspace_id = p_into and lower(btrim(b.name)) = lower(btrim(a.name)));
  end if;
  if to_regclass('public.crm_saved_views') is not null then
    update public.crm_saved_views a set name = a.name || v_suffix
     where a.workspace_id = p_from
       and exists (select 1 from public.crm_saved_views b where b.workspace_id = p_into and lower(btrim(b.name)) = lower(btrim(a.name)));
  end if;
  if to_regclass('public.auto_automations') is not null then
    update public.auto_automations a set name = a.name || v_suffix
     where a.workspace_id = p_from
       and exists (select 1 from public.auto_automations b where b.workspace_id = p_into and lower(b.name) = lower(a.name));
  end if;
  -- A workspace has one agent of each ready-made kind. One that comes over
  -- while the target has its own of that kind is kept as an agent of its own.
  if to_regclass('public.auto_agents') is not null then
    update public.auto_agents a set kind = 'custom'
     where a.workspace_id = p_from and a.kind <> 'custom'
       and exists (select 1 from public.auto_agents b where b.workspace_id = p_into and b.kind = a.kind);
  end if;

  -- The deal stages that come over, to make same-named ones one again afterwards.
  if to_regclass('public.crm_deal_stages') is not null then
    select coalesce(array_agg(id), '{}') into v_came_stages from public.crm_deal_stages where workspace_id = p_from;
    -- They go after the target's own stages, in the order they had.
    update public.crm_deal_stages s
       set sort_order = s.sort_order + 1 + coalesce((select max(sort_order) from public.crm_deal_stages where workspace_id = p_into), 0)
     where s.workspace_id = p_from;
  end if;

  -- ── Move ──────────────────────────────────────────────────────────────────
  -- Some tables check that a row and what it belongs to are in the same
  -- workspace (a deal and its company, a follow-up and its lead). Such a table
  -- can only move after the other one has. So: try every table; the ones that
  -- are refused are tried again in the next round, until all have moved or a
  -- round moves none.
  v_pending := v_tables;
  loop
    exit when coalesce(array_length(v_pending, 1), 0) = 0;
    v_next := '{}';
    v_progress := false;
    foreach v_table in array v_pending loop
      begin
        -- A table with one row for each workspace holds that workspace's settings: the target keeps its own.
        select count(*) = 1 and bool_and(a.attname = 'workspace_id') into v_only_key
          from pg_index i
          join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
         where i.indrelid = format('public.%I', v_table)::regclass and i.indisprimary;
        if coalesce(v_only_key, false) then
          execute format('select count(*) from public.%I where workspace_id = $1', v_table) into v_count using p_into;
          if v_count > 0 then
            execute format('delete from public.%I where workspace_id = $1', v_table) using p_from;
          else
            execute format('update public.%I set workspace_id = $1 where workspace_id = $2', v_table) using p_into, p_from;
          end if;
        else
          execute format('update public.%I set workspace_id = $1 where workspace_id = $2', v_table) using p_into, p_from;
          get diagnostics v_count = row_count;
          v_moved := v_moved + v_count;
        end if;
        v_progress := true;
      exception
        when unique_violation then
          -- The same thing exists in both workspaces. Nothing is thrown away to make room: stop, and say what.
          v_what := case v_table
            when 'social_accounts' then 'social account'
            when 'crm_tags' then 'tag'
            when 'crm_field_defs' then 'custom field'
            when 'crm_saved_views' then 'saved view'
            when 'client_categories' then 'category'
            when 'auto_automations' then 'automation'
            when 'auto_agents' then 'agent'
            else 'record' end;
          raise exception 'Both workspaces have the same % (in %). Remove or rename it in one of them, then merge again. Nothing was changed.', v_what, replace(v_table, '_', ' ')
            using errcode = 'P0001';
        when others then
          v_next := v_next || v_table;
          v_last_error := v_table || ': ' || sqlerrm;
      end;
    end loop;
    if coalesce(array_length(v_next, 1), 0) > 0 and not v_progress then
      raise exception 'This workspace could not be merged. Nothing was changed.'
        using errcode = 'P0001', detail = coalesce(v_last_error, '');
    end if;
    v_pending := v_next;
  end loop;

  -- ── Same-named tags and deal stages become one ────────────────────────────
  -- Everything is in the target workspace now, so a lead or a deal can be
  -- pointed at the target's own tag or stage.
  if to_regclass('public.crm_tags') is not null and to_regclass('public.crm_contact_tags') is not null then
    for r in select id, name from public.crm_tags where id = any (v_renamed_tags) loop
      select t.id into v_target from public.crm_tags t
       where t.workspace_id = p_into and t.id <> r.id
         and lower(t.name) = lower(left(r.name, length(r.name) - length(v_suffix)))
       limit 1;
      if v_target is not null then
        insert into public.crm_contact_tags (contact_id, tag_id)
          select contact_id, v_target from public.crm_contact_tags where tag_id = r.id
          on conflict do nothing;
        delete from public.crm_tags where id = r.id;
      end if;
    end loop;
  end if;

  if to_regclass('public.crm_deal_stages') is not null and coalesce(array_length(v_came_stages, 1), 0) > 0 then
    -- A deal goes to the stage of the same name. That is not a move through
    -- the pipeline, so the rules that run "when a deal reaches a stage" and the
    -- change log are switched off for these few statements, and on again after.
    -- (If anything fails, the whole merge is undone, this included.)
    execute 'alter table public.crm_deals disable trigger user';
    for r in select id, name, status from public.crm_deal_stages where id = any (v_came_stages) loop
      select s.id into v_target from public.crm_deal_stages s
       where s.workspace_id = p_into and not (s.id = any (v_came_stages))
         and lower(btrim(s.name)) = lower(btrim(r.name)) and s.status = r.status
       order by s.sort_order limit 1;
      if v_target is not null then
        update public.crm_deals set stage_id = v_target where stage_id = r.id;
        if to_regclass('public.crm_rules') is not null then
          update public.crm_rules set stage_id = v_target where stage_id = r.id;
        end if;
        delete from public.crm_deal_stages where id = r.id;
      end if;
    end loop;
    execute 'alter table public.crm_deals enable trigger user';
  end if;

  -- ── Nothing may be left behind ────────────────────────────────────────────
  -- Removing the workspace removes whatever still points at it. So it is only
  -- removed when nothing does.
  foreach v_table in array v_tables loop
    execute format('select count(*) from public.%I where workspace_id = $1', v_table) into v_count using p_from;
    if v_count > 0 then
      raise exception 'This workspace could not be merged. Nothing was changed.'
        using errcode = 'P0001', detail = v_table || ' still has rows';
    end if;
  end loop;

  -- The organisation's main workspace is the one every plan includes: the target takes that over.
  if v_from_default then
    update public.workspaces set is_default = false where workspace_id = p_from;
    update public.workspaces set is_default = true, updated_at = now() where workspace_id = p_into;
  end if;
  delete from public.workspaces where workspace_id = p_from;

  return jsonb_build_object('moved', v_moved, 'from', v_from_name);
end;
$$;

revoke all on function public.merge_workspace(uuid, uuid) from public;
grant execute on function public.merge_workspace(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';

-- ▲▲▲ 204_merge_workspace.sql ▲▲▲

-- ▼▼▼ 205_delete_workspace_with_data.sql ▼▼▼

-- Delete a workspace together with everything in it.
--
-- For an organisation that wants an old workspace (the ready-made "General")
-- gone, with what is inside it: its projects and their tasks, leads, companies,
-- deals, follow-ups, emails, social posts and everything else that belongs to
-- that workspace. To KEEP the data and only lose the workspace, use
-- merge_workspace (204) instead.
--
-- Two steps, so nobody deletes by accident:
--   delete_workspace_with_data(workspace)                only counts: what would go
--   delete_workspace_with_data(workspace, true)          deletes it
--   delete_workspace_with_data(workspace, true, true)    deletes it, and its legal records too
--
-- Legal records are the documents of the workspace: invoices (with their
-- payments and receipts), agreements, billing plans and agreement templates.
-- The count names them apart ("documents"), and they are only deleted when the
-- third value is true: the owner has seen how many there are and said so. The
-- documents area itself only lets an agreement or a template go together with
-- its workspace, so this is the one way they can be removed.
--
-- It is all or nothing: when any part cannot be deleted, an error says so and
-- NOTHING is changed.
--
-- It refuses when:
--   * it is the organisation's only workspace (there must be one left);
--   * the workspace holds legal records and the third value is not true. The
--     message says how many of each there are;
--   * an agreement is out for signature right now, or is under a legal hold:
--     that is never deleted, whatever is asked;
--   * the workspace has recorded calls: the recordings are kept at the phone
--     provider, where the database cannot reach. Delete those calls on the
--     Calls page first, which removes the recordings too.
--
-- Only the organisation's owner may run it.
-- Safe to run more than once.

set search_path = public;

drop function if exists public.delete_workspace_with_data(uuid, boolean);

create or replace function public.delete_workspace_with_data(p_workspace uuid, p_confirm boolean default false, p_documents boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_name text;
  v_default boolean;
  v_other uuid;
  v_table text;
  v_tables text[];
  v_pending text[];
  v_next text[];
  v_progress boolean;
  v_last_error text;
  v_count bigint;
  v_counts jsonb := '{}'::jsonb;
  v_has_tasks boolean;
  v_documents text;
  v_docs jsonb := '{}'::jsonb;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  if p_workspace is null then
    raise exception 'Choose a workspace.' using errcode = 'P0001';
  end if;

  -- The row is held until this is over, so nothing else changes it half-way.
  select organization_id, name, coalesce(is_default, false)
    into v_org, v_name, v_default
    from public.workspaces where workspace_id = p_workspace for update;
  if not found then
    raise exception 'That workspace no longer exists.' using errcode = 'P0002';
  end if;

  if not exists (select 1 from public.organizations o where o.organization_id = v_org and o.owner_id = v_uid) then
    raise exception 'Only the owner can delete a workspace with everything in it.' using errcode = '42501';
  end if;

  -- One workspace must be left. When the main one goes, the oldest other becomes the main one.
  select w.workspace_id into v_other
    from public.workspaces w
   where w.organization_id = v_org and w.workspace_id <> p_workspace
   order by w.created_at, w.workspace_id
   limit 1;
  if v_other is null then
    raise exception 'This is your only workspace. Make another one first, then delete this one.' using errcode = 'P0001';
  end if;

  -- ── Legal records ─────────────────────────────────────────────────────────
  -- Counted apart from everything else, and named in plain words.
  v_documents := '';
  foreach v_table in array array['sr_invoices', 'sr_agreements', 'sr_projects', 'sr_agreement_templates'] loop
    if to_regclass(format('public.%I', v_table)) is not null then
      execute format('select count(*) from public.%I where workspace_id = $1', v_table) into v_count using p_workspace;
      if v_count > 0 then
        v_docs := v_docs || jsonb_build_object(
          case v_table when 'sr_invoices' then 'invoices' when 'sr_agreements' then 'agreements' when 'sr_projects' then 'billing_plans' else 'agreement_templates' end,
          v_count);
        v_documents := v_documents || case when v_documents = '' then '' else ', ' end || v_count::text || ' ' || case v_table
          when 'sr_invoices' then case when v_count = 1 then 'invoice' else 'invoices' end
          when 'sr_agreements' then case when v_count = 1 then 'agreement' else 'agreements' end
          when 'sr_projects' then case when v_count = 1 then 'billing plan' else 'billing plans' end
          else case when v_count = 1 then 'agreement template' else 'agreement templates' end end;
      end if;
    end if;
  end loop;

  -- Never deleted, whatever is asked: an agreement people are signing right now, and one under a legal hold.
  if to_regclass('public.sr_agreements') is not null then
    select count(*) into v_count from public.sr_agreements where workspace_id = p_workspace and status in ('Awaiting signatures', 'Finalising');
    if v_count > 0 then
      raise exception 'An agreement of this workspace is out for signature right now. Cancel it or let it finish first, then delete the workspace.'
        using errcode = 'P0001';
    end if;
    select count(*) into v_count from public.sr_agreements where workspace_id = p_workspace and legal_hold;
    if v_count > 0 then
      raise exception 'An agreement of this workspace is under a legal hold. Release the hold first, then delete the workspace.'
        using errcode = 'P0001';
    end if;
  end if;

  if to_regclass('public.crm_calls') is not null then
    select count(*) into v_count from public.crm_calls where workspace_id = p_workspace and recording_sid is not null;
    if v_count > 0 then
      raise exception 'This workspace has recorded calls. Delete those calls on the Calls page first (that removes the recordings too), then delete the workspace.'
        using errcode = 'P0001';
    end if;
  end if;

  -- ── Every table that says which workspace a row is in ─────────────────────
  select coalesce(array_agg(c.table_name::text order by c.table_name::text), '{}')
    into v_tables
    from information_schema.columns c
    join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
   where c.table_schema = 'public' and c.column_name = 'workspace_id' and c.udt_name = 'uuid'
     and t.table_type = 'BASE TABLE'
     and c.table_name <> 'workspaces'
     and c.table_name not like 'sr\_%' escape '\';

  -- ── Count ─────────────────────────────────────────────────────────────────
  foreach v_table in array v_tables loop
    execute format('select count(*) from public.%I where workspace_id = $1', v_table) into v_count using p_workspace;
    if v_count > 0 then
      v_counts := v_counts || jsonb_build_object(v_table, v_count);
    end if;
  end loop;

  -- Tasks belong to a project, not to a workspace: they go with their project.
  v_has_tasks := to_regclass('public.tasks') is not null and to_regclass('public.projects') is not null
    and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'tasks' and column_name = 'project_id');
  if v_has_tasks then
    execute 'select count(*) from public.tasks t where t.project_id::text in (select p.project_id::text from public.projects p where p.workspace_id = $1)'
      into v_count using p_workspace;
    if v_count > 0 then
      v_counts := v_counts || jsonb_build_object('tasks', v_count);
    end if;
  end if;

  if not coalesce(p_confirm, false) then
    return jsonb_build_object('deleted', false, 'name', v_name, 'counts', v_counts, 'documents', v_docs);
  end if;

  if v_documents <> '' and not coalesce(p_documents, false) then
    raise exception 'This workspace has legal records: %. They are only deleted when you say so: tick the box for them and try again.', v_documents
      using errcode = 'P0001';
  end if;

  -- ── Delete ────────────────────────────────────────────────────────────────
  -- Nothing of this workspace goes to the CRM's recycle bin (197): deleted here means no copy is kept.
  perform set_config('crm.skip_trash', 'on', true);

  -- The legal records, when the owner said so. The documents area lets an
  -- agreement or a template go only together with its workspace, so its own
  -- row for this workspace (same id) is removed: everything of it goes with
  -- that, and nothing of any other workspace.
  if v_documents <> '' and to_regclass('public.sr_workspaces') is not null then
    delete from public.sr_workspaces where id = p_workspace;
    foreach v_table in array array['sr_invoices', 'sr_agreements', 'sr_projects', 'sr_agreement_templates'] loop
      if to_regclass(format('public.%I', v_table)) is not null then
        execute format('select count(*) from public.%I where workspace_id = $1', v_table) into v_count using p_workspace;
        if v_count > 0 then
          raise exception 'This workspace could not be deleted. Nothing was changed.'
            using errcode = 'P0001', detail = v_table || ' still has rows';
        end if;
      end if;
    end loop;
  end if;

  -- The tasks of the workspace's projects, and what hangs on those tasks, the way the app removes a project.
  if v_has_tasks then
    if to_regclass('public.comments') is not null
       and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'comments' and column_name = 'task_id') then
      execute 'delete from public.comments c where c.task_id::text in (select t.task_id::text from public.tasks t where t.project_id::text in (select p.project_id::text from public.projects p where p.workspace_id = $1))'
        using p_workspace;
    end if;
    if to_regclass('public.global_comments') is not null then
      if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'global_comments' and column_name = 'task_id') then
        execute 'delete from public.global_comments c where c.task_id::text in (select t.task_id::text from public.tasks t where t.project_id::text in (select p.project_id::text from public.projects p where p.workspace_id = $1))'
          using p_workspace;
      end if;
      if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'global_comments' and column_name = 'project_id') then
        execute 'delete from public.global_comments c where c.project_id::text in (select p.project_id::text from public.projects p where p.workspace_id = $1)'
          using p_workspace;
      end if;
    end if;
    execute 'delete from public.tasks t where t.project_id::text in (select p.project_id::text from public.projects p where p.workspace_id = $1)'
      using p_workspace;
  end if;

  -- Some rows can only go after the rows that point at them (a company after
  -- its leads). So: try every table; the ones that are refused are tried again
  -- in the next round, until all are empty or a round empties none.
  v_pending := v_tables;
  loop
    exit when coalesce(array_length(v_pending, 1), 0) = 0;
    v_next := '{}';
    v_progress := false;
    foreach v_table in array v_pending loop
      begin
        execute format('delete from public.%I where workspace_id = $1', v_table) using p_workspace;
        v_progress := true;
      exception when others then
        v_next := v_next || v_table;
        v_last_error := v_table || ': ' || sqlerrm;
      end;
    end loop;
    if coalesce(array_length(v_next, 1), 0) > 0 and not v_progress then
      raise exception 'This workspace could not be deleted. Nothing was changed.'
        using errcode = 'P0001', detail = coalesce(v_last_error, '');
    end if;
    v_pending := v_next;
  end loop;

  -- Deleting one thing can write another (a deleted deal leaves a line on a
  -- timeline). So sweep once more, then make sure nothing of it is left.
  foreach v_table in array v_tables loop
    execute format('delete from public.%I where workspace_id = $1', v_table) using p_workspace;
  end loop;
  foreach v_table in array v_tables loop
    execute format('select count(*) from public.%I where workspace_id = $1', v_table) into v_count using p_workspace;
    if v_count > 0 then
      raise exception 'This workspace could not be deleted. Nothing was changed.'
        using errcode = 'P0001', detail = v_table || ' still has rows';
    end if;
  end loop;

  -- The organisation's main workspace is the one every plan includes: another one takes that over.
  if v_default then
    update public.workspaces set is_default = false where workspace_id = p_workspace;
    update public.workspaces set is_default = true, updated_at = now() where workspace_id = v_other;
  end if;
  delete from public.workspaces where workspace_id = p_workspace;

  -- The documents area keeps a row of its own for each workspace (same id), with
  -- the customers and settings of that workspace. No invoice or agreement is
  -- left in it (see above), so it goes too. Never the reason the delete fails.
  if to_regclass('public.sr_workspaces') is not null then
    begin
      delete from public.sr_workspaces where id = p_workspace;
    exception when others then
      null;
    end;
  end if;

  return jsonb_build_object('deleted', true, 'name', v_name, 'counts', v_counts, 'documents', v_docs);
end;
$$;

revoke all on function public.delete_workspace_with_data(uuid, boolean, boolean) from public;
grant execute on function public.delete_workspace_with_data(uuid, boolean, boolean) to authenticated;

notify pgrst, 'reload schema';

-- ▲▲▲ 205_delete_workspace_with_data.sql ▲▲▲

-- ▼▼▼ 206_social_campaign_can_be_made.sql ▼▼▼

-- A social media campaign can be made again.
--
-- What was wrong: one check guards both a campaign and a post (it makes sure
-- that the workspace, the project, the lead and so on belong together). For a
-- post it also looks at the post's campaign and account. A campaign has no
-- such fields, and the database stopped with
--   record "new" has no field "campaign_id"
-- on every new campaign, so none could ever be saved.
--
-- The fix: the check reads those two fields only when the row has them. All
-- the rules stay as they were.
--
-- Safe to run more than once.

create or replace function public.social_validate_scope()
returns trigger language plpgsql set search_path = public as $$
declare
  -- The row as a list of named values: a field that this table does not have is simply not in it.
  r jsonb := to_jsonb(new);
  v_campaign uuid := nullif(r ->> 'campaign_id', '')::uuid;
  v_account uuid := nullif(r ->> 'account_id', '')::uuid;
begin
  if not exists (select 1 from public.workspaces w where w.workspace_id = new.workspace_id and w.organization_id = new.organization_id) then
    raise exception 'Workspace does not belong to organization' using errcode = '23514';
  end if;
  if new.project_id is not null and not exists (
    select 1 from public.projects p where p.project_id = new.project_id
      and p.workspace_id = new.workspace_id and p.organization_id = new.organization_id
  ) then raise exception 'Project must belong to the same workspace' using errcode = '23514'; end if;
  if new.task_id is not null and not exists (
    select 1 from public.tasks t join public.projects p on p.project_id = t.project_id
    where t.task_id = new.task_id and p.workspace_id = new.workspace_id
  ) then raise exception 'Task must belong to the same workspace' using errcode = '23514'; end if;
  if new.crm_contact_id is not null and not exists (
    select 1 from public.crm_contacts c where c.id = new.crm_contact_id and c.workspace_id = new.workspace_id
  ) then raise exception 'CRM contact must belong to the same workspace' using errcode = '23514'; end if;
  if new.crm_company_id is not null and not exists (
    select 1 from public.crm_companies c where c.id = new.crm_company_id and c.workspace_id = new.workspace_id
  ) then raise exception 'CRM company must belong to the same workspace' using errcode = '23514'; end if;
  if v_campaign is not null and not exists (
    select 1 from public.social_campaigns c where c.id = v_campaign and c.workspace_id = new.workspace_id
  ) then raise exception 'Campaign must belong to the same workspace' using errcode = '23514'; end if;
  if v_account is not null and not exists (
    select 1 from public.social_accounts a where a.id = v_account and a.workspace_id = new.workspace_id
  ) then raise exception 'Social account must belong to the same workspace' using errcode = '23514'; end if;
  return new;
end $$;

-- ▲▲▲ 206_social_campaign_can_be_made.sql ▲▲▲

-- ▼▼▼ 207_social_autopilot.sql ▼▼▼

-- Social media autopilot.
--
-- A workspace can let the autopilot run its social media. It works in a loop:
--   1. it reads the workspace's own pages (every post, also the ones not made
--      here) with their numbers, and keeps a record of them day by day;
--   2. it studies those records: what works, what does not, and why;
--   3. it looks up what is going well on the platforms right now;
--   4. it plans the next week: a campaign and its posts, each with a text,
--      tags, a picture or a video (with or without a voice) and a time;
--   5. it makes the pictures and videos, and posts (or asks first);
--   6. it watches how each post does, and the next study learns from it.
--
-- What this file adds:
--   social_autopilot         one row for each workspace: the switch and the brief
--   social_feed_posts        every post on the workspace's pages, with its latest numbers
--   social_feed_snapshots    the numbers of a post, one row for each day (the record)
--   social_autopilot_notes   what the autopilot found and did: studies, trends, plans, problems
--   social_media_jobs        a picture or video being made
--   social_content.origin    who made a post: a person or the autopilot
--   social_content.idea      why the autopilot made it, and what it tries out
--   social_campaigns.origin  who made a campaign
--
-- People of the workspace can read all of it. Only the owner and admins can
-- change the switch and the brief. Everything else is written by the server.
--
-- Safe to run more than once. It changes nothing when the social tables
-- (167_workspace_social_marketing.sql) have not been made yet.

set search_path = public;

do $do$
declare
  t text;
begin
  if to_regclass('public.social_content') is null then
    raise notice 'social_content is not there yet: run 167_workspace_social_marketing.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.social_autopilot (
      workspace_id uuid primary key references public.workspaces(workspace_id) on delete cascade,
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      -- off: does nothing.  ask: makes posts and waits for a yes.  auto: makes posts and sends them.
      mode text not null default 'off' check (mode in ('off', 'ask', 'auto')),
      brief text not null default '',
      audience text not null default '',
      tone text not null default '',
      language text not null default 'English',
      posts_per_week integer not null default 4 check (posts_per_week between 1 and 14),
      formats jsonb not null default '["image","video"]'::jsonb,
      voice text not null default 'mixed' check (voice in ('with', 'without', 'mixed')),
      -- The accounts it posts to. Empty: every connected account of the workspace.
      account_ids jsonb not null default '[]'::jsonb,
      -- TikTok asks the poster who may see a video: the owner chooses it once, here.
      tiktok_privacy text not null default '',
      -- The most it may spend in a calendar month on writing, pictures and videos, in US cents.
      budget_cents integer not null default 3000 check (budget_cents between 0 and 100000),
      timezone text not null default 'Europe/London',
      -- What it has learned so far, in its own words. Every plan starts from it.
      playbook text not null default '',
      collected_at timestamptz,
      studied_at timestamptz,
      trends_at timestamptz,
      planned_at timestamptz,
      -- Set while a step runs, so two runs never work on one workspace at once.
      busy_since timestamptz,
      -- When a run last worked on this workspace: the one that waited longest goes first.
      worked_at timestamptz,
      updated_by uuid,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $q$;

  execute $q$
    create table if not exists public.social_feed_posts (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      account_id uuid not null references public.social_accounts(id) on delete cascade,
      platform text not null,
      platform_post_id text not null,
      url text not null default '',
      caption text not null default '',
      -- 'video', 'image' or '' when the platform does not say.
      kind text not null default '',
      posted_at timestamptz,
      -- Our own post, when this one was made here.
      content_id uuid references public.social_content(id) on delete set null,
      views bigint not null default 0,
      likes bigint not null default 0,
      comments bigint not null default 0,
      shares bigint not null default 0,
      saves bigint not null default 0,
      reach bigint not null default 0,
      measured_at timestamptz,
      first_seen_at timestamptz not null default now(),
      unique (account_id, platform_post_id)
    )
  $q$;
  execute 'create index if not exists social_feed_posts_ws_idx on public.social_feed_posts(workspace_id, posted_at desc)';

  execute $q$
    create table if not exists public.social_feed_snapshots (
      feed_post_id uuid not null references public.social_feed_posts(id) on delete cascade,
      taken_on date not null,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      views bigint not null default 0,
      likes bigint not null default 0,
      comments bigint not null default 0,
      shares bigint not null default 0,
      saves bigint not null default 0,
      reach bigint not null default 0,
      primary key (feed_post_id, taken_on)
    )
  $q$;
  execute 'create index if not exists social_feed_snapshots_ws_idx on public.social_feed_snapshots(workspace_id, taken_on)';

  execute $q$
    create table if not exists public.social_autopilot_notes (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      kind text not null check (kind in ('study', 'trends', 'plan', 'problem')),
      title text not null default '',
      body text not null default '',
      data jsonb not null default '{}'::jsonb,
      -- What the writing cost, in millionths of a US dollar.
      cost_micro_usd bigint not null default 0,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists social_autopilot_notes_ws_idx on public.social_autopilot_notes(workspace_id, created_at desc)';

  execute $q$
    create table if not exists public.social_media_jobs (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      -- The posts of one idea (one for each account) share this file.
      post_group_id uuid not null,
      kind text not null check (kind in ('image', 'video')),
      prompt text not null default '',
      with_voice boolean not null default false,
      status text not null default 'waiting' check (status in ('waiting', 'running', 'done', 'failed')),
      task_id text,
      -- What the maker charged: one credit is one US cent.
      credits integer not null default 0,
      url text,
      error text,
      attempts integer not null default 0,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists social_media_jobs_ws_idx on public.social_media_jobs(workspace_id, status)';
  execute 'create index if not exists social_media_jobs_group_idx on public.social_media_jobs(post_group_id)';

  execute $q$alter table public.social_content add column if not exists origin text not null default 'person'$q$;
  execute $q$alter table public.social_content add column if not exists idea jsonb not null default '{}'::jsonb$q$;
  execute $q$alter table public.social_campaigns add column if not exists origin text not null default 'person'$q$;

  -- Reading: the people of the workspace. Writing: the server, except the
  -- switch and the brief, which the owner and admins may change.
  foreach t in array array['social_autopilot', 'social_feed_posts', 'social_feed_snapshots', 'social_autopilot_notes', 'social_media_jobs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.can_access_workspace(workspace_id))', t || '_select', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;

  execute 'grant insert, update on public.social_autopilot to authenticated';
  execute 'drop policy if exists social_autopilot_insert on public.social_autopilot';
  execute $q$
    create policy social_autopilot_insert on public.social_autopilot for insert to authenticated
      with check (public.can_access_workspace(workspace_id) and public.is_org_admin_or_owner(organization_id)
        and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
  $q$;
  execute 'drop policy if exists social_autopilot_update on public.social_autopilot';
  execute $q$
    create policy social_autopilot_update on public.social_autopilot for update to authenticated
      using (public.can_access_workspace(workspace_id) and public.is_org_admin_or_owner(organization_id))
      with check (public.can_access_workspace(workspace_id) and public.is_org_admin_or_owner(organization_id)
        and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
  $q$;
end
$do$;

-- ▲▲▲ 207_social_autopilot.sql ▲▲▲

-- ▼▼▼ 208_social_autopilot_second_try.sql ▼▼▼

-- Social media autopilot: a second try for a post that did weakly.
--
-- A platform does not let a post be changed through the posting service once
-- it is out. So when one of the autopilot's posts does clearly worse than the
-- usual post of the same page, the autopilot makes a better version (another
-- opening, another picture or video) and posts that, once. The owner can
-- switch this off, and can also ask for a second try of any of its posts.
--
--   social_autopilot.retry_weak    the switch for this (on by default)
--   social_autopilot.reviewed_at   when it last looked for a weak post (once a day)
--
-- The same file adds two more things the owner can give the autopilot:
--
--   social_autopilot.website       the business's own website. The autopilot
--                                  reads it (once a month) to learn what the
--                                  business sells, so nobody has to type it.
--   social_autopilot.site_notes    what it learned there
--   social_autopilot.site_at       when it last read the website
--   social_autopilot.post_days     the weekdays it may post on (0 is Sunday).
--                                  Empty: any day.
--   social_autopilot.post_times    the times it may post at ("18:00").
--                                  Empty: it chooses from the numbers.
--
-- Safe to run more than once. It changes nothing when the autopilot's table
-- (207_social_autopilot.sql) has not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.social_autopilot') is null then
    raise notice 'social_autopilot is not there yet: run 207_social_autopilot.sql first, then this file again.';
    return;
  end if;
  execute 'alter table public.social_autopilot add column if not exists retry_weak boolean not null default true';
  execute 'alter table public.social_autopilot add column if not exists reviewed_at timestamptz';
  execute $q$alter table public.social_autopilot add column if not exists website text not null default ''$q$;
  execute $q$alter table public.social_autopilot add column if not exists site_notes text not null default ''$q$;
  execute 'alter table public.social_autopilot add column if not exists site_at timestamptz';
  execute $q$alter table public.social_autopilot add column if not exists post_days jsonb not null default '[]'::jsonb$q$;
  execute $q$alter table public.social_autopilot add column if not exists post_times jsonb not null default '[]'::jsonb$q$;
end
$do$;

-- ▲▲▲ 208_social_autopilot_second_try.sql ▲▲▲

-- ▼▼▼ 209_crm_note_history.sql ▼▼▼

-- CRM notes: the earlier versions of a note are kept.
--
-- A note on a lead, a company or a deal can be changed. Until now the old
-- words were gone the moment it was saved. From now on, each time a note's
-- text changes, the text it had before is kept in public.crm_note_history,
-- with who changed it and when. The note's page shows "History".
--
-- Who can read it: the same people who can read the note (the people of the
-- organisation). Nobody writes to it by hand: the database does, on the
-- change itself. The history goes with its note when the note is deleted.
--
-- Keeping the old words can never be the reason a note is not saved: when
-- that fails, the note is still changed.
--
-- Safe to run more than once.

create table if not exists public.crm_note_history (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references public.crm_notes (id) on delete cascade,
  organization_id uuid not null,
  workspace_id uuid,
  -- The words the note had before the change.
  body text not null,
  -- When those words were written (the note's own time before the change).
  written_at timestamptz,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

create index if not exists idx_crm_note_history_note on public.crm_note_history (note_id, changed_at desc);

alter table public.crm_note_history enable row level security;
revoke all on public.crm_note_history from public, anon, authenticated;
grant select on public.crm_note_history to authenticated;
grant all on public.crm_note_history to service_role;

drop policy if exists "crm_note_history_read" on public.crm_note_history;
create policy "crm_note_history_read" on public.crm_note_history
  for select to authenticated
  using (public.is_org_member(organization_id));

create or replace function public.crm_keep_note_version()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  begin
    if new.body is distinct from old.body then
      insert into public.crm_note_history (note_id, organization_id, workspace_id, body, written_at, changed_by)
      values (old.id, old.organization_id, old.workspace_id, old.body, old.updated_at, auth.uid());
    end if;
  exception when others then
    -- Keeping the old words must never be the reason a note is not saved.
    null;
  end;
  return new;
end;
$$;

revoke all on function public.crm_keep_note_version() from public, anon, authenticated;

drop trigger if exists trg_crm_notes_keep_version on public.crm_notes;
create trigger trg_crm_notes_keep_version
  before update on public.crm_notes
  for each row execute function public.crm_keep_note_version();

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 209_crm_note_history.sql ▲▲▲

-- ▼▼▼ 210_crm_accounts_collections.sql ▼▼▼

-- Client accounts: the pieces a collections sheet needs, and the link to invoices.
--
-- A lead's Accounts tab keeps the services a client pays for (a monthly fee
-- or a one-time fee) and the payments received. This file adds what was
-- still missing to run it like a collections sheet:
--
--   crm_account_payments.billing_month   the month a payment pays for
--                                        ("2026-09"), which is not always the
--                                        month it arrived in. Empty: the month
--                                        of the payment date.
--   crm_account_payments.method          how it was paid (bank transfer, card, ...)
--   crm_account_payments.reference       the receipt or bank reference
--   crm_account_payments.source_payment_id  set when the payment came from an
--                                        invoice, so it is written only once
--   crm_client_accounts.due_day          the day of the month a monthly fee is due
--   crm_client_accounts.due_date         the date a one-time fee is due
--
-- And the link to invoices: an invoice made for one of these services
-- remembers the service and the month it bills (sr_invoices.crm_account_id,
-- sr_invoices.crm_billing_month). When a payment is recorded on that invoice,
-- the same payment is written on the service, so it is typed once and shows
-- in both places. That write can never be the reason a payment is not
-- recorded: when it fails, the invoice's payment still stands.
--
-- Safe to run more than once. Each part does nothing when the table it
-- belongs to has not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_account_payments') is null or to_regclass('public.crm_client_accounts') is null then
    raise notice 'The client accounts tables are not there yet: run 166_workspace_accounts_and_project_access.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.crm_account_payments add column if not exists billing_month text';
  execute 'alter table public.crm_account_payments add column if not exists method text';
  execute 'alter table public.crm_account_payments add column if not exists reference text';
  execute 'alter table public.crm_account_payments add column if not exists source_payment_id uuid';
  execute 'alter table public.crm_client_accounts add column if not exists due_day integer';
  execute 'alter table public.crm_client_accounts add column if not exists due_date date';

  if not exists (select 1 from pg_constraint where conname = 'crm_account_payments_billing_month_check') then
    execute $q$alter table public.crm_account_payments add constraint crm_account_payments_billing_month_check
      check (billing_month is null or billing_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_client_accounts_due_day_check') then
    execute 'alter table public.crm_client_accounts add constraint crm_client_accounts_due_day_check check (due_day is null or due_day between 1 and 31)';
  end if;
  -- One payment of an invoice is written on a service once.
  execute 'create unique index if not exists crm_account_payments_source_idx on public.crm_account_payments(source_payment_id) where source_payment_id is not null';
end
$do$;

-- ── Invoices made for a service ────────────────────────────────────────────

do $do$
begin
  if to_regclass('public.sr_invoices') is null or to_regclass('public.sr_payments') is null or to_regclass('public.crm_client_accounts') is null then
    return;
  end if;
  execute 'alter table public.sr_invoices add column if not exists crm_account_id uuid';
  execute 'alter table public.sr_invoices add column if not exists crm_billing_month text';
  execute 'create index if not exists sr_invoices_crm_account_idx on public.sr_invoices(crm_account_id) where crm_account_id is not null';
end
$do$;

-- A payment recorded on an invoice that was made for a service is written on
-- that service too. Never raises.
create or replace function public.sr_payment_to_client_account()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  j jsonb := to_jsonb(new);
  v_invoice jsonb;
  -- A plain record, not the table's own row type: this file can then be run before that table exists.
  v_account record;
  v_month text;
  v_number text;
begin
  begin
    select to_jsonb(i) into v_invoice from public.sr_invoices i where i.id = (j ->> 'invoice_id')::uuid;
    if v_invoice is null or (v_invoice ->> 'crm_account_id') is null then
      return null;
    end if;
    select a.id, a.organization_id, a.workspace_id into v_account from public.crm_client_accounts a where a.id = (v_invoice ->> 'crm_account_id')::uuid;
    if not found then
      return null;
    end if;
    v_month := v_invoice ->> 'crm_billing_month';
    if v_month is null or v_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
      v_month := null;
    end if;
    v_number := coalesce(nullif(btrim(v_invoice ->> 'number'), ''), 'an invoice');
    insert into public.crm_account_payments
      (account_id, organization_id, workspace_id, paid_on, amount, notes, billing_month, method, reference, source_payment_id)
    values (
      v_account.id, v_account.organization_id, v_account.workspace_id,
      coalesce((j ->> 'paid_on')::date, current_date),
      round(((j ->> 'amount_minor')::numeric) / 100, 2),
      'Paid on invoice ' || v_number,
      v_month,
      nullif(btrim(coalesce(j ->> 'method', '')), ''),
      nullif(btrim(coalesce(j ->> 'receipt_number', j ->> 'reference', '')), ''),
      new.id
    )
    on conflict do nothing;
  exception when others then
    -- Writing it on the service must never be the reason a payment is not recorded.
    null;
  end;
  return null;
end;
$$;

revoke all on function public.sr_payment_to_client_account() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.sr_payments') is not null and to_regclass('public.crm_account_payments') is not null then
    drop trigger if exists trg_sr_payments_client_account on public.sr_payments;
    create trigger trg_sr_payments_client_account
      after insert on public.sr_payments
      for each row execute function public.sr_payment_to_client_account();
  end if;
end
$do$;

-- Tell the API about the new columns straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 210_crm_accounts_collections.sql ▲▲▲

-- ▼▼▼ 211_crm_call_backs.sql ▼▼▼

-- Calls: when a lead calls back.
--
-- Until now the calling numbers only called out. Somebody who rang one of them
-- back reached nothing. An organisation can now say who takes those calls: a
-- short list of people and their phone numbers (anywhere in the world), rung
-- one after the other. When the first does not answer within the ring time
-- (12 seconds unless changed), the next one is rung. A call nobody took is
-- written down as missed.
--
-- What this file adds:
--   crm_call_forwarding    one row for each organisation: whether call-backs
--                          are on, the people to ring in order, how long each
--                          phone rings, and whether a person must press a key
--                          to take the call (so a phone's voicemail cannot)
--   crm_calls.direction    'out' for a call we placed, 'in' for a call back
--   crm_calls.answered_by  the name of the person who took a call back
--
-- Who can read it: nobody from the browser, like crm_calls itself. The table
-- has row level security on and no policy, so only the server (the service
-- role) reads and writes it, for an owner or admin who asks.
--
-- Safe to run more than once. It changes nothing when the calls table
-- (188_crm_calls.sql) has not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_calls') is null then
    raise notice 'crm_calls is not there yet: run 188_crm_calls.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.crm_call_forwarding (
      organization_id uuid primary key references public.organizations(organization_id) on delete cascade,
      enabled boolean not null default false,
      -- [{"name": "Priya", "number": "+919812345678"}, ...] in the order they are rung.
      people jsonb not null default '[]'::jsonb check (jsonb_typeof(people) = 'array'),
      ring_seconds integer not null default 12 check (ring_seconds between 5 and 60),
      screen boolean not null default true,
      updated_by uuid,
      updated_at timestamptz not null default now()
    )
  $q$;
  execute 'alter table public.crm_call_forwarding enable row level security';
  execute 'revoke all on public.crm_call_forwarding from public, anon, authenticated';
  execute 'grant all on public.crm_call_forwarding to service_role';

  execute $q$alter table public.crm_calls add column if not exists direction text not null default 'out'$q$;
  execute 'alter table public.crm_calls add column if not exists answered_by text';
  if not exists (select 1 from pg_constraint where conname = 'crm_calls_direction_check') then
    execute $q$alter table public.crm_calls add constraint crm_calls_direction_check check (direction in ('out', 'in'))$q$;
  end if;
  -- "Whose lead is calling?" is answered from the last call placed to that number.
  execute 'create index if not exists idx_crm_calls_to_number on public.crm_calls(to_number, created_at desc)';
end
$do$;

-- ▲▲▲ 211_crm_call_backs.sql ▲▲▲

-- ▼▼▼ 212_social_autopilot_custom.sql ▼▼▼

-- Social media autopilot: the owner's own wishes for the posts.
--
-- Until now the owner could tell the autopilot what the business is, how
-- often to post and what it may spend. This adds one place for everything
-- else the owner may want to decide: what the posts are for, what to post
-- about and what to leave out, what people should do after a post, a link,
-- how long the captions are, how many emoji, tags for every post, how the
-- pictures and videos should look, how pictures and videos are shared out,
-- how often the latest trends are looked up, and the owner's own rules.
--
--   social_autopilot.custom   all of these in one JSON value. Empty ({}):
--                             the autopilot chooses, as it did before.
--
-- One JSON value on purpose: a new option later needs no new SQL.
--
-- Who can read and change it: the same people as the rest of the row. The
-- table's own rules (207_social_autopilot.sql) already cover every column:
-- the people of the workspace read, the owner and admins change.
--
-- Safe to run more than once. It changes nothing when the autopilot's table
-- (207_social_autopilot.sql) has not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.social_autopilot') is null then
    raise notice 'social_autopilot is not there yet: run 207_social_autopilot.sql first, then this file again.';
    return;
  end if;
  execute $q$alter table public.social_autopilot add column if not exists custom jsonb not null default '{}'::jsonb$q$;
  if not exists (select 1 from pg_constraint where conname = 'social_autopilot_custom_is_object') then
    execute $q$alter table public.social_autopilot add constraint social_autopilot_custom_is_object check (jsonb_typeof(custom) = 'object')$q$;
  end if;
end
$do$;

-- The API keeps a list of every table's columns. Tell it to read the list again, so the new column can be saved at once.
notify pgrst, 'reload schema';

-- ▲▲▲ 212_social_autopilot_custom.sql ▲▲▲

-- ▼▼▼ 213_member_access.sql ▼▼▼

-- Extra access for one person, without making them an admin.
--
-- Until now there were only four kinds of people in an organisation: owner,
-- admin, member and viewer. Social media was for the owner and admins. So a
-- person who looks after the social pages had to be made an admin, and then
-- saw the CRM, the calls, the email and the team as well.
--
-- An owner or admin can now give one person access to one area:
--
--   org_member_access   one row for each person and area
--     area   'social' (the only area so far; more can follow with no new table)
--     level  'use'     the person sees the area and works in it
--            'manage'  the person may also do what was for admins only:
--                      for social media, connect and disconnect accounts and
--                      change and run the autopilot
--
--   has_area_access(organisation, area, level)
--     true for the owner and admins, and for an active member who was given
--     that area at that level or higher.
--
-- Who can read it: a person reads their own rows; the owner and admins read
-- all rows of their organisation. Who can change it: the owner and admins.
--
-- The same file lets a person with social media at 'manage' save the
-- autopilot's settings (207_social_autopilot.sql let only the owner and
-- admins do that). Nothing else changes for anybody.
--
-- Safe to run more than once. The autopilot part changes nothing when the
-- autopilot's table has not been made yet.

set search_path = public;

create table if not exists public.org_member_access (
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  user_id uuid not null,
  area text not null check (area ~ '^[a-z][a-z_]{1,29}$'),
  level text not null check (level in ('use', 'manage')),
  granted_by uuid,
  updated_at timestamptz not null default now(),
  primary key (organization_id, user_id, area)
);

create index if not exists idx_org_member_access_user on public.org_member_access(user_id);

alter table public.org_member_access enable row level security;
revoke all on public.org_member_access from anon;
grant select, insert, update, delete on public.org_member_access to authenticated;
grant all on public.org_member_access to service_role;

drop policy if exists org_member_access_select on public.org_member_access;
create policy org_member_access_select on public.org_member_access for select to authenticated
  using (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id));

drop policy if exists org_member_access_insert on public.org_member_access;
create policy org_member_access_insert on public.org_member_access for insert to authenticated
  with check (public.is_org_admin_or_owner(organization_id));

drop policy if exists org_member_access_update on public.org_member_access;
create policy org_member_access_update on public.org_member_access for update to authenticated
  using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

drop policy if exists org_member_access_delete on public.org_member_access;
create policy org_member_access_delete on public.org_member_access for delete to authenticated
  using (public.is_org_admin_or_owner(organization_id));

-- The owner and admins have every area. Anybody else needs a row, and must
-- still be an active member: a row left behind by somebody who was removed
-- from the organisation gives nothing.
create or replace function public.has_area_access(p_org uuid, p_area text, p_level text default 'use')
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_org_admin_or_owner(p_org)
    or exists (
      select 1
      from public.org_member_access a
      join public.organizations o on o.organization_id = a.organization_id
      where a.organization_id = p_org
        and a.user_id = auth.uid()
        and a.area = p_area
        and (p_level = 'use' or a.level = 'manage')
        and exists (
          select 1
          from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where (m->>'userId') = auth.uid()::text
            and coalesce(m->>'status', 'active') = 'active'
            and (m->>'role') in ('admin', 'member')
        )
    );
$$;

revoke all on function public.has_area_access(uuid, text, text) from public, anon;
grant execute on function public.has_area_access(uuid, text, text) to authenticated, service_role;

-- The autopilot's settings: also for the person who manages social media.
-- A second rule next to the one for the owner and admins; either one lets a
-- change through.
do $do$
begin
  if to_regclass('public.social_autopilot') is null then
    raise notice 'social_autopilot is not there yet: run 207_social_autopilot.sql first, then this file again.';
    return;
  end if;
  execute 'drop policy if exists social_autopilot_area_insert on public.social_autopilot';
  execute $q$
    create policy social_autopilot_area_insert on public.social_autopilot for insert to authenticated
      with check (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage')
        and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
  $q$;
  execute 'drop policy if exists social_autopilot_area_update on public.social_autopilot';
  execute $q$
    create policy social_autopilot_area_update on public.social_autopilot for update to authenticated
      using (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage'))
      with check (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage')
        and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
  $q$;
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 213_member_access.sql ▲▲▲

-- ▼▼▼ 214_member_page_access.sql ▼▼▼

-- Which pages one person sees: the owner chooses, page by page.
--
-- 213_member_access.sql let an owner or admin give one person an area (social
-- media). The owner now chooses for each person which pages they see and can
-- use, and which they cannot. So a row can also close a page:
--
--   org_member_access.level
--     'off'     the person does not see this page and cannot open it
--     'use'     the person sees the page and works in it
--     'manage'  as 'use', and may also do what was for admins only there
--
--   org_member_access.area is the page: 'crm', 'calls', 'email', 'social',
--   'reports' and so on. No row for a page: the person has what a member had
--   before, so nothing changes for anybody until the owner chooses.
--
--   has_area_access(organisation, area, level) is true for the owner and
--   admins, and for an active member whose row says 'use' or 'manage' (for the
--   level 'manage': only 'manage'). A row that says 'off' gives nothing.
--
-- Who can read and change it: as before. A person reads their own rows; the
-- owner and admins read and change all rows of their organisation.
--
-- Safe to run more than once. It makes the table when 213 was not run yet.

set search_path = public;

create table if not exists public.org_member_access (
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  user_id uuid not null,
  area text not null check (area ~ '^[a-z][a-z_]{1,29}$'),
  level text not null,
  granted_by uuid,
  updated_at timestamptz not null default now(),
  primary key (organization_id, user_id, area)
);

create index if not exists idx_org_member_access_user on public.org_member_access(user_id);

-- The levels a row may have: the rule from 213 (use, manage) is replaced by one that also knows 'off'.
do $do$
declare
  c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.org_member_access'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%level%'
  loop
    execute format('alter table public.org_member_access drop constraint %I', c.conname);
  end loop;
  alter table public.org_member_access add constraint org_member_access_level_check check (level in ('off', 'use', 'manage'));
end
$do$;

alter table public.org_member_access enable row level security;
revoke all on public.org_member_access from anon;
grant select, insert, update, delete on public.org_member_access to authenticated;
grant all on public.org_member_access to service_role;

drop policy if exists org_member_access_select on public.org_member_access;
create policy org_member_access_select on public.org_member_access for select to authenticated
  using (user_id = auth.uid() or public.is_org_admin_or_owner(organization_id));

drop policy if exists org_member_access_insert on public.org_member_access;
create policy org_member_access_insert on public.org_member_access for insert to authenticated
  with check (public.is_org_admin_or_owner(organization_id));

drop policy if exists org_member_access_update on public.org_member_access;
create policy org_member_access_update on public.org_member_access for update to authenticated
  using (public.is_org_admin_or_owner(organization_id))
  with check (public.is_org_admin_or_owner(organization_id));

drop policy if exists org_member_access_delete on public.org_member_access;
create policy org_member_access_delete on public.org_member_access for delete to authenticated
  using (public.is_org_admin_or_owner(organization_id));

create or replace function public.has_area_access(p_org uuid, p_area text, p_level text default 'use')
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_org_admin_or_owner(p_org)
    or exists (
      select 1
      from public.org_member_access a
      join public.organizations o on o.organization_id = a.organization_id
      where a.organization_id = p_org
        and a.user_id = auth.uid()
        and a.area = p_area
        -- 'off' gives nothing; 'manage' is asked for by name.
        and ((p_level = 'use' and a.level in ('use', 'manage')) or (p_level = 'manage' and a.level = 'manage'))
        and exists (
          select 1
          from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where (m->>'userId') = auth.uid()::text
            and coalesce(m->>'status', 'active') = 'active'
            and (m->>'role') in ('admin', 'member')
        )
    );
$$;

revoke all on function public.has_area_access(uuid, text, text) from public, anon;
grant execute on function public.has_area_access(uuid, text, text) to authenticated, service_role;

-- The autopilot's settings, for the person who manages social media (the same rules as in 213).
do $do$
begin
  if to_regclass('public.social_autopilot') is null then
    return;
  end if;
  execute 'drop policy if exists social_autopilot_area_insert on public.social_autopilot';
  execute $q$
    create policy social_autopilot_area_insert on public.social_autopilot for insert to authenticated
      with check (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage')
        and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
  $q$;
  execute 'drop policy if exists social_autopilot_area_update on public.social_autopilot';
  execute $q$
    create policy social_autopilot_area_update on public.social_autopilot for update to authenticated
      using (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage'))
      with check (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage')
        and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
  $q$;
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 214_member_page_access.sql ▲▲▲

-- ▼▼▼ 215_claude_connector.sql ▼▼▼

-- Email from Claude: a person connects TaskCalendar to the Claude app, and
-- Claude can then prepare and send email campaigns for them through the Email
-- area, with the same mailboxes, limits and do-not-email list.
--
-- This file adds what that connection needs to remember. Nothing is added to
-- the Email area's own tables.
--
--   mcp_connections   one row for each time a person pressed "Allow" for
--                     Claude: who, in which organisation, since when, when it
--                     was last used, and when it was cut
--   mcp_auth_codes    the one-time code Claude gets right after "Allow". It
--                     works once, for five minutes
--   mcp_tokens        the passes Claude then uses (one hour each) and the
--                     pass for getting the next one
--   mcp_actions       what Claude did: one line for each campaign it
--                     prepared, sent, paused or tested, and each template it
--                     saved. The Email settings page shows these lines. It is
--                     also how the server knows which drafts are Claude's
--                     own, the only ones it may start or delete
--
-- Codes and passes are never stored as themselves, only as a fingerprint
-- (SHA-256), so reading this table gives nobody a way in.
--
-- Who can read it: nobody from the browser. Every table has row level
-- security on and no policy, so only the server (the service role) reads and
-- writes them, for the signed-in person who asks.
--
-- What Claude may do is decided on every call from what the person may do at
-- that moment: the owner and admins, or a member who was given the Email page
-- (org_member_access, 213 and 214). Taking that away, or pressing
-- "Disconnect", stops Claude at once.
--
-- Safe to run more than once.

set search_path = public;

create table if not exists public.mcp_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  user_id uuid not null,
  client_name text not null default 'Claude',
  -- A fingerprint of the client the connection was made for: its passes work for that client only.
  client_hash text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists idx_mcp_connections_org on public.mcp_connections(organization_id, created_at desc);

create table if not exists public.mcp_auth_codes (
  code_hash text primary key,
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  user_id uuid not null,
  client_hash text not null,
  client_name text not null default 'Claude',
  redirect_uri text not null,
  code_challenge text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_mcp_auth_codes_expires on public.mcp_auth_codes(expires_at);

create table if not exists public.mcp_tokens (
  token_hash text primary key,
  connection_id uuid not null references public.mcp_connections(id) on delete cascade,
  kind text not null check (kind in ('access', 'refresh')),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_mcp_tokens_connection on public.mcp_tokens(connection_id, expires_at);

create table if not exists public.mcp_actions (
  id bigint generated always as identity primary key,
  -- Kept when the connection is deleted: the record of what was done stays.
  connection_id uuid references public.mcp_connections(id) on delete set null,
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  user_id uuid not null,
  tool text not null,
  -- The campaign or template the line is about, when there is one.
  target_id uuid,
  summary text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_mcp_actions_org on public.mcp_actions(organization_id, created_at desc);
create index if not exists idx_mcp_actions_target on public.mcp_actions(target_id) where target_id is not null;

alter table public.mcp_connections enable row level security;
alter table public.mcp_auth_codes enable row level security;
alter table public.mcp_tokens enable row level security;
alter table public.mcp_actions enable row level security;

revoke all on public.mcp_connections from public, anon, authenticated;
revoke all on public.mcp_auth_codes from public, anon, authenticated;
revoke all on public.mcp_tokens from public, anon, authenticated;
revoke all on public.mcp_actions from public, anon, authenticated;

grant all on public.mcp_connections to service_role;
grant all on public.mcp_auth_codes to service_role;
grant all on public.mcp_tokens to service_role;
grant all on public.mcp_actions to service_role;

-- Tell the API about the new tables straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 215_claude_connector.sql ▲▲▲

-- ▼▼▼ 216_email_mailboxes_take_turns.sql ▼▼▼

-- Email: one campaign goes out through every mailbox of its workspace, in turn.
--
-- A campaign can name one mailbox, or none ("all mailboxes"). With none, the
-- sender was meant to share the campaign out over the mailboxes, each one
-- within its own emails a day. Since 168 that did not happen: to keep a
-- campaign inside its own workspace, the database gave it ONE mailbox the
-- moment it started, and the whole campaign went from that one. Five mailboxes
-- sent no more than one.
--
-- From now on:
--   * a campaign that names no mailbox keeps naming none. Every working
--     mailbox of the campaign's own workspace takes some of its emails, the
--     one that sent least recently first, each within its own daily limit.
--     A mailbox of another workspace never takes any (that is what 168 was
--     for, and it is now checked where the emails are handed out);
--   * starting a campaign still needs at least one working mailbox in its
--     workspace, and a campaign that names a mailbox is still sent by that
--     mailbox only;
--   * the steps of a sequence are no longer tied to one mailbox either. A
--     follow-up still leaves from the mailbox that sent the email before it
--     (the email itself remembers that). Until now a step could be tied to a
--     different mailbox than its follow-ups needed, and they waited for ever.
--
-- So that many mailboxes can still look like one sender, a campaign can carry
-- its own sender name and its own reply address:
--   email_campaigns.sender_name   the name shown as the sender, for every
--                                 mailbox that sends it. Empty: each mailbox's own.
--   email_campaigns.reply_to      where replies go, for every mailbox that
--                                 sends it. Empty: each mailbox's own.
-- The address an email comes from is always the sending mailbox's own: a mail
-- server does not send for an address that is not its mailbox.
--
-- Safe to run more than once. It changes nothing when the email tables have
-- not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.email_campaigns') is null or to_regclass('public.email_accounts') is null then
    raise notice 'The email tables are not there yet: run the email files (152 to 168) first, then this file again.';
    return;
  end if;

  execute 'alter table public.email_campaigns add column if not exists sender_name text';
  execute 'alter table public.email_campaigns add column if not exists reply_to text';
  if not exists (select 1 from pg_constraint where conname = 'email_campaigns_sender_name_check') then
    execute 'alter table public.email_campaigns add constraint email_campaigns_sender_name_check check (sender_name is null or char_length(sender_name) <= 120)';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'email_campaigns_reply_to_check') then
    execute 'alter table public.email_campaigns add constraint email_campaigns_reply_to_check check (reply_to is null or char_length(reply_to) <= 254)';
  end if;
end
$do$;

-- The check that runs when a campaign starts. Its name is from 168, when it
-- gave the campaign a mailbox; it no longer does. It still refuses a campaign
-- with no workspace, a named mailbox of another workspace, and a workspace
-- with no working mailbox at all.
create or replace function public.email_pin_workspace_mailbox()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status not in ('scheduled', 'sending') then return new; end if;
  if new.workspace_id is null then
    raise exception 'A workspace is required before sending a campaign' using errcode = '23514';
  end if;
  if new.account_id is not null and not exists (
    select 1 from public.email_accounts a where a.id = new.account_id
      and a.organization_id = new.organization_id and a.workspace_id = new.workspace_id
  ) then
    raise exception 'Sending mailbox must belong to the campaign workspace' using errcode = '23514';
  end if;
  if new.account_id is null and not exists (
    select 1 from public.email_accounts a
    where a.organization_id = new.organization_id and a.workspace_id = new.workspace_id
      and a.status = 'active' and coalesce(a.is_active, true)
  ) then
    raise exception 'No active sending mailbox is connected to this workspace' using errcode = '23514';
  end if;
  return new;
end $$;

-- Handing emails to a mailbox. The same function as in 160, with one rule
-- changed: the one marked 216.
do $do$
begin
  if to_regclass('public.email_messages') is null then
    return;
  end if;
  execute $fn$
create or replace function public.claim_email_batch(
  p_account uuid,
  p_limit integer default 25
)
returns table (
  message_id uuid,
  campaign_id uuid,
  organization_id uuid,
  to_email text,
  to_name text,
  merge_data jsonb,
  attempts integer,
  -- Carried out of the claim rather than read back per message. The send path
  -- needs them to thread a sequence follow-up onto the message before it, and
  -- the alternative -- one lookup per claimed row -- would charge every
  -- campaign message for a column only a sequence step uses. Null for a
  -- campaign message, which is most of them.
  enrollment_id uuid,
  step_index integer
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  -- Rows stuck in 'sending' for over 10 minutes belong to a worker that died
  -- mid-send. Settle them before claiming:
  --   * provider_message_id set means SMTP already accepted the message and
  --     only the status write-back failed (record_send_result() below stores
  --     the id for exactly this reason) -- so it is 'sent', never re-queued;
  --   * attempts >= 3 means the retry budget is spent, so it is 'failed'
  --     rather than a row that cycles through the queue forever;
  --   * anything else goes back to the queue for another try.
  --
  -- The target is aliased and every reference below it is qualified with that
  -- alias. `attempts` is one of this function's OUT parameters, so a bare
  -- `attempts` here is ambiguous and PL/pgSQL's default variable_conflict =
  -- error would raise on the first execution -- which CREATE OR REPLACE never
  -- catches, because it does not analyse the body.
  update public.email_messages m
     set status = case
                    when m.provider_message_id is not null then 'sent'
                    when m.attempts >= 3 then 'failed'
                    else 'queued'
                  end,
         claimed_at = null,
         sent_at = case
                     when m.provider_message_id is not null then coalesce(m.sent_at, now())
                     else m.sent_at
                   end,
         last_error = case
                        when m.provider_message_id is null and m.attempts >= 3
                          then coalesce(m.last_error, 'Abandoned after 3 delivery attempts')
                        else m.last_error
                      end
   where m.status = 'sending'
     and m.claimed_at < now() - interval '10 minutes';

  -- An unsubscribe mid-campaign must stop the mail that is already queued.
  update public.email_messages m
     set status = 'suppressed'
   where m.status = 'queued'
     and exists (
       select 1
         from public.email_suppressions s
        where s.organization_id = m.organization_id
          and lower(s.email) = lower(m.to_email)
     );

  return query
  with candidates as (
    select m.id,
           m.send_after
      from public.email_messages m
      join public.email_campaigns c
        on c.id = m.campaign_id and c.organization_id = m.organization_id
      -- The mailbox this call is claiming for, constrained to the message's
      -- own organization so a pooled campaign can never be sent from another
      -- tenant's mailbox. For a pinned campaign the composite foreign key
      -- from 155 already guarantees that; for a pooled one, where account_id
      -- is null and the foreign key is not checked at all, this join is the
      -- only thing that does.
      join public.email_accounts a
        on a.id = p_account
       and a.organization_id = m.organization_id
     where m.status = 'queued'
       and m.send_after <= now()
       -- Three tries is the budget; past that the row is the recovery
       -- sweep's problem, not something to claim again.
       and m.attempts < 3
       and c.status in ('sending','scheduled')
       -- The pool rule: the campaign either names this mailbox, or names no
       -- mailbox at all and takes whichever pool member is claiming.
       and (
         c.account_id = p_account
         -- 216: a campaign that names no mailbox is taken by the mailboxes of
         -- its own workspace, in turn, and by no other. (A campaign from before
         -- workspaces has none, and keeps the whole organisation's pool.)
         or (c.account_id is null and (c.workspace_id is null or a.workspace_id is not distinct from c.workspace_id))
       )
       -- ...and the same rule one grain finer, for a sequence step. A
       -- follow-up must leave from the mailbox that sent the message it is
       -- replying to, or the recipient sees a second stranger in what their
       -- client will not even thread as one conversation. The campaign cannot
       -- carry that: a step's hidden campaign is shared by every enrollment at
       -- that step, so pinning it would route all of them through one mailbox
       -- and undo the pool for sequences. Null means unpinned, which is every
       -- campaign message and every first step. See migration 158d.
       and (m.pinned_account_id is null or m.pinned_account_id = p_account)
       -- An account whose credentials failed is set to status = 'error' (by
       -- record_send_result() on the third consecutive permanent failure, or
       -- by api/email/verify.ts). Claiming its rows again just replays the
       -- same SMTP authentication failure, which is how a mailbox gets locked
       -- at Google and Microsoft 365. is_active is the same idea for a
       -- mailbox that was paused. The rows stay 'queued' and resume once the
       -- mailbox is re-verified or un-paused.
       and a.status <> 'error'
       and a.is_active
       -- Belt and braces: the sweep above already flipped these rows, but a
       -- suppression written between the two statements must not slip through.
       and not exists (
         select 1
           from public.email_suppressions s
          where s.organization_id = m.organization_id
            and lower(s.email) = lower(m.to_email)
       )
  ),
  -- p_limit is the budget the worker computed from mailbox_status for this
  -- mailbox: what is left of its effective limit today, sliced so that one
  -- mailbox cannot drain the whole pass. greatest(p_limit, 1) keeps a zero or
  -- negative argument from turning into an unbounded claim.
  claimed as (
    select m.id
      from public.email_messages m
      join candidates cd on cd.id = m.id
       -- These two also live in `candidates`, and they are repeated here on
       -- purpose. Under READ COMMITTED, when a concurrent claim commits
       -- between this statement's snapshot and its lock attempt, Postgres
       -- re-evaluates only the quals present at THIS level against the updated
       -- tuple. Without them the row is claimed a second time while already
       -- 'sending' or 'sent' and the recipient is mailed twice -- exactly what
       -- FOR UPDATE SKIP LOCKED is here to prevent.
     where m.status = 'queued'
       and m.attempts < 3
     order by cd.send_after
     limit greatest(p_limit, 1)
     for update of m skip locked
  )
  -- sent_account_id is stamped at claim time, not only on success, so that an
  -- in-flight row can be attributed to the mailbox holding it: that is what
  -- lets mailbox_status count 'sending' rows against today's allowance and so
  -- bound a second or restarted worker. A row that later fails keeps the value
  -- but is never counted, because sent_today requires the status to match too,
  -- and a re-claim overwrites it with whichever mailbox took it next.
  update public.email_messages m
     set status = 'sending', claimed_at = now(), attempts = m.attempts + 1,
         sent_account_id = p_account
    from claimed
   where m.id = claimed.id
  returning m.id, m.campaign_id, m.organization_id, m.to_email, m.to_name,
            m.merge_data, m.attempts, m.enrollment_id, m.step_index;
end;
$$;
  $fn$;
  execute 'revoke execute on function public.claim_email_batch(uuid, integer) from public, anon, authenticated';
  execute 'grant execute on function public.claim_email_batch(uuid, integer) to service_role';
end
$do$;

-- The steps of a sequence: free of the mailbox 168 tied them to. Each email of
-- a sequence remembers its own mailbox, so nothing is sent from a wrong one.
do $do$
begin
  if to_regclass('public.email_campaigns') is null then
    return;
  end if;
  begin
    update public.email_campaigns set account_id = null where kind = 'sequence' and account_id is not null;
  exception when others then
    -- Freeing them is a repair, never the reason this file fails.
    null;
  end;
end
$do$;

-- Tell the API about the new columns straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 216_email_mailboxes_take_turns.sql ▲▲▲

-- ▼▼▼ 217_email_reply_texts.sql ▼▼▼

-- Email: the full text of a reply is kept and shown.
--
-- Until now a reply was only counted: the list said who answered and when,
-- and "read it in your mailbox". The owner asked to read the answer where the
-- campaign is. So when the inbox scan finds a reply to an email we sent, the
-- worker now goes back for the words of that one message and keeps them here.
--
-- What is kept, and what is not:
--   * only replies from addresses this organisation sent an email to. The
--     rest of an inbox (the person's own correspondence) is still never read;
--   * the subject and the words, as plain text. No attachments, no pictures,
--     no HTML, and at most 50,000 characters of one reply;
--   * automatic answers (out of office) and bounces are not kept.
--
--   email_reply_texts   one row for a reply (email_inbox_events) whose words
--                       were read: its subject and its text
--   save_reply_text()   how the worker writes one. It finds the newest reply
--                       of that address in that mailbox that has no text yet
--
-- Who can read it: the people who can use Email in the workspace the answered
-- campaign belongs to (the same rule as the campaigns themselves). Nobody
-- writes to it from a browser.
--
-- It goes when the reply's own record goes: erasing a person
-- (crm_erase_person, 195) removes their replies and so these texts too.
--
-- Safe to run more than once. It changes nothing when the email tables have
-- not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.email_inbox_events') is null or to_regclass('public.email_campaigns') is null then
    raise notice 'The email tables are not there yet: run the email files (152 to 168) first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.email_reply_texts (
      event_id uuid primary key references public.email_inbox_events(id) on delete cascade,
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      -- The workspace of the campaign that was answered: it decides who may read the text.
      workspace_id uuid,
      subject text not null default '' check (char_length(subject) <= 500),
      body_text text not null default '' check (char_length(body_text) <= 60000),
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_email_reply_texts_org on public.email_reply_texts(organization_id, created_at desc)';

  execute 'alter table public.email_reply_texts enable row level security';
  execute 'revoke all on public.email_reply_texts from public, anon, authenticated';
  execute 'grant select on public.email_reply_texts to authenticated';
  execute 'grant all on public.email_reply_texts to service_role';

  execute 'drop policy if exists email_reply_texts_read on public.email_reply_texts';
  execute $q$
    create policy email_reply_texts_read on public.email_reply_texts for select to authenticated
      using (public.can_access_email_scope(organization_id, workspace_id))
  $q$;
end
$do$;

-- Keeps the words of one reply. True when they were kept; false when there is
-- no reply of that address in that mailbox waiting for its text (it was kept
-- before, or the reply was never recorded). Never raises for that.
create or replace function public.save_reply_text(p_account uuid, p_address text, p_subject text, p_body text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_event uuid;
  v_org uuid;
  v_message uuid;
  v_workspace uuid;
begin
  if p_account is null or nullif(btrim(coalesce(p_address, '')), '') is null then
    return false;
  end if;

  select e.id, e.organization_id, e.message_id into v_event, v_org, v_message
    from public.email_inbox_events e
   where e.account_id = p_account
     and e.kind = 'reply'
     and lower(e.address) = lower(btrim(p_address))
     -- Only a reply that was matched to an email we sent: that is what makes it ours to read.
     and e.message_id is not null
     and e.created_at > now() - interval '2 days'
     and not exists (select 1 from public.email_reply_texts t where t.event_id = e.id)
   order by e.created_at desc
   limit 1;
  if v_event is null then
    return false;
  end if;

  select c.workspace_id into v_workspace
    from public.email_messages m
    join public.email_campaigns c on c.id = m.campaign_id
   where m.id = v_message;

  insert into public.email_reply_texts (event_id, organization_id, workspace_id, subject, body_text)
  values (v_event, v_org, v_workspace, left(coalesce(p_subject, ''), 500), left(coalesce(p_body, ''), 60000))
  on conflict (event_id) do nothing;
  return true;
end;
$$;

revoke all on function public.save_reply_text(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.save_reply_text(uuid, text, text, text) to service_role;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 217_email_reply_texts.sql ▲▲▲

-- ▼▼▼ 218_clock_runs_24_hours.sql ▼▼▼

-- 218_clock_runs_24_hours.sql
-- The clock runs until the person clocks out.
--
-- Before this, a shift was closed for the person after 9 hours (migrations
-- 087 and 177), so nobody could be on the clock for a long day or a night
-- shift, and the app also clocked people out when they closed the tab (that
-- part is removed in the app itself).
--
-- Now a shift is closed for the person only when nobody clocked out for a
-- whole day (24 hours): that is a forgotten clock, not a shift. The job still
-- runs every 5 minutes.
--
-- Safe to run more than once.

create or replace function public.close_stale_time_entries(
  p_cutoff_hours int default 24
)
returns table (entry_id uuid, organization_id uuid, user_id uuid, hours_open numeric)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  return query
  update public.time_entries t
     set clocked_out_at = t.clocked_in_at + make_interval(hours => p_cutoff_hours),
         auto_closed    = true,
         updated_at     = now()
   where t.clocked_out_at is null
     and t.clocked_in_at < now() - make_interval(hours => p_cutoff_hours)
   returning
     t.entry_id,
     t.organization_id,
     t.user_id,
     round(extract(epoch from (now() - t.clocked_in_at)) / 3600.0, 2) as hours_open;
end;
$$;

comment on function public.close_stale_time_entries(int) is
  'Closes a time entry nobody clocked out of for the cutoff (default 24 hours): clocked_out_at becomes clocked_in_at + cutoff and auto_closed = true. Runs every 5 minutes.';

grant execute on function public.close_stale_time_entries(int) to authenticated;

-- The job that runs it: same name and rhythm as before, now with 24 hours.
-- Without pg_cron there is no job to change, and nothing closes a shift.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
      from cron.job
      where jobname in ('close_stale_time_entries_hourly', 'close-stale-time-entries');

    perform cron.schedule(
      'close-stale-time-entries',
      '*/5 * * * *',
      $cron$ select public.close_stale_time_entries(24); $cron$
    );
  end if;
end $$;

-- ▲▲▲ 218_clock_runs_24_hours.sql ▲▲▲

-- ▼▼▼ 219_service_currency.sql ▼▼▼

-- 219_service_currency.sql
-- A client service can be in its own currency.
--
-- Until now every service of a lead (CRM → a lead → Accounts → Add service)
-- was in the company's one currency. A client who pays in dollars while the
-- company works in pounds could not be written down correctly.
--
-- `currency` is the three-letter code the service's amounts are in ("USD").
-- Empty means the company's own currency, so every service that exists today
-- stays exactly as it is. Payments on a service are in the service's
-- currency: nothing is converted, and the app never adds two currencies
-- together.
--
-- Safe to run more than once.

alter table public.crm_client_accounts
  add column if not exists currency text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'crm_client_accounts_currency_code'
      and conrelid = 'public.crm_client_accounts'::regclass
  ) then
    alter table public.crm_client_accounts
      add constraint crm_client_accounts_currency_code
      check (currency is null or currency ~ '^[A-Z]{3}$');
  end if;
end $$;

comment on column public.crm_client_accounts.currency is
  'The currency the amounts of this service are in (ISO code, "USD"). Null: the organisation''s own currency.';

-- The API learns the new column at once (otherwise a save says the column is unknown for a minute).
notify pgrst, 'reload schema';

-- ▲▲▲ 219_service_currency.sql ▲▲▲

-- ▼▼▼ 220_income.sql ▼▼▼

-- 220_income.sql
-- Income: money the company received that is not on an invoice.
--
-- The app already knows two kinds of money coming in: the payments recorded
-- on invoices, and the payments written on a client's services (CRM,
-- Accounts). The new Income page adds those up, and shows what is still to
-- come from invoices that were issued and not paid yet.
--
-- What it could not hold is money that has no invoice and no service: a cash
-- sale, a refund from a supplier, interest, a grant. This file adds one
-- table for that:
--
--   income_entries   one row for each such amount: what it was for, who paid,
--                    how much and in which currency, the day it arrived, how
--                    it was paid and its reference
--
-- An entry can be typed in, or read from a photo of the receipt. The photo
-- itself is not kept: only what the person saved after checking it.
--
-- Who can read and change it: the organisation's owner and admins, for the
-- workspaces of their own organisation. Nobody else, and nobody who is not
-- signed in.
--
-- Safe to run more than once.

set search_path = public;

create table if not exists public.income_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
  -- What the money was for.
  title text not null check (char_length(btrim(title)) between 1 and 160),
  -- Who paid it.
  payer text not null default '' check (char_length(payer) <= 160),
  amount numeric(14,2) not null check (amount > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  received_on date not null,
  method text check (method is null or char_length(method) <= 40),
  reference text check (reference is null or char_length(reference) <= 80),
  notes text check (notes is null or char_length(notes) <= 2000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_income_entries_workspace on public.income_entries(workspace_id, received_on desc);

alter table public.income_entries enable row level security;
revoke all on public.income_entries from public, anon;
grant select, insert, update, delete on public.income_entries to authenticated;
grant all on public.income_entries to service_role;

drop policy if exists income_entries_read on public.income_entries;
create policy income_entries_read on public.income_entries for select to authenticated
  using (public.is_org_admin_or_owner(organization_id));

-- A row must name a workspace of the same organisation: an owner of one
-- organisation can never write into another one's workspace.
drop policy if exists income_entries_add on public.income_entries;
create policy income_entries_add on public.income_entries for insert to authenticated
  with check (
    public.is_org_admin_or_owner(organization_id)
    and exists (select 1 from public.workspaces w where w.workspace_id = income_entries.workspace_id and w.organization_id = income_entries.organization_id)
  );

drop policy if exists income_entries_change on public.income_entries;
create policy income_entries_change on public.income_entries for update to authenticated
  using (public.is_org_admin_or_owner(organization_id))
  with check (
    public.is_org_admin_or_owner(organization_id)
    and exists (select 1 from public.workspaces w where w.workspace_id = income_entries.workspace_id and w.organization_id = income_entries.organization_id)
  );

drop policy if exists income_entries_remove on public.income_entries;
create policy income_entries_remove on public.income_entries for delete to authenticated
  using (public.is_org_admin_or_owner(organization_id));

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 220_income.sql ▲▲▲

-- ▼▼▼ 221_crm_meetings.sql ▼▼▼

-- 221_crm_meetings.sql
-- Video meetings with a lead or a client.
--
-- Until now a meeting with a lead could only be written down after it had
-- happened ("Log meeting"). A call could be held in the app, but only inside
-- a project, and its guest link stopped working a day after it was made.
--
-- A meeting can now be planned from the lead's page: a day and a time, a
-- video room of its own, and a link the lead opens in a browser. The link can
-- be emailed to the lead from the app.
--
--   crm_meetings   one row for each planned meeting: who it is with, what it
--                  is about, when it starts and how long it is, the room it
--                  is held in, the link for the guest, and when the invite
--                  was emailed and to which address
--
-- Who can read it: the people who can use the CRM of that workspace. Who can
-- add and change one: the same people, except viewers. The link works only
-- until a day after the meeting starts; the call server decides who gets in.
--
-- Safe to run more than once.

set search_path = public;

create table if not exists public.crm_meetings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
  -- The lead it is with. Kept when the lead is deleted: the meeting still happened.
  contact_id uuid references public.crm_contacts(id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 150),
  starts_at timestamptz not null,
  duration_minutes integer not null default 30 check (duration_minutes between 5 and 480),
  -- The call room: crm:<workspace id>:<random id>. Made by the call server.
  room_name text not null check (room_name ~ '^crm:[A-Za-z0-9-]{1,64}:[A-Za-z0-9-]{1,64}$'),
  -- The link a guest opens.
  join_url text not null check (char_length(join_url) <= 5000),
  notes text check (notes is null or char_length(notes) <= 2000),
  invited_email text,
  invited_at timestamptz,
  cancelled_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_crm_meetings_workspace on public.crm_meetings(workspace_id, starts_at desc);
create index if not exists idx_crm_meetings_contact on public.crm_meetings(contact_id) where contact_id is not null;

alter table public.crm_meetings enable row level security;
revoke all on public.crm_meetings from public, anon;
grant select, insert, update on public.crm_meetings to authenticated;
grant all on public.crm_meetings to service_role;

drop policy if exists crm_meetings_read on public.crm_meetings;
create policy crm_meetings_read on public.crm_meetings for select to authenticated
  using (public.can_access_crm_scope(organization_id, workspace_id));

-- A row must name a workspace of the same organisation, and a room of that workspace.
drop policy if exists crm_meetings_add on public.crm_meetings;
create policy crm_meetings_add on public.crm_meetings for insert to authenticated
  with check (
    public.can_access_crm_scope(organization_id, workspace_id)
    and not public.is_org_viewer(organization_id)
    and exists (select 1 from public.workspaces w where w.workspace_id = crm_meetings.workspace_id and w.organization_id = crm_meetings.organization_id)
    and room_name like 'crm:' || workspace_id::text || ':%'
  );

drop policy if exists crm_meetings_change on public.crm_meetings;
create policy crm_meetings_change on public.crm_meetings for update to authenticated
  using (public.can_access_crm_scope(organization_id, workspace_id) and not public.is_org_viewer(organization_id))
  with check (
    public.can_access_crm_scope(organization_id, workspace_id)
    and not public.is_org_viewer(organization_id)
    and exists (select 1 from public.workspaces w where w.workspace_id = crm_meetings.workspace_id and w.organization_id = crm_meetings.organization_id)
    and room_name like 'crm:' || workspace_id::text || ':%'
  );

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 221_crm_meetings.sql ▲▲▲

-- ▼▼▼ 222_payroll_uk_figures.sql ▼▼▼

-- 222_payroll_uk_figures.sql
-- UK payroll figures on a payslip.
--
-- A payslip held gross pay, tax, one sum of deductions and net pay. A UK
-- payroll report asks for more: National Insurance (the employee's and the
-- employer's), pension (both), student and postgraduate loan payments,
-- statutory pay (maternity, sick, paternity, adoption, neonatal care,
-- parental bereavement), mileage, the pay each of these is worked out on, and
-- the earnings in each National Insurance band.
--
--   payroll_uk_figures   one row for a payslip (payroll_items) that has such
--                        figures: the employee's payroll number and NI
--                        category, and the amounts
--
-- The amounts are typed in from the payroll calculation. Nothing here works
-- out tax or National Insurance: their rules change every tax year. The app
-- adds the figures up over the tax year (from 6 April) and writes them out as
-- an "Employee YTD" file.
--
-- Who can read it: the organisation's owner and admins, and an employee their
-- own payslip's figures once the run is finalised (the same rule as the
-- payslip itself). Who can write it: the owner and admins.
--
-- The row goes when its payslip goes.
--
-- Safe to run more than once. It changes nothing when the payroll tables
-- (037_hr_payroll.sql) have not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.payroll_items') is null or to_regclass('public.payroll_runs') is null then
    raise notice 'The payroll tables are not there yet: run 037_hr_payroll.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.payroll_uk_figures (
      item_id uuid primary key references public.payroll_items(item_id) on delete cascade,
      run_id uuid not null references public.payroll_runs(run_id) on delete cascade,
      organization_id uuid not null,
      user_id uuid not null,
      payroll_id text not null default '' check (char_length(payroll_id) <= 40),
      ni_category text not null default 'A' check (ni_category ~ '^[A-Z]$'),
      taxable_pay numeric(14,2) not null default 0 check (taxable_pay >= 0),
      nicable_pay numeric(14,2) not null default 0 check (nicable_pay >= 0),
      employee_ni numeric(14,2) not null default 0 check (employee_ni >= 0),
      employer_ni numeric(14,2) not null default 0 check (employer_ni >= 0),
      employee_pension numeric(14,2) not null default 0 check (employee_pension >= 0),
      employer_pension numeric(14,2) not null default 0 check (employer_pension >= 0),
      student_loan numeric(14,2) not null default 0 check (student_loan >= 0),
      postgraduate_loan numeric(14,2) not null default 0 check (postgraduate_loan >= 0),
      mileage_claim numeric(14,2) not null default 0 check (mileage_claim >= 0),
      smp numeric(14,2) not null default 0 check (smp >= 0),
      ssp numeric(14,2) not null default 0 check (ssp >= 0),
      ospp numeric(14,2) not null default 0 check (ospp >= 0),
      aspp numeric(14,2) not null default 0 check (aspp >= 0),
      sap numeric(14,2) not null default 0 check (sap >= 0),
      sncp numeric(14,2) not null default 0 check (sncp >= 0),
      spbp numeric(14,2) not null default 0 check (spbp >= 0),
      spbp_nire numeric(14,2) not null default 0 check (spbp_nire >= 0),
      at_lel numeric(14,2) not null default 0 check (at_lel >= 0),
      lel_to_pt numeric(14,2) not null default 0 check (lel_to_pt >= 0),
      pt_to_uel numeric(14,2) not null default 0 check (pt_to_uel >= 0),
      updated_by uuid default auth.uid(),
      updated_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_payroll_uk_figures_run on public.payroll_uk_figures(run_id)';
  execute 'create index if not exists idx_payroll_uk_figures_person on public.payroll_uk_figures(organization_id, user_id)';

  execute 'alter table public.payroll_uk_figures enable row level security';
  execute 'revoke all on public.payroll_uk_figures from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_uk_figures to authenticated';
  execute 'grant all on public.payroll_uk_figures to service_role';

  execute 'drop policy if exists payroll_uk_figures_admin_read on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_admin_read on public.payroll_uk_figures for select to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;

  execute 'drop policy if exists payroll_uk_figures_own_read on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_own_read on public.payroll_uk_figures for select to authenticated
      using (
        user_id = auth.uid()
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_uk_figures.run_id and r.status in ('finalized', 'paid'))
      )
  $q$;

  -- A row must be for a payslip of the same organisation, run and person: figures can never be hung on somebody else's payslip.
  execute 'drop policy if exists payroll_uk_figures_add on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_add on public.payroll_uk_figures for insert to authenticated
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (
          select 1 from public.payroll_items i
          where i.item_id = payroll_uk_figures.item_id and i.organization_id = payroll_uk_figures.organization_id
            and i.run_id = payroll_uk_figures.run_id and i.user_id = payroll_uk_figures.user_id
        )
      )
  $q$;

  execute 'drop policy if exists payroll_uk_figures_change on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_change on public.payroll_uk_figures for update to authenticated
      using (public.is_org_admin_or_owner(organization_id))
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (
          select 1 from public.payroll_items i
          where i.item_id = payroll_uk_figures.item_id and i.organization_id = payroll_uk_figures.organization_id
            and i.run_id = payroll_uk_figures.run_id and i.user_id = payroll_uk_figures.user_id
        )
      )
  $q$;

  execute 'drop policy if exists payroll_uk_figures_remove on public.payroll_uk_figures';
  execute $q$
    create policy payroll_uk_figures_remove on public.payroll_uk_figures for delete to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;
end
$do$;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 222_payroll_uk_figures.sql ▲▲▲

-- ▼▼▼ 223_payroll_lines.sql ▼▼▼

-- 223_payroll_lines.sql
-- Pay lines on a payslip, for any country.
--
-- A payslip held gross pay, tax, one sum of deductions and net pay. Every
-- country asks for more than that, and each names it differently: social
-- security, pension or provident fund, health insurance, and what the
-- employer pays on top of the pay.
--
--   payroll_lines   one row for one line of a payslip (payroll_items): its
--                   name, whether it is taken off the pay ('deduction') or
--                   paid by the employer on top ('employer'), and the amount
--
-- The amounts are typed in from the payroll calculation. Nothing here works
-- out tax or social security: the rules differ by country and change every
-- year. The app adds the lines up over the pay year and writes them out as a
-- year-to-date file.
--
-- Who can read it: the organisation's owner and admins, and an employee the
-- lines of their own payslip once the run is finalised (the same rule as the
-- payslip itself). Who can write it: the owner and admins.
--
-- A line goes when its payslip goes.
--
-- Safe to run more than once. It changes nothing when the payroll tables
-- (037_hr_payroll.sql) have not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.payroll_items') is null or to_regclass('public.payroll_runs') is null then
    raise notice 'The payroll tables are not there yet: run 037_hr_payroll.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.payroll_lines (
      line_id uuid primary key default gen_random_uuid(),
      item_id uuid not null references public.payroll_items(item_id) on delete cascade,
      run_id uuid not null references public.payroll_runs(run_id) on delete cascade,
      organization_id uuid not null,
      user_id uuid not null,
      label text not null check (char_length(btrim(label)) between 1 and 80),
      kind text not null default 'deduction' check (kind in ('deduction', 'employer')),
      amount numeric(14,2) not null default 0 check (amount >= 0),
      position integer not null default 0,
      updated_by uuid default auth.uid(),
      updated_at timestamptz not null default now()
    )
  $q$;
  -- A payslip has a line of one name and kind once, whatever the capitals.
  execute 'create unique index if not exists idx_payroll_lines_one on public.payroll_lines(item_id, kind, lower(label))';
  execute 'create index if not exists idx_payroll_lines_run on public.payroll_lines(run_id)';
  execute 'create index if not exists idx_payroll_lines_person on public.payroll_lines(organization_id, user_id)';

  execute 'alter table public.payroll_lines enable row level security';
  execute 'revoke all on public.payroll_lines from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_lines to authenticated';
  execute 'grant all on public.payroll_lines to service_role';

  execute 'drop policy if exists payroll_lines_admin_read on public.payroll_lines';
  execute $q$
    create policy payroll_lines_admin_read on public.payroll_lines for select to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;

  execute 'drop policy if exists payroll_lines_own_read on public.payroll_lines';
  execute $q$
    create policy payroll_lines_own_read on public.payroll_lines for select to authenticated
      using (
        user_id = auth.uid()
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_lines.run_id and r.status in ('finalized', 'paid'))
      )
  $q$;

  -- A line must be for a payslip of the same organisation, run and person: it can never be hung on somebody else's payslip.
  execute 'drop policy if exists payroll_lines_add on public.payroll_lines';
  execute $q$
    create policy payroll_lines_add on public.payroll_lines for insert to authenticated
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (
          select 1 from public.payroll_items i
          where i.item_id = payroll_lines.item_id and i.organization_id = payroll_lines.organization_id
            and i.run_id = payroll_lines.run_id and i.user_id = payroll_lines.user_id
        )
      )
  $q$;

  execute 'drop policy if exists payroll_lines_change on public.payroll_lines';
  execute $q$
    create policy payroll_lines_change on public.payroll_lines for update to authenticated
      using (public.is_org_admin_or_owner(organization_id))
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (
          select 1 from public.payroll_items i
          where i.item_id = payroll_lines.item_id and i.organization_id = payroll_lines.organization_id
            and i.run_id = payroll_lines.run_id and i.user_id = payroll_lines.user_id
        )
      )
  $q$;

  execute 'drop policy if exists payroll_lines_remove on public.payroll_lines';
  execute $q$
    create policy payroll_lines_remove on public.payroll_lines for delete to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;
end
$do$;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 223_payroll_lines.sql ▲▲▲

-- ▼▼▼ 224_hr_area_access.sql ▼▼▼

-- 224_hr_area_access.sql
-- HR for one team member.
--
-- HR was the owner's (and, for payroll, expenses and income, the admins'). An
-- organisation with somebody who does the HR work had to make that person an
-- admin of everything. The owner can now give HR to one member on the Team
-- page ("Pages"), like the other pages, at one of two levels:
--
--   use      HR without pay: everybody's attendance and time, leave (requests,
--            allowances, public holidays), HR documents, and which workspace a
--            person belongs to. Not pay rates, payroll, expenses or income.
--   manage   Everything in HR: also employee details with pay, changing time
--            entries, building a payroll (draft runs and their payslips), all
--            expenses, and income.
--
-- The choice is a row in org_member_access with area 'hr'. This file adds
-- policies that let such a member in. It takes nothing away and changes no
-- policy that is there: the owner and admins keep exactly what they had, and
-- an admin gets nothing new from it.
--
-- What stays the owner's and admins': finalising a pay run and marking it paid
-- (a member with "manage" works on draft runs only).
--
-- Safe to run more than once. It changes nothing when the table of people's
-- pages (213_member_access.sql) has not been made yet, and skips any HR table
-- that is not there.

set search_path = public;

do $do$
declare
  t text;
begin
  if to_regclass('public.org_member_access') is null or to_regclass('public.organizations') is null then
    raise notice 'The table of people''s pages is not there yet: run 213_member_access.sql first, then this file again.';
    return;
  end if;

  -- True only for an active member of the organisation whom the owner gave HR
  -- at this level. Never true for somebody because of their role: the owner
  -- and admins are let in by the policies that were there before.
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
              and (m->>'role') = 'member'
          )
      );
    $f$
  $q$;
  execute 'revoke all on function public.has_hr_access(uuid, text) from public, anon';
  execute 'grant execute on function public.has_hr_access(uuid, text) to authenticated, service_role';

  -- ── HR without pay ("use") ────────────────────────────────────────────────

  if to_regclass('public.time_entries') is not null then
    execute 'drop policy if exists hr_area_time_read on public.time_entries';
    execute $q$create policy hr_area_time_read on public.time_entries for select to authenticated
      using (public.has_hr_access(organization_id, 'use'))$q$;
    -- Putting a forgotten clock-out right is for "manage".
    execute 'drop policy if exists hr_area_time_change on public.time_entries';
    execute $q$create policy hr_area_time_change on public.time_entries for update to authenticated
      using (public.has_hr_access(organization_id, 'manage')) with check (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_time_remove on public.time_entries';
    execute $q$create policy hr_area_time_remove on public.time_entries for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
  end if;

  -- Leave, public holidays and HR documents: read and write, like an admin.
  foreach t in array array['leave_requests', 'leave_allowances', 'public_holidays', 'employee_documents'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists hr_area_%1$s_read on public.%1$I', t);
      execute format('create policy hr_area_%1$s_read on public.%1$I for select to authenticated using (public.has_hr_access(organization_id, ''use''))', t);
      execute format('drop policy if exists hr_area_%1$s_add on public.%1$I', t);
      execute format('create policy hr_area_%1$s_add on public.%1$I for insert to authenticated with check (public.has_hr_access(organization_id, ''use''))', t);
      execute format('drop policy if exists hr_area_%1$s_change on public.%1$I', t);
      execute format('create policy hr_area_%1$s_change on public.%1$I for update to authenticated using (public.has_hr_access(organization_id, ''use'')) with check (public.has_hr_access(organization_id, ''use''))', t);
      execute format('drop policy if exists hr_area_%1$s_remove on public.%1$I', t);
      execute format('create policy hr_area_%1$s_remove on public.%1$I for delete to authenticated using (public.has_hr_access(organization_id, ''use''))', t);
    end if;
  end loop;

  -- The files of HR documents. Path: <organisation>/<employee>/<file>.
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists hr_area_documents_read on storage.objects';
    execute $q$create policy hr_area_documents_read on storage.objects for select to authenticated
      using (bucket_id = 'hr-documents' and public.has_hr_access((string_to_array(name, '/'))[1]::uuid, 'use'))$q$;
    execute 'drop policy if exists hr_area_documents_write on storage.objects';
    execute $q$create policy hr_area_documents_write on storage.objects for insert to authenticated
      with check (bucket_id = 'hr-documents' and public.has_hr_access((string_to_array(name, '/'))[1]::uuid, 'use'))$q$;
    execute 'drop policy if exists hr_area_documents_delete on storage.objects';
    execute $q$create policy hr_area_documents_delete on storage.objects for delete to authenticated
      using (bucket_id = 'hr-documents' and public.has_hr_access((string_to_array(name, '/'))[1]::uuid, 'use'))$q$;
  end if;

  -- Which workspace a person belongs to. Only a workspace of the same organisation.
  if to_regclass('public.hr_person_workspaces') is not null and to_regclass('public.workspaces') is not null then
    execute 'drop policy if exists hr_area_person_workspaces_add on public.hr_person_workspaces';
    execute $q$create policy hr_area_person_workspaces_add on public.hr_person_workspaces for insert to authenticated
      with check (
        public.has_hr_access(organization_id, 'use')
        and exists (select 1 from public.workspaces w where w.workspace_id = hr_person_workspaces.workspace_id and w.organization_id = hr_person_workspaces.organization_id)
      )$q$;
    execute 'drop policy if exists hr_area_person_workspaces_change on public.hr_person_workspaces';
    execute $q$create policy hr_area_person_workspaces_change on public.hr_person_workspaces for update to authenticated
      using (public.has_hr_access(organization_id, 'use'))
      with check (
        public.has_hr_access(organization_id, 'use')
        and exists (select 1 from public.workspaces w where w.workspace_id = hr_person_workspaces.workspace_id and w.organization_id = hr_person_workspaces.organization_id)
      )$q$;
    execute 'drop policy if exists hr_area_person_workspaces_remove on public.hr_person_workspaces';
    execute $q$create policy hr_area_person_workspaces_remove on public.hr_person_workspaces for delete to authenticated
      using (public.has_hr_access(organization_id, 'use'))$q$;
  end if;

  -- ── Everything in HR ("manage") ───────────────────────────────────────────

  -- Employee details. They hold pay rates and the last digits of bank and tax numbers: "manage" only.
  if to_regclass('public.employee_profiles') is not null then
    execute 'drop policy if exists hr_area_profiles_read on public.employee_profiles';
    execute $q$create policy hr_area_profiles_read on public.employee_profiles for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_profiles_add on public.employee_profiles';
    execute $q$create policy hr_area_profiles_add on public.employee_profiles for insert to authenticated
      with check (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_profiles_change on public.employee_profiles';
    execute $q$create policy hr_area_profiles_change on public.employee_profiles for update to authenticated
      using (public.has_hr_access(organization_id, 'manage')) with check (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_profiles_remove on public.employee_profiles';
    execute $q$create policy hr_area_profiles_remove on public.employee_profiles for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
  end if;

  -- Expenses of everybody: see them, approve or refuse them.
  if to_regclass('public.expenses') is not null then
    execute 'drop policy if exists hr_area_expenses_read on public.expenses';
    execute $q$create policy hr_area_expenses_read on public.expenses for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_expenses_change on public.expenses';
    execute $q$create policy hr_area_expenses_change on public.expenses for update to authenticated
      using (public.has_hr_access(organization_id, 'manage')) with check (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_expenses_remove on public.expenses';
    execute $q$create policy hr_area_expenses_remove on public.expenses for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
  end if;

  -- Income. A row must name a workspace of the same organisation.
  if to_regclass('public.income_entries') is not null and to_regclass('public.workspaces') is not null then
    execute 'drop policy if exists hr_area_income_read on public.income_entries';
    execute $q$create policy hr_area_income_read on public.income_entries for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_income_add on public.income_entries';
    execute $q$create policy hr_area_income_add on public.income_entries for insert to authenticated
      with check (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.workspaces w where w.workspace_id = income_entries.workspace_id and w.organization_id = income_entries.organization_id)
      )$q$;
    execute 'drop policy if exists hr_area_income_change on public.income_entries';
    execute $q$create policy hr_area_income_change on public.income_entries for update to authenticated
      using (public.has_hr_access(organization_id, 'manage'))
      with check (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.workspaces w where w.workspace_id = income_entries.workspace_id and w.organization_id = income_entries.organization_id)
      )$q$;
    execute 'drop policy if exists hr_area_income_remove on public.income_entries';
    execute $q$create policy hr_area_income_remove on public.income_entries for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
  end if;

  -- Payroll: read every run, and work on draft runs. A run that is finalised or paid is not changed here.
  if to_regclass('public.payroll_runs') is not null and to_regclass('public.payroll_items') is not null then
    execute 'drop policy if exists hr_area_runs_read on public.payroll_runs';
    execute $q$create policy hr_area_runs_read on public.payroll_runs for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_runs_add on public.payroll_runs';
    execute $q$create policy hr_area_runs_add on public.payroll_runs for insert to authenticated
      with check (public.has_hr_access(organization_id, 'manage') and status = 'draft')$q$;
    -- Draft before and draft after: the run cannot be finalised or marked paid through this policy.
    execute 'drop policy if exists hr_area_runs_change on public.payroll_runs';
    execute $q$create policy hr_area_runs_change on public.payroll_runs for update to authenticated
      using (public.has_hr_access(organization_id, 'manage') and status = 'draft')
      with check (public.has_hr_access(organization_id, 'manage') and status = 'draft')$q$;
    execute 'drop policy if exists hr_area_runs_remove on public.payroll_runs';
    execute $q$create policy hr_area_runs_remove on public.payroll_runs for delete to authenticated
      using (public.has_hr_access(organization_id, 'manage') and status = 'draft')$q$;

    execute 'drop policy if exists hr_area_items_read on public.payroll_items';
    execute $q$create policy hr_area_items_read on public.payroll_items for select to authenticated
      using (public.has_hr_access(organization_id, 'manage'))$q$;
    execute 'drop policy if exists hr_area_items_add on public.payroll_items';
    execute $q$create policy hr_area_items_add on public.payroll_items for insert to authenticated
      with check (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_items.run_id and r.organization_id = payroll_items.organization_id and r.status = 'draft')
      )$q$;
    execute 'drop policy if exists hr_area_items_change on public.payroll_items';
    execute $q$create policy hr_area_items_change on public.payroll_items for update to authenticated
      using (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_items.run_id and r.organization_id = payroll_items.organization_id and r.status = 'draft')
      )
      with check (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_items.run_id and r.organization_id = payroll_items.organization_id and r.status = 'draft')
      )$q$;
    execute 'drop policy if exists hr_area_items_remove on public.payroll_items';
    execute $q$create policy hr_area_items_remove on public.payroll_items for delete to authenticated
      using (
        public.has_hr_access(organization_id, 'manage')
        and exists (select 1 from public.payroll_runs r where r.run_id = payroll_items.run_id and r.organization_id = payroll_items.organization_id and r.status = 'draft')
      )$q$;

    -- The figures of a payslip (UK figures, and the pay lines of any country): read
    -- them, and write them for a payslip of the same organisation, run and person
    -- while its run is a draft.
    foreach t in array array['payroll_uk_figures', 'payroll_lines'] loop
      if to_regclass('public.' || t) is not null then
        execute format('drop policy if exists hr_area_%1$s_read on public.%1$I', t);
        execute format('create policy hr_area_%1$s_read on public.%1$I for select to authenticated using (public.has_hr_access(organization_id, ''manage''))', t);
        execute format('drop policy if exists hr_area_%1$s_add on public.%1$I', t);
        execute format($f$create policy hr_area_%1$s_add on public.%1$I for insert to authenticated
          with check (
            public.has_hr_access(organization_id, 'manage')
            and exists (
              select 1 from public.payroll_items i join public.payroll_runs r on r.run_id = i.run_id
              where i.item_id = %1$I.item_id and i.organization_id = %1$I.organization_id and i.run_id = %1$I.run_id and i.user_id = %1$I.user_id and r.status = 'draft'
            )
          )$f$, t);
        execute format('drop policy if exists hr_area_%1$s_change on public.%1$I', t);
        execute format($f$create policy hr_area_%1$s_change on public.%1$I for update to authenticated
          using (public.has_hr_access(organization_id, 'manage'))
          with check (
            public.has_hr_access(organization_id, 'manage')
            and exists (
              select 1 from public.payroll_items i join public.payroll_runs r on r.run_id = i.run_id
              where i.item_id = %1$I.item_id and i.organization_id = %1$I.organization_id and i.run_id = %1$I.run_id and i.user_id = %1$I.user_id and r.status = 'draft'
            )
          )$f$, t);
        execute format('drop policy if exists hr_area_%1$s_remove on public.%1$I', t);
        execute format($f$create policy hr_area_%1$s_remove on public.%1$I for delete to authenticated
          using (
            public.has_hr_access(organization_id, 'manage')
            and exists (select 1 from public.payroll_runs r where r.run_id = %1$I.run_id and r.status = 'draft')
          )$f$, t);
      end if;
    end loop;
  end if;
end
$do$;

-- Tell the API about the new function and policies straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 224_hr_area_access.sql ▲▲▲

-- ▼▼▼ 225_clock_never_closes_by_itself.sql ▼▼▼

-- 225_clock_never_closes_by_itself.sql
-- The clock stops only when the person clocks out.
--
-- A shift was closed for the person by a job in the database: after 9 hours
-- at first (migrations 087 and 177), then after 24 hours (migration 218).
-- People who work long or forget the button found themselves clocked out, and
-- their hours cut. The owner asked for no limit at all.
--
-- This takes the job away. Nothing closes a shift any more except the person
-- (Clock out) or somebody who may put time entries right (the owner, or a
-- member the owner gave all of HR to).
--
-- The function that did the closing could also be run by any signed-in
-- person, for every organisation, with any number of hours: with 0 it would
-- have clocked everybody out. Nobody but the server may run it now.
--
-- Shifts that were closed before stay as they are (auto_closed = true).
--
-- Safe to run more than once.

do $do$
begin
  -- Without pg_cron there never was a job, and there is nothing to take away.
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid)
      from cron.job
      where jobname in ('close_stale_time_entries_hourly', 'close-stale-time-entries');
  end if;

  if to_regprocedure('public.close_stale_time_entries(integer)') is not null then
    execute 'revoke all on function public.close_stale_time_entries(integer) from public, anon, authenticated';
    execute 'grant execute on function public.close_stale_time_entries(integer) to service_role';
    execute $c$comment on function public.close_stale_time_entries(integer) is
      'Not run by any job since migration 225: the clock stops only when the person clocks out. Kept for the server only.'$c$;
  end if;
end
$do$;

-- ▲▲▲ 225_clock_never_closes_by_itself.sql ▲▲▲

-- ▼▼▼ 226_lead_searches.sql ▼▼▼

-- 226_lead_searches.sql
-- Saved searches of Find leads, and finding leads by itself.
--
-- A search on Find leads was gone as soon as the page was left: the same
-- titles, places and company sizes had to be typed again every time.
--
--   crm_lead_searches   one row for a search somebody saved in a workspace:
--                       its name and its filters (the same shape the page
--                       sends to the server), and the settings for running it
--                       by itself: on or off, how many new people a day at
--                       most, the category they are put in
--
-- Running a search by itself spends Apollo credits (1 for each person added),
-- so it is off unless switched on, and a day's number is small and capped.
-- What a run did last is written on the row.
--
-- Who can read and write it: the organisation's owner and admins, the same
-- people who can find leads at all. A row must name a workspace of the same
-- organisation.
--
-- Safe to run more than once. It changes nothing when the workspaces table
-- has not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.workspaces') is null or to_regprocedure('public.is_org_admin_or_owner(uuid)') is null then
    raise notice 'The workspaces are not there yet: run the earlier files first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.crm_lead_searches (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      workspace_id uuid not null,
      name text not null check (char_length(btrim(name)) between 1 and 80),
      filters jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object' and pg_column_size(filters) < 20000),
      -- Finding leads by itself. Off unless somebody switches it on.
      auto_enabled boolean not null default false,
      auto_daily_limit integer not null default 10 check (auto_daily_limit between 1 and 50),
      auto_category text not null default '' check (char_length(auto_category) <= 80),
      last_run_at timestamptz,
      last_run_added integer not null default 0 check (last_run_added >= 0),
      last_run_note text not null default '' check (char_length(last_run_note) <= 300),
      total_added integer not null default 0 check (total_added >= 0),
      created_by uuid default auth.uid(),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $q$;
  -- A workspace has a search of one name once, whatever the capitals.
  execute 'create unique index if not exists idx_crm_lead_searches_name on public.crm_lead_searches(workspace_id, lower(btrim(name)))';
  execute 'create index if not exists idx_crm_lead_searches_auto on public.crm_lead_searches(auto_enabled, last_run_at) where auto_enabled';

  execute 'alter table public.crm_lead_searches enable row level security';
  execute 'revoke all on public.crm_lead_searches from public, anon';
  execute 'grant select, insert, update, delete on public.crm_lead_searches to authenticated';
  execute 'grant all on public.crm_lead_searches to service_role';

  execute 'drop policy if exists crm_lead_searches_read on public.crm_lead_searches';
  execute $q$
    create policy crm_lead_searches_read on public.crm_lead_searches for select to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;

  execute 'drop policy if exists crm_lead_searches_add on public.crm_lead_searches';
  execute $q$
    create policy crm_lead_searches_add on public.crm_lead_searches for insert to authenticated
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (select 1 from public.workspaces w where w.workspace_id = crm_lead_searches.workspace_id and w.organization_id = crm_lead_searches.organization_id)
      )
  $q$;

  execute 'drop policy if exists crm_lead_searches_change on public.crm_lead_searches';
  execute $q$
    create policy crm_lead_searches_change on public.crm_lead_searches for update to authenticated
      using (public.is_org_admin_or_owner(organization_id))
      with check (
        public.is_org_admin_or_owner(organization_id)
        and exists (select 1 from public.workspaces w where w.workspace_id = crm_lead_searches.workspace_id and w.organization_id = crm_lead_searches.organization_id)
      )
  $q$;

  execute 'drop policy if exists crm_lead_searches_remove on public.crm_lead_searches';
  execute $q$
    create policy crm_lead_searches_remove on public.crm_lead_searches for delete to authenticated
      using (public.is_org_admin_or_owner(organization_id))
  $q$;
end
$do$;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 226_lead_searches.sql ▲▲▲

-- ▼▼▼ 227_crm_note_attachments.sql ▼▼▼

-- 227_crm_note_attachments.sql
-- Files on CRM notes: pictures, PDFs, documents, any kind of file.
--
-- A note on a lead, a company or a deal could hold words only. A photo of a
-- whiteboard, a signed form or a client's brief had nowhere to go.
--
--   crm_note_attachments   one row for a file on a note: its name, kind, size
--                          and where it is kept
--   crm-files              a private store for the files. They are opened
--                          through links that run out after a few minutes,
--                          never through a public address.
--
-- Who can see and add them: the same people who can see the note (the people
-- of the organisation). A file must be on a note of the same organisation.
-- The rows go with their note; the page takes the files out of the store
-- when it deletes a note.
--
-- Path of a file in the store: <organization_id>/<note_id>/<random>-<file name>
--
-- Safe to run more than once. It changes nothing when the notes table has not
-- been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_notes') is null or to_regprocedure('public.is_org_member(uuid)') is null then
    raise notice 'The CRM notes are not there yet: run 144_crm_hub_schema.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.crm_note_attachments (
      id uuid primary key default gen_random_uuid(),
      note_id uuid not null references public.crm_notes(id) on delete cascade,
      organization_id uuid not null,
      file_name text not null check (char_length(btrim(file_name)) between 1 and 200),
      file_type text not null default 'application/octet-stream' check (char_length(file_type) <= 120),
      file_size bigint not null default 0 check (file_size between 0 and 26214400),
      storage_path text not null check (char_length(storage_path) between 1 and 500),
      uploaded_by uuid default auth.uid(),
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_crm_note_attachments_note on public.crm_note_attachments(note_id, created_at)';
  execute 'create unique index if not exists idx_crm_note_attachments_path on public.crm_note_attachments(storage_path)';

  execute 'alter table public.crm_note_attachments enable row level security';
  execute 'revoke all on public.crm_note_attachments from public, anon';
  execute 'grant select, insert, delete on public.crm_note_attachments to authenticated';
  execute 'grant all on public.crm_note_attachments to service_role';

  execute 'drop policy if exists crm_note_attachments_read on public.crm_note_attachments';
  execute $q$
    create policy crm_note_attachments_read on public.crm_note_attachments for select to authenticated
      using (public.is_org_member(organization_id))
  $q$;

  -- On a note of the same organisation, kept under that organisation's and that note's folder.
  execute 'drop policy if exists crm_note_attachments_add on public.crm_note_attachments';
  execute $q$
    create policy crm_note_attachments_add on public.crm_note_attachments for insert to authenticated
      with check (
        public.is_org_member(organization_id)
        and exists (select 1 from public.crm_notes n where n.id = crm_note_attachments.note_id and n.organization_id = crm_note_attachments.organization_id)
        and storage_path like (organization_id::text || '/' || note_id::text || '/%')
      )
  $q$;

  execute 'drop policy if exists crm_note_attachments_remove on public.crm_note_attachments';
  execute $q$
    create policy crm_note_attachments_remove on public.crm_note_attachments for delete to authenticated
      using (public.is_org_member(organization_id))
  $q$;

  -- The organisation a stored file belongs to, from the first folder of its path. Null for a path that names none.
  execute $q$
    create or replace function public.crm_file_org(p_name text)
    returns uuid
    language sql
    immutable
    as $f$
      select case
        when split_part(p_name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          then split_part(p_name, '/', 1)::uuid
        else null
      end
    $f$
  $q$;

  if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
    -- Private, 25 MB a file.
    execute $q$
      insert into storage.buckets (id, name, public, file_size_limit)
        values ('crm-files', 'crm-files', false, 26214400)
        on conflict (id) do update set public = false, file_size_limit = 26214400
    $q$;

    execute 'drop policy if exists crm_files_read on storage.objects';
    execute $q$
      create policy crm_files_read on storage.objects for select to authenticated
        using (bucket_id = 'crm-files' and public.is_org_member(public.crm_file_org(name)))
    $q$;
    execute 'drop policy if exists crm_files_write on storage.objects';
    execute $q$
      create policy crm_files_write on storage.objects for insert to authenticated
        with check (bucket_id = 'crm-files' and public.is_org_member(public.crm_file_org(name)))
    $q$;
    execute 'drop policy if exists crm_files_delete on storage.objects';
    execute $q$
      create policy crm_files_delete on storage.objects for delete to authenticated
        using (bucket_id = 'crm-files' and public.is_org_member(public.crm_file_org(name)))
    $q$;
  end if;
end
$do$;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 227_crm_note_attachments.sql ▲▲▲

-- ▼▼▼ 228_credits.sql ▼▼▼

-- 228_credits.sql
-- Credits: the wallet a team pays its paid actions from.
--
-- Some actions cost the site money at an outside provider (AI, calls, finding
-- leads, AI pictures and video). A plan gives a team a number of credits each
-- month; credits pay for those actions; more can be bought as top-ups.
--
--   credit_settings       one row: whether an action is refused when the team
--                         cannot pay for it (off until top-ups can be bought)
--   credit_costs          what one unit of each action costs, in credits
--   credit_plan_amounts   how many credits each plan gives each month
--   credit_wallets        one row for each paying account (the owner of an
--                         organisation): plan credits and top-up credits
--   credit_ledger         every credit that came in or went out, and why
--
-- Whose wallet: the owner's. Everybody in the owner's team spends from it.
--
-- Plan credits are set to the plan's number at the start of each month of the
-- plan; what is left is not carried over. Top-up credits never run out and are
-- spent only when the plan credits are gone.
--
-- Nothing here can be reached from the browser, except my_credits(), which
-- lets a signed-in person read their own team's balance and the costs. Credits
-- leave a wallet in one way only: credits_spend(), called by the server.
--
-- A cost or a plan amount that was changed by hand is kept: the rows are only
-- added when they are missing.
--
-- Safe to run more than once. It changes nothing when the organisations and
-- subscriptions tables have not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.organizations') is null or to_regclass('public.subscriptions') is null then
    raise notice 'The organisations or the subscriptions are not there yet: credits were not set up. Run this file again later.';
    return;
  end if;

  execute $q$
    create table if not exists public.credit_settings (
      id integer primary key default 1 check (id = 1),
      enforce boolean not null default false
    )
  $q$;
  execute $q$
    create table if not exists public.credit_costs (
      action text primary key,
      credits numeric(10,2) not null check (credits >= 0)
    )
  $q$;
  execute $q$
    create table if not exists public.credit_plan_amounts (
      tier text primary key,
      credits numeric(14,2) not null check (credits >= 0)
    )
  $q$;
  execute $q$
    create table if not exists public.credit_wallets (
      owner_id uuid primary key,
      plan_credits numeric(14,2) not null default 0 check (plan_credits >= 0),
      topup_credits numeric(14,2) not null default 0 check (topup_credits >= 0),
      plan_tier text,
      plan_grant numeric(14,2) not null default 0,
      period_start timestamptz,
      period_end timestamptz,
      unlimited boolean not null default false,
      updated_at timestamptz not null default now()
    )
  $q$;
  execute $q$
    create table if not exists public.credit_ledger (
      id uuid primary key default gen_random_uuid(),
      owner_id uuid not null,
      organization_id uuid,
      workspace_id uuid,
      user_id uuid,
      kind text not null check (kind in ('spend', 'refund', 'grant', 'expire')),
      action text,
      units numeric(14,2),
      credits numeric(14,2) not null,
      plan_delta numeric(14,2) not null default 0,
      topup_delta numeric(14,2) not null default 0,
      owed numeric(14,2) not null default 0,
      ref text,
      note text,
      created_at timestamptz not null default now()
    )
  $q$;
  execute $q$create unique index if not exists idx_credit_ledger_spend_ref on public.credit_ledger(ref) where kind = 'spend' and ref is not null$q$;
  execute $q$create unique index if not exists idx_credit_ledger_refund_ref on public.credit_ledger(ref) where kind = 'refund' and ref is not null$q$;
  execute $q$create unique index if not exists idx_credit_ledger_grant_ref on public.credit_ledger(ref) where kind = 'grant' and ref is not null$q$;
  execute 'create index if not exists idx_credit_ledger_owner on public.credit_ledger(owner_id, created_at desc)';

  execute 'alter table public.credit_settings enable row level security';
  execute 'alter table public.credit_costs enable row level security';
  execute 'alter table public.credit_plan_amounts enable row level security';
  execute 'alter table public.credit_wallets enable row level security';
  execute 'alter table public.credit_ledger enable row level security';
  execute 'revoke all on public.credit_settings, public.credit_costs, public.credit_plan_amounts, public.credit_wallets, public.credit_ledger from public, anon, authenticated';
  execute 'grant all on public.credit_settings, public.credit_costs, public.credit_plan_amounts, public.credit_wallets, public.credit_ledger to service_role';

  execute 'insert into public.credit_settings (id, enforce) values (1, false) on conflict (id) do nothing';
  execute $q$
    insert into public.credit_costs (action, credits) values
      ('ai_short', 4),
      ('ai_big', 30),
      ('ai_agent_step', 6),
      ('meeting_minute', 1),
      ('email_sent', 0.1),
      ('email_check', 1),
      ('lead_found', 40),
      ('call_minute_home', 5),
      ('call_minute_abroad', 10),
      ('social_post', 1),
      ('social_ai', 4),
      ('social_research', 20),
      ('social_picture', 10),
      ('social_video_second', 20),
      ('phone_number_month_us', 300),
      ('phone_number_month_uk', 500)
    on conflict (action) do nothing
  $q$;
  execute $q$
    insert into public.credit_plan_amounts (tier, credits) values
      ('starter', 50), ('basic', 1000), ('advanced', 5000), ('premium', 15000), ('trial', 500)
    on conflict (tier) do nothing
  $q$;
end
$do$;

-- Whose wallet pays: the owner of the organisation; or of the workspace's
-- organisation; or, for a person, of the organisation they belong to. A person
-- in no organisation pays themselves. Null when nothing was given.
--
-- "Belong to" is decided by the organisation, never by the person: they own
-- it, or its own list of members has them (not removed, and not only invited).
-- p_org and p_workspace are trusted: only the server can call this.
create or replace function public.credit_owner(p_org uuid, p_workspace uuid, p_user uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_org text;
begin
  if p_org is not null then
    select o.owner_id::text::uuid into v_owner from public.organizations o
      where o.organization_id::text = p_org::text and o.owner_id is not null limit 1;
    if v_owner is not null then return v_owner; end if;
  end if;

  if p_workspace is not null and to_regclass('public.workspaces') is not null then
    select o.owner_id::text::uuid into v_owner
      from public.workspaces w
      join public.organizations o on o.organization_id::text = w.organization_id::text
      where w.workspace_id::text = p_workspace::text and o.owner_id is not null limit 1;
    if v_owner is not null then return v_owner; end if;
  end if;

  if p_user is null then return null; end if;

  -- The organisation the person's profile names, but only when they really are
  -- in it. The profile row is the person's own to write: on its word alone,
  -- anybody could name another team and spend that team's credits.
  if to_regclass('public.user_profiles') is not null then
    select replace(up.organization_id::text, 'local-', '') into v_org
      from public.user_profiles up where up.id::text = p_user::text limit 1;
    if v_org is not null and v_org <> '' then
      select o.owner_id::text::uuid into v_owner from public.organizations o
        where o.organization_id::text = v_org and o.owner_id is not null
          and (
            o.owner_id::text = p_user::text
            or exists (
              select 1
              from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
              where m->>'userId' = p_user::text and coalesce(m->>'status', 'active') not in ('removed', 'invited')
            )
          )
        limit 1;
      if v_owner is not null then return v_owner; end if;
    end if;
  end if;

  if exists (select 1 from public.organizations o where o.owner_id::text = p_user::text) then
    return p_user;
  end if;

  select o.owner_id::text::uuid into v_owner
    from public.organizations o
    where o.owner_id is not null
      and exists (
        select 1
        from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
        where m->>'userId' = p_user::text and coalesce(m->>'status', 'active') not in ('removed', 'invited')
      )
    order by o.created_at asc
    limit 1;
  return coalesce(v_owner, p_user);
end
$$;

-- The plan an account is on right now, as far as credits go. A trial whose
-- last day has passed, a cancelled plan and no plan at all are Starter.
create or replace function public.credit_tier(p_owner uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v record;
begin
  select s.status, s.plan, s.trial_ends_at into v
    from public.subscriptions s where s.user_id::text = p_owner::text limit 1;
  if not found then return 'starter'; end if;
  if v.status = 'trial' and v.trial_ends_at is not null and v.trial_ends_at > now() then return 'trial'; end if;
  if v.status = 'active' and v.plan in ('basic', 'advanced', 'premium') then return v.plan; end if;
  return 'starter';
end
$$;

-- Makes the wallet when it is missing, and starts a new month when the old
-- one is over or the plan has changed: plan credits are set to the plan's
-- number, what was left of them is written off. Top-up credits are not touched.
create or replace function public.credits_refresh(p_owner uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_w public.credit_wallets%rowtype;
  v_sub record;
  v_has boolean;
  v_tier text;
  v_unlimited boolean;
  v_amount numeric;
  v_end timestamptz;
begin
  if p_owner is null then return; end if;
  insert into public.credit_wallets (owner_id) values (p_owner) on conflict (owner_id) do nothing;
  select * into v_w from public.credit_wallets where owner_id = p_owner for update;

  select s.status, s.trial_ends_at, s.current_period_end, s.stripe_subscription_id into v_sub
    from public.subscriptions s where s.user_id::text = p_owner::text limit 1;
  v_has := found;
  v_tier := public.credit_tier(p_owner);

  -- Lifetime access: an active plan that was given, not bought, with an end far away.
  v_unlimited := v_has and v_sub.status = 'active' and v_sub.stripe_subscription_id is null
                 and v_sub.current_period_end is not null and v_sub.current_period_end > timestamptz '2090-01-01';
  if v_w.unlimited is distinct from v_unlimited then
    update public.credit_wallets set unlimited = v_unlimited, updated_at = now() where owner_id = p_owner;
  end if;

  if v_w.plan_tier is distinct from v_tier or v_w.period_end is null or v_w.period_end <= now() then
    select c.credits into v_amount from public.credit_plan_amounts c where c.tier = v_tier;
    v_amount := coalesce(v_amount, 0);

    if v_w.plan_credits > 0 then
      insert into public.credit_ledger (owner_id, kind, credits, plan_delta, note)
        values (p_owner, 'expire', -v_w.plan_credits, -v_w.plan_credits, 'Plan credits that were not used');
    end if;

    if v_tier = 'trial' then
      v_end := v_sub.trial_ends_at;
    elsif v_has and v_sub.current_period_end is not null and v_sub.current_period_end > now() then
      v_end := least(now() + interval '1 month', v_sub.current_period_end);
    else
      v_end := now() + interval '1 month';
    end if;

    update public.credit_wallets
      set plan_credits = v_amount, plan_grant = v_amount, plan_tier = v_tier,
          period_start = now(), period_end = v_end, updated_at = now()
      where owner_id = p_owner;
    insert into public.credit_ledger (owner_id, kind, credits, plan_delta, note)
      values (p_owner, 'grant', v_amount, v_amount, 'Plan credits: ' || v_tier);
  end if;
end
$$;

-- The one way credits leave a wallet.
--
--   p_mode 'charge'  before an action: takes the credits, or refuses (ok false,
--                    nothing taken) when the team cannot pay and refusing is on
--          'settle'  for use that has already happened (the minutes of a call):
--                    takes what is there and writes down the rest as owed
--          'check'   takes nothing: says whether a charge would go through
--
-- One event is charged once: a second call with the same p_ref changes nothing.
create or replace function public.credits_spend(
  p_org uuid, p_workspace uuid, p_user uuid, p_action text, p_units numeric, p_ref text, p_note text, p_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_enforce boolean;
  v_unit numeric;
  v_cost numeric;
  v_w public.credit_wallets%rowtype;
  v_balance numeric;
  v_take numeric;
  v_plan numeric;
  v_top numeric;
  v_owed numeric;
begin
  if p_mode is null or p_mode not in ('charge', 'settle', 'check') then
    raise exception 'unknown credit mode %', p_mode;
  end if;
  v_enforce := coalesce((select s.enforce from public.credit_settings s where s.id = 1), false);

  v_owner := public.credit_owner(p_org, p_workspace, p_user);
  if v_owner is null then
    return jsonb_build_object('ok', true, 'charged', 0, 'owed', 0, 'balance', null, 'enforced', v_enforce, 'repeat', false);
  end if;

  select c.credits into v_unit from public.credit_costs c where c.action = p_action;
  if not found then
    raise exception 'unknown credit action %', p_action;
  end if;
  v_cost := round(coalesce(p_units, 1) * v_unit, 2);
  if v_cost <= 0 then
    return jsonb_build_object('ok', true, 'charged', 0, 'owed', 0, 'balance', null, 'enforced', v_enforce, 'repeat', false);
  end if;

  perform public.credits_refresh(v_owner);
  select * into v_w from public.credit_wallets where owner_id = v_owner for update;
  v_balance := v_w.plan_credits + v_w.topup_credits;

  if p_mode = 'check' then
    return jsonb_build_object('ok', v_w.unlimited or not v_enforce or v_balance >= v_cost,
                              'charged', 0, 'owed', 0, 'balance', v_balance, 'enforced', v_enforce, 'repeat', false);
  end if;

  -- The wallet is locked from here on, so two reports of one event cannot both get past this.
  if p_ref is not null and exists (select 1 from public.credit_ledger l where l.ref = p_ref and l.kind = 'spend') then
    return jsonb_build_object('ok', true, 'charged', 0, 'owed', 0, 'balance', v_balance, 'enforced', v_enforce, 'repeat', true);
  end if;

  if v_w.unlimited then
    insert into public.credit_ledger (owner_id, organization_id, workspace_id, user_id, kind, action, units, credits, ref, note)
      values (v_owner, p_org, p_workspace, p_user, 'spend', p_action, coalesce(p_units, 1), -v_cost, p_ref, p_note);
    return jsonb_build_object('ok', true, 'charged', v_cost, 'owed', 0, 'balance', v_balance, 'enforced', v_enforce, 'repeat', false);
  end if;

  if p_mode = 'charge' and v_enforce and v_balance < v_cost then
    return jsonb_build_object('ok', false, 'charged', 0, 'owed', 0, 'balance', v_balance, 'enforced', v_enforce, 'repeat', false);
  end if;

  v_take := least(v_cost, v_balance);
  v_plan := least(v_take, v_w.plan_credits);
  v_top := v_take - v_plan;
  v_owed := v_cost - v_take;

  update public.credit_wallets
    set plan_credits = plan_credits - v_plan, topup_credits = topup_credits - v_top, updated_at = now()
    where owner_id = v_owner;
  insert into public.credit_ledger (owner_id, organization_id, workspace_id, user_id, kind, action, units, credits, plan_delta, topup_delta, owed, ref, note)
    values (v_owner, p_org, p_workspace, p_user, 'spend', p_action, coalesce(p_units, 1), -v_take, -v_plan, -v_top, v_owed, p_ref, p_note);

  return jsonb_build_object('ok', true, 'charged', v_take, 'owed', v_owed, 'balance', v_balance - v_take, 'enforced', v_enforce, 'repeat', false);
end
$$;

-- Gives back what one spend took, once: for an action that failed after it was
-- charged. Top-up credits always come back. Plan credits come back only when
-- the spend was in the month the wallet is in now (last month's are gone anyway).
create or replace function public.credits_refund(p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_s public.credit_ledger%rowtype;
  v_w public.credit_wallets%rowtype;
  v_plan numeric;
  v_top numeric;
begin
  if p_ref is null then return jsonb_build_object('ok', true, 'refunded', 0); end if;
  select * into v_s from public.credit_ledger l where l.ref = p_ref and l.kind = 'spend';
  if not found then return jsonb_build_object('ok', true, 'refunded', 0); end if;

  perform public.credits_refresh(v_s.owner_id);
  select * into v_w from public.credit_wallets where owner_id = v_s.owner_id for update;
  if exists (select 1 from public.credit_ledger l where l.ref = p_ref and l.kind = 'refund') then
    return jsonb_build_object('ok', true, 'refunded', 0);
  end if;

  v_top := -v_s.topup_delta;
  v_plan := case when v_w.period_start is not null and v_s.created_at >= v_w.period_start then -v_s.plan_delta else 0 end;

  update public.credit_wallets
    set plan_credits = plan_credits + v_plan, topup_credits = topup_credits + v_top, updated_at = now()
    where owner_id = v_s.owner_id;
  insert into public.credit_ledger (owner_id, organization_id, workspace_id, user_id, kind, action, units, credits, plan_delta, topup_delta, ref, note)
    values (v_s.owner_id, v_s.organization_id, v_s.workspace_id, v_s.user_id, 'refund', v_s.action, v_s.units, v_plan + v_top, v_plan, v_top, p_ref, 'The action did not go through');

  return jsonb_build_object('ok', true, 'refunded', v_plan + v_top);
end
$$;

-- Adds bought credits to a wallet, once for each purchase (p_ref).
create or replace function public.credits_grant_topup(p_owner uuid, p_credits numeric, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_owner is null or p_credits is null or p_credits <= 0 or p_ref is null or p_ref = '' then
    raise exception 'a top-up needs an owner, a number of credits above zero and a reference';
  end if;
  perform public.credits_refresh(p_owner);
  perform 1 from public.credit_wallets where owner_id = p_owner for update;
  if exists (select 1 from public.credit_ledger l where l.ref = p_ref and l.kind = 'grant') then
    return jsonb_build_object('ok', true, 'repeat', true);
  end if;
  update public.credit_wallets set topup_credits = topup_credits + round(p_credits, 2), updated_at = now() where owner_id = p_owner;
  insert into public.credit_ledger (owner_id, kind, credits, topup_delta, ref, note)
    values (p_owner, 'grant', round(p_credits, 2), round(p_credits, 2), p_ref, 'Top-up');
  return jsonb_build_object('ok', true, 'repeat', false);
end
$$;

-- For the page: the balance of the signed-in person's team, and what things cost.
create or replace function public.my_credits()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_w public.credit_wallets%rowtype;
begin
  if v_uid is null then return null; end if;
  v_owner := public.credit_owner(null, null, v_uid);
  perform public.credits_refresh(v_owner);
  select * into v_w from public.credit_wallets where owner_id = v_owner;
  return jsonb_build_object(
    'plan', v_w.plan_credits,
    'topup', v_w.topup_credits,
    'balance', v_w.plan_credits + v_w.topup_credits,
    'planGrant', v_w.plan_grant,
    'periodEnd', v_w.period_end,
    'tier', v_w.plan_tier,
    'unlimited', v_w.unlimited,
    'enforced', coalesce((select s.enforce from public.credit_settings s where s.id = 1), false),
    'costs', coalesce((select jsonb_object_agg(c.action, c.credits) from public.credit_costs c), '{}'::jsonb)
  );
end
$$;

revoke all on function public.credit_owner(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.credit_tier(uuid) from public, anon, authenticated;
revoke all on function public.credits_refresh(uuid) from public, anon, authenticated;
revoke all on function public.credits_spend(uuid, uuid, uuid, text, numeric, text, text, text) from public, anon, authenticated;
revoke all on function public.credits_refund(text) from public, anon, authenticated;
revoke all on function public.credits_grant_topup(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.my_credits() from public, anon;
grant execute on function public.credit_owner(uuid, uuid, uuid) to service_role;
grant execute on function public.credit_tier(uuid) to service_role;
grant execute on function public.credits_refresh(uuid) to service_role;
grant execute on function public.credits_spend(uuid, uuid, uuid, text, numeric, text, text, text) to service_role;
grant execute on function public.credits_refund(text) to service_role;
grant execute on function public.credits_grant_topup(uuid, numeric, text) to service_role;
grant execute on function public.my_credits() to authenticated, service_role;

notify pgrst, 'reload schema';

-- ▲▲▲ 228_credits.sql ▲▲▲

-- ▼▼▼ 229_subscriptions_server_owned.sql ▼▼▼

-- 229_subscriptions_server_owned.sql
-- The subscription row belongs to the server.
--
-- Until now a signed-in person could insert and change their own row in
-- `subscriptions` straight from the browser (the policies of 002). The page
-- only ever used that to start the trial, to end it, to choose the free plan
-- and to switch auto-renew, but nothing stopped a person from writing
-- "premium" there. With credits tied to the plan, that would be free money.
--
-- This file takes the writing away from the browser and gives the page four
-- small functions that decide for themselves:
--
--   subscription_sync()            the row the signed-in person is on. For an
--                                  owner with no row it starts the trial (14
--                                  days of Advanced); a trial whose last day
--                                  has passed becomes Starter. A team member
--                                  gets their owner's row and nothing is written.
--   subscription_choose_starter()  moves the own row to the free plan. Refused
--                                  while a paid plan is running.
--   subscription_set_cancel(bool)  the auto-renew switch on the own row.
--
-- Reading is unchanged: a person their own row, a member their owner's.
-- The payment provider's webhook writes with the service key, as before.
--
-- Safe to run more than once. It changes nothing when the subscriptions table
-- has not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.subscriptions') is null then
    raise notice 'The subscriptions table is not there yet: nothing was changed. Run this file again later.';
    return;
  end if;

  execute 'drop policy if exists "Users can insert own subscription" on public.subscriptions';
  execute 'drop policy if exists "Users can update own subscription" on public.subscriptions';
  execute 'revoke insert, update, delete, truncate on public.subscriptions from public, anon, authenticated';
  execute 'grant all on public.subscriptions to service_role';
end
$do$;

-- Whose plan a person is on: their own, or their organisation owner's.
create or replace function public.subscription_holder(p_user uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user is null then return null; end if;
  if to_regprocedure('public.credit_owner(uuid,uuid,uuid)') is null then return p_user; end if;
  return coalesce(public.credit_owner(null, null, p_user), p_user);
end
$$;

create or replace function public.subscription_sync()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_holder uuid;
  v_row public.subscriptions%rowtype;
begin
  if v_uid is null then return null; end if;
  v_holder := public.subscription_holder(v_uid);

  -- A team member: the owner's row, as it is. Only the owner's own visit changes it.
  if v_holder <> v_uid then
    select * into v_row from public.subscriptions s where s.user_id::text = v_holder::text limit 1;
    if not found then return null; end if;
    return to_jsonb(v_row);
  end if;

  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1 for update;

  if not found then
    insert into public.subscriptions (user_id, status, plan, billing_cycle, trial_starts_at, trial_ends_at, cancel_at_period_end)
      values (v_uid, 'trial', 'advanced', null, now(), now() + interval '14 days', false)
      on conflict (user_id) do nothing;
  elsif v_row.stripe_subscription_id is null and v_row.trial_ends_at is null and (v_row.plan is null or v_row.plan = 'trial') then
    -- A row the database made by itself with its defaults: the trial starts now.
    update public.subscriptions
      set status = 'trial', plan = 'advanced', billing_cycle = null,
          trial_starts_at = now(), trial_ends_at = now() + interval '14 days',
          cancel_at_period_end = false, updated_at = now()
      where user_id::text = v_uid::text;
  elsif v_row.status = 'trial' and v_row.trial_ends_at is not null and v_row.trial_ends_at <= now() then
    update public.subscriptions set status = 'starter', plan = 'starter', updated_at = now()
      where user_id::text = v_uid::text;
  end if;

  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1;
  if not found then return null; end if;
  return to_jsonb(v_row);
end
$$;

create or replace function public.subscription_choose_starter()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.subscriptions%rowtype;
begin
  if v_uid is null then return null; end if;
  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1 for update;
  if found then
    if v_row.stripe_subscription_id is not null and v_row.status = 'active' then
      raise exception 'active_subscription';
    end if;
    update public.subscriptions
      set status = 'starter', plan = 'starter', billing_cycle = null, cancel_at_period_end = false, updated_at = now()
      where user_id::text = v_uid::text;
  else
    insert into public.subscriptions (user_id, status, plan, billing_cycle, cancel_at_period_end)
      values (v_uid, 'starter', 'starter', null, false)
      on conflict (user_id) do nothing;
  end if;
  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1;
  return to_jsonb(v_row);
end
$$;

create or replace function public.subscription_set_cancel(p_cancel boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then return; end if;
  update public.subscriptions set cancel_at_period_end = coalesce(p_cancel, false), updated_at = now()
    where user_id::text = v_uid::text;
end
$$;

revoke all on function public.subscription_holder(uuid) from public, anon, authenticated;
revoke all on function public.subscription_sync() from public, anon;
revoke all on function public.subscription_choose_starter() from public, anon;
revoke all on function public.subscription_set_cancel(boolean) from public, anon;
grant execute on function public.subscription_holder(uuid) to service_role;
grant execute on function public.subscription_sync() to authenticated, service_role;
grant execute on function public.subscription_choose_starter() to authenticated, service_role;
grant execute on function public.subscription_set_cancel(boolean) to authenticated, service_role;

notify pgrst, 'reload schema';

-- ▲▲▲ 229_subscriptions_server_owned.sql ▲▲▲

-- ▼▼▼ 230_plans_and_seats.sql ▼▼▼

-- 230_plans_and_seats.sql
-- What a plan lets a team have, held by the database: seats, projects and
-- mailboxes. Also extra seats, top-ups, and telling the owner about credits.
--
-- Until now the limits of a plan were looked at by the page only, and the
-- page let the owner and every member through. Here they are rules of the
-- tables themselves, so every way of adding a person, a project or a mailbox
-- meets them.
--
--   plan_limits      seats, projects and mailboxes of each plan (empty = no limit)
--   billing_events   the events the payment provider has sent, so that each is
--                    acted on once however often it is sent
--
-- Nobody who is in a team already is ever removed by a limit. A limit refuses
-- adding only: a team that is over its limit (an old team on the free plan, a
-- plan that was made smaller) can still lose a member or change a role.
--
-- Seats: the owner and everybody in the member lists of the organisations they
-- own, each person once. An invitation that is waiting holds a seat, so that
-- an invited person always finds their seat free. Bought seats
-- (subscriptions.extra_seats) are added to the plan's own.
--
-- An account with lifetime access has no limits.
--
-- Safe to run more than once. A limit that was changed by hand is kept. It
-- changes nothing when the credits of 228 are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.credit_wallets') is null or to_regclass('public.organizations') is null or to_regclass('public.subscriptions') is null then
    raise notice 'Credits (228) are not there yet: plans and seats were not set up. Run 228_credits.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.plan_limits (
      tier text primary key,
      seats integer check (seats is null or seats >= 1),
      projects integer check (projects is null or projects >= 0),
      mailboxes integer check (mailboxes is null or mailboxes >= 0)
    )
  $q$;
  execute $q$
    create table if not exists public.billing_events (
      event_id text primary key,
      kind text,
      created_at timestamptz not null default now()
    )
  $q$;
  -- Each payment for seats, and each ended seat subscription, by its name: counted once.
  execute $q$
    create table if not exists public.seat_grants (
      ref text primary key,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'alter table public.plan_limits enable row level security';
  execute 'alter table public.billing_events enable row level security';
  execute 'alter table public.seat_grants enable row level security';
  execute 'revoke all on public.plan_limits, public.billing_events, public.seat_grants from public, anon, authenticated';
  execute 'grant all on public.plan_limits, public.billing_events, public.seat_grants to service_role';

  execute $q$
    insert into public.plan_limits (tier, seats, projects, mailboxes) values
      ('starter', 2, 3, 0),
      ('basic', 3, null, 1),
      ('advanced', 10, null, 5),
      ('premium', 25, null, 20),
      ('trial', 10, null, 5)
    on conflict (tier) do nothing
  $q$;

  execute 'alter table public.credit_wallets add column if not exists warned_80 boolean not null default false';
  execute 'alter table public.credit_wallets add column if not exists warned_100 boolean not null default false';
end
$do$;

-- The people on an owner's plan: the owner, and everybody in the member lists
-- of the organisations they own, each once. An entry in a member list is what
-- lets a person in, whatever its status says, so every entry is a seat. With
-- p_org, that organisation's list is taken as p_members instead (the list as
-- it is about to be), also when the organisation is new.
create or replace function public.plan_people(p_owner uuid, p_org text default null, p_members jsonb default null)
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  select count(distinct m->>'userId')::integer into v_count
  from (
    select case when p_org is not null and o.organization_id::text = p_org then p_members else o.members end as members
      from public.organizations o
      where o.owner_id::text = p_owner::text
    union all
    select p_members
      where p_org is not null
        and not exists (select 1 from public.organizations o where o.organization_id::text = p_org)
  ) lists,
  jsonb_array_elements(case when jsonb_typeof(lists.members) = 'array' then lists.members else '[]'::jsonb end) m
  where coalesce(m->>'userId', '') not in ('', p_owner::text);
  return coalesce(v_count, 0) + 1;
end
$$;

-- Whether an email address belongs to somebody who is in one of the owner's teams already.
create or replace function public.plan_has_email(p_owner uuid, p_email text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if p_owner is null or v_email = '' then return false; end if;
  return exists (
    select 1
      from public.organizations o,
           jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
      where o.owner_id::text = p_owner::text
        and lower(btrim(coalesce(m->>'email', ''))) = v_email
  );
end
$$;

-- What an owner's plan allows and what is used of it.
create or replace function public.plan_usage(p_owner uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tier text;
  v_seats integer;
  v_projects integer;
  v_mailboxes integer;
  v_extra integer := 0;
  v_unlimited boolean := false;
  v_limit integer;
  v_used integer;
  v_pending integer := 0;
  v_projects_used integer := 0;
  v_mailboxes_used integer := 0;
begin
  if p_owner is null then return null; end if;
  v_tier := public.credit_tier(p_owner);
  select l.seats, l.projects, l.mailboxes into v_seats, v_projects, v_mailboxes from public.plan_limits l where l.tier = v_tier;

  select coalesce(s.extra_seats, 0),
         coalesce(s.status = 'active' and s.stripe_subscription_id is null and s.current_period_end > timestamptz '2090-01-01', false)
    into v_extra, v_unlimited
    from public.subscriptions s where s.user_id::text = p_owner::text limit 1;
  v_extra := greatest(coalesce(v_extra, 0), 0);
  v_unlimited := coalesce(v_unlimited, false);

  if v_unlimited then
    v_seats := null; v_projects := null; v_mailboxes := null;
  end if;
  v_limit := v_seats + v_extra;

  v_used := public.plan_people(p_owner);

  if to_regclass('public.invitations') is not null then
    select count(distinct lower(btrim(i.email)))::integer into v_pending
      from public.invitations i
      join public.organizations o on o.organization_id::text = i.organization_id::text
      where o.owner_id::text = p_owner::text
        and i.status = 'pending'
        and (i.expires_at is null or i.expires_at > now())
        -- Somebody of the team who is asked into one more project has their seat already.
        and not public.plan_has_email(p_owner, i.email);
  end if;
  if to_regclass('public.projects') is not null then
    select count(*)::integer into v_projects_used
      from public.projects p
      join public.organizations o on o.organization_id::text = p.organization_id::text
      where o.owner_id::text = p_owner::text;
  end if;
  if to_regclass('public.email_accounts') is not null then
    select count(*)::integer into v_mailboxes_used
      from public.email_accounts a
      join public.organizations o on o.organization_id::text = a.organization_id::text
      where o.owner_id::text = p_owner::text;
  end if;

  return jsonb_build_object(
    'tier', v_tier,
    'unlimited', v_unlimited,
    'seats', jsonb_build_object(
      'limit', v_limit, 'extra', v_extra, 'used', v_used, 'pending', coalesce(v_pending, 0),
      'left', case when v_limit is null then null else greatest(v_limit - v_used - coalesce(v_pending, 0), 0) end
    ),
    'projects', jsonb_build_object('limit', v_projects, 'used', coalesce(v_projects_used, 0)),
    'mailboxes', jsonb_build_object('limit', v_mailboxes, 'used', coalesce(v_mailboxes_used, 0))
  );
end
$$;

-- The owner of an organisation, or null.
create or replace function public.plan_owner_of(p_organization text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
begin
  if p_organization is null then return null; end if;
  select o.owner_id::text::uuid into v_owner from public.organizations o
    where o.organization_id::text = p_organization and o.owner_id is not null limit 1;
  return v_owner;
end
$$;

-- For the page: the plan of the signed-in person's team, and what is used of it.
create or replace function public.my_plan()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then return null; end if;
  return public.plan_usage(public.credit_owner(null, null, v_uid));
end
$$;

-- For the page, before it asks people in: how many of these addresses would be
-- a new person on the plan (not in the team, not waiting already), each once.
create or replace function public.my_plan_new_people(p_emails text[])
returns integer
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_count integer;
begin
  if v_uid is null or p_emails is null then return 0; end if;
  v_owner := public.credit_owner(null, null, v_uid);
  select count(distinct lower(btrim(e)))::integer into v_count
    from unnest(p_emails) e
    where btrim(coalesce(e, '')) <> ''
      and not public.plan_has_email(v_owner, e)
      and not exists (
        select 1 from public.invitations i
          join public.organizations o on o.organization_id::text = i.organization_id::text
          where o.owner_id::text = v_owner::text
            and i.status = 'pending'
            and (i.expires_at is null or i.expires_at > now())
            and lower(btrim(i.email)) = lower(btrim(e))
      );
  return coalesce(v_count, 0);
end
$$;

-- For somebody who was invited: is that team's plan full? Says yes or no, and nothing else about the team.
create or replace function public.team_is_full(p_organization uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_use jsonb;
begin
  if auth.uid() is null then return false; end if;
  v_owner := public.plan_owner_of(p_organization::text);
  if v_owner is null then return false; end if;
  v_use := public.plan_usage(v_owner);
  if (v_use->'seats'->>'limit') is null then return false; end if;
  return (v_use->'seats'->>'used')::integer >= (v_use->'seats'->>'limit')::integer;
end
$$;

-- ── The rules ────────────────────────────────────────────────────────────

-- A member list may change in any way that does not make the plan's people
-- more than it has seats for: growing past the seats is refused.
create or replace function public.plan_guard_members()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_use jsonb;
  v_limit integer;
  v_before integer;
  v_after integer;
begin
  if new.owner_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.members is not distinct from old.members then return new; end if;
  v_owner := new.owner_id::text::uuid;
  v_use := public.plan_usage(v_owner);
  if (v_use->'seats'->>'limit') is null then return new; end if;
  v_limit := (v_use->'seats'->>'limit')::integer;
  v_before := (v_use->'seats'->>'used')::integer;
  v_after := public.plan_people(v_owner, new.organization_id::text, new.members);
  if v_after > v_before and v_after > v_limit then
    raise exception 'seat_limit' using errcode = 'P0001';
  end if;
  return new;
end
$$;

-- An invitation holds a seat while it waits, so it is refused when none is left.
-- A person holds one seat: asking somebody who waits already, or who is in
-- the team, into one more project is never refused.
create or replace function public.plan_guard_invitation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_use jsonb;
  v_email text := lower(btrim(coalesce(new.email, '')));
begin
  if coalesce(new.status, 'pending') <> 'pending' then return new; end if;
  v_owner := public.plan_owner_of(new.organization_id::text);
  if v_owner is null then return new; end if;
  if v_email <> '' and (
    public.plan_has_email(v_owner, v_email)
    or exists (
      select 1 from public.invitations i
        join public.organizations o on o.organization_id::text = i.organization_id::text
        where o.owner_id::text = v_owner::text
          and i.status = 'pending'
          and (i.expires_at is null or i.expires_at > now())
          and lower(btrim(i.email)) = v_email
    )
  ) then
    return new;
  end if;
  v_use := public.plan_usage(v_owner);
  if (v_use->'seats'->>'limit') is null then return new; end if;
  if (v_use->'seats'->>'used')::integer + (v_use->'seats'->>'pending')::integer + 1 > (v_use->'seats'->>'limit')::integer then
    raise exception 'seat_limit' using errcode = 'P0001';
  end if;
  return new;
end
$$;

-- A project or a mailbox more than the plan allows is refused (tg_argv[0]: which).
create or replace function public.plan_guard_count()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_use jsonb;
  v_what text := tg_argv[0];
begin
  v_owner := public.plan_owner_of(new.organization_id::text);
  if v_owner is null then return new; end if;
  v_use := public.plan_usage(v_owner);
  if (v_use->v_what->>'limit') is null then return new; end if;
  if (v_use->v_what->>'used')::integer >= (v_use->v_what->>'limit')::integer then
    raise exception '%', case v_what when 'projects' then 'project_limit' else 'mailbox_limit' end using errcode = 'P0001';
  end if;
  return new;
end
$$;

do $do$
begin
  if to_regclass('public.plan_limits') is null then return; end if;

  execute 'drop trigger if exists plan_guard_members on public.organizations';
  execute 'create trigger plan_guard_members before insert or update of members on public.organizations for each row execute function public.plan_guard_members()';

  if to_regclass('public.invitations') is not null then
    execute 'drop trigger if exists plan_guard_invitation on public.invitations';
    execute 'create trigger plan_guard_invitation before insert on public.invitations for each row execute function public.plan_guard_invitation()';
  end if;
  if to_regclass('public.projects') is not null then
    execute 'drop trigger if exists plan_guard_projects on public.projects';
    execute $q$create trigger plan_guard_projects before insert on public.projects for each row execute function public.plan_guard_count('projects')$q$;
  end if;
  if to_regclass('public.email_accounts') is not null then
    execute 'drop trigger if exists plan_guard_mailboxes on public.email_accounts';
    execute $q$create trigger plan_guard_mailboxes before insert on public.email_accounts for each row execute function public.plan_guard_count('mailboxes')$q$;
  end if;
end
$do$;

-- ── Bought seats ─────────────────────────────────────────────────────────

-- p_ref names the payment (or the ended seat subscription). With it, the same
-- one is counted once however often the payment provider tells us about it.
drop function if exists public.subscription_add_seats(uuid, integer);
drop function if exists public.subscription_remove_seats(uuid, integer);

create or replace function public.subscription_add_seats(p_user uuid, p_count integer, p_ref text default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now integer;
  v_new integer;
begin
  if p_user is null or p_count is null or p_count < 1 then
    raise exception 'seats need a person and a number above zero';
  end if;
  if coalesce(p_ref, '') <> '' then
    insert into public.seat_grants (ref) values (p_ref) on conflict (ref) do nothing;
    get diagnostics v_new = row_count;
    if v_new = 0 then
      select coalesce(s.extra_seats, 0) into v_now from public.subscriptions s where s.user_id::text = p_user::text limit 1;
      return coalesce(v_now, 0);
    end if;
  end if;
  update public.subscriptions
    set extra_seats = greatest(coalesce(extra_seats, 0), 0) + p_count, updated_at = now()
    where user_id::text = p_user::text
    returning extra_seats into v_now;
  -- Nothing to add them to: said out loud, so the payment is not written off as given.
  if not found and coalesce(p_ref, '') <> '' then
    raise exception 'no plan to add seats to';
  end if;
  return coalesce(v_now, 0);
end
$$;

create or replace function public.subscription_remove_seats(p_user uuid, p_count integer, p_ref text default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now integer;
  v_new integer;
begin
  if p_user is null or p_count is null or p_count < 1 then
    raise exception 'seats need a person and a number above zero';
  end if;
  if coalesce(p_ref, '') <> '' then
    insert into public.seat_grants (ref) values (p_ref) on conflict (ref) do nothing;
    get diagnostics v_new = row_count;
    if v_new = 0 then
      select coalesce(s.extra_seats, 0) into v_now from public.subscriptions s where s.user_id::text = p_user::text limit 1;
      return coalesce(v_now, 0);
    end if;
  end if;
  update public.subscriptions
    set extra_seats = greatest(coalesce(extra_seats, 0) - p_count, 0), updated_at = now()
    where user_id::text = p_user::text
    returning extra_seats into v_now;
  return coalesce(v_now, 0);
end
$$;

-- ── What the payment provider tells us, acted on once ────────────────────

-- Writes an event down as done. True the first time, false ever after.
create or replace function public.billing_event_once(p_id text, p_kind text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_new integer;
begin
  if p_id is null or p_id = '' then return false; end if;
  insert into public.billing_events (event_id, kind) values (p_id, p_kind) on conflict (event_id) do nothing;
  get diagnostics v_new = row_count;
  return v_new > 0;
end
$$;

-- (An earlier draft un-wrote an event that failed. Events are now written down only once they
-- are done, so there is nothing to forget.)
drop function if exists public.billing_event_forget(text);

-- Bought credits, for the team of the person who bought them. Once for each purchase.
create or replace function public.credits_topup_for_user(p_user uuid, p_credits numeric, p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_user is null then raise exception 'a top-up needs the person who bought it'; end if;
  return public.credits_grant_topup(public.credit_owner(null, null, p_user), p_credits, p_ref);
end
$$;

-- ── Telling the owner about their credits ────────────────────────────────

-- Once in a month of the plan when 80% of the plan credits are used, and once
-- when nothing is left at all (plan and top-up). A notice that cannot be
-- written never stands in the way of what was being paid for.
create or replace function public.credit_wallet_notices()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_title text;
  v_message text;
begin
  if new.period_start is distinct from old.period_start then
    new.warned_80 := false;
    new.warned_100 := false;
  end if;
  if new.unlimited then return new; end if;
  if not (new.plan_credits < old.plan_credits or new.topup_credits < old.topup_credits) then return new; end if;

  if not new.warned_80 and new.plan_grant > 0 and (new.plan_grant - new.plan_credits) >= 0.8 * new.plan_grant then
    new.warned_80 := true;
    v_title := '80% of this month''s credits are used';
    v_message := 'Your team has used most of this month''s plan credits. Top up to keep everything running.';
    begin
      if to_regclass('public.notifications') is not null then
        insert into public.notifications (user_id, type, title, message, read, link)
          values (new.owner_id, 'credits', v_title, v_message, false, '/settings?tab=subscription');
      end if;
    exception when others then
      null;
    end;
  end if;

  if not new.warned_100 and new.plan_credits + new.topup_credits <= 0 then
    new.warned_100 := true;
    begin
      if to_regclass('public.notifications') is not null then
        insert into public.notifications (user_id, type, title, message, read, link)
          values (new.owner_id, 'credits', 'Your team is out of credits', 'Top up to continue.', false, '/settings?tab=subscription');
      end if;
    exception when others then
      null;
    end;
  end if;
  return new;
end
$$;

do $do$
begin
  if to_regclass('public.credit_wallets') is null then return; end if;
  execute 'drop trigger if exists credit_wallet_notices on public.credit_wallets';
  execute 'create trigger credit_wallet_notices before update on public.credit_wallets for each row execute function public.credit_wallet_notices()';
end
$do$;

revoke all on function public.plan_people(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.plan_usage(uuid) from public, anon, authenticated;
revoke all on function public.plan_owner_of(text) from public, anon, authenticated;
revoke all on function public.plan_guard_members() from public, anon, authenticated;
revoke all on function public.plan_guard_invitation() from public, anon, authenticated;
revoke all on function public.plan_guard_count() from public, anon, authenticated;
revoke all on function public.subscription_add_seats(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.subscription_remove_seats(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.plan_has_email(uuid, text) from public, anon, authenticated;
revoke all on function public.my_plan_new_people(text[]) from public, anon;
revoke all on function public.billing_event_once(text, text) from public, anon, authenticated;
revoke all on function public.credits_topup_for_user(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.credit_wallet_notices() from public, anon, authenticated;
revoke all on function public.my_plan() from public, anon;
revoke all on function public.team_is_full(uuid) from public, anon;
grant execute on function public.plan_people(uuid, text, jsonb) to service_role;
grant execute on function public.plan_usage(uuid) to service_role;
grant execute on function public.plan_owner_of(text) to service_role;
grant execute on function public.subscription_add_seats(uuid, integer, text) to service_role;
grant execute on function public.subscription_remove_seats(uuid, integer, text) to service_role;
grant execute on function public.plan_has_email(uuid, text) to service_role;
grant execute on function public.my_plan_new_people(text[]) to authenticated, service_role;
grant execute on function public.billing_event_once(text, text) to service_role;
grant execute on function public.credits_topup_for_user(uuid, numeric, text) to service_role;
grant execute on function public.my_plan() to authenticated, service_role;
grant execute on function public.team_is_full(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';

-- ▲▲▲ 230_plans_and_seats.sql ▲▲▲

-- ▼▼▼ 231_lead_source_label.sql ▼▼▼

-- 231_lead_source_label.sql
-- Leads found with Find leads say "Lead search" as their source.
--
-- They used to name the service that found them. A lead's "Found" line still
-- does, and is not touched here: the first email to a person found this way
-- has to be able to say where their details came from.
--
-- Safe to run more than once: the second time there is nothing left to change.
-- It changes nothing when the CRM's leads table has not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_contacts') is null then
    raise notice 'The CRM leads are not there yet: nothing was changed.';
    return;
  end if;
  update public.crm_contacts set source = 'Lead search' where source = 'People Data Labs';
end
$do$;

-- ▲▲▲ 231_lead_source_label.sql ▲▲▲

-- ▼▼▼ 232_phone_numbers.sql ▼▼▼

-- 232_phone_numbers.sql
-- Phone numbers a team bought on the Calls page.
--
--   org_phone_numbers     a number, the organisation it belongs to, and until
--                         when it is paid for. 'pending': held (and paid for)
--                         while it is being bought. 'active': in use.
--                         'unpaid': the team could not pay its month; it is
--                         kept a few days. 'releasing': to be given back to
--                         the phone company. 'released': given back.
--   org_phone_addresses   the business name and address an organisation gave
--                         once, which the phone company asks for with a
--                         United Kingdom number.
--   plan_limits.numbers   how many numbers a plan includes (Advanced 1,
--                         Premium 3). A number beyond those costs credits each
--                         month (credit_costs: phone_number_month_us / _uk).
--
-- The server buys and releases at the phone company (api/_voice/numbers.ts)
-- with the service key. What must happen once and in one piece is done here,
-- one owner at a time: holding a number and taking its first month
-- (phone_number_reserve), and the month of a number that is due
-- (phone_number_settle). So two requests at the same moment cannot both get
-- "the plan's own number", pass the most an owner may hold, or spend the same
-- credits. The browser has no access to any of this.
--
-- Safe to run more than once. A number of included numbers that was changed by
-- hand is kept. It changes nothing when plans (230) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.plan_limits') is null or to_regclass('public.credit_wallets') is null then
    raise notice 'Plans (230) are not there yet: phone numbers were not set up. Run 230_plans_and_seats.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.org_phone_numbers (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      number text not null check (number ~ '^\+[1-9][0-9]{7,14}$'),
      country text not null check (country in ('US', 'GB')),
      provider_sid text,
      status text not null default 'active',
      bought_by uuid,
      bought_at timestamptz not null default now(),
      paid_until timestamptz not null,
      unpaid_since timestamptz,
      released_at timestamptz,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'alter table public.org_phone_numbers alter column provider_sid drop not null';
  execute 'alter table public.org_phone_numbers drop constraint if exists org_phone_numbers_status_check';
  execute $q$alter table public.org_phone_numbers add constraint org_phone_numbers_status_check
    check (status in ('pending', 'active', 'unpaid', 'releasing', 'released'))$q$;
  -- One live row for a number. One that was given back can be bought again, by anybody.
  execute $q$create unique index if not exists org_phone_numbers_live on public.org_phone_numbers (number) where status <> 'released'$q$;
  execute 'create index if not exists org_phone_numbers_org on public.org_phone_numbers (organization_id)';
  execute $q$create index if not exists org_phone_numbers_due on public.org_phone_numbers (paid_until) where status <> 'released'$q$;

  execute $q$
    create table if not exists public.org_phone_addresses (
      organization_id uuid primary key,
      business_name text not null,
      street text,
      city text,
      region text,
      postal_code text,
      provider_sid text,
      updated_by uuid,
      updated_at timestamptz not null default now()
    )
  $q$;

  execute 'alter table public.org_phone_numbers enable row level security';
  execute 'alter table public.org_phone_addresses enable row level security';
  execute 'revoke all on public.org_phone_numbers, public.org_phone_addresses from public, anon, authenticated';
  execute 'grant all on public.org_phone_numbers, public.org_phone_addresses to service_role';

  -- The numbers a plan includes. Set once, when the column is made: a value changed by hand stays.
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'plan_limits' and column_name = 'numbers'
  ) then
    execute 'alter table public.plan_limits add column numbers integer not null default 0 check (numbers >= 0)';
    execute $q$update public.plan_limits set numbers = 1 where tier = 'advanced'$q$;
    execute $q$update public.plan_limits set numbers = 3 where tier = 'premium'$q$;
  end if;
end
$do$;

-- An organisation's plan as far as numbers go: whose plan it is, how many
-- numbers it includes, how many the owner holds (in all their organisations,
-- also one that is still being bought, not the ones given back), and whether
-- a number may be bought at all:
-- on a running Advanced or Premium plan, not on the trial.
create or replace function public.phone_numbers_plan(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_tier text := 'starter';
  v_included integer := 0;
  v_held integer := 0;
begin
  v_owner := public.plan_owner_of(p_org::text);
  if v_owner is null then
    return jsonb_build_object('owner', null, 'tier', 'starter', 'included', 0, 'held', 0, 'may_buy', false);
  end if;
  v_tier := public.credit_tier(v_owner);
  select coalesce(l.numbers, 0) into v_included from public.plan_limits l where l.tier = v_tier;
  select count(*)::integer into v_held
    from public.org_phone_numbers n
    join public.organizations o on o.organization_id::text = n.organization_id::text
    where o.owner_id::text = v_owner::text and n.status in ('pending', 'active', 'unpaid');
  return jsonb_build_object(
    'owner', v_owner, 'tier', v_tier, 'included', coalesce(v_included, 0), 'held', coalesce(v_held, 0),
    'may_buy', v_tier in ('advanced', 'premium')
  );
end
$$;

-- Whether a number is one of those its plan includes: its place among the
-- owner's numbers, oldest first, is within the plan's count.
create or replace function public.phone_number_included(p_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_plan jsonb;
  v_place integer;
begin
  select n.organization_id into v_org from public.org_phone_numbers n where n.id = p_id and n.status in ('pending', 'active', 'unpaid');
  if not found then return false; end if;
  v_plan := public.phone_numbers_plan(v_org);
  if (v_plan->>'owner') is null or (v_plan->>'included')::integer <= 0 then return false; end if;
  select r.place into v_place from (
    select n.id, row_number() over (order by n.bought_at, n.id) as place
      from public.org_phone_numbers n
      join public.organizations o on o.organization_id::text = n.organization_id::text
      where o.owner_id::text = (v_plan->>'owner') and n.status in ('pending', 'active', 'unpaid')
  ) r where r.id = p_id;
  return coalesce(v_place, 2147483647) <= (v_plan->>'included')::integer;
end
$$;

-- Whether a wallet holds an amount now. The wallet's row is locked until the
-- end of the transaction, so what is seen here is still there when it is taken.
create or replace function public.phone_wallet_holds(p_owner uuid, p_cost numeric)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_plan numeric;
  v_topup numeric;
  v_unlimited boolean;
begin
  perform public.credits_refresh(p_owner);
  select w.plan_credits, w.topup_credits, w.unlimited into v_plan, v_topup, v_unlimited
    from public.credit_wallets w where w.owner_id = p_owner for update;
  if not found then return false; end if;
  return coalesce(v_unlimited, false) or coalesce(v_plan, 0) + coalesce(v_topup, 0) >= p_cost;
end
$$;

-- Holds a number for a team before the server buys it, one owner at a time.
-- Decides whether it is one of the plan's own or costs a month of credits,
-- and takes them: only when the wallet really holds them, also while nothing
-- is refused for credits yet (every number costs the site money at the phone
-- company). The number is counted from this moment on.
--   { ok: true, id, paid }   or   { ok: false, reason: plan | max | taken | credits | number }
create or replace function public.phone_number_reserve(p_org uuid, p_user uuid, p_number text, p_country text, p_max integer default 10)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_plan jsonb;
  v_id uuid := gen_random_uuid();
  v_paid boolean;
  v_action text;
  v_cost numeric;
  v_spent jsonb;
begin
  if p_country is null or p_country not in ('US', 'GB') or p_number is null or p_number !~ '^\+[1-9][0-9]{7,14}$' then
    return jsonb_build_object('ok', false, 'reason', 'number');
  end if;
  v_owner := public.plan_owner_of(p_org::text);
  if v_owner is null then return jsonb_build_object('ok', false, 'reason', 'plan'); end if;

  -- One at a time for an owner: the count and the wallet are read and written behind this.
  perform pg_advisory_xact_lock(hashtextextended('phone_numbers:' || v_owner::text, 0));

  v_plan := public.phone_numbers_plan(p_org);
  if not coalesce((v_plan->>'may_buy')::boolean, false) then return jsonb_build_object('ok', false, 'reason', 'plan'); end if;
  if (v_plan->>'held')::integer >= greatest(coalesce(p_max, 10), 1) then return jsonb_build_object('ok', false, 'reason', 'max'); end if;
  if exists (select 1 from public.org_phone_numbers n where n.number = p_number and n.status <> 'released') then
    return jsonb_build_object('ok', false, 'reason', 'taken');
  end if;

  v_paid := (v_plan->>'held')::integer >= (v_plan->>'included')::integer;
  if v_paid then
    v_action := case p_country when 'GB' then 'phone_number_month_uk' else 'phone_number_month_us' end;
    select c.credits into v_cost from public.credit_costs c where c.action = v_action;
    if v_cost is null or not public.phone_wallet_holds(v_owner, v_cost) then
      return jsonb_build_object('ok', false, 'reason', 'credits');
    end if;
    begin
      -- Named by this very try: what is given back when buying fails is this, and nothing else.
      v_spent := public.credits_spend(p_org, null, p_user, v_action, 1, 'number:' || v_id::text || ':first', 'Phone number ' || p_number, 'charge');
      if not coalesce((v_spent->>'ok')::boolean, false) or coalesce((v_spent->>'owed')::numeric, 0) > 0 or coalesce((v_spent->>'charged')::numeric, 0) < v_cost then
        raise exception 'the month of a number was not taken in full';
      end if;
    exception when others then
      return jsonb_build_object('ok', false, 'reason', 'credits');
    end;
  end if;

  insert into public.org_phone_numbers (id, organization_id, number, country, provider_sid, status, bought_by, bought_at, paid_until)
    values (v_id, p_org, p_number, p_country, null, 'pending', p_user, now(), now() + interval '1 month');
  return jsonb_build_object('ok', true, 'id', v_id, 'paid', v_paid);
end
$$;

-- The number was bought: it is the team's from now on. True the first time.
create or replace function public.phone_number_confirm(p_id uuid, p_sid text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_sid is null or p_sid = '' then return false; end if;
  update public.org_phone_numbers set status = 'active', provider_sid = p_sid where id = p_id and status = 'pending';
  return found;
end
$$;

-- The number could not be bought: it is let go, and what it took is given back. True the first time.
create or replace function public.phone_number_cancel(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.org_phone_numbers where id = p_id and status = 'pending';
  if not found then return false; end if;
  perform public.credits_refund('number:' || p_id::text || ':first');
  return true;
end
$$;

-- The month of one number that is due, one owner at a time. Answers what happened:
--   none        nothing was due
--   included    one of the plan's own: it goes on for nothing
--   charged     a month of credits was taken (or had been taken already for this month)
--   unpaid      the team could not pay: it is paused from now (plan_gone: the plan holds no numbers any more)
--   waiting     still paused
--   releasing   paused for p_unpaid_days: marked to be given back; `sid` is its id at the phone company
create or replace function public.phone_number_settle(p_id uuid, p_unpaid_days integer default 7)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v record;
  v_owner uuid;
  v_plan jsonb;
  v_may boolean;
  v_next timestamptz;
  v_action text;
  v_cost numeric;
  v_ref text;
  v_spent jsonb;
  v_paid boolean := false;
begin
  select n.organization_id into v from public.org_phone_numbers n where n.id = p_id;
  if not found then return jsonb_build_object('state', 'none'); end if;
  v_owner := public.plan_owner_of(v.organization_id::text);
  if v_owner is not null then
    perform pg_advisory_xact_lock(hashtextextended('phone_numbers:' || v_owner::text, 0));
  end if;

  -- Read again behind the lock: another run may just have settled it.
  select n.organization_id, n.number, n.country, n.status, n.paid_until, n.unpaid_since, n.provider_sid into v
    from public.org_phone_numbers n where n.id = p_id for update;
  if not found or v.status not in ('active', 'unpaid') or v.paid_until > now() then
    return jsonb_build_object('state', 'none');
  end if;

  v_plan := public.phone_numbers_plan(v.organization_id);
  v_may := coalesce((v_plan->>'may_buy')::boolean, false);
  -- A number that was paused starts its month the day it is paid again.
  v_next := (case when v.status = 'unpaid' then now() else v.paid_until end) + interval '1 month';

  if v_may and public.phone_number_included(p_id) then
    update public.org_phone_numbers set status = 'active', paid_until = v_next, unpaid_since = null where id = p_id;
    return jsonb_build_object('state', 'included');
  end if;

  if v_may and v_owner is not null then
    v_action := case v.country when 'GB' then 'phone_number_month_uk' else 'phone_number_month_us' end;
    -- Named by the number and the month, so the same month is never taken twice.
    v_ref := 'number:' || p_id::text || ':' || to_char(v.paid_until at time zone 'UTC', 'YYYY-MM-DD');
    select c.credits into v_cost from public.credit_costs c where c.action = v_action;
    if exists (select 1 from public.credit_ledger l where l.ref = v_ref and l.kind = 'spend') then
      -- Taken already, by a run that could not write it down.
      v_paid := true;
    elsif v_cost is not null and public.phone_wallet_holds(v_owner, v_cost) then
      begin
        v_spent := public.credits_spend(v.organization_id, null, null, v_action, 1, v_ref, 'Phone number ' || v.number, 'charge');
        if not coalesce((v_spent->>'ok')::boolean, false) or coalesce((v_spent->>'owed')::numeric, 0) > 0 or coalesce((v_spent->>'charged')::numeric, 0) < v_cost then
          raise exception 'the month of a number was not taken in full';
        end if;
        v_paid := true;
      exception when others then
        v_paid := false;
      end;
    end if;
  end if;

  if v_paid then
    update public.org_phone_numbers set status = 'active', paid_until = v_next, unpaid_since = null where id = p_id;
    return jsonb_build_object('state', 'charged');
  end if;

  if v.status = 'active' then
    update public.org_phone_numbers set status = 'unpaid', unpaid_since = now() where id = p_id;
    return jsonb_build_object('state', 'unpaid', 'plan_gone', not v_may);
  end if;
  if v.unpaid_since is not null and v.unpaid_since <= now() - make_interval(days => greatest(coalesce(p_unpaid_days, 7), 1)) then
    update public.org_phone_numbers set status = 'releasing' where id = p_id;
    return jsonb_build_object('state', 'releasing', 'sid', v.provider_sid, 'plan_gone', not v_may);
  end if;
  return jsonb_build_object('state', 'waiting');
end
$$;

revoke all on function public.phone_numbers_plan(uuid) from public, anon, authenticated;
revoke all on function public.phone_number_included(uuid) from public, anon, authenticated;
revoke all on function public.phone_wallet_holds(uuid, numeric) from public, anon, authenticated;
revoke all on function public.phone_number_reserve(uuid, uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.phone_number_confirm(uuid, text) from public, anon, authenticated;
revoke all on function public.phone_number_cancel(uuid) from public, anon, authenticated;
revoke all on function public.phone_number_settle(uuid, integer) from public, anon, authenticated;
grant execute on function public.phone_numbers_plan(uuid) to service_role;
grant execute on function public.phone_number_included(uuid) to service_role;
grant execute on function public.phone_wallet_holds(uuid, numeric) to service_role;
grant execute on function public.phone_number_reserve(uuid, uuid, text, text, integer) to service_role;
grant execute on function public.phone_number_confirm(uuid, text) to service_role;
grant execute on function public.phone_number_cancel(uuid) to service_role;
grant execute on function public.phone_number_settle(uuid, integer) to service_role;

notify pgrst, 'reload schema';

-- ▲▲▲ 232_phone_numbers.sql ▲▲▲

-- ▼▼▼ 233_email_bounce_refund.sql ▼▼▼

-- 233_email_bounce_refund.sql
-- An email that bounces costs nothing.
--
-- A campaign email is charged a tenth of a credit once the mail server has
-- taken it (the mail worker, ref "email:<message id>"). Some come back minutes
-- or hours later: the inbox scan then writes bounced_at on the message. From
-- that moment the email was not delivered, so what it cost is given back.
--
-- credits_refund (228) gives back what one charge took, once: a bounce that
-- is written twice gives back once, and an email that was never charged gives
-- back nothing. A failure of the credits never stands in the way of writing
-- the bounce down.
--
-- Safe to run more than once. It changes nothing while the outbox (152, 157)
-- or the credits (228) are not there yet.

set search_path = public;

create or replace function public.email_bounce_refund()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.bounced_at is not null and old.bounced_at is null then
    begin
      perform public.credits_refund('email:' || new.id::text);
    exception when others then
      null;
    end;
  end if;
  return new;
end
$$;

revoke all on function public.email_bounce_refund() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.email_messages') is null
     or to_regprocedure('public.credits_refund(text)') is null
     or not exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'email_messages' and column_name = 'bounced_at'
     ) then
    raise notice 'The outbox or the credits are not there yet: nothing was changed. Run this file again later.';
    return;
  end if;
  execute 'drop trigger if exists email_bounce_refund on public.email_messages';
  execute 'create trigger email_bounce_refund after update of bounced_at on public.email_messages for each row execute function public.email_bounce_refund()';
end
$do$;

-- ▲▲▲ 233_email_bounce_refund.sql ▲▲▲

-- ▼▼▼ 234_credit_usage.sql ▼▼▼

-- 234_credit_usage.sql
-- Where a team's credits went, for the usage page.
--
--   my_credit_usage(days)   for the signed-in person's team, over the last
--                           days (1 to 366, 30 when nothing is said): what was
--                           used, how much of that was not paid for, what was
--                           bought, the use by action and by person, and the
--                           last 50 lines (the emails of a day are one line).
--
-- "Used" is each thing that was charged and not given back, at its full price:
-- also what could not be taken because the team was out of credits. What was
-- given back (an action that failed, an email that bounced) is not use. The
-- monthly filling of the plan and what was left over at the end of a month
-- are not use either.
--
-- For the owner of the team and the admins of the owner's organisations.
-- Anybody else gets { allowed: false } and nothing more. The ledger itself
-- stays closed to the browser: this function is the only way to read it.
--
-- Safe to run more than once. Before the credits (228) are there it answers
-- null.

set search_path = public;

create or replace function public.my_credit_usage(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 366);
  v_from timestamptz;
  v_out jsonb;
begin
  if v_uid is null then return null; end if;
  if to_regclass('public.credit_ledger') is null or to_regprocedure('public.credit_owner(uuid,uuid,uuid)') is null then return null; end if;
  v_owner := public.credit_owner(null, null, v_uid);
  if v_owner is null then return null; end if;

  -- The owner, or an admin of one of the owner's organisations.
  if v_owner <> v_uid and not exists (
    select 1
      from public.organizations o,
           jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
      where o.owner_id::text = v_owner::text
        and m->>'userId' = v_uid::text
        and m->>'role' = 'admin'
        and coalesce(m->>'status', 'active') not in ('removed', 'invited')
  ) then
    return jsonb_build_object('allowed', false);
  end if;

  v_from := now() - make_interval(days => v_days);

  -- Read with dynamic SQL: this file may be run before the ledger exists.
  --
  -- What counts as use is each thing that was charged and not given back, at its full price:
  -- what was taken for it and what could not be taken (the team was out of credits). A charge
  -- that was given back is left out whole, whenever the giving back came, so no sum can go
  -- below nothing and an account that never runs out is counted the same way.
  execute $q$
    with spends as (
      select l.created_at, l.action, l.user_id, coalesce(l.units, 0) as units, l.note, l.owed, (-l.credits + l.owed) as value
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'spend'
          and not exists (
            select 1 from public.credit_ledger r where r.kind = 'refund' and r.ref = l.ref and l.ref is not null
          )
    ),
    tops as (
      select l.created_at, l.topup_delta, l.note
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'grant' and l.topup_delta > 0
    )
    select jsonb_build_object(
      'allowed', true,
      'days', $3,
      'used', coalesce((select sum(s.value) from spends s), 0),
      'owed', coalesce((select sum(s.owed) from spends s), 0),
      'bought', coalesce((select sum(t.topup_delta) from tops t), 0),
      'byAction', coalesce((
        select jsonb_agg(jsonb_build_object('action', a.action, 'credits', a.credits, 'units', a.units, 'times', a.times) order by a.credits desc, a.action)
        from (
          select s.action, sum(s.value) as credits, sum(s.units) as units, count(*) as times
            from spends s where s.action is not null group by s.action having sum(s.value) > 0
        ) a
      ), '[]'::jsonb),
      'byPerson', coalesce((
        select jsonb_agg(jsonb_build_object('userId', p.user_id, 'credits', p.credits) order by p.credits desc, p.user_id nulls last)
        from (
          select s.user_id, sum(s.value) as credits from spends s group by s.user_id having sum(s.value) > 0
        ) p
      ), '[]'::jsonb),
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'at', r.at, 'kind', r.kind, 'action', r.action, 'credits', r.credits, 'owed', r.owed, 'times', r.times, 'userId', r.user_id, 'note', r.note
               ) order by r.at desc)
        from (
          select * from (
            -- A campaign is one charge for each email: the emails of a day are one line.
            select max(s.created_at) as at, 'spend'::text as kind, 'email_sent'::text as action, sum(s.value) as credits, sum(s.owed) as owed,
                   count(*) as times, null::uuid as user_id, null::text as note
              from spends s where s.action = 'email_sent'
              group by to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD')
            union all
            select s.created_at, 'spend', s.action, s.value, s.owed, 1, s.user_id, s.note
              from spends s where s.action is distinct from 'email_sent'
            union all
            select t.created_at, 'grant', null, t.topup_delta, 0, 1, null, t.note from tops t
          ) every_line
          order by every_line.at desc
          limit 50
        ) r
      ), '[]'::jsonb)
    )
  $q$ into v_out using v_owner, v_from, v_days;
  return v_out;
end
$$;

revoke all on function public.my_credit_usage(integer) from public, anon;
grant execute on function public.my_credit_usage(integer) to authenticated, service_role;

notify pgrst, 'reload schema';

-- ▲▲▲ 234_credit_usage.sql ▲▲▲

-- ▼▼▼ 235_email_prospects.sql ▼▼▼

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

-- ▲▲▲ 235_email_prospects.sql ▲▲▲

-- ▼▼▼ 236_crm_email_replies.sql ▼▼▼

-- 236_crm_email_replies.sql
-- CRM: answers to an email written on a lead's page show in the CRM inbox,
-- and on the lead's timeline, and no longer mix with the Email area's replies.
--
-- The owner asked for the two inboxes to be kept apart. The Email area's inbox
-- keeps the answers to campaigns and sequences (email_messages, 157 and 217),
-- exactly as before. An email written on a lead's page in the CRM was never
-- recorded anywhere a reply could be matched to, so its answer was lost in the
-- mailbox. Now:
--
--   crm_lead_emails     one email sent from a lead's page whose answer can be
--                       recorded: it asked for the answer (Reply-To) in a
--                       mailbox of the Email area whose inbox the app reads.
--                       Who it went to, the subject and the words, when it
--                       went out and when it was first answered.
--   crm_email_replies   one answer to such an email: who wrote, in which
--                       mailbox it was seen, its subject and its words. This
--                       is what the CRM inbox lists.
--   record_crm_reply()  how the mail worker records one answer. It finds the
--                       newest lead email to that address, keeps the first
--                       answer only, writes it down, puts a line on the lead's
--                       timeline ("Replied to ...", with the first words), moves
--                       a lead that was still new to Connected, and stops any
--                       sequence still writing to that person, as every reply
--                       does.
--
-- Which inbox an answer goes to is decided by the mail worker: the one whose
-- email to that person went out last (worker/lib/inboxCycle.ts).
--
-- Who can read it: the people who can open that workspace's CRM, the same
-- rule as every other CRM table (can_access_crm_scope, 165), narrowed the same
-- way as the lead's timeline when a workspace shows each person only their own
-- leads (198). Another member of the organisation without access to the
-- workspace reads nothing. Nobody writes to it from a browser.
--
-- Erasing a lead removes its emails and answers with it.
--
-- Safe to run more than once. It changes nothing while the CRM (144, 165) or
-- the Email area's mailboxes (152, 157) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_contacts') is null
     or to_regclass('public.crm_activities') is null
     or to_regclass('public.email_accounts') is null
     or to_regprocedure('public.can_access_crm_scope(uuid, uuid)') is null then
    raise notice 'The CRM or the email tables are not there yet: run the CRM and email files first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.crm_lead_emails (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      contact_id uuid not null references public.crm_contacts(id) on delete cascade,
      -- The person who wrote it.
      user_id uuid references auth.users(id) on delete set null,
      to_email text not null check (char_length(to_email) <= 320),
      subject text not null default '' check (char_length(subject) <= 500),
      body_text text not null default '' check (char_length(body_text) <= 20000),
      -- The mailbox the answer was asked to go to.
      reply_to text check (reply_to is null or char_length(reply_to) <= 320),
      sent_at timestamptz not null default now(),
      replied_at timestamptz,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_crm_lead_emails_org_sent on public.crm_lead_emails(organization_id, sent_at desc)';
  execute 'create index if not exists idx_crm_lead_emails_contact on public.crm_lead_emails(contact_id)';

  execute $q$
    create table if not exists public.crm_email_replies (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      contact_id uuid not null references public.crm_contacts(id) on delete cascade,
      lead_email_id uuid not null references public.crm_lead_emails(id) on delete cascade,
      -- The mailbox it was seen in. Kept when that mailbox is removed.
      account_id uuid references public.email_accounts(id) on delete set null,
      address text not null check (char_length(address) <= 320),
      subject text not null default '' check (char_length(subject) <= 500),
      body_text text not null default '' check (char_length(body_text) <= 60000),
      received_at timestamptz not null,
      created_at timestamptz not null default now(),
      -- The first answer to a lead email is the one kept: what follows is the same conversation.
      unique (lead_email_id)
    )
  $q$;
  execute 'create index if not exists idx_crm_email_replies_org on public.crm_email_replies(organization_id, created_at desc)';
  execute 'create index if not exists idx_crm_email_replies_workspace on public.crm_email_replies(workspace_id, created_at desc)';
  execute 'create index if not exists idx_crm_email_replies_contact on public.crm_email_replies(contact_id)';

  execute 'alter table public.crm_lead_emails enable row level security';
  execute 'revoke all on public.crm_lead_emails from public, anon, authenticated';
  execute 'grant select on public.crm_lead_emails to authenticated';
  execute 'grant all on public.crm_lead_emails to service_role';

  execute 'alter table public.crm_email_replies enable row level security';
  execute 'revoke all on public.crm_email_replies from public, anon, authenticated';
  execute 'grant select on public.crm_email_replies to authenticated';
  execute 'grant all on public.crm_email_replies to service_role';

  execute 'drop policy if exists crm_lead_emails_read on public.crm_lead_emails';
  execute $q$
    create policy crm_lead_emails_read on public.crm_lead_emails for select to authenticated
      using (public.can_access_crm_scope(organization_id, workspace_id))
  $q$;
  execute 'drop policy if exists crm_email_replies_read on public.crm_email_replies';
  execute $q$
    create policy crm_email_replies_read on public.crm_email_replies for select to authenticated
      using (public.can_access_crm_scope(organization_id, workspace_id))
  $q$;

  -- "Each person sees only their own leads" (198): these are hidden like the lead's timeline.
  if to_regprocedure('public.crm_sees_all(uuid, uuid)') is not null then
    execute 'drop policy if exists crm_lead_emails_own_only on public.crm_lead_emails';
    execute $q$
      create policy crm_lead_emails_own_only on public.crm_lead_emails
        as restrictive for select to authenticated
        using (
          public.crm_sees_all(organization_id, workspace_id)
          or user_id = auth.uid()
          or exists (select 1 from public.crm_contacts c where c.id = crm_lead_emails.contact_id and c.owner_id = auth.uid())
        )
    $q$;
    execute 'drop policy if exists crm_email_replies_own_only on public.crm_email_replies';
    execute $q$
      create policy crm_email_replies_own_only on public.crm_email_replies
        as restrictive for select to authenticated
        using (
          public.crm_sees_all(organization_id, workspace_id)
          or exists (select 1 from public.crm_contacts c where c.id = crm_email_replies.contact_id and c.owner_id = auth.uid())
        )
    $q$;
  end if;
end
$do$;

-- Records one answer to a lead email, seen by the mail worker in mailbox
-- p_account. Returns the answer's id; null when there is no lead email to
-- that address in the last thirty days, or it was answered already (a scan
-- sees the same answer more than once). Raises only for a mailbox that does
-- not exist, as record_inbox_result() does (157d).
create or replace function public.record_crm_reply(
  p_account uuid,
  p_address text,
  p_at timestamptz,
  p_subject text,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_org uuid;
  v_email_id uuid;
  v_workspace uuid;
  v_contact uuid;
  v_subject text;
  v_reply uuid;
  v_words text;
begin
  if p_account is null or nullif(btrim(coalesce(p_address, '')), '') is null then
    return null;
  end if;

  select a.organization_id into v_org from public.email_accounts a where a.id = p_account;
  if v_org is null then
    raise exception 'record_crm_reply: unknown account %', p_account;
  end if;

  -- The newest lead email to that address: an address written to twice is answering the latest.
  select e.id, e.workspace_id, e.contact_id, e.subject
    into v_email_id, v_workspace, v_contact, v_subject
    from public.crm_lead_emails e
   where e.organization_id = v_org
     and lower(e.to_email) = lower(btrim(p_address))
     and e.sent_at > now() - interval '30 days'
   order by e.sent_at desc limit 1;
  if v_email_id is null then
    return null;
  end if;

  -- The first answer wins, and only the call that makes the change goes on.
  update public.crm_lead_emails e set replied_at = p_at where e.id = v_email_id and e.replied_at is null;
  if not found then return null; end if;

  insert into public.crm_email_replies
    (organization_id, workspace_id, contact_id, lead_email_id, account_id, address, subject, body_text, received_at)
  values
    (v_org, v_workspace, v_contact, v_email_id, p_account, lower(btrim(p_address)),
     left(coalesce(p_subject, ''), 500), left(coalesce(p_body, ''), 60000), p_at)
  on conflict (lead_email_id) do nothing
  returning id into v_reply;
  if v_reply is null then
    return null;
  end if;

  -- On the lead's timeline, as a campaign reply is (190). Not marked as the
  -- system's own, so the CRM agents see a real reply. A failure here never
  -- loses the answer itself.
  begin
    v_subject := coalesce(nullif(btrim(v_subject), ''), 'your email');
    v_words := left(btrim(coalesce(p_body, '')), 1000);
    insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)
    values (
      v_org, v_workspace, null, 'email',
      'Replied to “' || v_subject || '”' || case when v_words <> '' then E'\n\n' || v_words else '' end,
      v_contact,
      jsonb_build_object('source', 'lead-email', 'direction', 'in', 'leadEmailId', v_email_id::text, 'replyId', v_reply::text)
    );
    update public.crm_contacts
       set lead_status = 'connected'
     where id = v_contact and lead_status in ('new', 'open', 'attempted_to_contact');
  exception
    when others then
      null;
  end;

  -- Somebody who wrote back has engaged: no sequence goes on writing to them (159a).
  if to_regprocedure('public.stop_enrollments_for_address(uuid, text, text)') is not null then
    begin
      perform public.stop_enrollments_for_address(v_org, p_address, 'replied');
    exception
      when others then
        null;
    end;
  end if;

  return v_reply;
end;
$$;

revoke all on function public.record_crm_reply(uuid, text, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.record_crm_reply(uuid, text, timestamptz, text, text) to service_role;

-- Tell the API about the new tables straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 236_crm_email_replies.sql ▲▲▲

-- ▼▼▼ 237_prospect_triggers.sql ▼▼▼

-- 237_prospect_triggers.sql
-- A prospect of the Email page starts no CRM automation and no CRM rule.
--
-- Prospects (crm_contacts.is_prospect, 235) are people found with Find leads
-- or added on the Email page. They are not CRM leads, so adding one, or
-- changing its status, must not start the CRM's AI automation (187) or its
-- "a lead comes in" rules (201). When a prospect is moved to the CRM
-- ("Move to CRM", is_prospect true -> false) it is a new lead from that
-- moment: the automation and the rules for a new lead start then, once.
--
-- What changes:
--   * auto_note_contact (187): no event for a prospect; a "lead_created" event
--     when a prospect is moved to the CRM.
--   * crm_rules_on_contact (201): no rules for a prospect; the "lead_created"
--     rules when a prospect is moved to the CRM.
--   * Both triggers now also look at other updates of a lead, so they see the
--     move. Every other update still starts nothing new.
--
-- The functions read is_prospect from the row as JSON, so they work before
-- 235 is run too: without the column everybody is a lead, as before.
--
-- Safe to run more than once. It changes nothing while the CRM leads (144),
-- the automation (187) or the rules (201) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_contacts') is null then
    raise notice 'The CRM leads are not there yet: nothing was changed.';
    return;
  end if;

  -- ── The automation (187) ──────────────────────────────────────────────────
  if to_regclass('public.auto_events') is not null then
    execute $fn$
      create or replace function public.auto_note_contact()
      returns trigger
      language plpgsql
      security definer
      set search_path = public, pg_temp
      as $body$
      declare
        v_own boolean := false;
        v_prospect boolean := false;
        v_moved boolean := false;
      begin
        begin
          if new.workspace_id is null then
            return null;
          end if;
          v_prospect := coalesce((to_jsonb(new) ->> 'is_prospect')::boolean, false);
          if tg_op = 'UPDATE' then
            -- Moved from the Email page to the CRM: a new lead from now on.
            v_moved := coalesce((to_jsonb(old) ->> 'is_prospect')::boolean, false) and not v_prospect;
            if not v_moved and new.lead_status is not distinct from old.lead_status then
              return null;
            end if;
          end if;
          -- A prospect is not a CRM lead: the automation leaves it alone.
          if v_prospect then
            return null;
          end if;
          if not exists (
            select 1 from public.auto_rules r
            where r.workspace_id = new.workspace_id and r.enabled
          ) then
            return null;
          end if;
          if tg_op = 'INSERT' or v_moved then
            insert into public.auto_events (workspace_id, type, contact_id, payload)
            values (
              new.workspace_id, 'lead_created', new.id,
              jsonb_build_object('source', new.source, 'lifecycle_stage', new.lifecycle_stage::text, 'lead_status', new.lead_status::text)
            );
          else
            with gone as (
              delete from public.auto_marks m
              where m.entity_id = new.id and m.expires_at > now()
              returning 1
            )
            select exists (select 1 from gone) into v_own;
            insert into public.auto_events (workspace_id, type, contact_id, payload, own, processed_at)
            values (
              new.workspace_id, 'lead_status_changed', new.id,
              jsonb_build_object('old', old.lead_status::text, 'new', new.lead_status::text),
              v_own, case when v_own then now() end
            );
          end if;
        exception
          when others then
            null;
        end;
        return null;
      end;
      $body$
    $fn$;
    revoke all on function public.auto_note_contact() from public, anon, authenticated;

    -- Every update, not only a status change: the move to the CRM is an update
    -- of is_prospect, a column that may not be there yet when this runs.
    drop trigger if exists auto_crm_contacts on public.crm_contacts;
    create trigger auto_crm_contacts
      after insert or update on public.crm_contacts
      for each row execute function public.auto_note_contact();
  end if;

  -- ── The rules (201) ───────────────────────────────────────────────────────
  if to_regclass('public.crm_rules') is not null then
    execute $fn$
      create or replace function public.crm_rules_on_contact()
      returns trigger
      language plpgsql
      security definer
      set search_path = public, pg_catalog
      as $body$
      begin
        begin
          -- A prospect is not a CRM lead: no "a lead comes in" rule for it.
          if coalesce((to_jsonb(new) ->> 'is_prospect')::boolean, false) then
            return new;
          end if;
          -- An update is a new lead only when a prospect was moved to the CRM.
          if tg_op = 'UPDATE' and not coalesce((to_jsonb(old) ->> 'is_prospect')::boolean, false) then
            return new;
          end if;
          perform public.crm_run_rules(
            'lead_created', new.organization_id, new.workspace_id, new.id, null,
            btrim(coalesce(new.first_name, '') || ' ' || coalesce(new.last_name, '')), new.owner_id, null, new.source);
        exception when others then
          -- A rule must never be the reason a lead is not added.
          null;
        end;
        return new;
      end;
      $body$
    $fn$;
    revoke all on function public.crm_rules_on_contact() from public, anon, authenticated;

    drop trigger if exists trg_crm_contacts_rules on public.crm_contacts;
    create trigger trg_crm_contacts_rules
      after insert or update on public.crm_contacts
      for each row execute function public.crm_rules_on_contact();
  end if;
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 237_prospect_triggers.sql ▲▲▲

-- ▼▼▼ 238_social_performance.sql ▼▼▼

-- 238_social_performance.sql
-- More of each post's numbers, for the Analytics tab of the Social page, and
-- the numbers read for every connected page (also with the autopilot off).
--
--   social_feed_posts      also: impressions, watch time (all views together
--                          and one view on average, in seconds), new
--                          followers, the kind of post (reel, short, story,
--                          video, carousel, image) and the platform's own
--                          numbers as they came (metrics).
--   social_feed_snapshots  also: impressions, watch time and new followers of
--                          each day.
--   social_accounts        feed_state: how the last read of the account's
--                          posts went ('ok', 'permission': it must be
--                          connected again, 'failed'); feed_read_at.
--   social_feed_reads      one row for each workspace: when its pages were
--                          read last, and whether a read has it now.
--   claim_social_feed_reads(limit, due_before, workspace)
--                          the server takes the workspaces whose numbers are
--                          due (read before due_before, or never) and marks
--                          them busy, so two reads never take one workspace.
--                          With a workspace: only that one ("Refresh
--                          numbers", at most once every fifteen minutes).
--
-- The browser may read social_feed_reads for its own workspaces; only the
-- server (service key) writes, and only the server may call the function.
--
-- Safe to run more than once. It changes nothing when the autopilot's tables
-- (207) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.social_feed_posts') is null or to_regclass('public.social_feed_snapshots') is null then
    raise notice 'The autopilot tables (207) are not there yet: nothing was changed. Run 207_social_autopilot.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.social_feed_posts add column if not exists impressions bigint not null default 0';
  execute 'alter table public.social_feed_posts add column if not exists watch_seconds numeric not null default 0';
  execute 'alter table public.social_feed_posts add column if not exists avg_watch_seconds numeric not null default 0';
  execute 'alter table public.social_feed_posts add column if not exists follows bigint not null default 0';
  execute $q$alter table public.social_feed_posts add column if not exists post_type text not null default ''$q$;
  execute $q$alter table public.social_feed_posts add column if not exists metrics jsonb not null default '{}'::jsonb$q$;
  execute 'alter table public.social_feed_posts drop constraint if exists social_feed_posts_post_type_check';
  execute $q$alter table public.social_feed_posts add constraint social_feed_posts_post_type_check
    check (post_type in ('', 'reel', 'short', 'story', 'video', 'carousel', 'image'))$q$;

  execute 'alter table public.social_feed_snapshots add column if not exists impressions bigint not null default 0';
  execute 'alter table public.social_feed_snapshots add column if not exists watch_seconds numeric not null default 0';
  execute 'alter table public.social_feed_snapshots add column if not exists follows bigint not null default 0';

  execute $q$alter table public.social_accounts add column if not exists feed_state text not null default ''$q$;
  execute 'alter table public.social_accounts add column if not exists feed_read_at timestamptz';
  execute 'alter table public.social_accounts drop constraint if exists social_accounts_feed_state_check';
  execute $q$alter table public.social_accounts add constraint social_accounts_feed_state_check
    check (feed_state in ('', 'ok', 'permission', 'failed'))$q$;

  execute $q$
    create table if not exists public.social_feed_reads (
      workspace_id uuid primary key references public.workspaces(workspace_id) on delete cascade,
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      read_at timestamptz,
      busy_since timestamptz,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists social_feed_reads_due_idx on public.social_feed_reads(read_at nulls first)';

  execute 'alter table public.social_feed_reads enable row level security';
  execute 'drop policy if exists social_feed_reads_select on public.social_feed_reads';
  execute 'create policy social_feed_reads_select on public.social_feed_reads for select to authenticated using (public.can_access_workspace(workspace_id))';
  execute 'revoke all on public.social_feed_reads from anon';
  execute 'grant select on public.social_feed_reads to authenticated';
  execute 'grant all on public.social_feed_reads to service_role';
end
$do$;

-- A read that stopped half-way leaves its workspace busy: after ten minutes another may take it.
create or replace function public.claim_social_feed_reads(p_limit integer, p_due_before timestamptz, p_workspace_id uuid default null)
returns table (workspace_id uuid, organization_id uuid)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  v_free_after timestamptz := now() - interval '10 minutes';
begin
  -- Every workspace with an account that can be read gets its row (or just the one asked for).
  insert into public.social_feed_reads (workspace_id, organization_id)
    select distinct a.workspace_id, a.organization_id
    from public.social_accounts a
    where a.status <> 'disconnected' and a.credential_ref like 'postforme:%'
      and (p_workspace_id is null or a.workspace_id = p_workspace_id)
  on conflict on constraint social_feed_reads_pkey do nothing;
  if p_workspace_id is not null then
    insert into public.social_feed_reads (workspace_id, organization_id)
      select w.workspace_id, w.organization_id from public.workspaces w where w.workspace_id = p_workspace_id
    on conflict on constraint social_feed_reads_pkey do nothing;
  end if;

  return query
    update public.social_feed_reads r
       set busy_since = now()
     where r.workspace_id in (
       select f.workspace_id
         from public.social_feed_reads f
        where (p_workspace_id is null or f.workspace_id = p_workspace_id)
          and (f.read_at is null or f.read_at < p_due_before)
          and (f.busy_since is null or f.busy_since < v_free_after)
          and (p_workspace_id is not null or exists (
                select 1 from public.social_accounts a
                 where a.workspace_id = f.workspace_id and a.status <> 'disconnected' and a.credential_ref like 'postforme:%'))
        order by f.read_at nulls first
        limit greatest(1, least(coalesce(p_limit, 1), 50))
        for update skip locked)
    returning r.workspace_id, r.organization_id;
end;
$$;

revoke all on function public.claim_social_feed_reads(integer, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.claim_social_feed_reads(integer, timestamptz, uuid) to service_role;

-- ▲▲▲ 238_social_performance.sql ▲▲▲

-- ▼▼▼ 239_crm_email_templates.sql ▼▼▼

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

-- ▲▲▲ 239_crm_email_templates.sql ▲▲▲

-- ▼▼▼ 240_meeting_short_links.sql ▼▼▼

-- 240_meeting_short_links.sql
-- Meetings get a short link, like Google Meet: taskcalendar.co.uk/m/abc-defg-hij
--
-- The link a guest opens (crm_meetings.join_url, 221) holds a long signed
-- token: hundreds of letters in an email. Each meeting now also has a short
-- code of ten random letters. The page /m/<code> asks the database for the
-- meeting's join link and opens it, so the guest lands in the same place.
--
--   crm_meetings.short_code    "abc-defg-hij": made by the database for every
--                              new meeting, and given to the meetings there
--                              already. Never the same twice.
--   meeting_join_link(code)    the join link of the meeting with that code,
--                              while the link works (until a day after the
--                              meeting starts) and the meeting is not
--                              cancelled. Null otherwise. Anybody may ask,
--                              signed in or not, as anybody may open the
--                              long link: the code is the invitation. It
--                              answers nothing else about the meeting.
--
-- Ten random letters are 26^10 (about 140 million million) codes, so a code
-- cannot be guessed.
--
-- Safe to run more than once. It changes nothing when the meetings (221) are
-- not there yet.

set search_path = public;

-- Ten random letters as "abc-defg-hij", from the strong random source (the random part of a new uuid).
create or replace function public.meeting_short_code()
returns text
language plpgsql
volatile
set search_path = public, pg_catalog
as $$
declare
  v_bytes bytea := uuid_send(gen_random_uuid());
  v_letters text := '';
  i integer;
begin
  -- Bytes 6 and 8 of a uuid hold its version and variant, not chance: they are left out.
  foreach i in array array[0, 1, 2, 3, 4, 5, 7, 9, 10, 11] loop
    v_letters := v_letters || chr(97 + (get_byte(v_bytes, i) % 26));
  end loop;
  return substr(v_letters, 1, 3) || '-' || substr(v_letters, 4, 4) || '-' || substr(v_letters, 8, 3);
end;
$$;

do $do$
declare
  r record;
begin
  if to_regclass('public.crm_meetings') is null then
    raise notice 'The meetings are not there yet: run 221_crm_meetings.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.crm_meetings add column if not exists short_code text';
  if not exists (select 1 from pg_constraint where conname = 'crm_meetings_short_code_check') then
    execute $q$alter table public.crm_meetings add constraint crm_meetings_short_code_check
      check (short_code is null or short_code ~ '^[a-z]{3}-[a-z]{4}-[a-z]{3}$')$q$;
  end if;
  execute 'create unique index if not exists crm_meetings_short_code_key on public.crm_meetings(short_code) where short_code is not null';

  -- The meetings there already get theirs.
  for r in select id from public.crm_meetings where short_code is null loop
    loop
      begin
        update public.crm_meetings set short_code = public.meeting_short_code() where id = r.id;
        exit;
      exception when unique_violation then
        -- The same code twice: try another.
        null;
      end;
    end loop;
  end loop;
end
$do$;

-- Every new meeting gets a code that is not taken.
create or replace function public.crm_meetings_set_short_code()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_code text;
  n integer := 0;
begin
  -- Always made here: a code is never chosen by the browser.
  loop
    v_code := public.meeting_short_code();
    exit when not exists (select 1 from public.crm_meetings m where m.short_code = v_code);
    n := n + 1;
    if n > 20 then
      raise exception 'No free meeting code was found. Please try again.';
    end if;
  end loop;
  new.short_code := v_code;
  return new;
end;
$$;

revoke all on function public.crm_meetings_set_short_code() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.crm_meetings') is null then
    return;
  end if;
  drop trigger if exists trg_crm_meetings_short_code on public.crm_meetings;
  create trigger trg_crm_meetings_short_code
    before insert on public.crm_meetings
    for each row execute function public.crm_meetings_set_short_code();
end
$do$;

-- The join link of a meeting, from its short code. Nothing else about the meeting.
create or replace function public.meeting_join_link(p_code text)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_url text;
begin
  if p_code is null or p_code !~ '^[a-z]{3}-[a-z]{4}-[a-z]{3}$' or to_regclass('public.crm_meetings') is null then
    return null;
  end if;
  execute $q$
    select m.join_url from public.crm_meetings m
     where m.short_code = $1 and m.cancelled_at is null and m.starts_at > now() - interval '1 day'
     limit 1
  $q$ into v_url using p_code;
  return v_url;
end;
$$;

revoke all on function public.meeting_join_link(text) from public;
grant execute on function public.meeting_join_link(text) to anon, authenticated, service_role;
revoke all on function public.meeting_short_code() from public, anon, authenticated;

notify pgrst, 'reload schema';

-- ▲▲▲ 240_meeting_short_links.sql ▲▲▲

-- ▼▼▼ 241_every_plan_opens_everything.sql ▼▼▼

-- 241_every_plan_opens_everything.sql
-- Every plan opens every feature. Plans differ only in people (seats) and
-- projects, and in the credits they give each month. What is used is paid for
-- with credits.
--
--   plan_limits.mailboxes   no limit on any plan (null).
--   phone_numbers_plan      a phone number may be bought on every plan, by any
--                           organisation that has an owner. The numbers a plan
--                           includes stay as they are (Advanced 1, Premium 3,
--                           the others none): every other number costs credits
--                           each month, as before.
--
-- Seats and projects are not touched. Safe to run more than once. Changes
-- nothing when plans (230) or phone numbers (232) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.plan_limits') is null then
    raise notice 'Plans (230) are not there yet: nothing was changed. Run 230_plans_and_seats.sql first, then this file again.';
    return;
  end if;
  execute 'update public.plan_limits set mailboxes = null where mailboxes is not null';
end
$do$;

-- As in 232, but a number may be bought on every plan.
do $do$
begin
  if to_regclass('public.org_phone_numbers') is null
     or to_regprocedure('public.plan_owner_of(text)') is null
     or to_regprocedure('public.credit_tier(uuid)') is null then
    raise notice 'Phone numbers (232) are not there yet: nothing was changed. Run 232_phone_numbers.sql first, then this file again.';
    return;
  end if;

  execute $fn$
create or replace function public.phone_numbers_plan(p_org uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner uuid;
  v_tier text := 'starter';
  v_included integer := 0;
  v_held integer := 0;
begin
  v_owner := public.plan_owner_of(p_org::text);
  if v_owner is null then
    return jsonb_build_object('owner', null, 'tier', 'starter', 'included', 0, 'held', 0, 'may_buy', false);
  end if;
  v_tier := public.credit_tier(v_owner);
  select coalesce(l.numbers, 0) into v_included from public.plan_limits l where l.tier = v_tier;
  select count(*)::integer into v_held
    from public.org_phone_numbers n
    join public.organizations o on o.organization_id::text = n.organization_id::text
    where o.owner_id::text = v_owner::text and n.status in ('pending', 'active', 'unpaid');
  return jsonb_build_object(
    'owner', v_owner, 'tier', v_tier, 'included', coalesce(v_included, 0), 'held', coalesce(v_held, 0),
    'may_buy', true
  );
end
$$
  $fn$;
  execute 'revoke all on function public.phone_numbers_plan(uuid) from public, anon, authenticated';
  execute 'grant execute on function public.phone_numbers_plan(uuid) to service_role';
end
$do$;

-- ▲▲▲ 241_every_plan_opens_everything.sql ▲▲▲

-- ▼▼▼ 242_owner_controls_access.sql ▼▼▼

-- 242_owner_controls_access.sql
-- Only the owner chooses what a person sees, and it now applies to admins too.
--
-- Until now the owner AND the admins could choose the pages of one member
-- (Team page, "Pages"), and an admin always had everything. The owner decided:
--
--   1. Only the owner gives or takes away access. The rows of
--      org_member_access are written, changed and removed by the owner only.
--      A person still reads their own rows; the owner and admins read all rows
--      of their organisation, as before.
--
--   2. The owner can close pages, parts and actions for an admin too. The owner
--      is never limited. An admin with no rows keeps everything, as today.
--      For an admin only a row that says 'off' means something: an admin has
--      all of every page and part that is not closed.
--
--      has_area_access(organisation, area, level) is now:
--        the owner                        always true
--        an admin                         true, unless their row for that area is 'off'
--        an active member                 as before: a row 'use' or 'manage' (for 'manage': only 'manage')
--
--      has_hr_access(organisation, level) is not changed. It is true only for a
--      member the owner gave HR to; the owner and admins are let in to HR
--      tables by the older policies, which this file does not change.
--
--   3. New: part_open(organisation, key). True when the person may use one part
--      of a page or one action (a key of ACCESS_PARTS in src/lib/memberAccess.ts,
--      such as 'action_delete'): always for the owner; for anybody else unless
--      their row for that key says 'off'.
--
--   4. Deleting leads, companies, deals, projects and tasks is refused by the
--      database for a person the owner closed "Delete" for (key
--      'action_delete'). These are extra RESTRICTIVE policies: they take away,
--      and never give anything that the policies already there did not give.
--
--   5. The autopilot's settings of Social media: the policies of
--      207_social_autopilot.sql let any admin change them. They are replaced by
--      the ones of 213/214 (made again here), which now refuse an admin the
--      owner closed Social media for.
--
-- Safe to run more than once. It changes nothing when the table of people's
-- pages (213_member_access.sql) is not there yet, and skips any table that is
-- not there.

set search_path = public;

do $do$
declare
  t text;
begin
  if to_regclass('public.org_member_access') is null or to_regclass('public.organizations') is null then
    raise notice 'The table of people''s pages is not there yet: run 213_member_access.sql and 214_member_page_access.sql first, then this file again.';
    return;
  end if;

  -- ── 1. Only the owner writes the rows ─────────────────────────────────────
  execute 'drop policy if exists org_member_access_insert on public.org_member_access';
  execute $q$create policy org_member_access_insert on public.org_member_access for insert to authenticated
    with check (public.is_org_owner(organization_id))$q$;
  execute 'drop policy if exists org_member_access_update on public.org_member_access';
  execute $q$create policy org_member_access_update on public.org_member_access for update to authenticated
    using (public.is_org_owner(organization_id))
    with check (public.is_org_owner(organization_id))$q$;
  execute 'drop policy if exists org_member_access_delete on public.org_member_access';
  execute $q$create policy org_member_access_delete on public.org_member_access for delete to authenticated
    using (public.is_org_owner(organization_id))$q$;

  -- ── 2. Pages: the owner always, an admin unless closed, a member when given ─
  execute $q$
    create or replace function public.has_area_access(p_org uuid, p_area text, p_level text default 'use')
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select public.is_org_owner(p_org)
        or (
          public.is_org_admin_or_owner(p_org)
          and not exists (
            select 1 from public.org_member_access a
            where a.organization_id = p_org and a.user_id = auth.uid() and a.area = p_area and a.level = 'off'
          )
        )
        or exists (
          select 1
          from public.org_member_access a
          join public.organizations o on o.organization_id = a.organization_id
          where a.organization_id = p_org
            and a.user_id = auth.uid()
            and a.area = p_area
            -- 'off' gives nothing; 'manage' is asked for by name.
            and ((p_level = 'use' and a.level in ('use', 'manage')) or (p_level = 'manage' and a.level = 'manage'))
            and exists (
              select 1
              from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
              where (m->>'userId') = auth.uid()::text
                and coalesce(m->>'status', 'active') = 'active'
                and (m->>'role') = 'member'
            )
        );
    $f$
  $q$;
  execute 'revoke all on function public.has_area_access(uuid, text, text) from public, anon';
  execute 'grant execute on function public.has_area_access(uuid, text, text) to authenticated, service_role';

  -- ── 3. One part or action ─────────────────────────────────────────────────
  execute $q$
    create or replace function public.part_open(p_org uuid, p_key text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select public.is_org_owner(p_org)
        or not exists (
          select 1 from public.org_member_access a
          where a.organization_id = p_org and a.user_id = auth.uid() and a.area = p_key and a.level = 'off'
        );
    $f$
  $q$;
  execute 'revoke all on function public.part_open(uuid, text) from public, anon';
  execute 'grant execute on function public.part_open(uuid, text) to authenticated, service_role';

  -- ── 4. Delete, refused where the owner closed it ──────────────────────────
  foreach t in array array['crm_contacts', 'crm_companies', 'crm_deals', 'projects', 'tasks'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists %I on public.%I', t || '_owner_closed_delete', t);
      execute format(
        'create policy %I on public.%I as restrictive for delete to authenticated using (public.part_open(organization_id, %L))',
        t || '_owner_closed_delete', t, 'action_delete'
      );
    end if;
  end loop;

  -- ── 5. The autopilot's settings ───────────────────────────────────────────
  if to_regclass('public.social_autopilot') is not null and to_regclass('public.workspaces') is not null then
    execute 'drop policy if exists social_autopilot_area_insert on public.social_autopilot';
    execute $q$
      create policy social_autopilot_area_insert on public.social_autopilot for insert to authenticated
        with check (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage')
          and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
    $q$;
    execute 'drop policy if exists social_autopilot_area_update on public.social_autopilot';
    execute $q$
      create policy social_autopilot_area_update on public.social_autopilot for update to authenticated
        using (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage'))
        with check (public.can_access_workspace(workspace_id) and public.has_area_access(organization_id, 'social', 'manage')
          and exists (select 1 from public.workspaces w where w.workspace_id = social_autopilot.workspace_id and w.organization_id = social_autopilot.organization_id))
    $q$;
    -- The rules of 207 for the owner and every admin: the two above cover the owner and the admins now.
    execute 'drop policy if exists social_autopilot_insert on public.social_autopilot';
    execute 'drop policy if exists social_autopilot_update on public.social_autopilot';
  end if;
end
$do$;

-- Tell the API about the changed functions and policies straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 242_owner_controls_access.sql ▲▲▲

-- ▼▼▼ 243_agents_pay_credits.sql ▼▼▼

-- 243_agents_pay_credits.sql
-- The AI agents of the CRM automation pay only with the team's credits. The
-- monthly AI budget in dollars is gone from the screens and the runner.
--
--   credit_costs   a price for the web look-up an agent may make before a
--                  step: 'ai_agent_web', 15 credits. A step itself stays at
--                  6 ('ai_agent_step', 228). A price already there is left as
--                  it is.
--   auto_runs      runs the old budget held until the first of next month
--                  (status 'waiting', waiting_on 'budget') are made due now.
--                  A run that was waiting for credits is woken too: it looks
--                  at the credits again and waits again when there are none.
--
-- The budget columns of auto_rules stay, unused. Safe to run more than once.
-- Changes nothing when credits (228) or automation (187) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.credit_costs') is null then
    raise notice 'Credits (228) are not there yet: no price was added. Run 228_credits.sql first, then this file again.';
    return;
  end if;
  execute $q$
    insert into public.credit_costs (action, credits) values
      ('ai_agent_web', 15)
    on conflict (action) do nothing
  $q$;
end
$do$;

do $do$
begin
  if to_regclass('public.auto_runs') is null then
    raise notice 'Automation (187) is not there yet: no run was woken.';
    return;
  end if;
  execute $q$
    update public.auto_runs
       set status = 'running', wake_at = now(), waiting_on = null, waiting_for = null, updated_at = now()
     where status = 'waiting' and waiting_on = 'budget'
  $q$;
end
$do$;

-- ▲▲▲ 243_agents_pay_credits.sql ▲▲▲

-- ▼▼▼ 244_crm_email.sql ▼▼▼

-- 244_crm_email.sql
-- CRM email, kept apart from the Email page: its own mailboxes, its own
-- replies, sending hours, a signature and a daily limit.
--
-- The owner decided that email sent from the CRM (invoices, receipts,
-- agreements, emails to leads, AI agent emails, meeting invites) must never go
-- through, or be answered in, a mailbox of the Email page. Its settings live in
-- CRM Settings -> Email. This file gives them a place in the database.
--
--   sr_crm_mailboxes        More mailboxes (SMTP, with a password) for one
--                           workspace. The workspace's first mailbox stays where
--                           it always was (sr_mailboxes, one per workspace, 186),
--                           and so does its Google or Microsoft connection
--                           (sr_email_oauth, 186). Nothing in those tables
--                           changes: a workspace that has one of them keeps
--                           sending from it exactly as before.
--
--   sr_crm_email_settings   One row per workspace:
--                             default_mailbox  the mailbox CRM email goes from
--                                              ("Sends from"): 'oauth' (the
--                                              Google or Microsoft connection),
--                                              'main' (the sr_mailboxes row), or
--                                              the id of an sr_crm_mailboxes row.
--                                              Empty: the rule of before (the
--                                              Google or Microsoft connection,
--                                              else the first mailbox), so the
--                                              mailbox a workspace already has
--                                              is its default.
--                             signature        plain text, put under every CRM
--                                              email (never under a code).
--                             daily_limit      emails to leads a day (emails from
--                                              a lead's page, agent emails and
--                                              meeting invites). Over it they
--                                              wait for the next day. Documents
--                                              and codes are never held by it.
--                             hours_on, time_zone, days, start_hour, end_hour
--                                              when emails to leads may go out.
--                                              Outside them an email waits for
--                                              the next allowed time. Off: any
--                                              time, as before.
--
--   sr_crm_mailbox_reading  How the answers to CRM email are read, per mailbox:
--                           for an SMTP mailbox its IMAP server, user and
--                           password (encrypted by the server like the SMTP
--                           password; empty means "the same password"); for
--                           every mailbox when it was last read and what went
--                           wrong, in a plain sentence.
--
--   crm_email_queue         Emails to leads (from a lead's page, and meeting
--                           invites) that wait for the sending hours or for
--                           tomorrow's limit. The automation server sends them
--                           when they are due (its scheduled run) through the
--                           very same steps as "send now". AI agent emails keep
--                           waiting where they always did (auto_approvals).
--
--   crm_lead_emails.from_mailbox
--                           The CRM mailbox a lead email went from. The answer
--                           is read from that mailbox, and only for addresses
--                           the CRM wrote to. Empty on older rows: those were
--                           answered in a mailbox of the Email page, and the
--                           mail worker still records those answers.
--
--   crm_email_replies.crm_mailbox
--                           The CRM mailbox an answer was read in.
--
--   record_crm_mailbox_reply()
--                           How the documents server records one answer read in
--                           a CRM mailbox: like record_crm_reply() (236), for
--                           the newest lead email of that workspace to that
--                           address sent from that mailbox before the answer.
--
--   record_crm_reply() (236) is made again: it now leaves alone a lead email
--   that went from a CRM mailbox, so the Email page's inbox can never take its
--   answer.
--
-- Who can do what
--   The sr_ tables are like every documents table (184, 186): row level
--   security ON, no policy, no grant to anon or authenticated; only the server
--   (service role) reads and writes them, and it checks the person's role.
--   crm_email_queue can be read by the people who can open that workspace's
--   CRM (can_access_crm_scope, 165), so the lead page can show what waits;
--   nobody writes to it from a browser.
--
-- Safe to run more than once: tables, columns and indexes are "if not exists",
-- functions are "create or replace", policies are dropped and made again. A
-- part whose tables are not there yet (documents 184/186, the CRM, 236) is
-- skipped with a notice: run those first, then this file again.

set search_path = public;

do $do$
begin
  if to_regclass('public.sr_workspaces') is null or to_regclass('public.sr_mailboxes') is null then
    raise notice 'The documents tables are not there yet: run 184_signroom.sql and 186_signroom_more.sql first, then this file again.';
    return;
  end if;

  -- ================================================ more mailboxes for one workspace
  execute $q$
    create table if not exists public.sr_crm_mailboxes (
      id uuid primary key default gen_random_uuid(),
      workspace_id uuid not null references public.sr_workspaces (id) on delete cascade,
      provider text not null check (provider in ('gmail', 'outlook', 'ionos', 'yahoo', 'zoho', 'godaddy', 'hostinger', 'custom')),
      host text not null check (char_length(host) between 1 and 253 and host ~ '^[a-z0-9.-]+$'),
      port int not null check (port in (465, 587, 2525)),
      security text not null check (security in ('tls', 'starttls')),
      username text not null check (char_length(username) between 1 and 254),
      from_email text not null check (char_length(from_email) <= 254 and from_email ~ '^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$'),
      password_enc text not null check (password_enc ~ '^v1:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$'),
      verified_at timestamptz,
      last_error text check (last_error is null or char_length(last_error) <= 300),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists sr_crm_mailboxes_workspace on public.sr_crm_mailboxes (workspace_id, created_at)';

  -- ================================================ the CRM's email settings
  execute $q$
    create table if not exists public.sr_crm_email_settings (
      workspace_id uuid primary key references public.sr_workspaces (id) on delete cascade,
      default_mailbox text check (
        default_mailbox is null or default_mailbox in ('oauth', 'main')
        or default_mailbox ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ),
      signature text not null default '' check (char_length(signature) <= 2000),
      daily_limit int not null default 200 check (daily_limit between 1 and 2000),
      hours_on boolean not null default false,
      time_zone text not null default 'Europe/London' check (char_length(time_zone) between 1 and 64),
      days int[] not null default '{1,2,3,4,5}' check (cardinality(days) between 1 and 7 and days <@ array[1, 2, 3, 4, 5, 6, 7]),
      start_hour int not null default 9 check (start_hour between 0 and 23),
      end_hour int not null default 17 check (end_hour between 1 and 24 and end_hour > start_hour),
      updated_at timestamptz not null default now()
    )
  $q$;

  -- ================================================ reading the answers
  execute $q$
    create table if not exists public.sr_crm_mailbox_reading (
      workspace_id uuid not null references public.sr_workspaces (id) on delete cascade,
      mailbox text not null check (
        mailbox in ('oauth', 'main')
        or mailbox ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      ),
      imap_host text check (imap_host is null or (char_length(imap_host) between 1 and 253 and imap_host ~ '^[a-z0-9.-]+$')),
      imap_port int check (imap_port is null or imap_port in (993, 143)),
      imap_username text check (imap_username is null or char_length(imap_username) between 1 and 254),
      imap_password_enc text check (imap_password_enc is null or imap_password_enc ~ '^v1:[A-Za-z0-9+/]+={0,2}:[A-Za-z0-9+/]+={0,2}$'),
      checked_at timestamptz,
      last_error text check (last_error is null or char_length(last_error) <= 300),
      updated_at timestamptz not null default now(),
      primary key (workspace_id, mailbox)
    )
  $q$;

  execute 'alter table public.sr_crm_mailboxes enable row level security';
  execute 'alter table public.sr_crm_email_settings enable row level security';
  execute 'alter table public.sr_crm_mailbox_reading enable row level security';
  execute 'revoke all on public.sr_crm_mailboxes from public, anon, authenticated';
  execute 'revoke all on public.sr_crm_email_settings from public, anon, authenticated';
  execute 'revoke all on public.sr_crm_mailbox_reading from public, anon, authenticated';
  execute 'grant all on public.sr_crm_mailboxes to service_role';
  execute 'grant all on public.sr_crm_email_settings to service_role';
  execute 'grant all on public.sr_crm_mailbox_reading to service_role';
end
$do$;

do $do$
begin
  if to_regclass('public.crm_lead_emails') is null
     or to_regclass('public.crm_email_replies') is null
     or to_regclass('public.crm_contacts') is null
     or to_regprocedure('public.can_access_crm_scope(uuid, uuid)') is null then
    raise notice 'The CRM email tables are not there yet: run 236_crm_email_replies.sql first, then this file again.';
    return;
  end if;

  -- ================================================ which CRM mailbox a lead email went from
  execute 'alter table public.crm_lead_emails add column if not exists from_mailbox text';
  execute 'alter table public.crm_email_replies add column if not exists crm_mailbox text';
  execute $q$
    create index if not exists idx_crm_lead_emails_mailbox_open
      on public.crm_lead_emails (workspace_id, from_mailbox, sent_at desc)
      where replied_at is null and from_mailbox is not null
  $q$;

  -- ================================================ emails to leads that wait
  execute $q$
    create table if not exists public.crm_email_queue (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      contact_id uuid not null references public.crm_contacts(id) on delete cascade,
      -- The person who wrote it, and in whose name it goes.
      user_id uuid references auth.users(id) on delete set null,
      kind text not null check (kind in ('lead-email', 'meeting-invite')),
      meeting_id uuid,
      subject text not null default '' check (char_length(subject) <= 500),
      body_text text not null default '' check (char_length(body_text) <= 20000),
      -- Meeting invites: the time zone and the message of the invite.
      details jsonb not null default '{}'::jsonb,
      -- The mailbox chosen in "From"; empty: the default one.
      from_mailbox text check (from_mailbox is null or char_length(from_mailbox) <= 40),
      due_at timestamptz not null,
      state text not null default 'queued' check (state in ('queued', 'sending', 'sent', 'failed', 'cancelled')),
      error text check (error is null or char_length(error) <= 300),
      attempts int not null default 0,
      created_at timestamptz not null default now(),
      sent_at timestamptz
    )
  $q$;
  execute 'create index if not exists idx_crm_email_queue_due on public.crm_email_queue (due_at) where state = ''queued''';
  execute 'create index if not exists idx_crm_email_queue_contact on public.crm_email_queue (contact_id)';

  execute 'alter table public.crm_email_queue enable row level security';
  execute 'revoke all on public.crm_email_queue from public, anon, authenticated';
  execute 'grant select on public.crm_email_queue to authenticated';
  execute 'grant all on public.crm_email_queue to service_role';
  execute 'drop policy if exists crm_email_queue_read on public.crm_email_queue';
  execute $q$
    create policy crm_email_queue_read on public.crm_email_queue for select to authenticated
      using (public.can_access_crm_scope(organization_id, workspace_id))
  $q$;
end
$do$;

-- Records one answer read in a CRM mailbox (p_mailbox: 'oauth', 'main' or the
-- id of an sr_crm_mailboxes row) of workspace p_workspace. Returns the
-- answer's id; null when there is no lead email of that workspace to that
-- address, sent from that mailbox before the answer, in the last thirty days,
-- or when it was answered already (a read sees the same answer again).
create or replace function public.record_crm_mailbox_reply(
  p_workspace uuid,
  p_mailbox text,
  p_address text,
  p_at timestamptz,
  p_subject text,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_org uuid;
  v_email_id uuid;
  v_contact uuid;
  v_subject text;
  v_reply uuid;
  v_words text;
begin
  if p_workspace is null or nullif(btrim(coalesce(p_mailbox, '')), '') is null
     or nullif(btrim(coalesce(p_address, '')), '') is null or p_at is null then
    return null;
  end if;

  select e.id, e.organization_id, e.contact_id, e.subject
    into v_email_id, v_org, v_contact, v_subject
    from public.crm_lead_emails e
   where e.workspace_id = p_workspace
     and e.from_mailbox = p_mailbox
     and lower(e.to_email) = lower(btrim(p_address))
     and e.sent_at > now() - interval '30 days'
     and e.sent_at <= p_at
   order by e.sent_at desc limit 1;
  if v_email_id is null then
    return null;
  end if;

  -- The first answer wins, and only the call that makes the change goes on.
  update public.crm_lead_emails e set replied_at = p_at where e.id = v_email_id and e.replied_at is null;
  if not found then return null; end if;

  insert into public.crm_email_replies
    (organization_id, workspace_id, contact_id, lead_email_id, account_id, crm_mailbox, address, subject, body_text, received_at)
  values
    (v_org, p_workspace, v_contact, v_email_id, null, p_mailbox, lower(btrim(p_address)),
     left(coalesce(p_subject, ''), 500), left(coalesce(p_body, ''), 60000), p_at)
  on conflict (lead_email_id) do nothing
  returning id into v_reply;
  if v_reply is null then
    return null;
  end if;

  -- On the lead's timeline, as record_crm_reply() does. A failure here never loses the answer itself.
  begin
    v_subject := coalesce(nullif(btrim(v_subject), ''), 'your email');
    v_words := left(btrim(coalesce(p_body, '')), 1000);
    insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)
    values (
      v_org, p_workspace, null, 'email',
      'Replied to “' || v_subject || '”' || case when v_words <> '' then E'\n\n' || v_words else '' end,
      v_contact,
      jsonb_build_object('source', 'lead-email', 'direction', 'in', 'leadEmailId', v_email_id::text, 'replyId', v_reply::text)
    );
    update public.crm_contacts
       set lead_status = 'connected'
     where id = v_contact and lead_status in ('new', 'open', 'attempted_to_contact');
  exception
    when others then
      null;
  end;

  -- Somebody who wrote back has engaged: no sequence goes on writing to them.
  if to_regprocedure('public.stop_enrollments_for_address(uuid, text, text)') is not null then
    begin
      perform public.stop_enrollments_for_address(v_org, p_address, 'replied');
    exception
      when others then
        null;
    end;
  end if;

  return v_reply;
end;
$$;

revoke all on function public.record_crm_mailbox_reply(uuid, text, text, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.record_crm_mailbox_reply(uuid, text, text, timestamptz, text, text) to service_role;

-- 236's record_crm_reply(), made again with one change: a lead email that went
-- from a CRM mailbox (from_mailbox set) is answered in that mailbox, never in
-- a mailbox of the Email page.
do $do$
begin
  if to_regclass('public.crm_lead_emails') is null or to_regclass('public.email_accounts') is null then
    return;
  end if;
  execute $f$
create or replace function public.record_crm_reply(
  p_account uuid,
  p_address text,
  p_at timestamptz,
  p_subject text,
  p_body text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_catalog
as $fn$
declare
  v_org uuid;
  v_email_id uuid;
  v_workspace uuid;
  v_contact uuid;
  v_subject text;
  v_reply uuid;
  v_words text;
begin
  if p_account is null or nullif(btrim(coalesce(p_address, '')), '') is null then
    return null;
  end if;

  select a.organization_id into v_org from public.email_accounts a where a.id = p_account;
  if v_org is null then
    raise exception 'record_crm_reply: unknown account %', p_account;
  end if;

  select e.id, e.workspace_id, e.contact_id, e.subject
    into v_email_id, v_workspace, v_contact, v_subject
    from public.crm_lead_emails e
   where e.organization_id = v_org
     and e.from_mailbox is null
     and lower(e.to_email) = lower(btrim(p_address))
     and e.sent_at > now() - interval '30 days'
   order by e.sent_at desc limit 1;
  if v_email_id is null then
    return null;
  end if;

  update public.crm_lead_emails e set replied_at = p_at where e.id = v_email_id and e.replied_at is null;
  if not found then return null; end if;

  insert into public.crm_email_replies
    (organization_id, workspace_id, contact_id, lead_email_id, account_id, address, subject, body_text, received_at)
  values
    (v_org, v_workspace, v_contact, v_email_id, p_account, lower(btrim(p_address)),
     left(coalesce(p_subject, ''), 500), left(coalesce(p_body, ''), 60000), p_at)
  on conflict (lead_email_id) do nothing
  returning id into v_reply;
  if v_reply is null then
    return null;
  end if;

  begin
    v_subject := coalesce(nullif(btrim(v_subject), ''), 'your email');
    v_words := left(btrim(coalesce(p_body, '')), 1000);
    insert into public.crm_activities (organization_id, workspace_id, user_id, type, description, contact_id, metadata)
    values (
      v_org, v_workspace, null, 'email',
      'Replied to “' || v_subject || '”' || case when v_words <> '' then E'\n\n' || v_words else '' end,
      v_contact,
      jsonb_build_object('source', 'lead-email', 'direction', 'in', 'leadEmailId', v_email_id::text, 'replyId', v_reply::text)
    );
    update public.crm_contacts
       set lead_status = 'connected'
     where id = v_contact and lead_status in ('new', 'open', 'attempted_to_contact');
  exception
    when others then
      null;
  end;

  if to_regprocedure('public.stop_enrollments_for_address(uuid, text, text)') is not null then
    begin
      perform public.stop_enrollments_for_address(v_org, p_address, 'replied');
    exception
      when others then
        null;
    end;
  end if;

  return v_reply;
end;
$fn$
  $f$;
  execute 'revoke all on function public.record_crm_reply(uuid, text, timestamptz, text, text) from public, anon, authenticated';
  execute 'grant execute on function public.record_crm_reply(uuid, text, timestamptz, text, text) to service_role';
end
$do$;

-- Tell the API about the new tables straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 244_crm_email.sql ▲▲▲

-- ▼▼▼ 245_no_free_trial.sql ▼▼▼

-- 245_no_free_trial.sql
-- There is no free trial any more. Every new team starts on the free Starter
-- plan, which opens every feature (241); plans differ only in people and
-- projects, and in the credits they give each month.
--
--   subscription_sync()   as in 229, but an owner with no row, and a row the
--                         database made by itself with its defaults, get
--                         Starter (status 'starter', plan 'starter') instead
--                         of 14 days of Advanced. Everything else is as it was:
--                         a team member gets their owner's row and nothing is
--                         written; a trial whose last day has passed becomes
--                         Starter; paid and lifetime rows are not touched.
--   subscriptions         a row made without a status or a plan is a Starter
--                         row (the column defaults).
--
-- A team that is in a trial today keeps it until its last day, then becomes
-- Starter, as before. Nobody is cut off.
--
-- Safe to run more than once. Changes nothing when the subscriptions table has
-- not been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.subscriptions') is null then
    raise notice 'The subscriptions table is not there yet: nothing was changed. Run this file again later.';
    return;
  end if;

  -- A row made without a status or a plan is a Starter row.
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'subscriptions' and column_name = 'status') then
    execute 'alter table public.subscriptions alter column status set default ''starter''';
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'subscriptions' and column_name = 'plan') then
    execute 'alter table public.subscriptions alter column plan set default ''starter''';
  end if;

  if to_regprocedure('public.subscription_holder(uuid)') is null then
    raise notice 'The subscription functions (229) are not there yet: only the defaults were changed. Run 229_subscriptions_server_owned.sql first, then this file again.';
    return;
  end if;

  execute $fn$
create or replace function public.subscription_sync()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_holder uuid;
  v_row public.subscriptions%rowtype;
begin
  if v_uid is null then return null; end if;
  v_holder := public.subscription_holder(v_uid);

  -- A team member: the owner's row, as it is. Only the owner's own visit changes it.
  if v_holder <> v_uid then
    select * into v_row from public.subscriptions s where s.user_id::text = v_holder::text limit 1;
    if not found then return null; end if;
    return to_jsonb(v_row);
  end if;

  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1 for update;

  if not found then
    -- A new owner: the free Starter plan. There is no trial any more.
    insert into public.subscriptions (user_id, status, plan, billing_cycle, trial_starts_at, trial_ends_at, cancel_at_period_end)
      values (v_uid, 'starter', 'starter', null, null, null, false)
      on conflict (user_id) do nothing;
  elsif v_row.stripe_subscription_id is null and v_row.trial_ends_at is null and (v_row.plan is null or v_row.plan = 'trial') then
    -- A row the database made by itself with its defaults: Starter.
    update public.subscriptions
      set status = 'starter', plan = 'starter', billing_cycle = null,
          cancel_at_period_end = false, updated_at = now()
      where user_id::text = v_uid::text;
  elsif v_row.status = 'trial' and v_row.trial_ends_at is not null and v_row.trial_ends_at <= now() then
    -- A trial from before (a team keeps it until its last day): over, so Starter.
    update public.subscriptions set status = 'starter', plan = 'starter', updated_at = now()
      where user_id::text = v_uid::text;
  end if;

  select * into v_row from public.subscriptions s where s.user_id::text = v_uid::text limit 1;
  if not found then return null; end if;
  return to_jsonb(v_row);
end
$$
  $fn$;

  execute 'revoke all on function public.subscription_sync() from public, anon';
  execute 'grant execute on function public.subscription_sync() to authenticated, service_role';
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 245_no_free_trial.sql ▲▲▲

-- ▼▼▼ 246_basic_ten_projects.sql ▼▼▼

-- 246_basic_ten_projects.sql
-- The Basic plan holds 10 projects (it had no limit). Starter stays at 3;
-- Advanced and Premium stay without a limit.
--
-- A Basic team that already has more than 10 projects keeps every one of
-- them: plan_guard_count (230) only refuses adding a project, it never
-- removes or hides one.
--
-- Safe to run more than once. Changes nothing when the plan_limits table has
-- not been made yet (230).

set search_path = public;

do $do$
begin
  if to_regclass('public.plan_limits') is null then
    raise notice 'The plan_limits table is not there yet: nothing was changed. Run this file again later.';
    return;
  end if;

  execute $q$update public.plan_limits set projects = 10 where tier = 'basic'$q$;
end
$do$;

-- ▲▲▲ 246_basic_ten_projects.sql ▲▲▲

-- ▼▼▼ 247_slack_notices.sql ▼▼▼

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

-- ▲▲▲ 247_slack_notices.sql ▲▲▲

-- ▼▼▼ 248_project_ai.sql ▼▼▼

-- 248_project_ai.sql
-- The AI assistant of the project pages ("Ask AI"): a person writes what they
-- want done with their tasks, the AI makes a plan, and the page makes the
-- changes after "Yes, do it".
--
--   credit_costs   a price for one plan: 'ai_assistant', 10 credits. A price
--                  already there is left as it is.
--   auto_usage     may also hold the cost of a plan (feature 'project_ai'),
--                  which is how "how often this hour" is counted.
--
-- Safe to run more than once. Changes nothing when credits (228) or
-- automation (187) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.credit_costs') is null then
    raise notice 'Credits (228) are not there yet: no price was added. Run 228_credits.sql first, then this file again.';
    return;
  end if;
  execute $q$
    insert into public.credit_costs (action, credits) values
      ('ai_assistant', 10)
    on conflict (action) do nothing
  $q$;
end
$do$;

do $do$
declare
  c record;
begin
  if to_regclass('public.auto_usage') is null then
    raise notice 'Automation (187) is not there yet: auto_usage was not changed.';
    return;
  end if;
  -- The check on feature (named by Postgres in 187) is replaced by one that also takes 'project_ai'.
  for c in
    select conname from pg_constraint
     where conrelid = 'public.auto_usage'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%feature%'
  loop
    execute format('alter table public.auto_usage drop constraint %I', c.conname);
  end loop;
  execute $q$
    alter table public.auto_usage add constraint auto_usage_feature_check
      -- Every kind known today, also the later ones (253's 'ai_chat'), so running this file again after
      -- them never refuses rows they wrote. 'not valid': only new rows are checked; an old row never stops the file.
      check (feature in ('step', 'web', 'assistant', 'test', 'project_ai', 'ai_chat')) not valid
  $q$;
end
$do$;

-- ▲▲▲ 248_project_ai.sql ▲▲▲

-- ▼▼▼ 249_hr_clock_safe.sql ▼▼▼

-- 249_hr_clock_safe.sql
-- A clock nobody can cheat, and a record of every fix.
--
-- 1. The time comes from the server. Clock in and Clock out are two database
--    functions, hr_clock_in and hr_clock_out, that write now(). The time on
--    the person's PC is never used, so changing it makes no hours.
-- 2. One open shift per person in a team. Clock in while a shift is open
--    hands back that shift (already_open) instead of starting a second one.
--    If two shifts are open at once today, the older one ends when the newer
--    one began (they would count the same hours twice). The person stays on
--    the clock with the newer one; the change is kept with a reason.
-- 3. No made-up hours. A member can no longer write a shift of their own
--    straight from the app: no insert, no update. A shift is started and
--    ended only through the two functions. A row written straight from the
--    app may never change a time, also not by the owner.
-- 4. The owner (or a member the owner gave all of HR, "manage") fixes a shift
--    through hr_fix_time_entry: never in the future, never ending before it
--    starts, 24 hours at most, and always with a reason. A member with HR
--    cannot fix their own shift; the owner does that.
-- 5. Every fix is kept in time_entry_changes: who, when, the times before and
--    after, and why. A deleted shift is kept there too. Nobody can write to
--    that table from the app; the people who see the shift can read it.
--
-- Nothing here ends anybody's shift by itself: no job, no timer, no limit on
-- how long a shift may stay open (see 225).
--
-- Needs 036 (time_entries), 224 (has_hr_access). Safe to run more than once.

set search_path = public;

-- ── Every fix of a shift ───────────────────────────────────────────────────

create table if not exists public.time_entry_changes (
  change_id          uuid primary key default gen_random_uuid(),
  entry_id           uuid not null,
  organization_id    uuid not null,
  user_id            uuid not null,
  changed_by         uuid,
  changed_by_name    text,
  changed_at         timestamptz not null default now(),
  old_clocked_in_at  timestamptz,
  new_clocked_in_at  timestamptz,
  old_clocked_out_at timestamptz,
  new_clocked_out_at timestamptz,
  reason             text not null,
  kind               text not null default 'fix' check (kind in ('fix', 'delete', 'repair'))
);

create index if not exists idx_time_entry_changes_entry
  on public.time_entry_changes (organization_id, entry_id, changed_at desc);

alter table public.time_entry_changes enable row level security;

revoke all on public.time_entry_changes from public, anon, authenticated;
grant select on public.time_entry_changes to authenticated;
grant all on public.time_entry_changes to service_role;

-- Read by the person whose shift it is, the owner and admins, and a member with HR.
-- Written only by the functions below.
drop policy if exists time_entry_changes_read on public.time_entry_changes;
create policy time_entry_changes_read on public.time_entry_changes
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_org_admin_or_owner(organization_id)
    or public.has_hr_access(organization_id, 'use')
  );

-- ── The old ways a member wrote their own hours ────────────────────────────

drop policy if exists "members_clock_in_own" on public.time_entries;
drop policy if exists "members_clock_out_own_open" on public.time_entries;
revoke insert on public.time_entries from anon, authenticated;

-- Replaced by hr_time_entries_guard below.
drop trigger if exists enforce_clock_out_only_update on public.time_entries;

-- ── One open shift per person in a team ────────────────────────────────────

-- Two shifts open at once: the older one ends when the newer one began.
with ranked as (
  select entry_id,
         lead(clocked_in_at) over (
           partition by organization_id, user_id
           order by clocked_in_at, entry_id
         ) as next_in
  from public.time_entries
  where clocked_out_at is null
),
closed as (
  update public.time_entries t
     set clocked_out_at = greatest(r.next_in, t.clocked_in_at),
         edited_at = now()
    from ranked r
   where t.entry_id = r.entry_id
     and r.next_in is not null
  returning t.entry_id, t.organization_id, t.user_id, t.clocked_in_at, t.clocked_out_at
)
insert into public.time_entry_changes (
  entry_id, organization_id, user_id, changed_by, changed_by_name,
  old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
)
select entry_id, organization_id, user_id, null, 'TaskCalendar',
       clocked_in_at, clocked_in_at, null, clocked_out_at,
       'Two shifts were open at the same time. The older one now ends when the newer one began.',
       'repair'
from closed;

create unique index if not exists time_entries_one_open_shift
  on public.time_entries (organization_id, user_id)
  where clocked_out_at is null;

-- ── No time written straight from the app ──────────────────────────────────

-- current_user is 'authenticated' (or 'anon') for a write straight from the
-- app, and the owner of the function for a write inside hr_clock_in,
-- hr_clock_out or hr_fix_time_entry (security definer). The server
-- (service_role) and the SQL editor are not limited.
create or replace function public.hr_time_entries_guard()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      raise exception 'Use Clock in to start a shift.' using errcode = '42501';
    end if;
    if new.entry_id is distinct from old.entry_id
       or new.organization_id is distinct from old.organization_id
       or new.user_id is distinct from old.user_id
       or new.clocked_in_at is distinct from old.clocked_in_at
       or new.clocked_out_at is distinct from old.clocked_out_at
       or new.created_at is distinct from old.created_at
       or new.edited_by is distinct from old.edited_by
       or new.edited_at is distinct from old.edited_at
       or new.auto_closed is distinct from old.auto_closed
    then
      raise exception 'Times change only through Clock in, Clock out or Fix time.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists hr_time_entries_guard on public.time_entries;
create trigger hr_time_entries_guard before insert or update on public.time_entries
  for each row execute function public.hr_time_entries_guard();

-- A deleted shift is kept in the list of changes.
create or replace function public.hr_time_entries_deleted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.time_entry_changes (
    entry_id, organization_id, user_id, changed_by, changed_by_name,
    old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
  )
  values (
    old.entry_id, old.organization_id, old.user_id, auth.uid(),
    (select coalesce(nullif(btrim(up.display_name), ''), nullif(btrim(up.email), ''))
       from public.user_profiles up where up.id = auth.uid()),
    old.clocked_in_at, null, old.clocked_out_at, null, 'Shift deleted', 'delete'
  );
  return old;
end;
$$;

drop trigger if exists hr_time_entries_deleted on public.time_entries;
create trigger hr_time_entries_deleted after delete on public.time_entries
  for each row execute function public.hr_time_entries_deleted();

-- ── Clock in ───────────────────────────────────────────────────────────────

create or replace function public.hr_clock_in(
  p_org uuid,
  p_user_name text default null,
  p_project_id uuid default null,
  p_project_name text default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.time_entries;
  v_name text;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  if p_org is null or not public.is_org_member(p_org) then
    raise exception 'You are not a member of this team.' using errcode = '42501';
  end if;

  -- Already on the clock: hand back that shift.
  select * into v_row
    from public.time_entries
   where organization_id = p_org and user_id = v_uid and clocked_out_at is null
   order by clocked_in_at desc
   limit 1;
  if found then
    return jsonb_build_object('entry', to_jsonb(v_row), 'already_open', true);
  end if;

  v_name := nullif(left(btrim(coalesce(p_user_name, '')), 200), '');
  if v_name is null then
    select coalesce(nullif(btrim(up.display_name), ''), nullif(btrim(up.email), ''))
      into v_name
      from public.user_profiles up
     where up.id = v_uid;
  end if;

  insert into public.time_entries (
    organization_id, user_id, user_name, project_id, project_name, notes, clocked_in_at
  )
  values (
    p_org, v_uid, v_name, p_project_id,
    nullif(left(btrim(coalesce(p_project_name, '')), 300), ''),
    nullif(left(btrim(coalesce(p_notes, '')), 2000), ''),
    now()
  )
  on conflict (organization_id, user_id) where clocked_out_at is null do nothing
  returning * into v_row;

  if not found then
    -- Clocked in at the same moment in another tab: hand back that shift.
    select * into v_row
      from public.time_entries
     where organization_id = p_org and user_id = v_uid and clocked_out_at is null
     limit 1;
    return jsonb_build_object('entry', to_jsonb(v_row), 'already_open', true);
  end if;

  return jsonb_build_object('entry', to_jsonb(v_row), 'already_open', false);
end;
$$;

revoke all on function public.hr_clock_in(uuid, text, uuid, text, text) from public, anon;
grant execute on function public.hr_clock_in(uuid, text, uuid, text, text) to authenticated;

-- ── Clock out ──────────────────────────────────────────────────────────────

-- Only the person's own open shift. Somebody who has left the team can still
-- end the shift they had open.
create or replace function public.hr_clock_out(
  p_org uuid,
  p_entry uuid default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.time_entries;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  update public.time_entries
     set clocked_out_at = now(),
         notes = coalesce(nullif(left(btrim(coalesce(p_notes, '')), 2000), ''), notes)
   where organization_id = p_org
     and user_id = v_uid
     and clocked_out_at is null
     and (p_entry is null or entry_id = p_entry)
  returning * into v_row;

  if not found then
    -- Already ended (in another tab, or fixed by the owner).
    return jsonb_build_object('entry', null);
  end if;
  return jsonb_build_object('entry', to_jsonb(v_row));
end;
$$;

revoke all on function public.hr_clock_out(uuid, uuid, text) from public, anon;
grant execute on function public.hr_clock_out(uuid, uuid, text) to authenticated;

-- ── Fix time ───────────────────────────────────────────────────────────────

-- p_clocked_out_at null keeps an open shift open; a closed shift keeps an end.
-- p_notes null keeps the notes; '' clears them.
create or replace function public.hr_fix_time_entry(
  p_entry uuid,
  p_clocked_in_at timestamptz,
  p_clocked_out_at timestamptz,
  p_notes text,
  p_reason text
)
returns public.time_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.time_entries;
  v_new public.time_entries;
  v_owner boolean;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v_name text;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  select * into v_old from public.time_entries where entry_id = p_entry for update;
  if not found then
    raise exception 'This shift was not found.' using errcode = 'P0002';
  end if;

  v_owner := public.is_org_owner(v_old.organization_id);
  if not v_owner and not public.has_hr_access(v_old.organization_id, 'manage') then
    raise exception 'Only the owner can fix time entries.' using errcode = '42501';
  end if;
  if not v_owner and v_old.user_id = v_uid then
    raise exception 'Ask the owner to fix your own time.' using errcode = '42501';
  end if;

  if v_reason = '' then
    raise exception 'Please say why you are changing the time.' using errcode = '22023';
  end if;
  if p_clocked_in_at is null then
    raise exception 'Enter the time the shift started.' using errcode = '22023';
  end if;
  if p_clocked_in_at > now() then
    raise exception 'A shift cannot start in the future.' using errcode = '22023';
  end if;
  if p_clocked_out_at is null then
    if v_old.clocked_out_at is not null then
      raise exception 'Enter the time the shift ended.' using errcode = '22023';
    end if;
  else
    if p_clocked_out_at > now() then
      raise exception 'A shift cannot end in the future.' using errcode = '22023';
    end if;
    if p_clocked_out_at <= p_clocked_in_at then
      raise exception 'A shift must end after it starts.' using errcode = '22023';
    end if;
    if p_clocked_out_at - p_clocked_in_at > interval '24 hours' then
      raise exception 'A shift can be 24 hours at most.' using errcode = '22023';
    end if;
  end if;

  select coalesce(nullif(btrim(up.display_name), ''), nullif(btrim(up.email), ''))
    into v_name
    from public.user_profiles up
   where up.id = v_uid;

  update public.time_entries
     set clocked_in_at = p_clocked_in_at,
         clocked_out_at = p_clocked_out_at,
         notes = case when p_notes is null then notes else nullif(left(btrim(p_notes), 2000), '') end,
         edited_by = v_uid,
         edited_at = now()
   where entry_id = p_entry
  returning * into v_new;

  if v_old.clocked_in_at is distinct from v_new.clocked_in_at
     or v_old.clocked_out_at is distinct from v_new.clocked_out_at then
    insert into public.time_entry_changes (
      entry_id, organization_id, user_id, changed_by, changed_by_name,
      old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
    )
    values (
      v_old.entry_id, v_old.organization_id, v_old.user_id, v_uid, v_name,
      v_old.clocked_in_at, v_new.clocked_in_at, v_old.clocked_out_at, v_new.clocked_out_at, v_reason, 'fix'
    );
  end if;

  return v_new;
end;
$$;

revoke all on function public.hr_fix_time_entry(uuid, timestamptz, timestamptz, text, text) from public, anon;
grant execute on function public.hr_fix_time_entry(uuid, timestamptz, timestamptz, text, text) to authenticated;

-- Tell the API about the new functions and table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 249_hr_clock_safe.sql ▲▲▲

-- ▼▼▼ 250_hr_hours_payroll.sql ▼▼▼

-- 250_hr_hours_payroll.sql
-- Hours and payroll that come out right.
--
-- The app now reads every time entry (not only the first 1,000 rows), one
-- page after another sorted by clock-in time, and a payroll run reads the
-- entries of its period by clock-in time for the whole company. This index
-- lets the database find those rows quickly, also when there are many.
--
--   time_entries   index (organization_id, clocked_in_at, entry_id)
--
-- The company time zone needs nothing here: it is kept in the organisation's
-- settings (settings.companyTimeZone), saved by the owner in HR settings.
--
-- Safe to run more than once. Changes nothing when time tracking (036) is
-- not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.time_entries') is null then
    raise notice 'Time tracking (036) is not there yet: nothing was changed. Run 036_time_tracking_and_expenses.sql first, then this file again.';
    return;
  end if;
  execute $q$
    create index if not exists idx_time_entries_org_clock_in
      on public.time_entries (organization_id, clocked_in_at, entry_id)
  $q$;
end
$do$;

-- ▲▲▲ 250_hr_hours_payroll.sql ▲▲▲

-- ▼▼▼ 251_hr_self_service.sql ▼▼▼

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

-- ▲▲▲ 251_hr_self_service.sql ▲▲▲

-- ▼▼▼ 252_currency_per_item.sql ▼▼▼

-- 252_currency_per_item.sql
-- Every money item can be in its own currency.
--
-- The company currency (Settings → Company currency) is now the default for
-- new items. Each deal, service, invoice, billing plan, expense, salary and
-- payslip keeps the currency it was entered in. The app never adds two
-- currencies together: totals are shown as "£4,200 + $1,150".
--
-- What this file does:
--   1. company_currency(org): the company currency the way the app works it
--      out: the one set in the company settings, else the one of the
--      company's country, else US dollars.
--   2. Rows that have no currency yet (deals, services, invoices) get the
--      company currency, so they keep meaning what they mean today even if
--      the company currency is changed later. No amount is changed.
--   3. A new row saved without a currency gets the company currency, not US
--      dollars (deals, services, expenses, salaries, pay runs, payslips).
--   4. A billing plan may be in any three-letter currency, not only eight.
--
-- Safe to run more than once.

-- ---------------------------------------------------------------- 1. company currency

create or replace function public.company_currency(p_org uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_settings jsonb;
  v_country text;
  v_code text;
begin
  select o.settings, o.country into v_settings, v_country
  from public.organizations o
  where o.organization_id = p_org;

  v_code := upper(btrim(coalesce(v_settings->>'currency', '')));
  if v_code ~ '^[A-Z]{3}$' then
    return v_code;
  end if;

  -- The same list as src/lib/countries.ts.
  v_code := case upper(btrim(coalesce(v_country, '')))
      when 'AE' then 'AED' when 'AR' then 'ARS' when 'AT' then 'EUR' when 'AU' then 'AUD' when 'BD' then 'BDT' when 'BE' then 'EUR'
      when 'BR' then 'BRL' when 'CA' then 'CAD' when 'CH' then 'CHF' when 'CL' then 'CLP' when 'CN' then 'CNY' when 'CO' then 'COP'
      when 'CZ' then 'CZK' when 'DE' then 'EUR' when 'DK' then 'DKK' when 'EG' then 'EGP' when 'ES' then 'EUR' when 'FI' then 'EUR'
      when 'FR' then 'EUR' when 'GB' then 'GBP' when 'GR' then 'EUR' when 'HK' then 'HKD' when 'HU' then 'HUF' when 'ID' then 'IDR'
      when 'IE' then 'EUR' when 'IL' then 'ILS' when 'IN' then 'INR' when 'IT' then 'EUR' when 'JP' then 'JPY' when 'KE' then 'KES'
      when 'KR' then 'KRW' when 'KW' then 'KWD' when 'LK' then 'LKR' when 'MA' then 'MAD' when 'MX' then 'MXN' when 'MY' then 'MYR'
      when 'NG' then 'NGN' when 'NL' then 'EUR' when 'NO' then 'NOK' when 'NZ' then 'NZD' when 'PE' then 'PEN' when 'PH' then 'PHP'
      when 'PK' then 'PKR' when 'PL' then 'PLN' when 'PT' then 'EUR' when 'QA' then 'QAR' when 'RO' then 'RON' when 'RU' then 'RUB'
      when 'SA' then 'SAR' when 'SE' then 'SEK' when 'SG' then 'SGD' when 'TH' then 'THB' when 'TR' then 'TRY' when 'TW' then 'TWD'
      when 'UA' then 'UAH' when 'US' then 'USD' when 'VN' then 'VND' when 'ZA' then 'ZAR'
      else null
    end;
  return coalesce(v_code, 'USD');
end;
$$;

comment on function public.company_currency(uuid) is
  'The company currency: settings.currency, else the currency of the company''s country, else USD. The default for new money items.';

revoke all on function public.company_currency(uuid) from public;
revoke all on function public.company_currency(uuid) from anon;
grant execute on function public.company_currency(uuid) to authenticated, service_role;

-- A row saved without a currency gets the company currency.
create or replace function public.fill_company_currency()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.currency is null or btrim(new.currency) = '' then
    new.currency := public.company_currency(new.organization_id);
  else
    new.currency := upper(btrim(new.currency));
  end if;
  return new;
end;
$$;

revoke all on function public.fill_company_currency() from public;
revoke all on function public.fill_company_currency() from anon;

-- ---------------------------------------------------------------- 2 and 3. each table

do $$
declare
  t text;
begin
  foreach t in array array['crm_deals', 'crm_client_accounts', 'expenses', 'employee_profiles', 'payroll_runs', 'payroll_items']
  loop
    if to_regclass('public.' || t) is null or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name = 'currency'
    ) then
      continue;
    end if;

    -- Old rows without a currency: the company currency. Amounts stay as they are.
    -- Only the currency is filled in, so the table's own checks are switched off
    -- for this one step: an old row that a check would refuse for another reason
    -- (a deal linked to a lead of another workspace) must not stop the file.
    -- (The same is done in 204. If anything fails, all of it is undone.)
    execute format('alter table public.%I disable trigger user', t);
    execute format(
      'update public.%I set currency = public.company_currency(organization_id) where currency is null or btrim(currency) = %L',
      t, '');
    execute format('alter table public.%I enable trigger user', t);

    -- New rows without a currency: the company currency, not a fixed default.
    execute format('drop trigger if exists %I on public.%I', t || '_company_currency', t);
    execute format(
      'create trigger %I before insert or update of currency on public.%I for each row execute function public.fill_company_currency()',
      t || '_company_currency', t);
    execute format('alter table public.%I alter column currency drop default', t);
  end loop;
end $$;

-- Invoices belong to a workspace; the workspace belongs to the company.
do $$
begin
  if to_regclass('public.sr_invoices') is not null and to_regclass('public.workspaces') is not null then
    alter table public.sr_invoices disable trigger user;
    update public.sr_invoices i
       set currency = public.company_currency(w.organization_id)
      from public.workspaces w
     where w.workspace_id = i.workspace_id
       and (i.currency is null or btrim(i.currency) = '');
    alter table public.sr_invoices enable trigger user;
  end if;
end $$;

-- ---------------------------------------------------------------- 4. billing plans in any currency

do $$
begin
  if to_regclass('public.sr_projects') is not null then
    alter table public.sr_projects drop constraint if exists sr_projects_currency_check;
    if not exists (
      select 1 from pg_constraint
      where conname = 'sr_projects_currency_code'
        and conrelid = 'public.sr_projects'::regclass
    ) then
      alter table public.sr_projects
        add constraint sr_projects_currency_code check (currency ~ '^[A-Z]{3}$');
    end if;
  end if;
end $$;

-- The API learns the change at once.
notify pgrst, 'reload schema';

-- ▲▲▲ 252_currency_per_item.sql ▲▲▲

-- ▼▼▼ 253_ai_chat.sql ▼▼▼

-- 253_ai_chat.sql
-- The AI page (/ai): a chat with AI agents, like Claude's own. Each agent knows
-- one part of the app (projects, sales, email, HR, money, reports). It answers,
-- and when something should change it shows a plan first; the page makes the
-- ticked changes only after "Yes, do it", with the person's own sign-in.
--
--   ai_chats           one row per chat: whose it is, its title. Private to the
--                      person who made it: nobody else reads, renames or
--                      deletes it (not the owner of the team either).
--   ai_chat_messages   the messages of a chat: what the person wrote, and what
--                      the agents answered (their steps, plan and result in
--                      `payload`). Private in the same way.
--   credit_costs       'ai_chat', 5 credits: one answer of an agent that only
--                      answers (Reports). An agent that may plan changes costs
--                      'ai_assistant' (10, from 248). A price already there is
--                      left as it is.
--   auto_usage         may also hold the cost of an answer (feature 'ai_chat'),
--                      which is how "how often this hour" is counted.
--
-- Safe to run more than once. The prices and the usage are left alone when
-- credits (228) or automation (187) are not there yet.

set search_path = public;

-- ── the chats ───────────────────────────────────────────────────────────────

create table if not exists public.ai_chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  organization_id uuid references public.organizations(organization_id) on delete cascade,
  title text not null default 'New chat' check (char_length(title) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_chats_user_idx on public.ai_chats (user_id, updated_at desc);

create table if not exists public.ai_chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.ai_chats(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null default '' check (char_length(content) <= 30000),
  payload jsonb not null default '{}'::jsonb check (pg_column_size(payload) <= 1000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_chat_messages_chat_idx on public.ai_chat_messages (chat_id, created_at);

-- Only the person, through their own sign-in. The browser's anon key gets nothing.
alter table public.ai_chats enable row level security;
alter table public.ai_chat_messages enable row level security;
revoke all on public.ai_chats from anon;
revoke all on public.ai_chat_messages from anon;
grant select, insert, update, delete on public.ai_chats to authenticated;
grant select, insert, update, delete on public.ai_chat_messages to authenticated;
grant all on public.ai_chats to service_role;
grant all on public.ai_chat_messages to service_role;

drop policy if exists ai_chats_own on public.ai_chats;
create policy ai_chats_own on public.ai_chats for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists ai_chat_messages_own on public.ai_chat_messages;
create policy ai_chat_messages_own on public.ai_chat_messages for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.ai_chats c where c.id = chat_id and c.user_id = auth.uid())
  );

-- A new message brings its chat to the top of the list.
create or replace function public.ai_chat_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.ai_chats set updated_at = now() where id = new.chat_id;
  return new;
end;
$$;
revoke all on function public.ai_chat_touch() from public, anon, authenticated;

drop trigger if exists ai_chat_messages_touch on public.ai_chat_messages;
create trigger ai_chat_messages_touch
  after insert on public.ai_chat_messages
  for each row execute function public.ai_chat_touch();

-- ── the price of an answer ──────────────────────────────────────────────────

do $do$
begin
  if to_regclass('public.credit_costs') is null then
    raise notice 'Credits (228) are not there yet: no price was added. Run 228_credits.sql first, then this file again.';
    return;
  end if;
  execute $q$
    insert into public.credit_costs (action, credits) values
      ('ai_chat', 5)
    on conflict (action) do nothing
  $q$;
end
$do$;

-- ── recording the AI use ────────────────────────────────────────────────────

do $do$
declare
  c record;
begin
  if to_regclass('public.auto_usage') is null then
    raise notice 'Automation (187) is not there yet: auto_usage was not changed.';
    return;
  end if;
  -- The check on feature is replaced by one that also takes 'ai_chat' (and everything 248 took).
  for c in
    select conname from pg_constraint
     where conrelid = 'public.auto_usage'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%feature%'
  loop
    execute format('alter table public.auto_usage drop constraint %I', c.conname);
  end loop;
  execute $q$
    alter table public.auto_usage add constraint auto_usage_feature_check
      -- Every kind known today, also the later ones (253's 'ai_chat'), so running this file again after
      -- them never refuses rows they wrote. 'not valid': only new rows are checked; an old row never stops the file.
      check (feature in ('step', 'web', 'assistant', 'test', 'project_ai', 'ai_chat')) not valid
  $q$;
end
$do$;

-- ▲▲▲ 253_ai_chat.sql ▲▲▲

-- ▼▼▼ 254_hr_leavers.sql ▼▼▼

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

-- ▲▲▲ 254_hr_leavers.sql ▲▲▲

-- ▼▼▼ 255_sequences_like_apollo.sql ▼▼▼

-- 255_sequences_like_apollo.sql
--
-- Sequences that work and look like Apollo's.
--
--   Part one: the page. Numbers for the list of sequences and for every step,
--   and people who can be paused and picked up again.
--   Part two: more kinds of step. A manual email (written or checked by a
--   person before it goes), a phone call, a to-do and a LinkedIn reminder.
--   The last four are TASKS for a person; doing one moves the person on.
--   Part three: smarter sending. A/B versions of a step, a follow-up that
--   replies to the subject the person actually got, chosen days and hours in
--   the person's own time zone, more stop rules, and clicks.
--
-- Every sequence that exists keeps sending exactly as before: its steps are
-- automatic emails, its delays are what they were, and nothing new switches
-- on by itself.
--
-- Safe to run more than once. Every check added or replaced here carries the
-- COMPLETE list of values and is added "not valid", so running the whole
-- set-up file again never fails on rows that exist. It changes nothing while
-- the sequence tables (158, 159) are not there yet.

set search_path = public;

-- ── 1. people: paused, and why they stopped ────────────────────────────

do $do$
begin
  if to_regclass('public.email_sequence_enrollments') is null or to_regclass('public.email_messages') is null then
    raise notice 'The sequence tables are not there yet: run the email files (152 to 168) first, then this file again.';
    return;
  end if;

  -- 'paused': one person held where they are, while the rest of the sequence goes on.
  execute 'alter table public.email_sequence_enrollments drop constraint if exists email_sequence_enrollments_status_check';
  execute $q$alter table public.email_sequence_enrollments add constraint email_sequence_enrollments_status_check
    check (status in ('active','paused','stopped','completed')) not valid$q$;

  -- 'meeting_booked' and 'lead_stage' are the two new stop rules (part three).
  execute 'alter table public.email_sequence_enrollments drop constraint if exists email_sequence_enrollments_stop_reason_check';
  execute $q$alter table public.email_sequence_enrollments add constraint email_sequence_enrollments_stop_reason_check
    check (stop_reason is null or stop_reason in
      ('replied','bounced','unsubscribed','failed','manual','meeting_booked','lead_stage')) not valid$q$;

  execute 'alter table public.email_sequence_enrollments add column if not exists paused_at timestamptz';

  -- One OPEN enrollment per address per sequence: a paused person is still in
  -- it, and enrolling them again would send them every step twice. The index
  -- from 158 (active only) stays; this one covers paused people as well.
  execute $q$create unique index if not exists email_enrollments_one_open
    on public.email_sequence_enrollments (sequence_id, lower(to_email))
    where status in ('active','paused')$q$;

  -- Clicks, counted the way opens are (161): the first one never moves, and
  -- every one after it adds to the count. Tracking them is part three.
  execute 'alter table public.email_messages add column if not exists clicked_at timestamptz';
  execute 'alter table public.email_messages add column if not exists click_count integer not null default 0';
  -- 161 is optional; the numbers below read these, so they are made sure of here.
  execute 'alter table public.email_messages add column if not exists opened_at timestamptz';
  execute 'alter table public.email_messages add column if not exists open_was_prefetch boolean not null default false';
  if to_regclass('public.email_campaigns') is not null then
    execute 'alter table public.email_campaigns add column if not exists clicked_count integer not null default 0';
  end if;
end
$do$;

-- ── 2. stopping also reaches paused people ─────────────────────────────
--
-- Re-declared from 159 with one change: a PAUSED enrollment is stopped too.
-- Somebody paused who then replies, bounces or unsubscribes has still done
-- that, and picking them up again later must not start the follow-ups again.
-- Everything else is exactly as 159 has it: the first reason wins, and a step
-- already waiting in the queue is taken back in the same statement.

create or replace function public.stop_enrollments_for_address(
  p_org uuid,
  p_address text,
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_stopped integer;
begin
  with stopped as (
    update public.email_sequence_enrollments e
       set status = 'stopped',
           stop_reason = p_reason,
           stopped_at = now(),
           next_due_at = null,
           paused_at = null
     where e.organization_id = p_org
       and lower(e.to_email) = lower(trim(p_address))
       and e.status in ('active', 'paused')
    returning e.id
  ), cancelled as (
    update public.email_messages m
       set status = 'failed',
           last_error = 'Cancelled: the sequence stopped (' || p_reason || ') before this step was sent.'
      from stopped
     where m.enrollment_id = stopped.id
       and m.status = 'queued'
    returning m.id
  )
  select count(*) into v_stopped from stopped;

  return v_stopped;
end;
$$;

revoke all on function public.stop_enrollments_for_address(uuid, text, text) from public, anon, authenticated;
grant execute on function public.stop_enrollments_for_address(uuid, text, text) to service_role;

create or replace function public.stop_enrollment(
  p_enrollment uuid,
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_stopped integer;
begin
  with stopped as (
    update public.email_sequence_enrollments e
       set status = 'stopped',
           stop_reason = p_reason,
           stopped_at = now(),
           next_due_at = null,
           paused_at = null
     where e.id = p_enrollment
       and e.status in ('active', 'paused')
    returning e.id
  ), cancelled as (
    update public.email_messages m
       set status = 'failed',
           last_error = 'Cancelled: the sequence stopped (' || p_reason || ') before this step was sent.'
      from stopped
     where m.enrollment_id = stopped.id
       and m.status = 'queued'
    returning m.id
  )
  select count(*) into v_stopped from stopped;

  return v_stopped;
end;
$$;

revoke all on function public.stop_enrollment(uuid, text) from public, anon, authenticated;
grant execute on function public.stop_enrollment(uuid, text) to service_role;

-- ── 3. pause, pick up, remove: many people at once ─────────────────────
--
-- The People tab's three buttons. Definer functions with their own check,
-- because pausing has to take back a step already in the queue, and the
-- browser has no UPDATE on email_messages at all (152), by design.
--
-- Each one skips, quietly, every row the caller may not change: a person of
-- another workspace, a viewer, a row that does not exist. It raises only when
-- the caller may change NONE of what they asked for, so a stranger learns
-- nothing and gets an error, and a mixed list does what it can.

create or replace function public.email_sequence_may_change(p_enrollment uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_org uuid;
  v_workspace uuid;
begin
  select s.organization_id, s.workspace_id
    into v_org, v_workspace
    from public.email_sequence_enrollments e
    join public.email_sequences s on s.id = e.sequence_id
   where e.id = p_enrollment;
  if v_org is null then
    return false;
  end if;
  return public.can_access_email_scope(v_org, v_workspace) and not public.is_org_viewer(v_org);
end;
$$;

revoke all on function public.email_sequence_may_change(uuid) from public, anon, authenticated;

create or replace function public.pause_sequence_enrollments(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_id uuid;
  v_allowed integer := 0;
  v_paused integer := 0;
  v_step integer;
begin
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    if not public.email_sequence_may_change(v_id) then
      continue;
    end if;
    v_allowed := v_allowed + 1;

    -- A step already in the queue is taken back, and the person is set back
    -- to it, due at once: picking them up sends it then, not never. A step
    -- the mail server already has ('sending') cannot be taken back; picking
    -- them up deals with what came of it.
    with taken as (
      update public.email_messages m
         set status = 'failed',
             last_error = 'Cancelled: this person was paused before this step was sent.'
       where m.enrollment_id = v_id
         and m.status = 'queued'
      returning m.step_index
    )
    select min(t.step_index) into v_step from taken t;

    update public.email_sequence_enrollments e
       set status = 'paused',
           paused_at = now(),
           current_step = coalesce(v_step, e.current_step),
           next_due_at = case when v_step is not null then now() else e.next_due_at end
     where e.id = v_id
       and e.status = 'active';
    if found then
      v_paused := v_paused + 1;
    end if;
  end loop;

  if v_allowed = 0 and coalesce(array_length(p_ids, 1), 0) > 0 then
    raise exception 'You cannot change these people.';
  end if;
  return v_paused;
end;
$$;

revoke all on function public.pause_sequence_enrollments(uuid[]) from public, anon;
grant execute on function public.pause_sequence_enrollments(uuid[]) to authenticated, service_role;

create or replace function public.resume_sequence_enrollments(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_id uuid;
  v_allowed integer := 0;
  v_resumed integer := 0;
  v_e public.email_sequence_enrollments%rowtype;
  v_sent_at timestamptz;
  v_delay integer;
begin
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    if not public.email_sequence_may_change(v_id) then
      continue;
    end if;
    v_allowed := v_allowed + 1;

    select * into v_e from public.email_sequence_enrollments e where e.id = v_id and e.status = 'paused' for update;
    if not found then
      continue;
    end if;

    -- Nothing scheduled, and the step before went out while they were paused:
    -- record_send_result() leaves a paused person alone, so the next step is
    -- scheduled here instead, from the moment that step was sent.
    if v_e.next_due_at is null and v_e.current_step > 0 then
      select m.sent_at into v_sent_at
        from public.email_messages m
       where m.enrollment_id = v_id
         and m.step_index = v_e.current_step - 1
         and m.status = 'sent'
       order by m.sent_at desc nulls last
       limit 1;
      if v_sent_at is not null then
        select st.delay_hours into v_delay
          from public.email_sequence_steps st
         where st.sequence_id = v_e.sequence_id
           and st.step_index = v_e.current_step;
        if v_delay is null then
          update public.email_sequence_enrollments e
             set status = 'completed', paused_at = null, next_due_at = null
           where e.id = v_id;
          v_resumed := v_resumed + 1;
          continue;
        end if;
        v_e.next_due_at := greatest(now(), v_sent_at + make_interval(hours => v_delay));
      end if;
    end if;

    update public.email_sequence_enrollments e
       set status = 'active',
           paused_at = null,
           next_due_at = v_e.next_due_at
     where e.id = v_id;
    v_resumed := v_resumed + 1;
  end loop;

  if v_allowed = 0 and coalesce(array_length(p_ids, 1), 0) > 0 then
    raise exception 'You cannot change these people.';
  end if;
  return v_resumed;
end;
$$;

revoke all on function public.resume_sequence_enrollments(uuid[]) from public, anon;
grant execute on function public.resume_sequence_enrollments(uuid[]) to authenticated, service_role;

create or replace function public.stop_sequence_enrollments(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_id uuid;
  v_allowed integer := 0;
  v_stopped integer := 0;
begin
  foreach v_id in array coalesce(p_ids, '{}'::uuid[]) loop
    if not public.email_sequence_may_change(v_id) then
      continue;
    end if;
    v_allowed := v_allowed + 1;
    v_stopped := v_stopped + public.stop_enrollment(v_id, 'manual');
  end loop;

  if v_allowed = 0 and coalesce(array_length(p_ids, 1), 0) > 0 then
    raise exception 'You cannot change these people.';
  end if;
  return v_stopped;
end;
$$;

revoke all on function public.stop_sequence_enrollments(uuid[]) from public, anon;
grant execute on function public.stop_sequence_enrollments(uuid[]) to authenticated, service_role;

-- ── 4. the numbers ─────────────────────────────────────────────────────
--
-- Counted in the database, not in the browser: a sequence sent to ten
-- thousand people must not pull ten thousand rows onto the screen to say
-- "31% opened". Both read as the caller (security invoker), so the rows a
-- person may not see are not counted for them either.
--
--   sent        handed to the mail server
--   delivered   sent, and did not come back
--   opened      opened by something that looked like a person (161)
--   opened_auto opened by a mail client or scanner on its own; kept apart
--   clicked     a link in it was clicked (part three)
--   replied     answered
--   bounced     came back, now or later
--   unsubscribed the person asked for no more mail from it

create or replace function public.email_sequence_step_stats(p_sequence uuid)
returns table (
  step_index integer,
  variant text,
  sent integer,
  delivered integer,
  opened integer,
  opened_auto integer,
  clicked integer,
  replied integer,
  bounced integer,
  unsubscribed integer
)
language plpgsql
stable
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_org uuid;
  v_workspace uuid;
begin
  select s.organization_id, s.workspace_id into v_org, v_workspace
    from public.email_sequences s where s.id = p_sequence;
  if v_org is null or not public.can_access_email_scope(v_org, v_workspace) then
    raise exception 'You cannot see this sequence.';
  end if;

  return query
  with msgs as (
    -- Version A is the step's campaign, version B its second one (part three).
    select st.step_index as idx,
           case when m.campaign_id = st.campaign_b_id then 'b' else 'a' end as which,
           m.status, m.bounced_at, m.replied_at, m.opened_at, m.open_was_prefetch, m.clicked_at,
           m.to_email, m.campaign_id, m.organization_id
      from public.email_sequence_steps st
      join public.email_messages m
        on m.campaign_id = st.campaign_id
        or (st.campaign_b_id is not null and m.campaign_id = st.campaign_b_id)
     where st.sequence_id = p_sequence
       and m.status = 'sent'
  )
  select x.idx,
         x.which,
         count(*)::integer,
         count(*) filter (where x.bounced_at is null and not x.bounce_suppressed)::integer,
         count(*) filter (where x.opened_at is not null and not coalesce(x.open_was_prefetch, false))::integer,
         count(*) filter (where x.opened_at is not null and coalesce(x.open_was_prefetch, false))::integer,
         count(*) filter (where x.clicked_at is not null)::integer,
         count(*) filter (where x.replied_at is not null)::integer,
         count(*) filter (where x.bounced_at is not null or x.bounce_suppressed)::integer,
         count(*) filter (where x.unsub)::integer
    from (
      select msgs.*,
             exists (
               select 1 from public.email_suppressions sup
                where sup.organization_id = msgs.organization_id
                  and lower(sup.email) = lower(msgs.to_email)
                  and sup.campaign_id = msgs.campaign_id
                  and sup.reason = 'bounced'
             ) as bounce_suppressed,
             exists (
               select 1 from public.email_suppressions sup
                where sup.organization_id = msgs.organization_id
                  and lower(sup.email) = lower(msgs.to_email)
                  and sup.campaign_id = msgs.campaign_id
                  and sup.reason = 'unsubscribed'
             ) as unsub
        from msgs
    ) x
   group by x.idx, x.which;
end;
$$;

revoke all on function public.email_sequence_step_stats(uuid) from public, anon;
grant execute on function public.email_sequence_step_stats(uuid) to authenticated, service_role;

create or replace function public.email_sequence_list_stats(p_org uuid, p_workspace uuid default null)
returns table (
  sequence_id uuid,
  steps integer,
  people integer,
  active integer,
  paused integer,
  finished integer,
  replied integer,
  bounced integer,
  unsubscribed integer,
  stopped integer,
  sent integer,
  delivered integer,
  opened integer,
  clicked integer,
  replied_messages integer
)
language plpgsql
stable
security invoker
set search_path = public, pg_catalog
as $$
begin
  if not public.can_access_email_scope(p_org, p_workspace) then
    raise exception 'You cannot see these sequences.';
  end if;

  return query
  with seqs as (
    select s.id from public.email_sequences s
     where s.organization_id = p_org
       and (p_workspace is null or s.workspace_id = p_workspace)
  ),
  st as (
    select x.sequence_id as sid, count(*)::integer as n
      from public.email_sequence_steps x join seqs on seqs.id = x.sequence_id
     group by x.sequence_id
  ),
  ppl as (
    select e.sequence_id as sid,
           count(*)::integer as n,
           count(*) filter (where e.status = 'active')::integer as act,
           count(*) filter (where e.status = 'paused')::integer as pau,
           count(*) filter (where e.status = 'completed')::integer as fin,
           count(*) filter (where e.status = 'stopped' and e.stop_reason = 'replied')::integer as rep,
           count(*) filter (where e.status = 'stopped' and e.stop_reason = 'bounced')::integer as bou,
           count(*) filter (where e.status = 'stopped' and e.stop_reason = 'unsubscribed')::integer as uns,
           count(*) filter (where e.status = 'stopped' and coalesce(e.stop_reason, '') not in ('replied','bounced','unsubscribed'))::integer as sto
      from public.email_sequence_enrollments e join seqs on seqs.id = e.sequence_id
     group by e.sequence_id
  ),
  msg as (
    select e.sequence_id as sid,
           count(*)::integer as n,
           count(*) filter (where m.bounced_at is null)::integer as del,
           count(*) filter (where m.opened_at is not null and not coalesce(m.open_was_prefetch, false))::integer as ope,
           count(*) filter (where m.clicked_at is not null)::integer as cli,
           count(*) filter (where m.replied_at is not null)::integer as rep
      from public.email_messages m
      join public.email_sequence_enrollments e on e.id = m.enrollment_id
      join seqs on seqs.id = e.sequence_id
     where m.status = 'sent'
     group by e.sequence_id
  )
  select seqs.id,
         coalesce(st.n, 0), coalesce(ppl.n, 0), coalesce(ppl.act, 0), coalesce(ppl.pau, 0),
         coalesce(ppl.fin, 0), coalesce(ppl.rep, 0), coalesce(ppl.bou, 0), coalesce(ppl.uns, 0),
         coalesce(ppl.sto, 0), coalesce(msg.n, 0), coalesce(msg.del, 0), coalesce(msg.ope, 0),
         coalesce(msg.cli, 0), coalesce(msg.rep, 0)
    from seqs
    left join st on st.sid = seqs.id
    left join ppl on ppl.sid = seqs.id
    left join msg on msg.sid = seqs.id;
end;
$$;

revoke all on function public.email_sequence_list_stats(uuid, uuid) from public, anon;
grant execute on function public.email_sequence_list_stats(uuid, uuid) to authenticated, service_role;

-- ══ Part two: kinds of step, and tasks ═════════════════════════════════

do $do$
begin
  if to_regclass('public.email_sequence_steps') is null or to_regclass('public.email_messages') is null then
    raise notice 'The sequence tables are not there yet: run the email files (152 to 168) first, then this file again.';
    return;
  end if;

  -- Every step that was there is an automatic email, which is the default.
  execute $q$alter table public.email_sequence_steps add column if not exists kind text not null default 'auto_email'$q$;
  execute 'alter table public.email_sequence_steps drop constraint if exists email_sequence_steps_kind_check';
  execute $q$alter table public.email_sequence_steps add constraint email_sequence_steps_kind_check
    check (kind in ('auto_email','manual_email','call','todo','linkedin')) not valid$q$;
  -- What the person doing a task should do: "Ask about the launch date."
  execute $q$alter table public.email_sequence_steps add column if not exists note text not null default ''$q$;
  execute 'alter table public.email_sequence_steps drop constraint if exists email_sequence_steps_note_check';
  execute $q$alter table public.email_sequence_steps add constraint email_sequence_steps_note_check
    check (char_length(note) <= 2000) not valid$q$;

  -- Who gets the tasks of this sequence. Empty: the person who made it.
  execute 'alter table public.email_sequences add column if not exists task_owner uuid';

  -- ── the tasks ──
  execute $q$create table if not exists public.email_sequence_tasks (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null,
    sequence_id uuid not null references public.email_sequences(id) on delete cascade,
    step_id uuid references public.email_sequence_steps(id) on delete set null,
    enrollment_id uuid not null references public.email_sequence_enrollments(id) on delete cascade,
    step_index integer not null,
    kind text not null,
    status text not null default 'open',
    assigned_to uuid,
    due_at timestamptz not null default now(),
    -- The manual email once it was written and sent off.
    message_id uuid references public.email_messages(id) on delete set null,
    -- What the person wrote down: "Left a message", "Wants a call next week".
    outcome_note text,
    completed_at timestamptz,
    completed_by uuid,
    created_at timestamptz not null default now(),
    unique (enrollment_id, step_index)
  )$q$;
  execute 'alter table public.email_sequence_tasks drop constraint if exists email_sequence_tasks_kind_check';
  execute $q$alter table public.email_sequence_tasks add constraint email_sequence_tasks_kind_check
    check (kind in ('manual_email','call','todo','linkedin')) not valid$q$;
  execute 'alter table public.email_sequence_tasks drop constraint if exists email_sequence_tasks_status_check';
  execute $q$alter table public.email_sequence_tasks add constraint email_sequence_tasks_status_check
    check (status in ('open','done','skipped','sent','cancelled')) not valid$q$;
  execute 'alter table public.email_sequence_tasks drop constraint if exists email_sequence_tasks_outcome_note_check';
  execute $q$alter table public.email_sequence_tasks add constraint email_sequence_tasks_outcome_note_check
    check (outcome_note is null or char_length(outcome_note) <= 2000) not valid$q$;
  execute $q$create index if not exists email_sequence_tasks_open
    on public.email_sequence_tasks (organization_id, due_at) where status = 'open'$q$;
  execute $q$create index if not exists email_sequence_tasks_assigned
    on public.email_sequence_tasks (assigned_to) where status = 'open'$q$;

  execute 'alter table public.email_sequence_tasks enable row level security';
  -- Read only from the browser. Doing a task goes through
  -- complete_sequence_task(), which checks who is asking.
  execute 'revoke all on public.email_sequence_tasks from public, anon, authenticated';
  execute 'grant select on public.email_sequence_tasks to authenticated';
  execute 'grant all on public.email_sequence_tasks to service_role';
  execute 'drop policy if exists email_sequence_tasks_read on public.email_sequence_tasks';
  execute $q$create policy email_sequence_tasks_read on public.email_sequence_tasks for select to authenticated using (
    exists (select 1 from public.email_sequences s
             where s.id = sequence_id and public.can_access_email_scope(s.organization_id, s.workspace_id))
  )$q$;

  -- ── the words of one email, when they are not the step's own ──
  --
  -- A manual email is written by a person for one person, and a follow-up to
  -- somebody who got version B of the first email replies to B's subject. The
  -- outbox (152) has no subject and no body: they live on the step's hidden
  -- campaign. So the few emails whose words differ carry them here, and the
  -- mail worker uses them in place of the campaign's.
  execute $q$create table if not exists public.email_message_content (
    message_id uuid primary key references public.email_messages(id) on delete cascade,
    organization_id uuid not null,
    subject text,
    body_html text,
    created_at timestamptz not null default now()
  )$q$;
  execute 'alter table public.email_message_content enable row level security';
  execute 'revoke all on public.email_message_content from public, anon, authenticated';
  execute 'grant select on public.email_message_content to authenticated';
  execute 'grant all on public.email_message_content to service_role';
  execute 'drop policy if exists email_message_content_read on public.email_message_content';
  -- Whoever may read the email may read its words.
  execute $q$create policy email_message_content_read on public.email_message_content for select to authenticated using (
    exists (select 1 from public.email_messages m where m.id = message_id)
  )$q$;
end
$do$;

-- ── stopping closes open tasks too ─────────────────────────────────────
--
-- Re-declared once more (part one has the reasons): a person who replies,
-- bounces or unsubscribes must not be phoned about this sequence either.

create or replace function public.stop_enrollments_for_address(
  p_org uuid,
  p_address text,
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_stopped integer;
begin
  with stopped as (
    update public.email_sequence_enrollments e
       set status = 'stopped',
           stop_reason = p_reason,
           stopped_at = now(),
           next_due_at = null,
           paused_at = null
     where e.organization_id = p_org
       and lower(e.to_email) = lower(trim(p_address))
       and e.status in ('active', 'paused')
    returning e.id
  ), cancelled as (
    update public.email_messages m
       set status = 'failed',
           last_error = 'Cancelled: the sequence stopped (' || p_reason || ') before this step was sent.'
      from stopped
     where m.enrollment_id = stopped.id
       and m.status = 'queued'
    returning m.id
  ), closed as (
    update public.email_sequence_tasks t
       set status = 'cancelled',
           completed_at = now()
      from stopped
     where t.enrollment_id = stopped.id
       and t.status = 'open'
    returning t.id
  )
  select count(*) into v_stopped from stopped;

  return v_stopped;
end;
$$;

revoke all on function public.stop_enrollments_for_address(uuid, text, text) from public, anon, authenticated;
grant execute on function public.stop_enrollments_for_address(uuid, text, text) to service_role;

create or replace function public.stop_enrollment(
  p_enrollment uuid,
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_stopped integer;
begin
  with stopped as (
    update public.email_sequence_enrollments e
       set status = 'stopped',
           stop_reason = p_reason,
           stopped_at = now(),
           next_due_at = null,
           paused_at = null
     where e.id = p_enrollment
       and e.status in ('active', 'paused')
    returning e.id
  ), cancelled as (
    update public.email_messages m
       set status = 'failed',
           last_error = 'Cancelled: the sequence stopped (' || p_reason || ') before this step was sent.'
      from stopped
     where m.enrollment_id = stopped.id
       and m.status = 'queued'
    returning m.id
  ), closed as (
    update public.email_sequence_tasks t
       set status = 'cancelled',
           completed_at = now()
      from stopped
     where t.enrollment_id = stopped.id
       and t.status = 'open'
    returning t.id
  )
  select count(*) into v_stopped from stopped;

  return v_stopped;
end;
$$;

revoke all on function public.stop_enrollment(uuid, text) from public, anon, authenticated;
grant execute on function public.stop_enrollment(uuid, text) to service_role;

-- ── the claim knows the kinds ──────────────────────────────────────────
--
-- Re-declared from 159 (same name, same columns back). What is the same: due
-- people of active sequences, oldest first, FOR UPDATE SKIP LOCKED; an
-- address on the do-not-email list ends; a pinned mailbox that has gone ends
-- the person; an email step with no saved words waits; the advance and the
-- write are one statement; a person past the last step is finished.
--
-- What is new: a TASK step (manual email, call, to-do, LinkedIn) writes a
-- task for a person instead of an email. The person then waits on it, with
-- nothing scheduled, exactly as they wait on a queued email; doing the task
-- (complete_sequence_task) moves them on.
--
-- And from part three: a sequence with a schedule takes a person only on its
-- days and hours, in the person's own time zone when known; an A/B step sends
-- version A or B, half and half, or the winner once one is picked; and a
-- follow-up with no subject of its own replies to the subject the person
-- actually got first (see the end of the function).

create or replace function public.claim_sequence_enrollments(p_limit integer default 50)
returns table (
  enrollment_id uuid,
  message_id uuid,
  step_index integer
)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_ids uuid[];
begin
  select array_agg(d.id)
    into v_ids
    from (
      select e.id
        from public.email_sequence_enrollments e
        join public.email_sequences s on s.id = e.sequence_id
       where e.status = 'active'
         and e.next_due_at is not null
         and e.next_due_at <= now()
         and s.status = 'active'
         -- Outside its days and hours the person stays due, and is taken
         -- once the window opens. A sequence without a schedule is always open.
         and public.email_sequence_open_now(
               s.schedule_enabled, s.send_days, s.send_start_hour, s.send_end_hour,
               case when s.use_person_time_zone and nullif(btrim(e.time_zone), '') is not null
                         and public.email_safe_timezone(e.time_zone) = e.time_zone
                    then e.time_zone else s.time_zone end,
               now())
       order by e.next_due_at
       limit greatest(p_limit, 0)
         for update of e skip locked
    ) d;

  if v_ids is null then
    return;
  end if;

  update public.email_sequence_enrollments e
     set status = 'stopped',
         stop_reason = 'unsubscribed',
         stopped_at = now(),
         next_due_at = null
   where e.id = any(v_ids)
     and exists (
       select 1
         from public.email_suppressions sup
        where sup.organization_id = e.organization_id
          and lower(sup.email) = lower(e.to_email)
     );

  -- A pinned mailbox that has gone or is out of rotation ends the person
  -- (159). Not for a call, a to-do or a LinkedIn reminder: those send nothing.
  update public.email_sequence_enrollments e
     set status = 'stopped',
         stop_reason = 'failed',
         stopped_at = now(),
         next_due_at = null
   where e.id = any(v_ids)
     and e.status = 'active'
     and not exists (
       select 1 from public.email_sequence_steps st
        where st.sequence_id = e.sequence_id
          and st.step_index = e.current_step
          and st.kind in ('call','todo','linkedin')
     )
     and (
       (
         e.account_id is not null
         and not exists (
           select 1
             from public.email_accounts a
            where a.id = e.account_id
              and a.is_active
              and a.status <> 'error'
         )
       )
       or (e.account_id is null and e.pinned_at is not null)
     );

  -- An email step with no saved words is not sendable yet: the person stays
  -- due and is taken the moment the step is saved (159).
  select array_agg(t.id)
    into v_ids
    from unnest(v_ids) as t(id)
   where not exists (
     select 1
       from public.email_sequence_enrollments e
       join public.email_sequence_steps st
         on st.sequence_id = e.sequence_id
        and st.step_index = e.current_step
      where e.id = t.id
        and st.kind in ('auto_email','manual_email')
        and st.campaign_id is null
   );

  if v_ids is null then
    return;
  end if;

  return query
  with claimed as (
    update public.email_sequence_enrollments e
       set current_step = e.current_step + 1,
           next_due_at = null
     where e.id = any(v_ids)
       and e.status = 'active'
    returning e.id, e.sequence_id, e.organization_id, e.contact_id,
              e.current_step - 1 as taking_step,
              e.account_id, e.to_email, e.to_name, e.merge_data
  ),
  ready as (
    select c.id as enrollment,
           c.sequence_id as seq,
           c.organization_id as org,
           c.contact_id as contact,
           c.to_email as address,
           c.to_name as display_name,
           c.merge_data as merge,
           c.account_id as pin,
           st.id as step,
           st.kind as step_kind,
           -- Version B for half the people (the same half every time for a
           -- given person and step), or the winner once one is picked. A
           -- step without a version B sends A, as every step always has.
           case
             when st.campaign_b_id is null then st.campaign_id
             when st.ab_winner = 'a' then st.campaign_id
             when st.ab_winner = 'b' then st.campaign_b_id
             when (hashtext(c.id::text || ':' || st.step_index::text) & 1) = 1 then st.campaign_b_id
             else st.campaign_id
           end as campaign,
           st.step_index as idx,
           coalesce(s.task_owner, s.created_by) as owner
      from claimed c
      join public.email_sequence_steps st
        on st.sequence_id = c.sequence_id
       and st.step_index = c.taking_step
      join public.email_sequences s on s.id = c.sequence_id
     where st.kind <> 'auto_email' or st.campaign_id is not null
  ),
  queued as (
    insert into public.email_messages (
      campaign_id, organization_id, contact_id, enrollment_id, step_index,
      to_email, to_name, merge_data, pinned_account_id, status, send_after
    )
    select r.campaign, r.org, r.contact, r.enrollment, r.idx,
           r.address, r.display_name, r.merge,
           r.pin,
           'queued',
           now()
      from ready r
     where r.step_kind = 'auto_email'
    returning public.email_messages.id,
              public.email_messages.enrollment_id,
              public.email_messages.step_index
  ),
  tasked as (
    insert into public.email_sequence_tasks as tk (
      organization_id, sequence_id, step_id, enrollment_id, step_index, kind, status, assigned_to, due_at
    )
    select r.org, r.seq, r.step, r.enrollment, r.idx, r.step_kind, 'open', r.owner, now()
      from ready r
     where r.step_kind <> 'auto_email'
    on conflict on constraint email_sequence_tasks_enrollment_id_step_index_key do update
       set status = 'open', due_at = excluded.due_at, completed_at = null, completed_by = null,
           kind = excluded.kind, step_id = excluded.step_id
    returning tk.id
  )
  select q.enrollment_id, q.id, q.step_index from queued q;

  -- A follow-up with no subject of its own replies to the subject the person
  -- actually got first. Saving a step writes "Re: " + version A's subject on
  -- its campaign (saveStep), which is right for everybody who got A; somebody
  -- who got version B, or a first email a person rewrote by hand, gets their
  -- own "Re:" here, kept with the email (email_message_content). Nothing is
  -- written when the campaign's subject is already the right one, so a
  -- sequence without A/B sends exactly as before.
  insert into public.email_message_content (message_id, organization_id, subject)
  select m.id, m.organization_id, public.email_reply_subject(fc.got)
    from public.email_messages m
    join public.email_sequence_enrollments e on e.id = m.enrollment_id
    join public.email_sequence_steps st on st.sequence_id = e.sequence_id and st.step_index = m.step_index
    join public.email_campaigns mc on mc.id = m.campaign_id
    join lateral (
      select coalesce(nullif(btrim(own.subject), ''), c0.subject) as got
        from public.email_messages m0
        join public.email_campaigns c0 on c0.id = m0.campaign_id
        left join public.email_message_content own on own.message_id = m0.id
       where m0.enrollment_id = e.id
         and m0.step_index = 0
         and m0.status = 'sent'
       order by m0.sent_at desc nulls last
       limit 1
    ) fc on true
   where m.enrollment_id = any(v_ids)
     and m.status = 'queued'
     and m.step_index > 0
     and btrim(case when m.campaign_id = st.campaign_b_id then coalesce(st.subject_b, '') else st.subject end) = ''
     and coalesce(btrim(fc.got), '') <> ''
     and public.email_reply_subject(fc.got) is distinct from mc.subject
     and not exists (select 1 from public.email_message_content x where x.message_id = m.id);

  update public.email_sequence_enrollments e
     set status = 'completed',
         next_due_at = null
   where e.id = any(v_ids)
     and e.status = 'active'
     and not exists (
       select 1
         from public.email_sequence_steps st
        where st.sequence_id = e.sequence_id
          and st.step_index = e.current_step - 1
     );
end;
$$;

revoke all on function public.claim_sequence_enrollments(integer) from public, anon, authenticated;
grant execute on function public.claim_sequence_enrollments(integer) to service_role;

-- ── the net under the engine knows about tasks ─────────────────────────
--
-- Re-declared from 159 with one change: a person waiting on an OPEN task is
-- waiting, not stalled, and must not be stopped as 'failed'.

create or replace function public.reconcile_stalled_enrollments()
returns integer
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_fixed integer;
  v_second integer;
begin
  with latest as (
    select distinct on (m.enrollment_id)
           m.enrollment_id,
           m.status,
           m.to_email,
           m.organization_id
      from public.email_messages m
     where m.enrollment_id is not null
     order by m.enrollment_id, m.step_index desc, m.created_at desc
  )
  update public.email_sequence_enrollments e
     set status = 'stopped',
         stop_reason = case
                         when l.status = 'suppressed' then 'unsubscribed'
                         else 'failed'
                       end,
         stopped_at = now(),
         next_due_at = null
    from latest l
   where l.enrollment_id = e.id
     and e.status = 'active'
     and e.next_due_at is null
     and l.status in ('failed', 'suppressed')
     and not exists (
       select 1 from public.email_sequence_tasks t
        where t.enrollment_id = e.id
          and t.step_index = e.current_step - 1
          and t.status = 'open'
     );

  get diagnostics v_fixed = row_count;

  update public.email_sequence_enrollments e
     set status = 'stopped',
         stop_reason = 'failed',
         stopped_at = now(),
         next_due_at = null
   where e.status = 'active'
     and e.next_due_at is null
     and e.current_step > 0
     and not exists (
       select 1
         from public.email_messages m
        where m.enrollment_id = e.id
          and m.step_index = e.current_step - 1
     )
     and not exists (
       select 1 from public.email_sequence_tasks t
        where t.enrollment_id = e.id
          and t.step_index = e.current_step - 1
          and t.status = 'open'
     );

  get diagnostics v_second = row_count;
  return v_fixed + v_second;
end;
$$;

revoke all on function public.reconcile_stalled_enrollments() from public, anon, authenticated;
grant execute on function public.reconcile_stalled_enrollments() to service_role;

-- ── doing a task ───────────────────────────────────────────────────────
--
--   'done'     the call was made, the to-do done, the LinkedIn reminder seen
--   'skipped'  not done, on purpose
--   'sent'     a manual email, written and checked, handed to the outbox
--
-- 'done' and 'skipped' move the person on at once: the next step is due
-- after its own wait, or the person is finished. 'sent' puts the email in
-- the outbox as an ordinary step of the sequence (pinned to the person's
-- mailbox, in the same thread), and the next step becomes due once it has
-- actually gone out, exactly as for an automatic email (159c).

create or replace function public.complete_sequence_task(
  p_task uuid,
  p_outcome text,
  p_subject text default null,
  p_body text default null,
  p_note text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_task public.email_sequence_tasks%rowtype;
  v_e public.email_sequence_enrollments%rowtype;
  v_org uuid;
  v_workspace uuid;
  v_campaign uuid;
  v_delay integer;
  v_message uuid;
begin
  if p_outcome is null or p_outcome not in ('done', 'skipped', 'sent') then
    raise exception 'Unknown way to finish a task.';
  end if;

  select * into v_task from public.email_sequence_tasks t where t.id = p_task for update;
  if not found then
    raise exception 'This task is not there any more.';
  end if;

  select s.organization_id, s.workspace_id into v_org, v_workspace
    from public.email_sequences s where s.id = v_task.sequence_id;
  if v_org is null or not public.can_access_email_scope(v_org, v_workspace) or public.is_org_viewer(v_org) then
    raise exception 'You cannot change this task.';
  end if;

  if v_task.status <> 'open' then
    raise exception 'This task is already done.';
  end if;

  select * into v_e from public.email_sequence_enrollments e where e.id = v_task.enrollment_id for update;
  if v_e.status = 'paused' then
    raise exception 'This person is paused in the sequence. Pick them up first.';
  end if;
  if v_e.status <> 'active' then
    update public.email_sequence_tasks t set status = 'cancelled', completed_at = now() where t.id = p_task;
    return 'cancelled';
  end if;

  if p_outcome = 'sent' then
    if v_task.kind <> 'manual_email' then
      raise exception 'Only an email task can be sent.';
    end if;
    if coalesce(btrim(p_body), '') = '' then
      raise exception 'Write the email before sending it.';
    end if;
    if coalesce(btrim(p_subject), '') = '' then
      raise exception 'Give the email a subject before sending it.';
    end if;
    if exists (
      select 1 from public.email_suppressions sup
       where sup.organization_id = v_e.organization_id and lower(sup.email) = lower(v_e.to_email)
    ) then
      raise exception 'This address is on the do-not-email list, so nothing was sent.';
    end if;
    select st.campaign_id into v_campaign
      from public.email_sequence_steps st
     where st.sequence_id = v_e.sequence_id and st.step_index = v_task.step_index;
    if v_campaign is null then
      raise exception 'This step has no saved email yet. Open the sequence and save the step.';
    end if;

    insert into public.email_messages (
      campaign_id, organization_id, contact_id, enrollment_id, step_index,
      to_email, to_name, merge_data, pinned_account_id, status, send_after
    ) values (
      v_campaign, v_e.organization_id, v_e.contact_id, v_e.id, v_task.step_index,
      v_e.to_email, v_e.to_name, v_e.merge_data, v_e.account_id, 'queued', now()
    ) returning id into v_message;

    insert into public.email_message_content (message_id, organization_id, subject, body_html)
    values (v_message, v_e.organization_id, btrim(p_subject), p_body);

    update public.email_sequence_tasks t
       set status = 'sent', message_id = v_message, completed_at = now(), completed_by = auth.uid(),
           outcome_note = nullif(btrim(coalesce(p_note, '')), '')
     where t.id = p_task;
    return 'sent';
  end if;

  update public.email_sequence_tasks t
     set status = p_outcome, completed_at = now(), completed_by = auth.uid(),
         outcome_note = nullif(btrim(coalesce(p_note, '')), '')
   where t.id = p_task;

  -- Moved on only if they are still waiting on THIS step.
  if v_e.next_due_at is null and v_e.current_step = v_task.step_index + 1 then
    select st.delay_hours into v_delay
      from public.email_sequence_steps st
     where st.sequence_id = v_e.sequence_id and st.step_index = v_task.step_index + 1;
    if v_delay is null then
      update public.email_sequence_enrollments e
         set status = 'completed', next_due_at = null
       where e.id = v_e.id;
    else
      update public.email_sequence_enrollments e
         set next_due_at = now() + make_interval(hours => v_delay)
       where e.id = v_e.id;
    end if;
  end if;
  return p_outcome;
end;
$$;

revoke all on function public.complete_sequence_task(uuid, text, text, text, text) from public, anon;
grant execute on function public.complete_sequence_task(uuid, text, text, text, text) to authenticated, service_role;

-- ══ Part three: smarter sending ════════════════════════════════════════
--
--   A/B        a step can have a version B (its own subject and words, on
--              its own hidden campaign). People are split 50/50, each
--              version is counted on its own, and once a winner is picked
--              everybody after gets the winner.
--   thread     a follow-up with no subject of its own replies to the subject
--              the person actually got (159 already threads it with
--              In-Reply-To and References; this makes the "Re:" right when
--              the first step was an A/B test).
--   schedule   send only on chosen days and hours, in the person's own time
--              zone when it is known, else the sequence's. Off for every
--              sequence that was there: they send as before.
--   stop rules on reply, bounce and unsubscribe (always, as before), and
--              now also when a meeting is booked with the lead, or the lead
--              moves to a chosen step in the CRM.
--   clicks     counted like opens (161), when the team switches them on.

do $do$
begin
  if to_regclass('public.email_sequence_steps') is null or to_regclass('public.email_campaigns') is null then
    raise notice 'The sequence tables are not there yet: run the email files (152 to 168) first, then this file again.';
    return;
  end if;

  -- ── A/B ──
  execute 'alter table public.email_sequence_steps add column if not exists subject_b text';
  execute 'alter table public.email_sequence_steps add column if not exists body_html_b text';
  execute 'alter table public.email_sequence_steps add column if not exists campaign_b_id uuid';
  if not exists (select 1 from pg_constraint where conname = 'email_sequence_steps_campaign_b_fk') then
    execute 'alter table public.email_sequence_steps add constraint email_sequence_steps_campaign_b_fk
      foreign key (campaign_b_id) references public.email_campaigns(id) on delete set null';
  end if;
  execute 'alter table public.email_sequence_steps add column if not exists ab_winner text';
  execute 'alter table public.email_sequence_steps drop constraint if exists email_sequence_steps_ab_winner_check';
  execute $q$alter table public.email_sequence_steps add constraint email_sequence_steps_ab_winner_check
    check (ab_winner is null or ab_winner in ('a','b')) not valid$q$;

  -- ── schedule ──
  execute 'alter table public.email_sequences add column if not exists schedule_enabled boolean not null default false';
  execute $q$alter table public.email_sequences add column if not exists send_days integer[] not null default '{1,2,3,4,5}'$q$;
  execute 'alter table public.email_sequences add column if not exists send_start_hour integer not null default 9';
  execute 'alter table public.email_sequences add column if not exists send_end_hour integer not null default 17';
  execute $q$alter table public.email_sequences add column if not exists time_zone text not null default 'UTC'$q$;
  execute 'alter table public.email_sequences add column if not exists use_person_time_zone boolean not null default true';
  execute 'alter table public.email_sequences drop constraint if exists email_sequences_send_hours_check';
  execute $q$alter table public.email_sequences add constraint email_sequences_send_hours_check
    check (send_start_hour between 0 and 23 and send_end_hour between 1 and 24 and send_start_hour < send_end_hour) not valid$q$;
  -- ISO days, as the team's own send window has them (156): 1 is Monday, 7 is Sunday.
  execute 'alter table public.email_sequences drop constraint if exists email_sequences_send_days_check';
  execute $q$alter table public.email_sequences add constraint email_sequences_send_days_check
    check (send_days <@ array[1,2,3,4,5,6,7]) not valid$q$;
  execute 'alter table public.email_sequences drop constraint if exists email_sequences_time_zone_check';
  execute $q$alter table public.email_sequences add constraint email_sequences_time_zone_check
    check (char_length(time_zone) between 1 and 64) not valid$q$;

  -- The person's own time zone, when the list or the CRM knows it.
  execute 'alter table public.email_sequence_enrollments add column if not exists time_zone text';
  execute 'alter table public.email_sequence_enrollments drop constraint if exists email_sequence_enrollments_time_zone_check';
  execute $q$alter table public.email_sequence_enrollments add constraint email_sequence_enrollments_time_zone_check
    check (time_zone is null or char_length(time_zone) <= 64) not valid$q$;

  -- ── stop rules ──
  -- Off for every sequence that was there (they stop as before); the app
  -- switches it on for a new one.
  execute 'alter table public.email_sequences add column if not exists stop_on_meeting boolean not null default false';
  -- The CRM steps (crm_contacts.lead_status) that end the sequence for a lead.
  execute $q$alter table public.email_sequences add column if not exists stop_on_lead_statuses text[] not null default '{}'$q$;

  -- ── clicks ──
  -- Off unless the team switches it on, like opens (161): which link a
  -- customer's customer clicked is theirs to decide to record.
  if to_regclass('public.email_settings') is not null then
    execute 'alter table public.email_settings add column if not exists track_clicks boolean not null default false';
  end if;
end
$do$;

-- "Re: " in front, once.
create or replace function public.email_reply_subject(p_subject text)
returns text
language plpgsql
immutable
set search_path = public, pg_catalog
as $$
begin
  if p_subject is null then
    return null;
  end if;
  if p_subject ~* '^\s*re\s*:' then
    return p_subject;
  end if;
  return 'Re: ' || p_subject;
end;
$$;

grant execute on function public.email_reply_subject(text) to authenticated, service_role;

-- Whether a sequence may send now, for one person. A sequence without a
-- schedule always may (the team's own send window still applies to every
-- email, 156). A time zone that is not a real one counts as UTC.
create or replace function public.email_sequence_open_now(
  p_enabled boolean,
  p_days integer[],
  p_start integer,
  p_end integer,
  p_time_zone text,
  p_at timestamptz default now()
)
returns boolean
language plpgsql
stable
set search_path = public, pg_catalog
as $$
declare
  v_local timestamp;
  v_day integer;
  v_hour integer;
begin
  if not coalesce(p_enabled, false) then
    return true;
  end if;
  v_local := p_at at time zone public.email_safe_timezone(p_time_zone);
  v_day := extract(isodow from v_local)::integer;
  v_hour := extract(hour from v_local)::integer;
  return v_day = any(coalesce(p_days, '{}'::integer[]))
     and v_hour >= coalesce(p_start, 0)
     and v_hour < coalesce(p_end, 24);
end;
$$;

grant execute on function public.email_sequence_open_now(boolean, integer[], integer, integer, text, timestamptz) to authenticated, service_role;

-- ── clicks ─────────────────────────────────────────────────────────────
--
-- Called by the link redirect behind every tracked link (api/email/open.ts),
-- which has already checked the link's signature. The same shape as
-- record_email_open (161): the team's switch is checked here, so switching
-- clicks off stops recording them from mail already sent; the first click
-- never moves and is what the campaign counts; every click adds to the count.
create or replace function public.record_email_click(p_message uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_first boolean;
begin
  if not exists (
    select 1
      from public.email_messages m
      join public.email_settings s on s.organization_id = m.organization_id
     where m.id = p_message
       and s.track_clicks
  ) then
    return;
  end if;

  update public.email_messages m
     set clicked_at = now()
   where m.id = p_message
     and m.status = 'sent'
     and m.clicked_at is null;
  v_first := found;

  update public.email_messages m
     set click_count = m.click_count + 1
   where m.id = p_message
     and m.status = 'sent';

  if v_first then
    update public.email_campaigns c
       set clicked_count = c.clicked_count + 1
      from public.email_messages m
     where m.id = p_message
       and c.id = m.campaign_id;
  end if;
end;
$$;

revoke all on function public.record_email_click(uuid) from public, anon, authenticated;
grant execute on function public.record_email_click(uuid) to service_role;

-- ── stop when a meeting is booked ──────────────────────────────────────
--
-- A meeting booked with the lead (221) ends every sequence that says
-- "stop when a meeting is booked", for that lead: by the lead's record, or by
-- the lead's address for somebody enrolled from a list. Never in the way of
-- saving the meeting: any failure here is swallowed.
create or replace function public.email_sequence_stop_on_meeting()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_email text;
begin
  if new.contact_id is null or new.cancelled_at is not null then
    return new;
  end if;
  begin
    select lower(btrim(c.email)) into v_email from public.crm_contacts c where c.id = new.contact_id;
    perform public.stop_enrollment(e.id, 'meeting_booked')
       from public.email_sequence_enrollments e
       join public.email_sequences s on s.id = e.sequence_id
      where e.organization_id = new.organization_id
        and e.status in ('active', 'paused')
        and s.stop_on_meeting
        and (e.contact_id = new.contact_id or (v_email is not null and lower(e.to_email) = v_email));
  exception when others then
    null;
  end;
  return new;
end;
$$;

revoke all on function public.email_sequence_stop_on_meeting() from public, anon, authenticated;

-- ── stop when the lead moves on in the CRM ─────────────────────────────
create or replace function public.email_sequence_stop_on_lead_status()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_email text;
begin
  if new.lead_status is not distinct from old.lead_status then
    return new;
  end if;
  begin
    v_email := lower(btrim(new.email));
    perform public.stop_enrollment(e.id, 'lead_stage')
       from public.email_sequence_enrollments e
       join public.email_sequences s on s.id = e.sequence_id
      where e.organization_id = new.organization_id
        and e.status in ('active', 'paused')
        and new.lead_status::text = any(s.stop_on_lead_statuses)
        and (e.contact_id = new.id or (v_email is not null and v_email <> '' and lower(e.to_email) = v_email));
  exception when others then
    null;
  end;
  return new;
end;
$$;

revoke all on function public.email_sequence_stop_on_lead_status() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.crm_meetings') is not null then
    execute 'drop trigger if exists email_sequence_stop_on_meeting on public.crm_meetings';
    execute 'create trigger email_sequence_stop_on_meeting after insert on public.crm_meetings
      for each row execute function public.email_sequence_stop_on_meeting()';
  end if;
  if to_regclass('public.crm_contacts') is not null
     and exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'crm_contacts' and column_name = 'lead_status') then
    execute 'drop trigger if exists email_sequence_stop_on_lead_status on public.crm_contacts';
    execute 'create trigger email_sequence_stop_on_lead_status after update of lead_status on public.crm_contacts
      for each row execute function public.email_sequence_stop_on_lead_status()';
  end if;
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 255_sequences_like_apollo.sql ▲▲▲

-- ▼▼▼ 256_phone_check.sql ▼▼▼

-- 256_phone_check.sql
-- Checking lead phone numbers, like emails are checked: is the number real,
-- and is it a mobile, a landline or an internet (VoIP) number. The server
-- asks the phone company's own look-up (api/_prospect/phoneLookup.ts).
--
--   crm_contacts        five new columns: what the last check of the lead's
--                       number found (phone_status, phone_line_type,
--                       phone_carrier), when (phone_checked_at), and which
--                       number it was for (phone_checked_e164, so a check of
--                       an old number is never shown for a new one). A number
--                       checked in the last 30 days is not checked again.
--   crm_lead_searches   auto_check_phones: a saved search that runs by itself
--                       checks the new people's phone numbers too. Off until
--                       somebody switches it on.
--   credit_costs        'phone_check', 1 credit for each number checked. A
--                       price already there is left as it is.
--
-- Safe to run more than once. Each part is skipped when its table is not
-- there yet (crm_contacts and crm_lead_searches: the CRM files; credit_costs: 228).

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_contacts') is null then
    raise notice 'crm_contacts is not there yet: run the CRM files first, then this file again.';
  else
    alter table public.crm_contacts
      add column if not exists phone_status text,
      add column if not exists phone_line_type text,
      add column if not exists phone_carrier text,
      add column if not exists phone_checked_at timestamptz,
      add column if not exists phone_checked_e164 text;

    -- "not valid": rows already there are not looked at; every row written from now on is.
    if not exists (select 1 from pg_constraint where conname = 'crm_contacts_phone_status_check' and conrelid = 'public.crm_contacts'::regclass) then
      alter table public.crm_contacts add constraint crm_contacts_phone_status_check
        check (phone_status is null or phone_status in ('valid', 'invalid', 'unknown')) not valid;
    end if;
    if not exists (select 1 from pg_constraint where conname = 'crm_contacts_phone_line_type_check' and conrelid = 'public.crm_contacts'::regclass) then
      alter table public.crm_contacts add constraint crm_contacts_phone_line_type_check
        check (phone_line_type is null or phone_line_type in ('mobile', 'landline', 'voip', 'toll-free', 'unknown')) not valid;
    end if;
    if not exists (select 1 from pg_constraint where conname = 'crm_contacts_phone_carrier_length' and conrelid = 'public.crm_contacts'::regclass) then
      alter table public.crm_contacts add constraint crm_contacts_phone_carrier_length
        check (phone_carrier is null or char_length(phone_carrier) <= 120) not valid;
    end if;
    if not exists (select 1 from pg_constraint where conname = 'crm_contacts_phone_checked_e164_length' and conrelid = 'public.crm_contacts'::regclass) then
      alter table public.crm_contacts add constraint crm_contacts_phone_checked_e164_length
        check (phone_checked_e164 is null or char_length(phone_checked_e164) <= 16) not valid;
    end if;

    -- Finding a check of the same number in a workspace, so it is not paid for twice.
    create index if not exists crm_contacts_phone_checked_idx
      on public.crm_contacts (workspace_id, phone_checked_e164, phone_checked_at desc)
      where phone_checked_e164 is not null;
  end if;

  if to_regclass('public.crm_lead_searches') is null then
    raise notice 'crm_lead_searches is not there yet: run the CRM files first, then this file again.';
  else
    alter table public.crm_lead_searches add column if not exists auto_check_phones boolean not null default false;
  end if;

  if to_regclass('public.credit_costs') is null then
    raise notice 'Credits (228) are not there yet: no price was added. Run 228_credits.sql first, then this file again.';
  else
    execute $q$
      insert into public.credit_costs (action, credits) values
        ('phone_check', 1)
      on conflict (action) do nothing
    $q$;
  end if;
end
$do$;

-- ▲▲▲ 256_phone_check.sql ▲▲▲

-- ▼▼▼ 257_number_requests.sql ▼▼▼

-- 257_number_requests.sql
-- Every phone number is checked by the people who run the site before a team
-- gets it.
--
--   org_number_requests   a team asked for a number. 'waiting': not bought,
--                         nothing held, no credits taken. 'buying': the site
--                         owner said yes and it is being bought (the usual
--                         purchase of 232). 'approved': bought; 'refused':
--                         with a short reason the team sees; 'cancelled'.
--                         `details` keeps the business details as they were
--                         when the team asked.
--   org_phone_addresses   (232) now the business details a number of either
--                         country needs, once per organisation and country of
--                         the number (number_country): legal name, contact
--                         name, email, phone, website, type of business,
--                         address, country of the business, and what the
--                         number is for. An address given before is the
--                         United Kingdom one it always was.
--
-- Both hold personal data. The server writes them with the service key, and
-- only the server decides on a request (the people who run the site, checked
-- by their user id in api/_voice/numbers.ts). In the browser a team's owner
-- and admins may read their own requests; nobody may write them, and nobody
-- reads the details.
--
-- Safe to run more than once. It changes nothing when 232 is not there yet.

set search_path = public;

do $do$
declare
  v_pkey text;
  v_cols integer;
begin
  if to_regclass('public.org_phone_numbers') is null or to_regclass('public.org_phone_addresses') is null then
    raise notice 'Phone numbers (232) are not there yet: number requests were not set up. Run 232_phone_numbers.sql first, then this file again.';
    return;
  end if;

  -- ── The business details, once per organisation and country of the number ──
  execute $q$alter table public.org_phone_addresses add column if not exists number_country text not null default 'GB'$q$;
  execute 'alter table public.org_phone_addresses add column if not exists contact_name text';
  execute 'alter table public.org_phone_addresses add column if not exists email text';
  execute 'alter table public.org_phone_addresses add column if not exists phone text';
  execute 'alter table public.org_phone_addresses add column if not exists website text';
  execute 'alter table public.org_phone_addresses add column if not exists business_type text';
  execute 'alter table public.org_phone_addresses add column if not exists country text';
  execute 'alter table public.org_phone_addresses add column if not exists use_case text';
  -- Every address given before was for a United Kingdom number, of a business there.
  execute $q$update public.org_phone_addresses set country = 'GB' where country is null and number_country = 'GB'$q$;

  execute 'alter table public.org_phone_addresses drop constraint if exists org_phone_addresses_number_country_check';
  execute $q$alter table public.org_phone_addresses add constraint org_phone_addresses_number_country_check
    check (number_country in ('US', 'GB')) not valid$q$;
  execute 'alter table public.org_phone_addresses drop constraint if exists org_phone_addresses_business_type_check';
  execute $q$alter table public.org_phone_addresses add constraint org_phone_addresses_business_type_check
    check (business_type is null or business_type in ('sole_trader', 'company', 'charity', 'other')) not valid$q$;

  -- The key was the organisation alone (232): it becomes the organisation and the country of the number.
  select c.conname, array_length(c.conkey, 1) into v_pkey, v_cols
    from pg_constraint c where c.conrelid = 'public.org_phone_addresses'::regclass and c.contype = 'p';
  if v_pkey is null or v_cols = 1 then
    if v_pkey is not null then
      execute format('alter table public.org_phone_addresses drop constraint %I', v_pkey);
    end if;
    execute 'alter table public.org_phone_addresses add constraint org_phone_addresses_pkey primary key (organization_id, number_country)';
  end if;

  -- ── The requests ──
  execute $q$
    create table if not exists public.org_number_requests (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      requested_by uuid,
      number text not null check (number ~ '^\+[1-9][0-9]{7,14}$'),
      country text not null,
      area text,
      place text,
      details jsonb not null default '{}'::jsonb,
      status text not null default 'waiting',
      reason text,
      claimed_at timestamptz,
      phone_number_id uuid,
      bought_number text,
      decided_by uuid,
      decided_at timestamptz,
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'alter table public.org_number_requests drop constraint if exists org_number_requests_status_check';
  execute $q$alter table public.org_number_requests add constraint org_number_requests_status_check
    check (status in ('waiting', 'buying', 'approved', 'refused', 'cancelled')) not valid$q$;
  execute 'alter table public.org_number_requests drop constraint if exists org_number_requests_country_check';
  execute $q$alter table public.org_number_requests add constraint org_number_requests_country_check
    check (country in ('US', 'GB')) not valid$q$;
  -- One open request for a number in a team. One that was refused may be asked again.
  execute $q$create unique index if not exists org_number_requests_open
    on public.org_number_requests (organization_id, number) where status in ('waiting', 'buying')$q$;
  execute 'create index if not exists org_number_requests_org on public.org_number_requests (organization_id, created_at desc)';
  execute 'create index if not exists org_number_requests_status on public.org_number_requests (status, created_at desc)';

  execute 'alter table public.org_number_requests enable row level security';
  execute 'alter table public.org_phone_addresses enable row level security';
  execute 'revoke all on public.org_number_requests, public.org_phone_addresses from public, anon, authenticated';
  execute 'grant all on public.org_number_requests, public.org_phone_addresses to service_role';
  -- The browser reads (never writes) a team's own requests, through the rule below.
  execute 'grant select on public.org_number_requests to authenticated';
end
$do$;

-- Whether the signed-in person is the owner or an admin of this organisation.
-- Answers only about the person asking; used by the read rule of the requests.
create or replace function public.number_requests_readable(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1 from public.organizations o
    where o.organization_id::text = p_org::text
      and (
        o.owner_id::text = auth.uid()::text
        or exists (
          select 1 from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
          where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text and m->>'role' in ('owner', 'admin')
        )
      )
  )
$$;

revoke all on function public.number_requests_readable(uuid) from public, anon;
grant execute on function public.number_requests_readable(uuid) to authenticated, service_role;

do $do$
begin
  if to_regclass('public.org_number_requests') is null then return; end if;
  execute 'drop policy if exists "Owner and admins read their number requests" on public.org_number_requests';
  execute $q$create policy "Owner and admins read their number requests" on public.org_number_requests
    for select to authenticated using (public.number_requests_readable(organization_id))$q$;
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 257_number_requests.sql ▲▲▲

-- ▼▼▼ 258_messages_access.sql ▼▼▼

-- 258_messages_access.sql
-- Who may send a one-to-one message (the round Messages button), as the owner
-- chooses on the Team page, "Pages", for one person:
--
--   'messages'         Messages on or off. Off: the person sends no direct
--                      messages. A row 'off' closes it; no row: on.
--   'messages_anyone'  Who they can message. Open: everyone in the team.
--                      Closed: only people who are on a project with them.
--                      A member and an admin are open until a row says 'off'.
--                      A viewer (a client) is closed until a row says 'use'.
--
-- The same keys are in src/lib/memberAccess.ts (ACCESS_PARTS) and the screens
-- follow them; this file makes the database refuse the rest:
--
--   1. org_role_of(organisation, person): 'owner', or the person's role in the
--      team when they are active in it, else null. For the functions below
--      only: the browser cannot call it.
--
--   2. access_part_open(organisation, person, key): whether a part is open for
--      that person, as above (also 'action_ai' and 'project_ai', which a viewer
--      does not have until the owner gives them). For the functions below only.
--
--   3. may_message(organisation, recipient): true when the signed-in person
--      may write to the recipient in that team: both are in the team; the
--      recipient has Messages on (somebody whose Messages is off gets no
--      messages, not even from the owner: the owner can switch it on); the
--      owner always may; else Messages must be on, and either "everyone" is
--      open or the two share a project of that team.
--
--   4. A message without its team gets the team the two are both in (the
--      oldest one), so the rule above always has a team to look at
--      (shared_org).
--
--   5. A RESTRICTIVE insert policy on direct_messages: a message is only kept
--      when may_message says yes. It takes away and never gives: the older
--      policy (033) still asks that the sender is the person signed in.
--      Reading, marking read and the conversations already there are not
--      changed: a person still reads their own conversations.
--
--   6. Emoji reactions (181) follow the same rule: a RESTRICTIVE insert policy
--      on direct_message_reactions lets a person react only in a conversation
--      they may still write in (may_react). Taking a reaction back stays open.
--
--   7. message_closed_people(organisation): the people of the team whose
--      Messages is off, so the screens can leave them out of the list of
--      people. Only somebody in that team gets an answer.
--
-- Safe to run more than once. It changes nothing when the tables it needs
-- (033 direct messages, 213/214 people's pages) are not there yet. No check
-- constraint is touched.

set search_path = public;

do $do$
begin
  if to_regclass('public.direct_messages') is null
     or to_regclass('public.org_member_access') is null
     or to_regclass('public.organizations') is null
     or to_regclass('public.projects') is null then
    raise notice 'Direct messages (033) or people''s pages (213, 214) are not there yet: run them first, then this file again.';
    return;
  end if;

  -- ── 1. The role of one person in one team ─────────────────────────────────
  execute $q$
    create or replace function public.org_role_of(p_org uuid, p_user uuid)
    returns text
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select case
        when o.owner_id = p_user then 'owner'
        else (
          select m->>'role'
          from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = p_user::text
            and coalesce(m->>'status', 'active') = 'active'
          limit 1
        )
      end
      from public.organizations o
      where o.organization_id = p_org;
    $f$
  $q$;
  execute 'revoke all on function public.org_role_of(uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function public.org_role_of(uuid, uuid) to service_role';

  -- ── 2. One part, for one person, by their role ────────────────────────────
  execute $q$
    create or replace function public.access_part_open(p_org uuid, p_user uuid, p_key text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select case
        when r.role is null then false
        when r.role = 'owner' then true
        -- A viewer has these only when the owner gives them.
        when r.role = 'viewer' and p_key in ('messages_anyone', 'action_ai', 'project_ai') then exists (
          select 1 from public.org_member_access a
          where a.organization_id = p_org and a.user_id = p_user and a.area = p_key and a.level in ('use', 'manage')
        )
        else not exists (
          select 1 from public.org_member_access a
          where a.organization_id = p_org and a.user_id = p_user and a.area = p_key and a.level = 'off'
        )
      end
      from (select public.org_role_of(p_org, p_user) as role) r;
    $f$
  $q$;
  execute 'revoke all on function public.access_part_open(uuid, uuid, text) from public, anon, authenticated';
  execute 'grant execute on function public.access_part_open(uuid, uuid, text) to service_role';

  -- The oldest team two people are both in (for a message or a reaction that has no team).
  execute $q$
    create or replace function public.shared_org(p_a uuid, p_b uuid)
    returns uuid
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select o.organization_id
      from public.organizations o
      where (o.owner_id = p_a
             or o.members @> jsonb_build_array(jsonb_build_object('userId', p_a::text)))
        and public.org_role_of(o.organization_id, p_a) is not null
        and public.org_role_of(o.organization_id, p_b) is not null
      order by o.created_at
      limit 1;
    $f$
  $q$;
  execute 'revoke all on function public.shared_org(uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function public.shared_org(uuid, uuid) to service_role';

  -- ── 3. May the signed-in person write to this one? ────────────────────────
  execute $q$
    create or replace function public.may_message(p_org uuid, p_recipient uuid)
    returns boolean
    language plpgsql
    stable
    security definer
    set search_path = public
    as $f$
    declare
      me uuid := auth.uid();
      my_role text;
    begin
      if me is null or p_org is null or p_recipient is null or p_recipient = me then
        return false;
      end if;
      my_role := public.org_role_of(p_org, me);
      if my_role is null or public.org_role_of(p_org, p_recipient) is null then
        return false;
      end if;
      -- Somebody whose Messages is off gets no messages, from anybody.
      if not public.access_part_open(p_org, p_recipient, 'messages') then
        return false;
      end if;
      if my_role = 'owner' then
        return true;
      end if;
      if not public.access_part_open(p_org, me, 'messages') then
        return false;
      end if;
      if public.access_part_open(p_org, me, 'messages_anyone') then
        return true;
      end if;
      -- Only people in their projects: a project of this team that both are on.
      return exists (
        select 1 from public.projects p
        where p.organization_id = p_org
          and (p.owner_id = me or exists (
            select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
            where coalesce(m->>'userId', m->>'user_id') = me::text
          ))
          and (p.owner_id = p_recipient or exists (
            select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
            where coalesce(m->>'userId', m->>'user_id') = p_recipient::text
          ))
      );
    end;
    $f$
  $q$;
  execute 'revoke all on function public.may_message(uuid, uuid) from public, anon';
  execute 'grant execute on function public.may_message(uuid, uuid) to authenticated, service_role';

  -- ── 4. A message without its team gets the one the two are both in ────────
  execute $q$
    create or replace function public.direct_messages_fill_org()
    returns trigger
    language plpgsql
    security definer
    set search_path = public
    as $f$
    begin
      if new.organization_id is null then
        new.organization_id := public.shared_org(new.sender_id, new.recipient_id);
      end if;
      return new;
    end;
    $f$
  $q$;
  execute 'revoke all on function public.direct_messages_fill_org() from public, anon, authenticated';
  execute 'drop trigger if exists direct_messages_fill_org on public.direct_messages';
  execute 'create trigger direct_messages_fill_org before insert on public.direct_messages for each row execute function public.direct_messages_fill_org()';

  -- ── 5. A message is kept only when the sender may write to that person ─────
  execute 'drop policy if exists direct_messages_may_message on public.direct_messages';
  execute $q$
    create policy direct_messages_may_message on public.direct_messages
      as restrictive for insert to authenticated
      with check (public.may_message(organization_id, recipient_id))
  $q$;

  -- ── 6. A reaction only where the person may still write ───────────────────
  execute $q$
    create or replace function public.may_react(p_message uuid)
    returns boolean
    language plpgsql
    stable
    security definer
    set search_path = public
    as $f$
    declare
      me uuid := auth.uid();
      m record;
      other uuid;
    begin
      select sender_id, recipient_id, organization_id into m from public.direct_messages where message_id = p_message;
      if not found or me is null then
        return false;
      end if;
      other := case when m.sender_id = me then m.recipient_id when m.recipient_id = me then m.sender_id else null end;
      if other is null then
        return false;
      end if;
      return public.may_message(coalesce(m.organization_id, public.shared_org(m.sender_id, m.recipient_id)), other);
    end;
    $f$
  $q$;
  execute 'revoke all on function public.may_react(uuid) from public, anon';
  execute 'grant execute on function public.may_react(uuid) to authenticated, service_role';
  if to_regclass('public.direct_message_reactions') is not null then
    execute 'drop policy if exists direct_message_reactions_may_react on public.direct_message_reactions';
    execute $q$
      create policy direct_message_reactions_may_react on public.direct_message_reactions
        as restrictive for insert to authenticated
        with check (public.may_react(message_id))
    $q$;
  end if;

  -- ── 7. Who in the team has Messages off ───────────────────────────────────
  execute $q$
    create or replace function public.message_closed_people(p_org uuid)
    returns setof uuid
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select a.user_id
      from public.org_member_access a
      where a.organization_id = p_org
        and a.area = 'messages'
        and a.level = 'off'
        and public.org_role_of(p_org, auth.uid()) is not null
        and coalesce(public.org_role_of(p_org, a.user_id), 'owner') <> 'owner';
    $f$
  $q$;
  execute 'revoke all on function public.message_closed_people(uuid) from public, anon';
  execute 'grant execute on function public.message_closed_people(uuid) to authenticated, service_role';
end
$do$;

-- Tell the API about the new functions and policy straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 258_messages_access.sql ▲▲▲

-- ▼▼▼ 259_meeting_notes.sql ▼▼▼

-- 259_meeting_notes.sql
-- Meetings are free. Recording, the transcript, the AI summary and the action
-- items never cost credits, and are never refused for lack of credits.
--
--   meeting_note_uses   how many meeting summaries and transcript parts each
--                       person made today. The free path has a daily limit
--                       per person so nobody can use it for other work
--                       (supabase/functions/_shared/meetingNotes.ts). Only
--                       the server reads and writes it.
--   meeting_notes_take  adds one use and says whether it is still within the
--                       limit. Only the server (service role) may call it.
--   crm_meetings        call_notes: the notes of a meeting with a lead that
--                       was recorded in the app (title, when, who, summary,
--                       key points, action items, full transcript), so the
--                       PDF can be downloaded again from the lead's page.
--   credit_costs        'meeting_minute' is taken out: it is not charged any
--                       more and is no longer in the price list. Old lines in
--                       the usage history keep their name (in the code).
--
-- Safe to run more than once. A part is skipped when its table is not there yet.

set search_path = public;

create table if not exists public.meeting_note_uses (
  user_id uuid not null,
  day date not null,
  kind text not null,
  uses integer not null default 0,
  primary key (user_id, day, kind)
);

-- "not valid": rows already there are not looked at; every row written from now on is.
do $do$
begin
  if not exists (select 1 from pg_constraint where conname = 'meeting_note_uses_kind_check' and conrelid = 'public.meeting_note_uses'::regclass) then
    alter table public.meeting_note_uses add constraint meeting_note_uses_kind_check
      check (kind in ('summary', 'transcribe')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'meeting_note_uses_uses_check' and conrelid = 'public.meeting_note_uses'::regclass) then
    alter table public.meeting_note_uses add constraint meeting_note_uses_uses_check
      check (uses >= 0) not valid;
  end if;
end
$do$;

alter table public.meeting_note_uses enable row level security;
revoke all on public.meeting_note_uses from public, anon, authenticated;
grant all on public.meeting_note_uses to service_role;

create or replace function public.meeting_notes_take(p_user uuid, p_kind text, p_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $fn$
declare
  v_uses integer;
  v_day date := (now() at time zone 'utc')::date;
begin
  if p_user is null or p_kind is null or p_kind not in ('summary', 'transcribe') then
    return false;
  end if;
  insert into public.meeting_note_uses (user_id, day, kind, uses)
  values (p_user, v_day, p_kind, 1)
  on conflict (user_id, day, kind) do update set uses = public.meeting_note_uses.uses + 1
  returning uses into v_uses;
  -- Old days are not needed: a small clean-up now and then.
  if random() < 0.01 then
    delete from public.meeting_note_uses where day < v_day - 7;
  end if;
  return v_uses <= greatest(coalesce(p_limit, 0), 0);
end
$fn$;

revoke all on function public.meeting_notes_take(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.meeting_notes_take(uuid, text, integer) to service_role;

do $do$
begin
  if to_regclass('public.crm_meetings') is null then
    raise notice 'crm_meetings is not there yet: run the CRM files first, then this file again.';
  else
    alter table public.crm_meetings add column if not exists call_notes jsonb;
    if not exists (select 1 from pg_constraint where conname = 'crm_meetings_call_notes_check' and conrelid = 'public.crm_meetings'::regclass) then
      alter table public.crm_meetings add constraint crm_meetings_call_notes_check
        check (call_notes is null or (jsonb_typeof(call_notes) = 'object' and octet_length(call_notes::text) <= 2000000)) not valid;
    end if;
  end if;

  if to_regclass('public.credit_costs') is null then
    raise notice 'Credits (228) are not there yet: nothing to take out.';
  else
    execute $q$delete from public.credit_costs where action = 'meeting_minute'$q$;
  end if;
end
$do$;

-- Tell the API about the new column straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 259_meeting_notes.sql ▲▲▲

-- ▼▼▼ 260_invite_team_role.sql ▼▼▼

-- 260_invite_team_role.sql
--
-- An invitation now says TWO roles:
--   * org_role  — the role in the whole team: admin (every project), member
--                 (only the projects they are invited to) or viewer (looks only).
--   * role      — the role in the one project, as before.
--
-- 1. invitations.org_role (new). Null on invitations made before this file:
--    those keep the old rule of 173 (a project invite never makes an org
--    admin; an organisation-wide invite gives its role).
-- 2. Only the organisation OWNER may invite somebody as an org admin (also by
--    changing an invitation later). The server (no signed-in person) may too.
--    The project role follows the team role: org admin -> project admin,
--    org viewer -> project viewer.
-- 3. accept_invitation gives the team role on accepting. It never takes a role
--    away: an org admin or the owner stays what they are; a member invited as
--    a viewer stays a member. Only an invitation that carries org_role
--    'admin' (which only the owner can make) makes an org admin.
-- 4. get_invitation_by_token also returns orgRole, for the invitation page.
--
-- The seat rule (plan_guard_invitation, 230) is not changed.
-- Safe to run more than once.

set search_path = public;

-- 1. The column ---------------------------------------------------------------
alter table public.invitations add column if not exists org_role text;

alter table public.invitations drop constraint if exists invitations_org_role_check;
alter table public.invitations
  add constraint invitations_org_role_check
  check (org_role is null or org_role in ('admin', 'member', 'viewer')) not valid;

-- 2. Who may ask for an org admin -----------------------------------------------
create or replace function public.invitation_team_role(p_org_role text, p_project_id uuid, p_role text)
returns text
language sql
immutable
set search_path = public
as $$
  -- The role in the whole team an invitation gives.
  select case
    when p_org_role in ('admin', 'member', 'viewer') then p_org_role
    -- Made before 260, organisation-wide: the role as chosen.
    when p_project_id is null then
      case when p_role in ('admin', 'member', 'viewer') then p_role else 'member' end
    -- Made before 260, for a project: never more than member (173).
    when p_role = 'viewer' then 'viewer'
    else 'member'
  end;
$$;

grant execute on function public.invitation_team_role(text, uuid, text) to authenticated, service_role;

create or replace function public.invitations_team_role_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new text;
  v_old text;
begin
  -- The project role follows the team role.
  if new.org_role = 'admin' then
    new.role := 'admin';
  elsif new.org_role = 'viewer' then
    new.role := 'viewer';
  end if;

  if auth.uid() is null then
    return new;  -- service role / server-side jobs
  end if;

  v_new := public.invitation_team_role(new.org_role, new.project_id, new.role);
  if tg_op = 'UPDATE' then
    v_old := public.invitation_team_role(old.org_role, old.project_id, old.role);
    if v_old = 'admin'
       and new.email is not distinct from old.email
       and new.organization_id is not distinct from old.organization_id then
      return new;  -- the same org admin invitation: nothing new is asked for
    end if;
  end if;

  if v_new = 'admin' and not exists (
    select 1 from public.organizations o
    where o.organization_id = new.organization_id
      and o.owner_id = auth.uid()
  ) then
    raise exception 'Only the team owner can invite somebody as an org admin'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.invitations_team_role_guard() from public, anon, authenticated;

drop trigger if exists invitations_team_role_guard_trg on public.invitations;
create trigger invitations_team_role_guard_trg
  before insert or update of org_role, role, project_id, email, organization_id on public.invitations
  for each row execute function public.invitations_team_role_guard();

-- 3. Accepting ------------------------------------------------------------------
create or replace function public.accept_invitation(p_invitation_id uuid, p_organization_id uuid, p_display_name text, p_photo_url text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare
  v_user_id      uuid := auth.uid();
  v_user_email   text;
  v_invitation   public.invitations%rowtype;
  v_project_id   uuid;
  v_role         text;
  v_team_role    text;
  v_owner_id     uuid;
  v_now          timestamptz := now();
  v_member_obj   jsonb;
begin
  if v_user_id is null then
    return jsonb_build_object('ok', false, 'error', 'Not authenticated');
  end if;

  select *
    into v_invitation
    from public.invitations
    where invitation_id = p_invitation_id
    limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'Invitation not found');
  end if;

  if v_invitation.status <> 'pending' then
    return jsonb_build_object(
      'ok', false,
      'error', format('Invitation is %s, not pending', v_invitation.status)
    );
  end if;

  if v_invitation.expires_at is not null and v_invitation.expires_at < v_now then
    return jsonb_build_object('ok', false, 'error', 'Invitation has expired');
  end if;

  if v_invitation.organization_id is distinct from p_organization_id then
    return jsonb_build_object(
      'ok', false,
      'error', 'Organization mismatch for this invitation'
    );
  end if;

  select lower(email) into v_user_email from auth.users where id = v_user_id;

  if v_user_email is null then
    return jsonb_build_object('ok', false, 'error', 'Could not resolve account email');
  end if;

  if lower(coalesce(v_invitation.email, '')) <> v_user_email then
    return jsonb_build_object(
      'ok', false,
      'error', 'This invitation was sent to a different email address'
    );
  end if;

  v_project_id := v_invitation.project_id;
  v_role := coalesce(v_invitation.role, 'member');
  -- The role in the whole team. Only org_role 'admin' (which only the owner
  -- can put on an invitation) makes an org admin; a project role never does.
  v_team_role := public.invitation_team_role(v_invitation.org_role, v_invitation.project_id, v_role);

  select owner_id into v_owner_id from public.organizations where organization_id = p_organization_id;

  -- customRoleId (camelCase) matches what the Team page stores on members
  -- and what OrganizationContext reads to resolve per-page access. Null when
  -- the invite used a built-in role.
  v_member_obj := jsonb_build_object(
    'userId',        v_user_id,
    'email',         v_user_email,
    'displayName',   coalesce(nullif(p_display_name, ''), v_user_email),
    'photoURL',      coalesce(p_photo_url, ''),
    'role',          v_role,
    'customRoleId',  v_invitation.custom_role_id,
    'addedAt',       v_now,
    'status',        'active'
  );

  -- Add to project.members (idempotent)
  update public.projects
    set members = coalesce(members, '[]'::jsonb) || jsonb_build_array(v_member_obj),
        updated_at = v_now
    where project_id = v_project_id
      and not exists (
        select 1
        from jsonb_array_elements(coalesce(members, '[]'::jsonb)) m
        where coalesce(m->>'userId', m->>'user_id') = v_user_id::text
      );

  -- Add to organization.members with the team role (idempotent).
  update public.organizations
    set members = coalesce(members, '[]'::jsonb) || jsonb_build_array(
          v_member_obj || jsonb_build_object('role', v_team_role)
        ),
        updated_at = v_now
    where organization_id = p_organization_id
      and not exists (
        select 1
        from jsonb_array_elements(coalesce(members, '[]'::jsonb)) m
        where coalesce(m->>'userId', m->>'user_id') = v_user_id::text
      );

  -- Already in the team: only ever move UP (viewer < member < admin). The
  -- owner and an org admin are never changed.
  if v_user_id is distinct from v_owner_id then
    update public.organizations o
      set members = (
            select jsonb_agg(
                     case
                       when coalesce(m->>'userId', m->>'user_id') = v_user_id::text
                         and (case coalesce(m->>'role', 'member') when 'viewer' then 1 when 'member' then 2 else 3 end)
                           < (case v_team_role when 'viewer' then 1 when 'member' then 2 else 3 end)
                       then m || jsonb_build_object('role', v_team_role)
                       else m
                     end
                     order by ord
                   )
            from jsonb_array_elements(o.members) with ordinality as e(m, ord)
          ),
          updated_at = v_now
      where o.organization_id = p_organization_id
        and exists (
          select 1
          from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = v_user_id::text
            and (case coalesce(m->>'role', 'member') when 'viewer' then 1 when 'member' then 2 else 3 end)
              < (case v_team_role when 'viewer' then 1 when 'member' then 2 else 3 end)
        );
  end if;

  -- Link the invitee's profile to the inviting org (UPSERT — see migration 053).
  insert into public.user_profiles (id, email, display_name, photo_url, organization_id)
  values (
    v_user_id,
    v_user_email,
    coalesce(nullif(p_display_name, ''), v_user_email),
    coalesce(p_photo_url, ''),
    p_organization_id
  )
  on conflict (id) do update
    set organization_id = excluded.organization_id;

  update public.invitations
    set status = 'accepted',
        accepted_at = v_now
    where invitation_id = p_invitation_id;

  return jsonb_build_object('ok', true, 'projectId', v_project_id);
exception when others then
  raise log 'accept_invitation failed: sqlstate=% sqlerrm=%', sqlstate, sqlerrm;
  return jsonb_build_object('ok', false, 'error', 'internal_error');
end;
$function$;

-- 4. The invitation page --------------------------------------------------------
create or replace function public.get_invitation_by_token(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  v_row record;
begin
  if p_token is null or btrim(p_token) = '' then
    return null;
  end if;

  select *
    into v_row
    from public.invitations
    where token = btrim(p_token)
    limit 1;

  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'invitationId',    v_row.invitation_id,
    'projectId',       v_row.project_id,
    'organizationId',  v_row.organization_id,
    'projectName',     v_row.project_name,
    'inviterUserId',   v_row.invited_by,
    'inviterName',     v_row.inviter_name,
    'inviterEmail',    v_row.inviter_email,
    'inviteeEmail',    v_row.email,
    'role',            v_row.role,
    'orgRole',         public.invitation_team_role(v_row.org_role, v_row.project_id, v_row.role),
    'status',          v_row.status,
    'token',           v_row.token,
    'createdAt',       v_row.created_at,
    'expiresAt',       v_row.expires_at,
    'acceptedAt',      v_row.accepted_at
  );
end;
$$;

grant execute on function public.get_invitation_by_token(text) to anon, authenticated;

-- ▲▲▲ 260_invite_team_role.sql ▲▲▲

-- ▼▼▼ 261_admin_powers.sql ▼▼▼

-- 261_admin_powers.sql
-- An Org admin ("Org admin · all projects") runs the team like the owner:
-- moves people between projects, takes them out of a project, and changes a
-- person's organisation role between member and viewer.
--
-- What stays the owner's (decided by the owner): making somebody an Org admin,
-- and changing or removing an Org admin. The owner can never be changed or
-- removed by anybody.
--
--   1. remove_member_from_project(project, person, unassign)
--      Takes one person out of one project. Allowed for the project's owner,
--      a project admin, the organisation owner and every Org admin
--      (can_manage_project_members, 173). Before, the app went through the
--      server function "remove-member", which only knew the project's owner
--      and the people on the project's own list, so an Org admin who was not
--      on that list could not take anybody out (and could not move anybody).
--
--   2. move_member_to_project(from, to, person, unassign)
--      Moves one person from one project to another with the same project
--      role, in one step: all of it or nothing.
--
--   3. set_org_member_role(organisation, person, role)
--      Changes a person's organisation role. The owner: admin, member or
--      viewer. An Org admin: member or viewer only, and never for somebody
--      who is an Org admin.
--
--   4. The same rule in the table itself: a change to organizations.members
--      by anybody but the owner may not make an Org admin, nor change or take
--      out an Org admin. (Accepting an invitation the owner sent as Org admin
--      still works.) And only the owner may invite somebody to the whole
--      organisation as an Org admin.
--
--   5. remove_project_member (015) also took a person off the organisation
--      when they were on no project any more. It no longer does that to an
--      Org admin: an Org admin sees every project anyway, and taking them off
--      the organisation is the owner's. It may only be run by the server now
--      (it never checked who called it).
--
-- Safe to run more than once.

set search_path = public;

-- ── 5. remove_project_member: keep Org admins, server only ─────────────────
create or replace function public.remove_project_member(
  p_project_id uuid,
  p_member_user_id text,
  p_member_email text default null,
  p_unassign_tasks boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member_email text := lower(trim(coalesce(p_member_email, '')));
  v_cancelled_invitations integer := 0;
  v_affected_tasks integer := 0;
  v_org_id uuid;
  v_still_in_org_projects boolean;
  v_is_org_owner boolean;
  v_is_org_admin boolean;
begin
  update projects p
  set
    members = f.filtered_members,
    stats = jsonb_set(
      coalesce(p.stats, '{}'::jsonb),
      '{membersCount}',
      to_jsonb((select count(*) from jsonb_array_elements(f.filtered_members) as elem)),
      true
    ),
    updated_at = now()
  from (
    select
      p_src.project_id,
      coalesce(
        (
          select coalesce(jsonb_agg(m), '[]'::jsonb)
          from jsonb_array_elements(coalesce(p_src.members, '[]'::jsonb)) as m
          where coalesce(m->>'userId', m->>'user_id', '') <> p_member_user_id
            and (v_member_email = '' or lower(trim(coalesce(m->>'email', ''))) <> v_member_email)
        ),
        '[]'::jsonb
      ) as filtered_members
    from projects p_src
    where p_src.project_id = p_project_id
  ) f
  where p.project_id = f.project_id;

  if v_member_email <> '' then
    with updated as (
      update invitations
      set status = 'cancelled'
      where project_id = p_project_id
        and lower(trim(email)) = v_member_email
        and status in ('pending', 'accepted')
      returning 1
    )
    select count(*) into v_cancelled_invitations from updated;
  end if;

  if p_unassign_tasks then
    update tasks t
    set
      assignees = (
        select coalesce(jsonb_agg(a), '[]'::jsonb)
        from jsonb_array_elements(coalesce(t.assignees, '[]'::jsonb)) as a
        where coalesce(a->>'userId', a->>'user_id', '') <> p_member_user_id
          and (v_member_email = '' or lower(trim(coalesce(a->>'email', ''))) <> v_member_email)
      ),
      updated_at = now()
    where t.project_id = p_project_id
      and exists (
        select 1
        from jsonb_array_elements(coalesce(t.assignees, '[]'::jsonb)) as a
        where coalesce(a->>'userId', a->>'user_id', '') = p_member_user_id
          or (v_member_email <> '' and lower(trim(coalesce(a->>'email', ''))) = v_member_email)
      );
    get diagnostics v_affected_tasks = row_count;
  end if;

  -- Drop from the organisation roster when they are on no project of it any more
  -- (not the owner, and not an Org admin: they see every project anyway).
  select organization_id into v_org_id from projects where project_id = p_project_id;

  if v_org_id is not null then
    select exists (
      select 1 from organizations o
      where o.organization_id = v_org_id and o.owner_id::text = p_member_user_id
    ) into v_is_org_owner;

    select exists (
      select 1 from organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
      where o.organization_id = v_org_id
        and coalesce(m->>'userId', m->>'user_id', '') = p_member_user_id
        and m->>'role' in ('admin', 'owner')
    ) into v_is_org_admin;

    if not v_is_org_owner and not v_is_org_admin then
      select exists (
        select 1
        from projects pr
        where pr.organization_id = v_org_id
          and (
            pr.owner_id::text = p_member_user_id
            or exists (
              select 1 from jsonb_array_elements(coalesce(pr.members, '[]'::jsonb)) elem
              where coalesce(elem->>'userId', elem->>'user_id', '') = p_member_user_id
            )
          )
      ) into v_still_in_org_projects;

      if not coalesce(v_still_in_org_projects, false) then
        update organizations o
        set
          members = (
            select coalesce(jsonb_agg(m), '[]'::jsonb)
            from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) as m
            where coalesce(m->>'userId', m->>'user_id', '') <> p_member_user_id
              and (v_member_email = '' or lower(trim(coalesce(m->>'email', ''))) <> v_member_email)
          ),
          updated_at = now()
        where o.organization_id = v_org_id;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'cancelledInvitations', v_cancelled_invitations,
    'affectedTaskCount', v_affected_tasks
  );
end;
$$;

-- It never checked who called it: only the server (and the functions below) run it.
revoke all on function public.remove_project_member(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.remove_project_member(uuid, text, text, boolean) to service_role;

-- ── 1. Take one person out of one project ──────────────────────────────────
create or replace function public.remove_member_from_project(
  p_project uuid,
  p_user uuid,
  p_unassign_tasks boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_members jsonb;
  v_email text;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  select owner_id, coalesce(members, '[]'::jsonb) into v_owner, v_members
  from public.projects where project_id = p_project
  for update;
  if not found then
    raise exception 'That project no longer exists.' using errcode = 'P0002';
  end if;
  if not public.can_manage_project_members(p_project) then
    raise exception 'Only the project owner, a project admin or an Org admin can take people out of this project.'
      using errcode = '42501';
  end if;
  if p_user = v_uid then
    raise exception 'You can''t take yourself out of the project.' using errcode = '42501';
  end if;
  if p_user = v_owner then
    raise exception 'The project owner can''t be taken out of the project.' using errcode = '42501';
  end if;

  select lower(trim(coalesce(m->>'email', ''))) into v_email
  from jsonb_array_elements(v_members) m
  where coalesce(m->>'userId', m->>'user_id', '') = p_user::text
  limit 1;

  return public.remove_project_member(p_project, p_user::text, coalesce(v_email, ''), coalesce(p_unassign_tasks, false));
end;
$$;

revoke all on function public.remove_member_from_project(uuid, uuid, boolean) from public, anon;
grant execute on function public.remove_member_from_project(uuid, uuid, boolean) to authenticated, service_role;

-- ── 2. Move one person to another project, same role ───────────────────────
create or replace function public.move_member_to_project(
  p_from uuid,
  p_to uuid,
  p_user uuid,
  p_unassign_tasks boolean default true
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_from_org uuid;
  v_to_org uuid;
  v_role text;
  v_added jsonb;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  if p_from is null or p_to is null or p_from = p_to then
    raise exception 'Choose another project.' using errcode = 'P0001';
  end if;
  select organization_id into v_from_org from public.projects where project_id = p_from;
  if not found then
    raise exception 'That project no longer exists.' using errcode = 'P0002';
  end if;
  select organization_id into v_to_org from public.projects where project_id = p_to;
  if not found then
    raise exception 'The project to move to no longer exists.' using errcode = 'P0002';
  end if;
  if v_from_org is distinct from v_to_org then
    raise exception 'Both projects must belong to the same organisation.' using errcode = 'P0001';
  end if;
  if not public.can_manage_project_members(p_from) or not public.can_manage_project_members(p_to) then
    raise exception 'You can only move people between projects you manage.' using errcode = '42501';
  end if;

  select coalesce(nullif(m->>'role', ''), 'member') into v_role
  from public.projects p, jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
  where p.project_id = p_from and coalesce(m->>'userId', m->>'user_id', '') = p_user::text
  limit 1;
  if v_role is null then
    raise exception 'They are not on that project any more.' using errcode = 'P0002';
  end if;
  if v_role not in ('admin', 'member', 'viewer') then
    v_role := 'member';
  end if;

  v_added := public.upsert_project_member(p_to, v_to_org, p_user, v_role);
  if coalesce((v_added->>'ok')::boolean, false) is not true then
    raise exception 'They could not be added to the new project. Nothing was changed.' using errcode = 'P0001';
  end if;

  return public.remove_member_from_project(p_from, p_user, coalesce(p_unassign_tasks, true));
end;
$$;

revoke all on function public.move_member_to_project(uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.move_member_to_project(uuid, uuid, uuid, boolean) to authenticated, service_role;

-- ── 3. A person's organisation role ────────────────────────────────────────
create or replace function public.set_org_member_role(p_org uuid, p_user uuid, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_current text;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;
  if p_role is null or p_role not in ('admin', 'member', 'viewer') then
    raise exception 'Choose Org admin, Org member or Org viewer.' using errcode = 'P0001';
  end if;
  select owner_id into v_owner from public.organizations where organization_id = p_org for update;
  if not found then
    raise exception 'That organisation no longer exists.' using errcode = 'P0002';
  end if;
  if not public.is_org_admin_or_owner(p_org) then
    raise exception 'Only the owner and Org admins can change roles.' using errcode = '42501';
  end if;
  if p_user = v_owner then
    raise exception 'The owner''s role can''t be changed.' using errcode = '42501';
  end if;
  if p_user = v_uid then
    raise exception 'You can''t change your own role.' using errcode = '42501';
  end if;

  select m->>'role' into v_current
  from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
  where o.organization_id = p_org and coalesce(m->>'userId', m->>'user_id', '') = p_user::text
  limit 1;
  if not found then
    raise exception 'This person is not in the team any more.' using errcode = 'P0002';
  end if;

  if v_uid <> v_owner then
    if v_current in ('admin', 'owner') then
      raise exception 'Only the owner can change the role of an Org admin.' using errcode = '42501';
    end if;
    if p_role = 'admin' then
      raise exception 'Only the owner can make someone an Org admin.' using errcode = '42501';
    end if;
  end if;

  if v_current is not distinct from p_role then
    return jsonb_build_object('ok', true, 'role', p_role);
  end if;

  update public.organizations o
  set members = (
        select coalesce(jsonb_agg(
          case when coalesce(m->>'userId', m->>'user_id', '') = p_user::text
            then m || jsonb_build_object('role', p_role)
            else m end
          order by ord), '[]'::jsonb)
        from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) with ordinality as e(m, ord)
      ),
      updated_at = now()
  where o.organization_id = p_org;

  return jsonb_build_object('ok', true, 'role', p_role);
end;
$$;

revoke all on function public.set_org_member_role(uuid, uuid, text) from public, anon;
grant execute on function public.set_org_member_role(uuid, uuid, text) to authenticated, service_role;

-- ── 4. The same rule in the organisations table ────────────────────────────
create or replace function public.organizations_guard_admin_roles()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  r record;
begin
  -- The server and the owner are not limited here.
  if v_uid is null or v_uid = old.owner_id then
    return new;
  end if;
  if new.members is not distinct from old.members then
    return new;
  end if;

  for r in
    with before as (
      select coalesce(m->>'userId', m->>'user_id', '') as who, bool_or(coalesce(m->>'role', '') in ('admin', 'owner')) as admin
      from jsonb_array_elements(coalesce(old.members, '[]'::jsonb)) m group by 1
    ), after as (
      select coalesce(m->>'userId', m->>'user_id', '') as who, bool_or(coalesce(m->>'role', '') in ('admin', 'owner')) as admin
      from jsonb_array_elements(coalesce(new.members, '[]'::jsonb)) m group by 1
    )
    select coalesce(b.who, a.who) as who, b.who is not null as was_there,
           coalesce(b.admin, false) as was_admin, coalesce(a.admin, false) as is_admin
    from before b full join after a on a.who = b.who
  loop
    if r.was_admin and not r.is_admin then
      raise exception 'Only the owner can change or remove an Org admin.' using errcode = '42501';
    end if;
    if r.is_admin and not r.was_admin then
      -- Accepting an invitation the owner sent to the whole organisation as Org admin.
      if r.was_there or r.who <> v_uid::text then
        raise exception 'Only the owner can make someone an Org admin.' using errcode = '42501';
      end if;
      select lower(email) into v_email from auth.users where id = v_uid;
      if v_email is null or not exists (
        select 1 from public.invitations i
        where i.organization_id = new.organization_id and i.project_id is null
          and i.status = 'pending' and i.role in ('admin', 'owner')
          and lower(trim(coalesce(i.email, ''))) = v_email
      ) then
        raise exception 'Only the owner can make someone an Org admin.' using errcode = '42501';
      end if;
    end if;
  end loop;
  return new;
end;
$$;

revoke all on function public.organizations_guard_admin_roles() from public, anon, authenticated;

drop trigger if exists organizations_guard_admin_roles_trg on public.organizations;
create trigger organizations_guard_admin_roles_trg
  before update of members on public.organizations
  for each row execute function public.organizations_guard_admin_roles();

-- Invitations: as in 173, and an invitation to the whole organisation as Org admin is the owner's.
create or replace function public.invitations_require_project_manager()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    return new;  -- service role / server-side jobs
  end if;
  if new.project_id is null then
    -- Organization-wide invite: organization owners/admins only.
    if not public.is_org_admin_or_owner(new.organization_id) then
      raise exception 'Only an organization owner or admin can invite people to the organization'
        using errcode = '42501';
    end if;
    if coalesce(new.role, '') in ('admin', 'owner') and not public.is_org_owner(new.organization_id) then
      raise exception 'Only the owner can invite someone as an Org admin.' using errcode = '42501';
    end if;
  elsif not public.can_manage_project_members(new.project_id) then
    raise exception 'Only the project owner or a project admin can invite people to this project'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists invitations_require_project_manager_trg on public.invitations;
create trigger invitations_require_project_manager_trg
  before insert on public.invitations
  for each row execute function public.invitations_require_project_manager();

-- Tell the API about the new functions straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 261_admin_powers.sql ▲▲▲

-- ▼▼▼ 262_ai_access_by_admins.sql ▼▼▼

-- 262_ai_access_by_admins.sql
-- Admins may set the AI switches of members and viewers.
--
-- The owner decided:
--
--   1. The AI page and each of its agents are switches of their own on the
--      Team page ("Pages", the AI group). The keys, in org_member_access.area:
--        action_ai      the AI page (chat with agents)
--        ai_projects    AI · Projects
--        ai_sales       AI · Sales (CRM)
--        ai_email       AI · Email & marketing
--        ai_hr          AI · HR
--        ai_money       AI · Money
--        ai_reports     AI · Reports
--      For a member and a viewer every one is off until it is given (a row
--      'use'); for an admin on until closed ('off'); the owner always has
--      them. The server of the AI page checks this (api/_automation/aiChat.ts);
--      the database only keeps the rows.
--
--   2. Who may write these rows: the owner, as before (242), and now also an
--      admin of the organisation, but only:
--        - rows for the keys above, and no other key;
--        - with the level 'use' or 'off' (never 'manage');
--        - for a person who is a member or a viewer of that organisation
--          (not for another admin, not for the owner, not for themselves);
--        - for a switch the admin has themselves: their own row for the AI
--          page, for that agent, and for the page the agent works in
--          (Projects: dashboard; Sales: crm; Email: email; Money: crm and
--          crm_invoices) does not say 'off'.
--      These are extra policies next to the owner's (242): either one lets a
--      change through. Every other row stays the owner's alone.
--
-- Safe to run more than once. It changes nothing when the table of people's
-- pages (213_member_access.sql) is not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.org_member_access') is null or to_regclass('public.organizations') is null then
    raise notice 'The table of people''s pages is not there yet: run 213_member_access.sql, 214_member_page_access.sql and 242_owner_controls_access.sql first, then this file again.';
    return;
  end if;

  -- ── The AI keys ───────────────────────────────────────────────────────────
  execute $q$
    create or replace function public.ai_access_keys()
    returns text[]
    language sql
    immutable
    set search_path = public
    as $f$
      select array['action_ai', 'ai_projects', 'ai_sales', 'ai_email', 'ai_hr', 'ai_money', 'ai_reports']::text[];
    $f$
  $q$;
  execute 'revoke all on function public.ai_access_keys() from public, anon';
  execute 'grant execute on function public.ai_access_keys() to authenticated, service_role';

  -- ── The role of one person in one organisation ────────────────────────────
  execute $q$
    create or replace function public.ai_access_role_of(p_org uuid, p_user uuid)
    returns text
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select case
        when o.owner_id = p_user then 'owner'
        else (
          select m->>'role'
          from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = p_user::text
            and coalesce(m->>'status', 'active') = 'active'
          limit 1
        )
      end
      from public.organizations o
      where o.organization_id = p_org;
    $f$
  $q$;
  execute 'revoke all on function public.ai_access_role_of(uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function public.ai_access_role_of(uuid, uuid) to service_role';

  -- ── Whether an admin may set one AI row for one person ────────────────────
  execute $q$
    create or replace function public.admin_may_set_ai(p_org uuid, p_user uuid, p_key text, p_level text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select coalesce(
        p_key = any(public.ai_access_keys())
        and p_level in ('use', 'off')
        and p_user is distinct from auth.uid()
        and public.ai_access_role_of(p_org, auth.uid()) = 'admin'
        and public.ai_access_role_of(p_org, p_user) in ('member', 'viewer')
        -- The admin has this switch themselves: nothing of it is closed for them.
        and not exists (
          select 1 from public.org_member_access a
          where a.organization_id = p_org
            and a.user_id = auth.uid()
            and a.level = 'off'
            and a.area in (
              'action_ai',
              p_key,
              case p_key when 'ai_projects' then 'dashboard' when 'ai_sales' then 'crm' when 'ai_email' then 'email' when 'ai_money' then 'crm' else 'action_ai' end,
              case p_key when 'ai_money' then 'crm_invoices' else 'action_ai' end
            )
        ),
        false
      );
    $f$
  $q$;
  execute 'revoke all on function public.admin_may_set_ai(uuid, uuid, text, text) from public, anon';
  execute 'grant execute on function public.admin_may_set_ai(uuid, uuid, text, text) to authenticated, service_role';

  -- ── The policies: next to the owner's of 242 ──────────────────────────────
  execute 'drop policy if exists org_member_access_ai_admin_insert on public.org_member_access';
  execute $q$create policy org_member_access_ai_admin_insert on public.org_member_access for insert to authenticated
    with check (public.admin_may_set_ai(organization_id, user_id, area, level))$q$;
  execute 'drop policy if exists org_member_access_ai_admin_update on public.org_member_access';
  execute $q$create policy org_member_access_ai_admin_update on public.org_member_access for update to authenticated
    using (public.admin_may_set_ai(organization_id, user_id, area, 'use'))
    with check (public.admin_may_set_ai(organization_id, user_id, area, level))$q$;
  execute 'drop policy if exists org_member_access_ai_admin_delete on public.org_member_access';
  execute $q$create policy org_member_access_ai_admin_delete on public.org_member_access for delete to authenticated
    using (public.admin_may_set_ai(organization_id, user_id, area, 'use'))$q$;
end
$do$;

-- Tell the API about the new functions and policies straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 262_ai_access_by_admins.sql ▲▲▲

-- ▼▼▼ 263_agreement_no_signature.sql ▼▼▼

-- ============================================================================
-- 263: "No signature needed": an agreement can be sent to read.
--
-- Safe to run more than once. Run it in the Supabase SQL editor (it is part of
-- supabase/crm_setup.sql). If the documents tables (184) are not there yet,
-- the new column is skipped and the file can be run again later.
--
-- What it adds, in plain words:
--   * One column on agreements, sr_agreements.needs_signature. It is true for
--     every agreement there is now and for every new one, so nothing changes
--     until somebody chooses "No signature needed" on a draft. Then it is false:
--     the client gets the PDF by email, there are no boxes for initials or a
--     signature, and the agreement is done as soon as it is sent.
--   * The line on a deal's timeline (from 191): an agreement sent to read says
--     it was sent to read, not that it was signed by everyone.
--   * Nothing else: no new table, no new check, and templates do not change.
-- ============================================================================

do $$
begin
  if to_regclass('public.sr_agreements') is not null then
    alter table public.sr_agreements add column if not exists needs_signature boolean not null default true;
  end if;
end;
$$;

-- As in 191, with one more line for an agreement sent to read. The column is
-- read through to_jsonb, so this works (and says "signed") even where the
-- column is not there yet. It can never make the agreement's write fail.
create or replace function public.sr_agreement_note_on_deal()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_title text;
  v_line text;
  v_signs boolean;
begin
  begin
    if new.crm_deal_id is null then
      return null;
    end if;
    if tg_op = 'UPDATE' and new.status is not distinct from old.status then
      return null;
    end if;
    v_title := coalesce(nullif(btrim(left(new.title, 160)), ''), 'Untitled');
    v_signs := coalesce((to_jsonb(new) ->> 'needs_signature')::boolean, true);
    v_line := case new.status
      when 'Awaiting signatures' then 'Agreement “' || v_title || '” was sent for signature'
      when 'Completed' then
        case when v_signs
          then 'Agreement “' || v_title || '” was signed by everyone'
          else 'Agreement “' || v_title || '” was sent to read (no signature asked for)'
        end
      when 'Declined' then 'Agreement “' || v_title || '” was declined'
      else null
    end;
    if v_line is not null then
      perform public.sr_note_on_deal(new.crm_deal_id, v_line, 'agreement', new.id);
    end if;
  exception
    when others then
      null;
  end;
  return null;
end;
$$;

revoke all on function public.sr_agreement_note_on_deal() from public, anon, authenticated;

-- ▲▲▲ 263_agreement_no_signature.sql ▲▲▲

-- ▼▼▼ 264_email_check.sql ▼▼▼

-- 264_email_check.sql
-- The email of a lead or a company is checked when it is added or imported,
-- and from its own page, the way phone numbers are (256). The server checks
-- (api/_prospect/router.ts, prospects/check) and keeps the result here.
--
--   crm_contacts    three new columns: what the last check of the email found
--                   (email_status), when (email_checked_at), and which address
--                   it was for (email_checked_address, in small letters, so a
--                   check of an old address is never shown for a new one).
--   crm_companies   the same three columns for the company's email, and the
--                   five phone columns a lead has had since 256 (phone_status,
--                   phone_line_type, phone_carrier, phone_checked_at,
--                   phone_checked_e164) for the company's phone number.
--
-- Safe to run more than once. Each part is skipped when its table is not
-- there yet (the CRM files).

set search_path = public;

do $do$
declare
  t text;
begin
  foreach t in array array['crm_contacts', 'crm_companies'] loop
    if to_regclass('public.' || t) is null then
      raise notice '% is not there yet: run the CRM files first, then this file again.', t;
      continue;
    end if;

    execute format($q$
      alter table public.%I
        add column if not exists email_status text,
        add column if not exists email_checked_at timestamptz,
        add column if not exists email_checked_address text
    $q$, t);

    -- "not valid": rows already there are not looked at; every row written from now on is.
    if not exists (select 1 from pg_constraint where conname = t || '_email_status_check' and conrelid = ('public.' || t)::regclass) then
      execute format($q$
        alter table public.%I add constraint %I
          check (email_status is null or email_status in ('valid', 'domain_ok', 'catch_all', 'unknown', 'invalid', 'disposable')) not valid
      $q$, t, t || '_email_status_check');
    end if;
    if not exists (select 1 from pg_constraint where conname = t || '_email_checked_address_length' and conrelid = ('public.' || t)::regclass) then
      execute format($q$
        alter table public.%I add constraint %I
          check (email_checked_address is null or char_length(email_checked_address) <= 254) not valid
      $q$, t, t || '_email_checked_address_length');
    end if;
  end loop;

  if to_regclass('public.crm_companies') is not null then
    alter table public.crm_companies
      add column if not exists phone_status text,
      add column if not exists phone_line_type text,
      add column if not exists phone_carrier text,
      add column if not exists phone_checked_at timestamptz,
      add column if not exists phone_checked_e164 text;

    if not exists (select 1 from pg_constraint where conname = 'crm_companies_phone_status_check' and conrelid = 'public.crm_companies'::regclass) then
      alter table public.crm_companies add constraint crm_companies_phone_status_check
        check (phone_status is null or phone_status in ('valid', 'invalid', 'unknown')) not valid;
    end if;
    if not exists (select 1 from pg_constraint where conname = 'crm_companies_phone_line_type_check' and conrelid = 'public.crm_companies'::regclass) then
      alter table public.crm_companies add constraint crm_companies_phone_line_type_check
        check (phone_line_type is null or phone_line_type in ('mobile', 'landline', 'voip', 'toll-free', 'unknown')) not valid;
    end if;
    if not exists (select 1 from pg_constraint where conname = 'crm_companies_phone_carrier_length' and conrelid = 'public.crm_companies'::regclass) then
      alter table public.crm_companies add constraint crm_companies_phone_carrier_length
        check (phone_carrier is null or char_length(phone_carrier) <= 120) not valid;
    end if;
    if not exists (select 1 from pg_constraint where conname = 'crm_companies_phone_checked_e164_length' and conrelid = 'public.crm_companies'::regclass) then
      alter table public.crm_companies add constraint crm_companies_phone_checked_e164_length
        check (phone_checked_e164 is null or char_length(phone_checked_e164) <= 16) not valid;
    end if;
  end if;
end
$do$;

-- ▲▲▲ 264_email_check.sql ▲▲▲

-- ▼▼▼ 265_clock_out_requests.sql ▼▼▼

-- 265_clock_out_requests.sql
-- Forgot to clock out: the person says when they stopped and why, and the
-- owner or HR approves it.
--
-- 1. Nothing here ends a shift by itself. A shift that was left open stays
--    open until the person answers (see 225 and 249: no job, no timer).
-- 2. hr_request_clock_out(entry, stopped_at, reason): the person's own open
--    shift, left open for more than 12 hours. It ends at the time the person
--    gave (after the start, not in the future, 24 hours at most) and the
--    reason is kept. The change is written to time_entry_changes, like every
--    other fix. The request waits: status 'pending'.
-- 3. The owner and the people with HR (224: 'use' or 'manage') are told, read
--    the request, and decide it with hr_decide_clock_out(request, decision,
--    final_out, note): 'approved' or 'declined'. Nobody decides their own;
--    the owner's own is allowed. Declining needs a note. Approving with
--    another time ("Change the time") is for the owner and somebody with all
--    of HR ('manage'), the same people who fix a time in 249, and is kept in
--    time_entry_changes. The person is told what was decided.
-- 4. A declined request can still be approved later. An approved one is final.
-- 5. No row is written straight from the app: the table can only be read
--    (the person's own, or the team's for the owner and HR).
--
-- Needs 036 (time_entries), 224 (has_hr_access) and 249 (time_entry_changes).
-- Safe to run more than once.

set search_path = public;

-- ── The requests ───────────────────────────────────────────────────────────

create table if not exists public.hr_clock_out_requests (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  user_id         uuid not null,
  user_name       text,
  entry_id        uuid not null references public.time_entries(entry_id) on delete cascade,
  clocked_in_at   timestamptz not null,
  -- The time the person said they stopped.
  stated_out_at   timestamptz not null,
  reason          text not null,
  status          text not null default 'pending',
  decided_by      uuid,
  decided_by_name text,
  decided_at      timestamptz,
  decision_note   text,
  -- The end of the shift when it was approved (the stated time, or the one the decider set).
  final_out_at    timestamptz,
  created_at      timestamptz not null default now()
);

-- The whole list of values, each time: a later file that adds one replaces the rule.
alter table public.hr_clock_out_requests drop constraint if exists hr_clock_out_requests_status_check;
alter table public.hr_clock_out_requests add constraint hr_clock_out_requests_status_check
  check (status in ('pending', 'approved', 'declined')) not valid;

alter table public.hr_clock_out_requests drop constraint if exists hr_clock_out_requests_reason_check;
alter table public.hr_clock_out_requests add constraint hr_clock_out_requests_reason_check
  check (char_length(btrim(reason)) between 1 and 500) not valid;

-- One request for a shift.
create unique index if not exists hr_clock_out_requests_one_per_shift
  on public.hr_clock_out_requests (entry_id);
create index if not exists idx_hr_clock_out_requests_org
  on public.hr_clock_out_requests (organization_id, status, created_at desc);
create index if not exists idx_hr_clock_out_requests_user
  on public.hr_clock_out_requests (user_id, created_at desc);

alter table public.hr_clock_out_requests enable row level security;

revoke all on public.hr_clock_out_requests from public, anon, authenticated;
grant select on public.hr_clock_out_requests to authenticated;
grant all on public.hr_clock_out_requests to service_role;

-- Read by the person whose shift it is, the owner, and the people with HR.
-- Written only by the two functions below.
drop policy if exists hr_clock_out_requests_read on public.hr_clock_out_requests;
create policy hr_clock_out_requests_read on public.hr_clock_out_requests
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_org_owner(organization_id)
    or public.has_hr_access(organization_id, 'use')
  );

-- ── Names and days, for the notes ──────────────────────────────────────────

-- A person's name as the team list has it. Used inside the functions below only.
create or replace function public.hr_clock_member_name(p_org uuid, p_user uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(btrim(m->>'displayName'), ''), nullif(btrim(m->>'name'), ''), nullif(btrim(m->>'email'), ''))
    from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
   where o.organization_id = p_org and (m->>'userId') = p_user::text
   limit 1;
$$;

revoke all on function public.hr_clock_member_name(uuid, uuid) from public, anon, authenticated;

-- "Mon 07 Dec, 17:30" on the company's clock (the organisation's saved time
-- zone; the world's clock, UTC, when none is saved or it cannot be read).
create or replace function public.hr_clock_time_text(p_org uuid, p_at timestamptz, p_with_time boolean default true)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_zone text;
  v_format text := case when p_with_time then 'Dy DD Mon, HH24:MI' else 'Dy DD Mon' end;
begin
  begin
    select nullif(btrim(o.settings->>'companyTimeZone'), '') into v_zone
      from public.organizations o where o.organization_id = p_org;
  exception when others then
    v_zone := null;
  end;
  begin
    return to_char(p_at at time zone coalesce(v_zone, 'UTC'), v_format);
  exception when others then
    return to_char(p_at at time zone 'UTC', v_format);
  end;
end;
$$;

revoke all on function public.hr_clock_time_text(uuid, timestamptz, boolean) from public, anon, authenticated;

-- ── The person: "I stopped at ..., because ..." ────────────────────────────

create or replace function public.hr_request_clock_out(
  p_entry uuid,
  p_stopped_at timestamptz,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old public.time_entries;
  v_new public.time_entries;
  v_request public.hr_clock_out_requests;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_name text;
  v_who uuid;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  -- Only the person's own shift, and only while it is open.
  select * into v_old
    from public.time_entries
   where entry_id = p_entry and user_id = v_uid and clocked_out_at is null
     for update;
  if not found then
    raise exception 'This shift is not open any more.' using errcode = 'P0002';
  end if;

  -- A shift of today ends with Clock out, at the server's time.
  if now() - v_old.clocked_in_at <= interval '12 hours' then
    raise exception 'Use Clock out to end this shift.' using errcode = '22023';
  end if;

  if char_length(v_reason) < 10 then
    raise exception 'Please say why you did not clock out.' using errcode = '22023';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Please keep the reason under 500 letters.' using errcode = '22023';
  end if;
  if p_stopped_at is null then
    raise exception 'Enter the time the shift ended.' using errcode = '22023';
  end if;
  if p_stopped_at <= v_old.clocked_in_at then
    raise exception 'A shift must end after it starts.' using errcode = '22023';
  end if;
  if p_stopped_at > now() then
    raise exception 'A shift cannot end in the future.' using errcode = '22023';
  end if;
  if p_stopped_at - v_old.clocked_in_at > interval '24 hours' then
    raise exception 'A shift can be 24 hours at most.' using errcode = '22023';
  end if;

  v_name := coalesce(public.hr_clock_member_name(v_old.organization_id, v_uid), nullif(btrim(v_old.user_name), ''), 'A team member');

  update public.time_entries
     set clocked_out_at = p_stopped_at,
         edited_by = v_uid,
         edited_at = now()
   where entry_id = v_old.entry_id
  returning * into v_new;

  insert into public.time_entry_changes (
    entry_id, organization_id, user_id, changed_by, changed_by_name,
    old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
  )
  values (
    v_old.entry_id, v_old.organization_id, v_old.user_id, v_uid, v_name,
    v_old.clocked_in_at, v_new.clocked_in_at, null, v_new.clocked_out_at,
    left('Forgot to clock out: ' || v_reason, 300), 'fix'
  );

  insert into public.hr_clock_out_requests (
    organization_id, user_id, user_name, entry_id, clocked_in_at, stated_out_at, reason
  )
  values (
    v_old.organization_id, v_uid, v_name, v_old.entry_id, v_old.clocked_in_at, p_stopped_at, v_reason
  )
  on conflict (entry_id) do update
    set stated_out_at = excluded.stated_out_at,
        reason = excluded.reason,
        user_name = excluded.user_name,
        status = 'pending',
        decided_by = null, decided_by_name = null, decided_at = null, decision_note = null, final_out_at = null,
        created_at = now()
  returning * into v_request;

  -- Tell the owner and the people with HR. A note that cannot be sent does not stop the request.
  begin
    for v_who in
      select o.owner_id from public.organizations o
       where o.organization_id = v_old.organization_id and o.owner_id is not null
      union
      select a.user_id from public.org_member_access a
       where a.organization_id = v_old.organization_id and a.area = 'hr' and a.level in ('use', 'manage')
    loop
      if v_who is distinct from v_uid then
        insert into public.notifications (user_id, type, title, message, link)
        values (
          v_who, 'hr_clock_out', 'Clock-out to approve',
          v_name || ' did not clock out on ' || public.hr_clock_time_text(v_old.organization_id, v_old.clocked_in_at, false)
            || ' and says they stopped at ' || public.hr_clock_time_text(v_old.organization_id, p_stopped_at)
            || '. Why: ' || left(v_reason, 200),
          '/hr?tab=attendance'
        );
      end if;
    end loop;
  exception when others then
    null;
  end;

  return jsonb_build_object('entry', to_jsonb(v_new), 'request', to_jsonb(v_request));
end;
$$;

revoke all on function public.hr_request_clock_out(uuid, timestamptz, text) from public, anon;
grant execute on function public.hr_request_clock_out(uuid, timestamptz, text) to authenticated;

-- ── The owner and HR: approve, change the time, or decline ─────────────────

-- p_final_out null approves the time that is on the shift. A time given
-- ("Change the time") is put on the shift first.
create or replace function public.hr_decide_clock_out(
  p_request uuid,
  p_decision text,
  p_final_out timestamptz default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_request public.hr_clock_out_requests;
  v_entry public.time_entries;
  v_owner boolean;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  v_name text;
  v_final timestamptz;
begin
  if v_uid is null then
    raise exception 'Please sign in again.' using errcode = '28000';
  end if;

  select * into v_request from public.hr_clock_out_requests where id = p_request for update;
  -- A request of another team is no different from no request at all.
  if not found
     or not (public.is_org_owner(v_request.organization_id) or public.has_hr_access(v_request.organization_id, 'use')) then
    raise exception 'Only the owner and HR can decide this.' using errcode = '42501';
  end if;
  v_owner := public.is_org_owner(v_request.organization_id);
  if not v_owner and v_request.user_id = v_uid then
    raise exception 'Somebody else must decide your own request.' using errcode = '42501';
  end if;

  if p_decision is null or p_decision not in ('approved', 'declined') then
    raise exception 'Choose Approve or Decline.' using errcode = '22023';
  end if;
  if v_request.status = 'approved' then
    raise exception 'This request is already approved.' using errcode = '22023';
  end if;
  if p_decision = 'declined' and v_note is null then
    raise exception 'Please say why you are declining.' using errcode = '22023';
  end if;

  select * into v_entry from public.time_entries where entry_id = v_request.entry_id for update;
  if not found then
    raise exception 'This shift was not found.' using errcode = 'P0002';
  end if;

  v_name := coalesce(public.hr_clock_member_name(v_request.organization_id, v_uid), 'The owner');
  v_final := coalesce(v_entry.clocked_out_at, v_request.stated_out_at);

  if p_decision = 'approved' and p_final_out is not null and p_final_out is distinct from v_entry.clocked_out_at then
    -- The same people who fix a time (249).
    if not v_owner and not public.has_hr_access(v_request.organization_id, 'manage') then
      raise exception 'Only the owner can change the time.' using errcode = '42501';
    end if;
    if p_final_out <= v_entry.clocked_in_at then
      raise exception 'A shift must end after it starts.' using errcode = '22023';
    end if;
    if p_final_out > now() then
      raise exception 'A shift cannot end in the future.' using errcode = '22023';
    end if;
    if p_final_out - v_entry.clocked_in_at > interval '24 hours' then
      raise exception 'A shift can be 24 hours at most.' using errcode = '22023';
    end if;

    update public.time_entries
       set clocked_out_at = p_final_out, edited_by = v_uid, edited_at = now()
     where entry_id = v_entry.entry_id;

    insert into public.time_entry_changes (
      entry_id, organization_id, user_id, changed_by, changed_by_name,
      old_clocked_in_at, new_clocked_in_at, old_clocked_out_at, new_clocked_out_at, reason, kind
    )
    values (
      v_entry.entry_id, v_entry.organization_id, v_entry.user_id, v_uid, v_name,
      v_entry.clocked_in_at, v_entry.clocked_in_at, v_entry.clocked_out_at, p_final_out,
      left('Clock-out approved with another time' || coalesce(': ' || v_note, ''), 300), 'fix'
    );
    v_final := p_final_out;
  end if;

  update public.hr_clock_out_requests
     set status = p_decision,
         decided_by = v_uid,
         decided_by_name = v_name,
         decided_at = now(),
         decision_note = v_note,
         final_out_at = case when p_decision = 'approved' then v_final else null end
   where id = v_request.id
  returning * into v_request;

  -- Tell the person. A note that cannot be sent does not stop the decision.
  begin
    if v_request.user_id is distinct from v_uid then
      insert into public.notifications (user_id, type, title, message, link)
      values (
        v_request.user_id, 'hr_clock_out',
        case when p_decision = 'approved' then 'Clock-out approved' else 'Clock-out declined' end,
        case when p_decision = 'approved'
          then v_name || ' approved your clock-out of ' || public.hr_clock_time_text(v_request.organization_id, v_final) || '.'
          else v_name || ' declined your clock-out of ' || public.hr_clock_time_text(v_request.organization_id, v_request.clocked_in_at, false) || '.'
        end || coalesce(' ' || v_note, ''),
        '/hr?tab=me'
      );
    end if;
  exception when others then
    null;
  end;

  return to_jsonb(v_request);
end;
$$;

revoke all on function public.hr_decide_clock_out(uuid, text, timestamptz, text) from public, anon;
grant execute on function public.hr_decide_clock_out(uuid, text, timestamptz, text) to authenticated;

-- Tell the API about the new functions and table straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 265_clock_out_requests.sql ▲▲▲

-- ▼▼▼ 266_project_lock_admins.sql ▼▼▼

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

-- ▲▲▲ 266_project_lock_admins.sql ▲▲▲

-- ▼▼▼ 267_org_admin_own_workspace.sql ▼▼▼

-- 267_org_admin_own_workspace.sql
-- An Org admin runs ONE workspace (decided by the owner on 2026-12-10).
--
-- Each workspace has its own Org admin. The workspace of an Org admin is the
-- one the owner put them in on the Team page (hr_person_workspaces, 185: one
-- row for each person). There the Org admin does everything, as before. Of
-- every other workspace they see nothing at all: not its projects (also not
-- one they were added to), not its leads, deals, emails or money.
--
-- An Org admin the owner has not put in a workspace yet keeps what they had
-- (every workspace), so nobody loses their work at the moment this file is
-- run. The owner places each Org admin on the Team page; from then on the
-- fence holds. Only the owner can place or move an Org admin: an Org admin
-- can not move themself, or another Org admin, out of or into a workspace.
--
-- The owner is never fenced. A member (not an admin) is not changed by this
-- file: they see the projects they are on, as before.
--
--   org_admin_home(org)            the workspace of the Org admin who asks, or
--                                  null (the owner, a member, or not placed).
--   admin_fence(org, workspace)    false only for a placed Org admin asking
--                                  about another workspace (or about rows that
--                                  are in no workspace). True for everybody else.
--
-- The fence is added to the checks everything else goes through:
--   can_access_workspace, can_access_crm_scope, can_access_email_scope,
--   can_access_project, project_access_role, can_manage_project_members,
--   the rows of projects, workspaces and hr_person_workspaces,
--   and my_credit_usage (an Org admin reads what was used in their workspace).
--
-- Safe to run more than once. Each part is skipped when its table is not
-- there yet.

set search_path = public;

-- ── 1. the two helpers ─────────────────────────────────────────────────────

create or replace function public.org_admin_home(p_org uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_home uuid;
begin
  if auth.uid() is null or p_org is null then return null; end if;
  if to_regclass('public.hr_person_workspaces') is null then return null; end if;
  -- Only an Org admin who is not the owner has a fence.
  if not exists (
    select 1 from public.organizations o
    where o.organization_id = p_org
      and o.owner_id::text is distinct from auth.uid()::text
      and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
        where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text and m->>'role' = 'admin'
      )
  ) then
    return null;
  end if;
  execute 'select workspace_id from public.hr_person_workspaces where organization_id = $1 and user_id = $2'
    into v_home using p_org, auth.uid();
  return v_home;
end
$$;

revoke all on function public.org_admin_home(uuid) from public, anon;
grant execute on function public.org_admin_home(uuid) to authenticated, service_role;

create or replace function public.admin_fence(p_org uuid, p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.org_admin_home(p_org) is null or public.org_admin_home(p_org) = p_workspace, false);
$$;

revoke all on function public.admin_fence(uuid, uuid) from public, anon;
grant execute on function public.admin_fence(uuid, uuid) to authenticated, service_role;

-- True when this person is an Org admin of the organisation (not the owner).
create or replace function public.org_member_is_admin(p_org uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.organizations o,
         jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
    where o.organization_id = p_org
      and coalesce(m->>'userId', m->>'user_id') = p_user::text
      and m->>'role' = 'admin'
  );
$$;

revoke all on function public.org_member_is_admin(uuid, uuid) from public, anon;
grant execute on function public.org_member_is_admin(uuid, uuid) to authenticated, service_role;

-- ── 2. workspaces and what is kept in them ─────────────────────────────────

create or replace function public.can_access_workspace(p_workspace uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspaces w
    where w.workspace_id = p_workspace
      and public.is_org_member(w.organization_id)
      and public.admin_fence(w.organization_id, w.workspace_id)
      and (
        public.is_org_admin_or_owner(w.organization_id)
        or exists (
          select 1 from public.projects p
          where p.workspace_id = w.workspace_id
            and (p.owner_id = auth.uid() or exists (
              select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
              where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text
            ))
        )
      )
  );
$$;
grant execute on function public.can_access_workspace(uuid) to authenticated;

-- Rows in no workspace (older ones): the owner, and an Org admin who is not placed yet.
create or replace function public.can_access_crm_scope(p_org uuid, p_workspace uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case when p_workspace is null
    then public.is_org_admin_or_owner(p_org) and public.admin_fence(p_org, null)
    else public.can_access_workspace(p_workspace)
  end;
$$;
grant execute on function public.can_access_crm_scope(uuid, uuid) to authenticated;

create or replace function public.can_access_email_scope(p_org uuid, p_workspace uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case when p_workspace is null
    then public.is_org_admin_or_owner(p_org) and public.admin_fence(p_org, null)
    else public.can_access_workspace(p_workspace)
  end;
$$;
grant execute on function public.can_access_email_scope(uuid, uuid) to authenticated;

-- ── 3. projects ────────────────────────────────────────────────────────────

create or replace function public.can_access_project(p_project uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.project_id = p_project
      and auth.uid() is not null
      and public.admin_fence(p.organization_id, p.workspace_id)
      and (
        p.owner_id = auth.uid()
        or public.is_org_admin_or_owner(p.organization_id)
        or exists (
          select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text
        )
      )
  );
$$;
grant execute on function public.can_access_project(uuid) to authenticated;

create or replace function public.project_access_role(p_project uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when not public.admin_fence(p.organization_id, p.workspace_id) then 'none'
    when p.owner_id = auth.uid() or public.is_org_admin_or_owner(p.organization_id) then 'admin'
    else coalesce((select m->>'role' from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
      where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text limit 1), 'none')
  end
  from public.projects p where p.project_id = p_project;
$$;
grant execute on function public.project_access_role(uuid) to authenticated;

create or replace function public.can_manage_project_members(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.projects p
    where p.project_id = p_project
      and auth.uid() is not null
      and public.admin_fence(p.organization_id, p.workspace_id)
      and (
        p.owner_id = auth.uid()
        or public.is_org_admin_or_owner(p.organization_id)
        or exists (
          select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text
            and m->>'role' = 'admin'
        )
      )
  );
$$;
revoke all on function public.can_manage_project_members(uuid) from public;
grant execute on function public.can_manage_project_members(uuid) to authenticated;

-- A project is made, changed, moved and deleted inside the fence only. A
-- trigger, so it also holds for the functions that work for the person
-- (moving a project to another workspace, 170).
create or replace function public.projects_admin_fence()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
begin
  if TG_OP in ('UPDATE', 'DELETE') and not public.admin_fence(old.organization_id, old.workspace_id) then
    raise exception 'This project is in another workspace.' using errcode = '42501';
  end if;
  if TG_OP in ('INSERT', 'UPDATE') and not public.admin_fence(new.organization_id, new.workspace_id) then
    raise exception 'You can only work in your own workspace.' using errcode = '42501';
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end
$$;

-- ── 4. the rows themselves ─────────────────────────────────────────────────

do $do$
begin
  if to_regclass('public.projects') is not null then
    drop trigger if exists projects_admin_fence_trg on public.projects;
    create trigger projects_admin_fence_trg
      before insert or update or delete on public.projects
      for each row execute function public.projects_admin_fence();

    -- Reading: with the other rules of projects (166), never in place of them.
    drop policy if exists "projects_admin_fence" on public.projects;
    create policy "projects_admin_fence" on public.projects
      as restrictive for select to authenticated
      using (public.admin_fence(organization_id, workspace_id));
  end if;
end
$do$;

-- Workspaces: a placed Org admin changes their own workspace, and does not
-- add or delete workspaces (the owner does).
create or replace function public.workspaces_admin_fence()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_org uuid := case when TG_OP = 'INSERT' then new.organization_id else old.organization_id end;
  v_home uuid := public.org_admin_home(v_org);
begin
  if v_home is not null then
    if TG_OP = 'INSERT' then
      raise exception 'Only the owner can add a workspace.' using errcode = '42501';
    elsif TG_OP = 'DELETE' then
      raise exception 'Only the owner can delete a workspace.' using errcode = '42501';
    elsif old.workspace_id is distinct from v_home then
      raise exception 'You can only change your own workspace.' using errcode = '42501';
    end if;
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end
$$;

do $do$
begin
  if to_regclass('public.workspaces') is not null then
    drop trigger if exists workspaces_admin_fence_trg on public.workspaces;
    create trigger workspaces_admin_fence_trg
      before insert or update or delete on public.workspaces
      for each row execute function public.workspaces_admin_fence();
  end if;
end
$do$;

-- Who is in which workspace. The owner places anybody. An Org admin places
-- people in their own workspace only, and never an Org admin (themself too):
-- otherwise they could lift their own fence.
create or replace function public.may_place_person(p_org uuid, p_user uuid, p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_org_owner(p_org)
      or (not public.org_member_is_admin(p_org, p_user) and public.admin_fence(p_org, p_workspace));
$$;

revoke all on function public.may_place_person(uuid, uuid, uuid) from public, anon;
grant execute on function public.may_place_person(uuid, uuid, uuid) to authenticated, service_role;

do $do$
begin
  if to_regclass('public.hr_person_workspaces') is not null then
    drop policy if exists "hr_person_workspaces_fence_insert" on public.hr_person_workspaces;
    drop policy if exists "hr_person_workspaces_fence_update" on public.hr_person_workspaces;
    drop policy if exists "hr_person_workspaces_fence_delete" on public.hr_person_workspaces;
    create policy "hr_person_workspaces_fence_insert" on public.hr_person_workspaces
      as restrictive for insert to authenticated
      with check (public.may_place_person(organization_id, user_id, workspace_id));
    create policy "hr_person_workspaces_fence_update" on public.hr_person_workspaces
      as restrictive for update to authenticated
      using (public.may_place_person(organization_id, user_id, workspace_id))
      with check (public.may_place_person(organization_id, user_id, workspace_id));
    create policy "hr_person_workspaces_fence_delete" on public.hr_person_workspaces
      as restrictive for delete to authenticated
      using (public.may_place_person(organization_id, user_id, workspace_id));
  end if;
end
$do$;

-- ── 5. where the credits went ──────────────────────────────────────────────
-- The owner reads the whole team's use, and what was bought. An Org admin
-- reads the use of their own workspace (not what was bought: buying is the
-- owner's). An Org admin who is not placed yet reads the whole team's use, as
-- before. Anybody else gets { allowed: false }.

create or replace function public.my_credit_usage(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 366);
  v_from timestamptz;
  v_home uuid;
  v_out jsonb;
begin
  if v_uid is null then return null; end if;
  if to_regclass('public.credit_ledger') is null or to_regprocedure('public.credit_owner(uuid,uuid,uuid)') is null then return null; end if;
  v_owner := public.credit_owner(null, null, v_uid);
  if v_owner is null then return null; end if;

  -- The owner, or an admin of one of the owner's organisations.
  if v_owner <> v_uid and not exists (
    select 1
      from public.organizations o,
           jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
      where o.owner_id::text = v_owner::text
        and m->>'userId' = v_uid::text
        and m->>'role' = 'admin'
        and coalesce(m->>'status', 'active') not in ('removed', 'invited')
  ) then
    return jsonb_build_object('allowed', false);
  end if;

  -- An Org admin who has a workspace reads that workspace only.
  if v_owner <> v_uid then
    select public.org_admin_home(o.organization_id) into v_home
      from public.organizations o
      where o.owner_id::text = v_owner::text and public.org_admin_home(o.organization_id) is not null
      limit 1;
  end if;

  v_from := now() - make_interval(days => v_days);

  execute $q$
    with spends as (
      select l.created_at, l.action, l.user_id, coalesce(l.units, 0) as units, l.note, l.owed, (-l.credits + l.owed) as value
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'spend'
          and ($4::uuid is null or l.workspace_id = $4::uuid)
          and not exists (
            select 1 from public.credit_ledger r where r.kind = 'refund' and r.ref = l.ref and l.ref is not null
          )
    ),
    tops as (
      select l.created_at, l.topup_delta, l.note
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'grant' and l.topup_delta > 0
          and $4::uuid is null
    )
    select jsonb_build_object(
      'allowed', true,
      'days', $3,
      'workspaceId', $4::uuid,
      'used', coalesce((select sum(s.value) from spends s), 0),
      'owed', coalesce((select sum(s.owed) from spends s), 0),
      'bought', coalesce((select sum(t.topup_delta) from tops t), 0),
      'byAction', coalesce((
        select jsonb_agg(jsonb_build_object('action', a.action, 'credits', a.credits, 'units', a.units, 'times', a.times) order by a.credits desc, a.action)
        from (
          select s.action, sum(s.value) as credits, sum(s.units) as units, count(*) as times
            from spends s where s.action is not null group by s.action having sum(s.value) > 0
        ) a
      ), '[]'::jsonb),
      'byPerson', coalesce((
        select jsonb_agg(jsonb_build_object('userId', p.user_id, 'credits', p.credits) order by p.credits desc, p.user_id nulls last)
        from (
          select s.user_id, sum(s.value) as credits from spends s group by s.user_id having sum(s.value) > 0
        ) p
      ), '[]'::jsonb),
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'at', r.at, 'kind', r.kind, 'action', r.action, 'credits', r.credits, 'owed', r.owed, 'times', r.times, 'userId', r.user_id, 'note', r.note
               ) order by r.at desc)
        from (
          select * from (
            -- A campaign is one charge for each email: the emails of a day are one line.
            select max(s.created_at) as at, 'spend'::text as kind, 'email_sent'::text as action, sum(s.value) as credits, sum(s.owed) as owed,
                   count(*) as times, null::uuid as user_id, null::text as note
              from spends s where s.action = 'email_sent'
              group by to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD')
            union all
            select s.created_at, 'spend', s.action, s.value, s.owed, 1, s.user_id, s.note
              from spends s where s.action is distinct from 'email_sent'
            union all
            select t.created_at, 'grant', null, t.topup_delta, 0, 1, null, t.note from tops t
          ) every_line
          order by every_line.at desc
          limit 50
        ) r
      ), '[]'::jsonb)
    )
  $q$ into v_out using v_owner, v_from, v_days, v_home;
  return v_out;
end
$$;

revoke all on function public.my_credit_usage(integer) from public, anon;
grant execute on function public.my_credit_usage(integer) to authenticated, service_role;

notify pgrst, 'reload schema';

-- ▲▲▲ 267_org_admin_own_workspace.sql ▲▲▲

-- ▼▼▼ 268_org_admin_own_people.sql ▼▼▼

-- 268_org_admin_own_people.sql
-- An Org admin runs one workspace (267), and so the people of that workspace
-- only: they change a role, or take somebody out of the team, only for the
-- people who are theirs. The owner is never limited, and an Org admin who is
-- not placed yet is as before.
--
-- "Theirs" for an Org admin who runs a workspace:
--   - a person the owner (or they) put in that workspace on the Team page;
--   - a person in no workspace yet who is on a project of that workspace;
--   - a person in no workspace and on no project at all (somebody new).
-- Not theirs: a person who is in another workspace, or in no workspace and on
-- projects of other workspaces only.
--
-- The rule is a trigger on the organisation's list of people, so it holds for
-- every way that list is changed (set_org_member_role, remove_org_member,
-- 172 and 261), without changing those functions.
--
-- Safe to run more than once. Needs 267 (org_admin_home).

set search_path = public;

create or replace function public.admin_reaches_person(p_org uuid, p_user uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_home uuid := public.org_admin_home(p_org);
  v_placed uuid;
  v_found boolean := false;
begin
  if v_home is null then return true; end if;
  if p_user is null then return false; end if;
  if to_regclass('public.hr_person_workspaces') is not null then
    execute 'select workspace_id, true from public.hr_person_workspaces where organization_id = $1 and user_id = $2'
      into v_placed, v_found using p_org, p_user;
  end if;
  if coalesce(v_found, false) then return v_placed = v_home; end if;
  -- In no workspace yet: on a project of mine, or on no project at all.
  return exists (
           select 1 from public.projects p
           where p.organization_id = p_org and p.workspace_id = v_home
             and (p.owner_id = p_user or exists (
               select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
               where coalesce(m->>'userId', m->>'user_id') = p_user::text))
         )
      or not exists (
           select 1 from public.projects p
           where p.organization_id = p_org
             and (p.owner_id = p_user or exists (
               select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
               where coalesce(m->>'userId', m->>'user_id') = p_user::text))
         );
end
$$;

revoke all on function public.admin_reaches_person(uuid, uuid) from public, anon;
grant execute on function public.admin_reaches_person(uuid, uuid) to authenticated, service_role;

create or replace function public.organizations_admin_fence()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_home uuid;
  v_id text;
begin
  if new.members is not distinct from old.members then return new; end if;
  v_home := public.org_admin_home(old.organization_id);
  if v_home is null then return new; end if;
  -- Everybody whose role or state changed, or who was taken off the list.
  for v_id in
    select o.id
      from (select coalesce(m->>'userId', m->>'user_id') as id, m
              from jsonb_array_elements(case when jsonb_typeof(old.members) = 'array' then old.members else '[]'::jsonb end) m) o
      left join (select coalesce(m->>'userId', m->>'user_id') as id, m
              from jsonb_array_elements(case when jsonb_typeof(new.members) = 'array' then new.members else '[]'::jsonb end) m) n on n.id = o.id
     where o.id is not null
       and (n.id is null
            or (n.m->>'role') is distinct from (o.m->>'role')
            or (n.m->>'status') is distinct from (o.m->>'status'))
  loop
    if v_id = auth.uid()::text then continue; end if;
    if v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not public.admin_reaches_person(old.organization_id, v_id::uuid) then
      raise exception 'This person is in another workspace. Only the owner can change them.' using errcode = '42501';
    end if;
  end loop;
  return new;
end
$$;

do $do$
begin
  if to_regclass('public.organizations') is not null then
    drop trigger if exists organizations_admin_fence_trg on public.organizations;
    create trigger organizations_admin_fence_trg
      before update on public.organizations
      for each row execute function public.organizations_admin_fence();
  end if;
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 268_org_admin_own_people.sql ▲▲▲

-- ▼▼▼ 269_two_factor_in_database.sql ▼▼▼

-- 269_two_factor_in_database.sql
-- Two-factor, held by the database itself.
--
-- Until now the app asked for the code after the password (the screen "One
-- more step"), but the database did not know: somebody who had the password of
-- a person with two-factor, and talked to the database without the app, got
-- that person's data. From this file on they get nothing.
--
-- The rule: a person who has switched two-factor on (a verified authenticator)
-- reads and writes only in a session where the code was given ("aal2").
-- A person who has not switched it on is not changed. The server (service
-- role) is not changed.
--
--   two_factor_ok()           true for everybody the rule lets through.
--   apply_two_factor_rule()   puts the rule on every table of the app that has
--                             row rules, and on the files. Run it again after
--                             adding tables (running this file again does it).
--
-- What it does not cover: a database function that works for the person
-- (security definer) answers as before; the screens behind them are still
-- behind the app's own "One more step".
--
-- Safe to run more than once.

set search_path = public;

create or replace function public.two_factor_ok()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_level text;
  v_has boolean := false;
begin
  -- Nobody signed in (the server, or a visitor): not this rule's business.
  if v_uid is null then return true; end if;
  begin
    v_level := auth.jwt() ->> 'aal';
  exception when others then
    v_level := null;
  end;
  if v_level = 'aal2' then return true; end if;
  if to_regclass('auth.mfa_factors') is null then return true; end if;
  execute 'select exists (select 1 from auth.mfa_factors f where f.user_id = $1 and f.status::text = ''verified'')'
    into v_has using v_uid;
  return not coalesce(v_has, false);
end
$$;

revoke all on function public.two_factor_ok() from public, anon;
grant execute on function public.two_factor_ok() to authenticated, service_role;

create or replace function public.apply_two_factor_rule()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  n integer := 0;
begin
  for r in
    select c.relname
      from pg_class c
      join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity
  loop
    execute format('drop policy if exists "two_factor_required" on public.%I', r.relname);
    -- (select ...): asked once for a request, not once for each row.
    execute format(
      'create policy "two_factor_required" on public.%I as restrictive for all to authenticated '
      || 'using ((select public.two_factor_ok())) with check ((select public.two_factor_ok()))',
      r.relname);
    n := n + 1;
  end loop;

  -- The files (attachments, documents, receipts). Skipped where this may not be changed from here.
  begin
    if to_regclass('storage.objects') is not null then
      execute 'drop policy if exists "two_factor_required" on storage.objects';
      execute 'create policy "two_factor_required" on storage.objects as restrictive for all to authenticated '
           || 'using ((select public.two_factor_ok())) with check ((select public.two_factor_ok()))';
    end if;
  exception when others then
    raise notice 'The rule could not be put on the files (storage.objects): %', sqlerrm;
  end;
  return n;
end
$$;

revoke all on function public.apply_two_factor_rule() from public, anon, authenticated;
grant execute on function public.apply_two_factor_rule() to service_role;

select public.apply_two_factor_rule();

notify pgrst, 'reload schema';

-- ▲▲▲ 269_two_factor_in_database.sql ▲▲▲

-- ▼▼▼ 270_workspace_follow.sql ▼▼▼

-- 270: the AI page and the Inbox follow the workspace switcher.
--
--   ai_chats.workspace_id       the workspace a chat was started in. The AI
--                               page lists the chats of the workspace the
--                               person is in. A chat from before this file
--                               gets the workspace its answers were made in,
--                               where the AI's use was recorded (auto_usage);
--                               a chat that cannot be placed keeps none and
--                               shows in every workspace.
--   notifications.workspace_id  the workspace a notice belongs to, when it is
--                               about a lead, a deal, a company, a follow-up
--                               or an automation run. The database fills it
--                               in itself from the notice's link, so every
--                               writer (server, mail worker, other SQL) stays
--                               as it is. A notice about a project goes with
--                               its project and a notice about the whole team
--                               (billing, HR, calls) has no workspace: the
--                               page sorts those as before.
--
-- Safe to run more than once. Each part is left alone when its table is not
-- there.

set search_path = public;

-- ── chats ───────────────────────────────────────────────────────────────────

do $$
begin
  if to_regclass('public.ai_chats') is null then
    return;
  end if;

  alter table public.ai_chats
    add column if not exists workspace_id uuid references public.workspaces(workspace_id) on delete set null;
  create index if not exists ai_chats_workspace_idx on public.ai_chats (user_id, workspace_id, updated_at desc);

  -- The chats from before: the workspace most of the chat's answers were made
  -- in. An answer is the AI page's own use by the same person, between the
  -- chat's first and last moment (with a little room for the clock).
  if to_regclass('public.auto_usage') is not null then
    update public.ai_chats c
       set workspace_id = found.workspace_id
      from (
        select distinct on (c2.id) c2.id, u.workspace_id
          from public.ai_chats c2
          join public.auto_usage u
            on u.user_id = c2.user_id
           and u.feature = 'ai_chat'
           and u.created_at >= c2.created_at - interval '1 minute'
           and u.created_at <= c2.updated_at + interval '5 minutes'
          join public.workspaces w on w.workspace_id = u.workspace_id
         where c2.workspace_id is null
         group by c2.id, u.workspace_id
         order by c2.id, count(*) desc, max(u.created_at) desc
      ) found
     where c.id = found.id
       and c.workspace_id is null;
  end if;
end;
$$;

-- ── notices ─────────────────────────────────────────────────────────────────

-- The workspace of what a link points at, or null. Never raises: a notice is
-- written whatever its link is.
create or replace function public.notification_workspace(p_link text)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_part text[];
  v_id uuid;
  v_workspace uuid;
begin
  if p_link is null or p_link not like '/crm/%' then
    return null;
  end if;

  begin
    v_part := regexp_match(p_link, '^/crm/(contacts|deals|companies)/([0-9a-fA-F-]{36})(?:[/?#]|$)');
    if v_part is not null then
      v_id := v_part[2]::uuid;
      if v_part[1] = 'contacts' then
        select workspace_id into v_workspace from public.crm_contacts where id = v_id;
      elsif v_part[1] = 'deals' then
        select workspace_id into v_workspace from public.crm_deals where id = v_id;
      else
        select workspace_id into v_workspace from public.crm_companies where id = v_id;
      end if;
      return v_workspace;
    end if;

    v_part := regexp_match(p_link, '^/crm/tasks\?follow-up=([0-9a-fA-F-]{36})(?:[&#]|$)');
    if v_part is not null then
      select workspace_id into v_workspace from public.crm_tasks where id = v_part[1]::uuid;
      return v_workspace;
    end if;

    v_part := regexp_match(p_link, '^/crm/automation/runs/([0-9a-fA-F-]{36})(?:[/?#]|$)');
    if v_part is not null then
      select workspace_id into v_workspace from public.auto_runs where id = v_part[1]::uuid;
      return v_workspace;
    end if;
  exception when others then
    -- A table that is not there, or an id that is not one.
    return null;
  end;

  return null;
end;
$$;

revoke all on function public.notification_workspace(text) from public, anon, authenticated;
grant execute on function public.notification_workspace(text) to service_role;

do $$
begin
  if to_regclass('public.notifications') is null then
    return;
  end if;

  alter table public.notifications add column if not exists workspace_id uuid;

  -- The notices from before.
  update public.notifications n
     set workspace_id = public.notification_workspace(n.link)
   where n.workspace_id is null
     and n.link like '/crm/%'
     and public.notification_workspace(n.link) is not null;
end;
$$;

create or replace function public.notifications_set_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.workspace_id is null then
    begin
      new.workspace_id := public.notification_workspace(new.link);
    exception when others then
      new.workspace_id := null;
    end;
  end if;
  return new;
end;
$$;

revoke all on function public.notifications_set_workspace() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.notifications') is null then
    return;
  end if;
  drop trigger if exists notifications_set_workspace on public.notifications;
  create trigger notifications_set_workspace
    before insert on public.notifications
    for each row execute function public.notifications_set_workspace();
end;
$$;

-- ▲▲▲ 270_workspace_follow.sql ▲▲▲

-- ▼▼▼ 271_agreement_edits.sql ▼▼▼

-- 271: who edited a draft agreement.
--
-- A draft agreement can be saved many times before it is sent, and until now
-- nothing said who changed it. sr_agreement_edits keeps one line for each
-- save that changed something: who, when, and the names of the parts that
-- changed ("title", "text", "people"…). Never what was written.
--
-- It is a table of its own on purpose. The agreement's own history
-- (sr_agreements.events) is the signing record: it is frozen and hashed into
-- the evidence when the agreement is signed, and it is not touched here.
--
-- Like every sr_ table (184): row level security on with no policy, so the
-- browser reads and writes nothing; only the server does.
--
-- Safe to run more than once. Left alone when Signroom (184) is not there.

set search_path = public;

do $$
begin
  if to_regclass('public.sr_agreements') is null or to_regclass('public.sr_workspaces') is null then
    return;
  end if;

  create table if not exists public.sr_agreement_edits (
    id uuid primary key default gen_random_uuid(),
    agreement_id uuid not null references public.sr_agreements (id) on delete cascade,
    workspace_id uuid not null references public.sr_workspaces (id) on delete cascade,
    at timestamptz not null default now(),
    actor_id uuid,
    actor text not null default '',
    changed text[] not null default '{}'
  );
  create index if not exists sr_agreement_edits_agreement on public.sr_agreement_edits (agreement_id, at desc);

  alter table public.sr_agreement_edits enable row level security;
  revoke all on public.sr_agreement_edits from public, anon, authenticated;
  grant all on public.sr_agreement_edits to service_role;
end;
$$;

-- ▲▲▲ 271_agreement_edits.sql ▲▲▲

-- ▼▼▼ 272_org_admin_workspaces.sql ▼▼▼

-- 272: the workspaces of an Org admin.
--
-- Until now (267) an Org admin ran one workspace, the one the owner put them
-- in on the Team page, and an Org admin who was put nowhere opened all of
-- them. Now an Org admin opens:
--   - the workspace the owner put them in (as before),
--   - every workspace they made themself,
--   - every workspace the owner gave them.
-- A workspace the owner makes is not an Org admin's until the owner gives it.
-- The owner sees and runs everything. Members and viewers are not changed.
--
--   org_admin_workspaces    the workspaces an Org admin opens besides their
--                           own: one row for each. Written by the owner, and
--                           by the database when an Org admin makes a
--                           workspace. Read by the owner and the person.
--   org_admin_reach(org)    every workspace the signed-in Org admin opens, or
--                           null for somebody who is not fenced (the owner, a
--                           member). All the rules of 267 and 268 now ask it.
--
-- The day this file is first run, an Org admin who was put nowhere keeps the
-- workspaces that are there (they opened them until now); from then on a new
-- workspace is theirs only when they made it or the owner gave it. Running
-- the file again gives nothing more.
--
-- Needs 185 (hr_person_workspaces), 267 and 268. Safe to run more than once.

set search_path = public;

-- ── 1. the table, and what was open until today ────────────────────────────

do $do$
declare
  v_first boolean := to_regclass('public.org_admin_workspaces') is null;
begin
  if to_regclass('public.workspaces') is null or to_regclass('public.organizations') is null then
    return;
  end if;

  create table if not exists public.org_admin_workspaces (
    organization_id uuid not null,
    user_id uuid not null,
    workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
    granted_by uuid,
    created_at timestamptz not null default now(),
    primary key (organization_id, user_id, workspace_id)
  );
  create index if not exists org_admin_workspaces_person on public.org_admin_workspaces (organization_id, user_id);

  -- Only the first time: an Org admin who was put in no workspace opened
  -- every workspace until now, and keeps the ones that are there.
  if v_first and to_regclass('public.hr_person_workspaces') is not null then
    insert into public.org_admin_workspaces (organization_id, user_id, workspace_id)
    select o.organization_id, (m.person)::uuid, w.workspace_id
      from public.organizations o
      cross join lateral (
        select coalesce(x->>'userId', x->>'user_id') as person, x->>'role' as role, coalesce(x->>'status', 'active') as status
          from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) x
      ) m
      join public.workspaces w on w.organization_id = o.organization_id
     where m.role = 'admin'
       and m.status not in ('removed', 'invited')
       and m.person ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and m.person is distinct from o.owner_id::text
       and not exists (
         select 1 from public.hr_person_workspaces h
          where h.organization_id = o.organization_id and h.user_id::text = m.person
       )
    on conflict do nothing;
  end if;
end
$do$;

alter table public.org_admin_workspaces enable row level security;

revoke all on public.org_admin_workspaces from public, anon, authenticated;
grant select, insert, delete on public.org_admin_workspaces to authenticated;
grant all on public.org_admin_workspaces to service_role;

-- The owner reads everybody's; a person reads their own.
drop policy if exists org_admin_workspaces_read on public.org_admin_workspaces;
create policy org_admin_workspaces_read on public.org_admin_workspaces
  for select to authenticated
  using (user_id = auth.uid() or public.is_org_owner(organization_id));

-- Only the owner gives and takes a workspace. (The database gives an Org
-- admin the workspace they make: the function further down, not this rule.)
drop policy if exists org_admin_workspaces_give on public.org_admin_workspaces;
create policy org_admin_workspaces_give on public.org_admin_workspaces
  for insert to authenticated
  with check (
    public.is_org_owner(organization_id)
    and exists (select 1 from public.workspaces w where w.workspace_id = org_admin_workspaces.workspace_id and w.organization_id = org_admin_workspaces.organization_id)
  );

drop policy if exists org_admin_workspaces_take on public.org_admin_workspaces;
create policy org_admin_workspaces_take on public.org_admin_workspaces
  for delete to authenticated
  using (public.is_org_owner(organization_id));

-- The page hears of a change at once, where live updates are switched on.
do $do$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'org_admin_workspaces') then
    alter publication supabase_realtime add table public.org_admin_workspaces;
  end if;
exception when others then
  null;
end
$do$;

-- ── 2. every workspace an Org admin opens ──────────────────────────────────

-- Null: this person has no fence (not signed in, the owner, a member, or the
-- tables are not there). Otherwise the workspaces, which may be none at all.
create or replace function public.org_admin_reach(p_org uuid)
returns uuid[]
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_reach uuid[] := '{}';
  v_home uuid;
begin
  if auth.uid() is null or p_org is null then return null; end if;
  if to_regclass('public.org_admin_workspaces') is null then return null; end if;
  -- Only an Org admin who is not the owner has a fence.
  if not exists (
    select 1 from public.organizations o
    where o.organization_id = p_org
      and o.owner_id::text is distinct from auth.uid()::text
      and exists (
        select 1 from jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
        where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text and m->>'role' = 'admin'
      )
  ) then
    return null;
  end if;
  if to_regclass('public.hr_person_workspaces') is not null then
    execute 'select workspace_id from public.hr_person_workspaces where organization_id = $1 and user_id = $2'
      into v_home using p_org, auth.uid();
  end if;
  select coalesce(array_agg(g.workspace_id), '{}') into v_reach
    from public.org_admin_workspaces g
   where g.organization_id = p_org and g.user_id = auth.uid();
  if v_home is not null and not (v_home = any(v_reach)) then
    v_reach := array_prepend(v_home, v_reach);
  end if;
  return v_reach;
end
$$;

revoke all on function public.org_admin_reach(uuid) from public, anon;
grant execute on function public.org_admin_reach(uuid) to authenticated, service_role;

-- Inside the fence: nobody's fence, or one of the workspaces. Something that
-- is in no workspace is outside it for an Org admin.
create or replace function public.admin_fence(p_org uuid, p_workspace uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.org_admin_reach(p_org) is null or p_workspace = any(public.org_admin_reach(p_org)), false);
$$;

revoke all on function public.admin_fence(uuid, uuid) from public, anon;
grant execute on function public.admin_fence(uuid, uuid) to authenticated, service_role;

-- ── 3. making, changing and deleting a workspace ───────────────────────────

-- An Org admin makes a workspace (it becomes theirs: the function below),
-- changes the workspaces they open, and deletes none: that is the owner's.
create or replace function public.workspaces_admin_fence()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_org uuid := case when TG_OP = 'INSERT' then new.organization_id else old.organization_id end;
  v_reach uuid[] := public.org_admin_reach(v_org);
begin
  if v_reach is not null then
    if TG_OP = 'DELETE' then
      raise exception 'Only the owner can delete a workspace.' using errcode = '42501';
    elsif TG_OP = 'UPDATE' and not (old.workspace_id = any(v_reach)) then
      raise exception 'You can only change one of your workspaces.' using errcode = '42501';
    end if;
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  return new;
end
$$;

-- The workspace an Org admin makes is theirs from the start.
create or replace function public.workspaces_admin_own()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if auth.uid() is not null and new.organization_id is not null and public.org_admin_reach(new.organization_id) is not null then
    insert into public.org_admin_workspaces (organization_id, user_id, workspace_id, granted_by)
    values (new.organization_id, auth.uid(), new.workspace_id, auth.uid())
    on conflict do nothing;
  end if;
  return new;
end
$$;

revoke all on function public.workspaces_admin_own() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.workspaces') is not null then
    drop trigger if exists workspaces_admin_fence_trg on public.workspaces;
    create trigger workspaces_admin_fence_trg
      before insert or update or delete on public.workspaces
      for each row execute function public.workspaces_admin_fence();
    drop trigger if exists workspaces_admin_own_trg on public.workspaces;
    create trigger workspaces_admin_own_trg
      after insert on public.workspaces
      for each row execute function public.workspaces_admin_own();
  end if;
end
$do$;

-- ── 4. the people of an Org admin (268, for every workspace they open) ─────

create or replace function public.admin_reaches_person(p_org uuid, p_user uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_reach uuid[] := public.org_admin_reach(p_org);
  v_placed uuid;
  v_found boolean := false;
begin
  if v_reach is null then return true; end if;
  if p_user is null then return false; end if;
  if to_regclass('public.hr_person_workspaces') is not null then
    execute 'select workspace_id, true from public.hr_person_workspaces where organization_id = $1 and user_id = $2'
      into v_placed, v_found using p_org, p_user;
  end if;
  if coalesce(v_found, false) then return v_placed = any(v_reach); end if;
  -- In no workspace yet: on a project of mine, or on no project at all.
  return exists (
           select 1 from public.projects p
           where p.organization_id = p_org and p.workspace_id = any(v_reach)
             and (p.owner_id = p_user or exists (
               select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
               where coalesce(m->>'userId', m->>'user_id') = p_user::text))
         )
      or not exists (
           select 1 from public.projects p
           where p.organization_id = p_org
             and (p.owner_id = p_user or exists (
               select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
               where coalesce(m->>'userId', m->>'user_id') = p_user::text))
         );
end
$$;

revoke all on function public.admin_reaches_person(uuid, uuid) from public, anon;
grant execute on function public.admin_reaches_person(uuid, uuid) to authenticated, service_role;

create or replace function public.organizations_admin_fence()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_id text;
begin
  if new.members is not distinct from old.members then return new; end if;
  if public.org_admin_reach(old.organization_id) is null then return new; end if;
  -- Everybody whose role or state changed, or who was taken off the list.
  for v_id in
    select o.id
      from (select coalesce(m->>'userId', m->>'user_id') as id, m
              from jsonb_array_elements(case when jsonb_typeof(old.members) = 'array' then old.members else '[]'::jsonb end) m) o
      left join (select coalesce(m->>'userId', m->>'user_id') as id, m
              from jsonb_array_elements(case when jsonb_typeof(new.members) = 'array' then new.members else '[]'::jsonb end) m) n on n.id = o.id
     where o.id is not null
       and (n.id is null
            or (n.m->>'role') is distinct from (o.m->>'role')
            or (n.m->>'status') is distinct from (o.m->>'status'))
  loop
    if v_id = auth.uid()::text then continue; end if;
    if v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or not public.admin_reaches_person(old.organization_id, v_id::uuid) then
      raise exception 'This person is in another workspace. Only the owner can change them.' using errcode = '42501';
    end if;
  end loop;
  return new;
end
$$;

-- ── 5. where the credits went (267, for every workspace they open) ─────────
-- The owner reads the whole team's use, and what was bought. An Org admin
-- reads the use of the workspaces they open (not what was bought: buying is
-- the owner's). Anybody else gets { allowed: false }.

do $do$
begin
  if to_regprocedure('public.my_credit_usage(integer)') is null then
    return;
  end if;

  execute $fn$
create or replace function public.my_credit_usage(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $body$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 366);
  v_from timestamptz;
  v_reach uuid[];
  v_out jsonb;
begin
  if v_uid is null then return null; end if;
  if to_regclass('public.credit_ledger') is null or to_regprocedure('public.credit_owner(uuid,uuid,uuid)') is null then return null; end if;
  v_owner := public.credit_owner(null, null, v_uid);
  if v_owner is null then return null; end if;

  -- The owner, or an admin of one of the owner's organisations.
  if v_owner <> v_uid and not exists (
    select 1
      from public.organizations o,
           jsonb_array_elements(case when jsonb_typeof(o.members) = 'array' then o.members else '[]'::jsonb end) m
      where o.owner_id::text = v_owner::text
        and m->>'userId' = v_uid::text
        and m->>'role' = 'admin'
        and coalesce(m->>'status', 'active') not in ('removed', 'invited')
  ) then
    return jsonb_build_object('allowed', false);
  end if;

  -- An Org admin reads the workspaces they open, and nothing else.
  if v_owner <> v_uid then
    select public.org_admin_reach(o.organization_id) into v_reach
      from public.organizations o
      where o.owner_id::text = v_owner::text and public.org_admin_reach(o.organization_id) is not null
      limit 1;
  end if;

  v_from := now() - make_interval(days => v_days);

  execute $q$
    with spends as (
      select l.created_at, l.action, l.user_id, coalesce(l.units, 0) as units, l.note, l.owed, (-l.credits + l.owed) as value
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'spend'
          and ($4::uuid[] is null or l.workspace_id = any($4::uuid[]))
          and not exists (
            select 1 from public.credit_ledger r where r.kind = 'refund' and r.ref = l.ref and l.ref is not null
          )
    ),
    tops as (
      select l.created_at, l.topup_delta, l.note
        from public.credit_ledger l
        where l.owner_id = $1 and l.created_at >= $2 and l.kind = 'grant' and l.topup_delta > 0
          and $4::uuid[] is null
    )
    select jsonb_build_object(
      'allowed', true,
      'days', $3,
      'workspaceId', ($4::uuid[])[1],
      'workspaceIds', to_jsonb($4::uuid[]),
      'used', coalesce((select sum(s.value) from spends s), 0),
      'owed', coalesce((select sum(s.owed) from spends s), 0),
      'bought', coalesce((select sum(t.topup_delta) from tops t), 0),
      'byAction', coalesce((
        select jsonb_agg(jsonb_build_object('action', a.action, 'credits', a.credits, 'units', a.units, 'times', a.times) order by a.credits desc, a.action)
        from (
          select s.action, sum(s.value) as credits, sum(s.units) as units, count(*) as times
            from spends s where s.action is not null group by s.action having sum(s.value) > 0
        ) a
      ), '[]'::jsonb),
      'byPerson', coalesce((
        select jsonb_agg(jsonb_build_object('userId', p.user_id, 'credits', p.credits) order by p.credits desc, p.user_id nulls last)
        from (
          select s.user_id, sum(s.value) as credits from spends s group by s.user_id having sum(s.value) > 0
        ) p
      ), '[]'::jsonb),
      'recent', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'at', r.at, 'kind', r.kind, 'action', r.action, 'credits', r.credits, 'owed', r.owed, 'times', r.times, 'userId', r.user_id, 'note', r.note
               ) order by r.at desc)
        from (
          select * from (
            -- A campaign is one charge for each email: the emails of a day are one line.
            select max(s.created_at) as at, 'spend'::text as kind, 'email_sent'::text as action, sum(s.value) as credits, sum(s.owed) as owed,
                   count(*) as times, null::uuid as user_id, null::text as note
              from spends s where s.action = 'email_sent'
              group by to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD')
            union all
            select s.created_at, 'spend', s.action, s.value, s.owed, 1, s.user_id, s.note
              from spends s where s.action is distinct from 'email_sent'
            union all
            select t.created_at, 'grant', null, t.topup_delta, 0, 1, null, t.note from tops t
          ) every_line
          order by every_line.at desc
          limit 50
        ) r
      ), '[]'::jsonb)
    )
  $q$ into v_out using v_owner, v_from, v_days, v_reach;
  return v_out;
end
$body$;
  $fn$;

  revoke all on function public.my_credit_usage(integer) from public, anon;
  grant execute on function public.my_credit_usage(integer) to authenticated, service_role;
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 272_org_admin_workspaces.sql ▲▲▲

-- ▼▼▼ 273_workspace_made_by.sql ▼▼▼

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

-- ▲▲▲ 273_workspace_made_by.sql ▲▲▲

-- ▼▼▼ 274_video_price.sql ▼▼▼

-- 274: AI video price, 20 → 25 credits a second.
--
-- Videos can now be up to 30 seconds long. The longer ones are made with a
-- dearer model, so the price a second goes up to keep the agreed margin
-- (decided by the owner on 2026-12-11). An 8-second video costs 200 credits,
-- a 30-second video 750.
--
-- Safe to run more than once.

update public.credit_costs set credits = 25 where action = 'social_video_second';

-- ▲▲▲ 274_video_price.sql ▲▲▲

-- ▼▼▼ 275_buyer_groups.sql ▼▼▼

-- 275_buyer_groups.sql
-- Buyer groups and lookalikes in Find leads, and who may give them.
--
-- Part 1: which saved search found a lead.
--
-- Part 2: admins give the opt-in parts they have themselves.
--
-- Safe to run more than once.

set search_path = public;

-- ── Part 1: which saved search found a lead ─────────────────────────────────
--
-- Find leads has a Results view: for each saved search (a buyer group is a
-- saved search too) it shows how many people it found, how many were emailed,
-- answered, met and Won, and what that cost in credits. For that a person
-- must say which search found them:
--
--   crm_contacts.lead_search_id   the saved search (crm_lead_searches, 226)
--                                 that found the person, or null. Written by
--                                 the daily run of the search, and by the page
--                                 when people are added from a saved search.
--                                 Set to null when the search is deleted: the
--                                 person stays.
--
-- No new table and no new policy: the column is read and written under the
-- rules crm_contacts has already. The server reads it only together with the
-- workspace's own searches, so a row that names another team's search counts
-- for nobody.
--
-- It changes nothing when the leads or the saved searches are not there yet.

do $do$
begin
  if to_regclass('public.crm_contacts') is null or to_regclass('public.crm_lead_searches') is null then
    raise notice 'The leads or the saved searches are not there yet: run the earlier files first, then this file again.';
    return;
  end if;

  execute 'alter table public.crm_contacts add column if not exists lead_search_id uuid references public.crm_lead_searches(id) on delete set null';
  execute 'create index if not exists idx_crm_contacts_lead_search on public.crm_contacts(lead_search_id) where lead_search_id is not null';
end
$do$;

-- ── Part 2: admins give the opt-in parts they have themselves ───────────────
--
-- Three parts were added to Team -> Pages:
--   crm_buyer_groups   Buyer groups and lookalikes (AI), in Find leads. It uses
--                      credits. Off for a member and a viewer until it is given
--                      (a row 'use'); on for an admin until closed ('off').
--   crm_booking        The booking page. Open like the rest of the CRM until
--                      closed. Only the owner changes it (242), as before.
--   hr_payroll_tax     Payroll tax and filing. Off for everybody but the owner
--                      until it is given, an admin too (a row 'use').
--
-- The owner sets every row, as before (242). An admin could set only the AI
-- switches of a member or a viewer, and only those the admin has (262). The
-- owner decided the same rule holds for the two parts that are given:
--
--   crm_buyer_groups   an admin may give it ('use') or take it away ('off', or
--                      the row deleted) for a member or a viewer, when none of
--                      the admin's own rows for crm, crm_find_leads and
--                      crm_buyer_groups says 'off';
--   hr_payroll_tax     the same, but only when the admin was given it: their
--                      own row for hr_payroll_tax is 'use' or 'manage', their
--                      own row for hr is 'use' or 'manage', and their row for
--                      hr_payroll does not say 'off'. An admin who was not
--                      given it cannot give it.
--
-- Never for another admin, the owner or themselves, and never 'manage'. The AI
-- keys are exactly as in 262. The policies of 262 call this function by name,
-- so they are not made again here.
--
-- It changes nothing when 262_ai_access_by_admins.sql has not been run yet.

do $do$
begin
  if to_regclass('public.org_member_access') is null
     or to_regprocedure('public.ai_access_keys()') is null
     or to_regprocedure('public.ai_access_role_of(uuid, uuid)') is null then
    raise notice 'The AI switches of admins are not there yet: run 262_ai_access_by_admins.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create or replace function public.admin_may_set_ai(p_org uuid, p_user uuid, p_key text, p_level text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select coalesce(
        p_level in ('use', 'off')
        and p_user is distinct from auth.uid()
        and public.ai_access_role_of(p_org, auth.uid()) = 'admin'
        and public.ai_access_role_of(p_org, p_user) in ('member', 'viewer')
        and case
          -- The AI page and its agents, as in 262: nothing of the switch is closed for the admin.
          when p_key = any(public.ai_access_keys()) then not exists (
            select 1 from public.org_member_access a
            where a.organization_id = p_org
              and a.user_id = auth.uid()
              and a.level = 'off'
              and a.area in (
                'action_ai',
                p_key,
                case p_key when 'ai_projects' then 'dashboard' when 'ai_sales' then 'crm' when 'ai_email' then 'email' when 'ai_money' then 'crm' else 'action_ai' end,
                case p_key when 'ai_money' then 'crm_invoices' else 'action_ai' end
              )
          )
          -- Buyer groups: on for an admin until closed, with Find leads and the CRM page.
          when p_key = 'crm_buyer_groups' then not exists (
            select 1 from public.org_member_access a
            where a.organization_id = p_org
              and a.user_id = auth.uid()
              and a.level = 'off'
              and a.area in ('crm', 'crm_find_leads', 'crm_buyer_groups')
          )
          -- Payroll tax: an admin has it only when the owner gave it, with HR; Payroll must not be closed.
          when p_key = 'hr_payroll_tax' then
            exists (
              select 1 from public.org_member_access a
              where a.organization_id = p_org and a.user_id = auth.uid()
                and a.area = 'hr_payroll_tax' and a.level in ('use', 'manage')
            )
            and exists (
              select 1 from public.org_member_access a
              where a.organization_id = p_org and a.user_id = auth.uid()
                and a.area = 'hr' and a.level in ('use', 'manage')
            )
            and not exists (
              select 1 from public.org_member_access a
              where a.organization_id = p_org and a.user_id = auth.uid()
                and a.area = 'hr_payroll' and a.level = 'off'
            )
          else false
        end,
        false
      );
    $f$
  $q$;
  execute 'revoke all on function public.admin_may_set_ai(uuid, uuid, text, text) from public, anon';
  execute 'grant execute on function public.admin_may_set_ai(uuid, uuid, text, text) to authenticated, service_role';
end
$do$;

-- Tell the API about the new functions and policies straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 275_buyer_groups.sql ▲▲▲

-- ▼▼▼ 276_email_reply_labels.sql ▼▼▼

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

-- ▲▲▲ 276_email_reply_labels.sql ▲▲▲

-- ▼▼▼ 277_crm_booking.sql ▼▼▼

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

-- ▲▲▲ 277_crm_booking.sql ▲▲▲

-- ▼▼▼ 278_payroll_tax.sql ▼▼▼

-- 278_payroll_tax.sql
-- Payroll tax and filing: the employer's legal numbers, the steps the law
-- leaves to the employer, and the India figures of a payslip.
--
-- The app does not work out or file tax. Until a licensed payroll partner is
-- connected for a country, pay runs are estimates. This file keeps what the
-- employer gives once, per workspace:
--
--   payroll_tax_employers   one row for a workspace and a country: the legal
--                           numbers of the employer there (PAYE reference,
--                           EIN, TAN ...), for the USA one entry for each
--                           state, and the ticks of "What the law needs from
--                           you" with their dates
--   payroll_india_staff     one row for a person: UAN, PF member ID, ESIC IP
--                           number, and whether PF, pension (EPS) and ESI
--                           apply to them
--   payroll_india_figures   one row for a payslip (payroll_items): the PF and
--                           ESI figures the two government files are made
--                           from (PF ECR text file, ESI contribution sheet)
--
-- Who can read and write all three: the organisation's owner, and a person
-- the owner gave the part "Payroll tax and filing" (a row 'hr_payroll_tax'
-- with 'use' or 'manage' in org_member_access, Team page, "Pages"). That
-- person must also have all of HR (the row 'hr' at 'manage': payroll is part
-- of it) and must not have the Payroll tab closed (no row 'hr_payroll' =
-- 'off'). An admin has it only when it is given, like a member: nothing here
-- lets anybody in by their role. A client (viewer) never has it. The same
-- rule is in the screens: src/hooks/usePayrollTaxAccess.ts.
--
-- An Org admin who opens only some workspaces (272) reaches only the
-- employers of those workspaces and the people in them.
--
-- Every change of an employer's numbers or ticks writes a line in the audit
-- log (security_audit_log, 095): who, when, and which fields changed. Never
-- the numbers themselves.
--
-- Safe to run more than once. It changes nothing when the tables it needs
-- (organisations, workspaces, people's pages 213, payroll 037) are not there.

set search_path = public;

do $do$
declare
  t text;
  v_fence text := '';
  v_person text := '';
begin
  if to_regclass('public.organizations') is null
     or to_regclass('public.workspaces') is null
     or to_regclass('public.org_member_access') is null
     or to_regclass('public.payroll_items') is null
     or to_regclass('public.payroll_runs') is null then
    raise notice 'Organisations, workspaces, people''s pages (213) or payroll (037) are not there yet: run them first, then this file again.';
    return;
  end if;

  -- ── 1. Who has "Payroll tax and filing" ───────────────────────────────────
  execute $q$
    create or replace function public.has_payroll_tax_access(p_org uuid)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select exists (
        select 1
        from public.organizations o
        where o.organization_id = p_org
          and (
            o.owner_id = auth.uid()
            or (
              exists (
                select 1
                from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
                where coalesce(m->>'userId', m->>'user_id') = auth.uid()::text
                  and coalesce(m->>'status', 'active') = 'active'
                  and (m->>'role') in ('member', 'admin')
              )
              and exists (
                select 1 from public.org_member_access a
                where a.organization_id = p_org and a.user_id = auth.uid()
                  and a.area = 'hr_payroll_tax' and a.level in ('use', 'manage')
              )
              and exists (
                select 1 from public.org_member_access a
                where a.organization_id = p_org and a.user_id = auth.uid()
                  and a.area = 'hr' and a.level = 'manage'
              )
              and not exists (
                select 1 from public.org_member_access a
                where a.organization_id = p_org and a.user_id = auth.uid()
                  and a.area = 'hr_payroll' and a.level = 'off'
              )
            )
          )
      );
    $f$
  $q$;
  execute 'revoke all on function public.has_payroll_tax_access(uuid) from public, anon';
  execute 'grant execute on function public.has_payroll_tax_access(uuid) to authenticated, service_role';

  -- An Org admin's workspaces and people (272), when that file has been run.
  if to_regprocedure('public.admin_fence(uuid, uuid)') is not null then
    v_fence := ' and public.admin_fence(organization_id, workspace_id)';
  end if;
  if to_regprocedure('public.admin_reaches_person(uuid, uuid)') is not null then
    v_person := ' and public.admin_reaches_person(organization_id, user_id)';
  end if;

  -- ── 2. The employer's numbers, per workspace and country ──────────────────
  execute $q$
    create table if not exists public.payroll_tax_employers (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      country text not null check (country in ('GB', 'US', 'IN', 'IE', 'DE', 'FR', 'NL', 'ES', 'IT', 'PL', 'CH')),
      numbers jsonb not null default '{}'::jsonb check (jsonb_typeof(numbers) = 'object' and char_length(numbers::text) <= 8000),
      states jsonb not null default '[]'::jsonb check (jsonb_typeof(states) = 'array' and char_length(states::text) <= 16000),
      checklist jsonb not null default '{}'::jsonb check (jsonb_typeof(checklist) = 'object' and char_length(checklist::text) <= 8000),
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      updated_by uuid default auth.uid(),
      updated_by_name text check (updated_by_name is null or char_length(updated_by_name) <= 200),
      unique (organization_id, workspace_id, country)
    )
  $q$;
  execute 'create index if not exists idx_payroll_tax_employers_workspace on public.payroll_tax_employers(organization_id, workspace_id)';

  execute 'alter table public.payroll_tax_employers enable row level security';
  execute 'revoke all on public.payroll_tax_employers from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_tax_employers to authenticated';
  execute 'grant all on public.payroll_tax_employers to service_role';

  execute 'drop policy if exists payroll_tax_employers_read on public.payroll_tax_employers';
  execute 'create policy payroll_tax_employers_read on public.payroll_tax_employers for select to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_fence || ')';
  -- A row must be for a workspace of the same organisation.
  execute 'drop policy if exists payroll_tax_employers_add on public.payroll_tax_employers';
  execute 'create policy payroll_tax_employers_add on public.payroll_tax_employers for insert to authenticated
    with check (public.has_payroll_tax_access(organization_id)' || v_fence || '
      and exists (select 1 from public.workspaces w where w.workspace_id = payroll_tax_employers.workspace_id and w.organization_id = payroll_tax_employers.organization_id))';
  execute 'drop policy if exists payroll_tax_employers_change on public.payroll_tax_employers';
  execute 'create policy payroll_tax_employers_change on public.payroll_tax_employers for update to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_fence || ')
    with check (public.has_payroll_tax_access(organization_id)' || v_fence || '
      and exists (select 1 from public.workspaces w where w.workspace_id = payroll_tax_employers.workspace_id and w.organization_id = payroll_tax_employers.organization_id))';
  execute 'drop policy if exists payroll_tax_employers_remove on public.payroll_tax_employers';
  execute 'create policy payroll_tax_employers_remove on public.payroll_tax_employers for delete to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_fence || ')';

  -- Who changed it and when is set here, not by the browser.
  execute $q$
    create or replace function public.payroll_tax_stamp()
    returns trigger
    language plpgsql
    security invoker
    set search_path = public, pg_catalog
    as $f$
    begin
      new.updated_at := now();
      if auth.uid() is not null then
        new.updated_by := auth.uid();
      end if;
      return new;
    end
    $f$
  $q$;
  execute 'drop trigger if exists payroll_tax_employers_stamp on public.payroll_tax_employers';
  execute 'create trigger payroll_tax_employers_stamp before insert or update on public.payroll_tax_employers
    for each row execute function public.payroll_tax_stamp()';

  -- The audit line: which fields changed, never what they hold.
  execute $q$
    create or replace function public.payroll_tax_audit()
    returns trigger
    language plpgsql
    security definer
    set search_path = public, pg_catalog
    as $f$
    declare
      v_row public.payroll_tax_employers;
      v_changed text[] := '{}';
      v_what text;
      v_old_numbers jsonb := '{}'::jsonb;
      v_old_checklist jsonb := '{}'::jsonb;
      v_old_states jsonb := '[]'::jsonb;
    begin
      if to_regclass('public.security_audit_log') is null then
        return null;
      end if;
      if TG_OP = 'DELETE' then
        v_row := old;
        v_what := 'removed';
      else
        v_row := new;
        v_what := case when TG_OP = 'INSERT' then 'added' else 'changed' end;
        if TG_OP = 'UPDATE' then
          v_old_numbers := coalesce(old.numbers, '{}'::jsonb);
          v_old_checklist := coalesce(old.checklist, '{}'::jsonb);
          v_old_states := coalesce(old.states, '[]'::jsonb);
        end if;
        select coalesce(array_agg(c.name order by c.name), '{}') into v_changed
        from (
          select 'number:' || k.key as name
          from jsonb_object_keys(coalesce(new.numbers, '{}'::jsonb) || v_old_numbers) as k(key)
          where coalesce(new.numbers->>k.key, '') is distinct from coalesce(v_old_numbers->>k.key, '')
          union all
          select 'step:' || k.key
          from jsonb_object_keys(coalesce(new.checklist, '{}'::jsonb) || v_old_checklist) as k(key)
          where (new.checklist->k.key) is distinct from (v_old_checklist->k.key)
          union all
          select 'states' where coalesce(new.states, '[]'::jsonb) is distinct from v_old_states
        ) c;
        if TG_OP = 'UPDATE' and cardinality(v_changed) = 0 then
          return null;
        end if;
      end if;
      begin
        insert into public.security_audit_log (organization_id, actor_user_id, actor_name, action, target_type, target_id, target_label, metadata)
        values (
          v_row.organization_id, auth.uid(), v_row.updated_by_name, 'settings_changed', 'payroll_tax', v_row.id::text,
          'Payroll tax set-up: ' || v_row.country,
          jsonb_build_object('what', v_what, 'country', v_row.country, 'workspaceId', v_row.workspace_id, 'changed', to_jsonb(v_changed))
        );
      exception when others then
        -- The audit line is extra: saving the numbers never fails because of it.
        null;
      end;
      return null;
    end
    $f$
  $q$;
  execute 'revoke all on function public.payroll_tax_audit() from public, anon, authenticated';
  execute 'drop trigger if exists payroll_tax_employers_audit on public.payroll_tax_employers';
  execute 'create trigger payroll_tax_employers_audit after insert or update or delete on public.payroll_tax_employers
    for each row execute function public.payroll_tax_audit()';

  -- ── 3. India: a person's details ──────────────────────────────────────────
  execute $q$
    create table if not exists public.payroll_india_staff (
      organization_id uuid not null,
      user_id uuid not null,
      uan text not null default '' check (uan = '' or uan ~ '^[0-9]{12}$'),
      pf_member_id text not null default '' check (char_length(pf_member_id) <= 40),
      esic_ip_number text not null default '' check (esic_ip_number = '' or esic_ip_number ~ '^[0-9]{10}$'),
      pf_applicable boolean not null default true,
      eps_member boolean not null default true,
      esi_applicable boolean not null default false,
      updated_at timestamptz not null default now(),
      updated_by uuid default auth.uid(),
      primary key (organization_id, user_id)
    )
  $q$;
  execute 'alter table public.payroll_india_staff enable row level security';
  execute 'revoke all on public.payroll_india_staff from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_india_staff to authenticated';
  execute 'grant all on public.payroll_india_staff to service_role';
  execute 'drop trigger if exists payroll_india_staff_stamp on public.payroll_india_staff';
  execute 'create trigger payroll_india_staff_stamp before insert or update on public.payroll_india_staff
    for each row execute function public.payroll_tax_stamp()';

  execute 'drop policy if exists payroll_india_staff_read on public.payroll_india_staff';
  execute 'create policy payroll_india_staff_read on public.payroll_india_staff for select to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')';
  execute 'drop policy if exists payroll_india_staff_add on public.payroll_india_staff';
  execute 'create policy payroll_india_staff_add on public.payroll_india_staff for insert to authenticated
    with check (public.has_payroll_tax_access(organization_id)' || v_person || ')';
  execute 'drop policy if exists payroll_india_staff_change on public.payroll_india_staff';
  execute 'create policy payroll_india_staff_change on public.payroll_india_staff for update to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')
    with check (public.has_payroll_tax_access(organization_id)' || v_person || ')';
  execute 'drop policy if exists payroll_india_staff_remove on public.payroll_india_staff';
  execute 'create policy payroll_india_staff_remove on public.payroll_india_staff for delete to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')';

  -- ── 4. India: the figures of a payslip ────────────────────────────────────
  -- PF amounts are whole rupees, as the ECR file takes them.
  execute $q$
    create table if not exists public.payroll_india_figures (
      item_id uuid primary key references public.payroll_items(item_id) on delete cascade,
      run_id uuid not null references public.payroll_runs(run_id) on delete cascade,
      organization_id uuid not null,
      user_id uuid not null,
      gross_wages numeric(12,0) not null default 0 check (gross_wages >= 0),
      epf_wages numeric(12,0) not null default 0 check (epf_wages >= 0),
      eps_wages numeric(12,0) not null default 0 check (eps_wages >= 0),
      edli_wages numeric(12,0) not null default 0 check (edli_wages >= 0),
      epf_ee numeric(12,0) not null default 0 check (epf_ee >= 0),
      eps_er numeric(12,0) not null default 0 check (eps_er >= 0),
      epf_er_diff numeric(12,0) not null default 0 check (epf_er_diff >= 0),
      ncp_days integer not null default 0 check (ncp_days between 0 and 31),
      refund_of_advances numeric(12,0) not null default 0 check (refund_of_advances >= 0),
      esi_days integer not null default 0 check (esi_days between 0 and 31),
      esi_wages numeric(14,2) not null default 0 check (esi_wages >= 0),
      esi_reason_code integer not null default 0 check (esi_reason_code between 0 and 13),
      esi_last_working_day date,
      esi_ip_contribution numeric(12,0) not null default 0 check (esi_ip_contribution >= 0),
      updated_at timestamptz not null default now(),
      updated_by uuid default auth.uid()
    )
  $q$;
  execute 'create index if not exists idx_payroll_india_figures_run on public.payroll_india_figures(run_id)';
  execute 'alter table public.payroll_india_figures enable row level security';
  execute 'revoke all on public.payroll_india_figures from public, anon';
  execute 'grant select, insert, update, delete on public.payroll_india_figures to authenticated';
  execute 'grant all on public.payroll_india_figures to service_role';
  execute 'drop trigger if exists payroll_india_figures_stamp on public.payroll_india_figures';
  execute 'create trigger payroll_india_figures_stamp before insert or update on public.payroll_india_figures
    for each row execute function public.payroll_tax_stamp()';

  execute 'drop policy if exists payroll_india_figures_read on public.payroll_india_figures';
  execute 'create policy payroll_india_figures_read on public.payroll_india_figures for select to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')';
  -- A row must be for a payslip of the same organisation, run and person: figures can never be hung on somebody else's payslip.
  t := ' and exists (
        select 1 from public.payroll_items i
        where i.item_id = payroll_india_figures.item_id and i.organization_id = payroll_india_figures.organization_id
          and i.run_id = payroll_india_figures.run_id and i.user_id = payroll_india_figures.user_id
      )';
  execute 'drop policy if exists payroll_india_figures_add on public.payroll_india_figures';
  execute 'create policy payroll_india_figures_add on public.payroll_india_figures for insert to authenticated
    with check (public.has_payroll_tax_access(organization_id)' || v_person || t || ')';
  execute 'drop policy if exists payroll_india_figures_change on public.payroll_india_figures';
  execute 'create policy payroll_india_figures_change on public.payroll_india_figures for update to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')
    with check (public.has_payroll_tax_access(organization_id)' || v_person || t || ')';
  execute 'drop policy if exists payroll_india_figures_remove on public.payroll_india_figures';
  execute 'create policy payroll_india_figures_remove on public.payroll_india_figures for delete to authenticated
    using (public.has_payroll_tax_access(organization_id)' || v_person || ')';
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 278_payroll_tax.sql ▲▲▲

-- ▼▼▼ 279_buying_signals_and_erasure.sql ▼▼▼

-- Buying signals, and "delete this person everywhere".
--
-- A. Buying signals
--   A workspace can switch on "Watch for buying signals" (off by default). Once
--   a day the server then looks, for the leads and companies that are in the CRM
--   already, for two things: a lead who changed job, and a company that is
--   hiring. Each one becomes a row of crm_signals: a line a person reads, with
--   "Make a task" and "Dismiss". Nothing is emailed and no lead is changed.
--
--     crm_signal_settings  the switch, the limits and where the last run stopped
--                          (one row for each workspace; the server only)
--     crm_signals          what was found. Read by everybody who can open the
--                          workspace's CRM and can see the lead; they may only
--                          mark one as a task or as dismissed.
--     crm_signal_usage     how many were found each day (the server only), so
--                          the limits hold also after a signal is deleted
--
-- B. Delete this person everywhere
--   public.crm_erase_person_everywhere(lead, who) removes a person from the
--   organisation in one step, or nothing: every lead with the same email, the
--   notes, follow-ups, emails, replies, sequence places, meetings, calls,
--   automation history and signals. Deals, invoices and signed agreements are
--   kept (the law asks for them); no sr_ table of a document is touched.
--
--   What stays of the person is one row of crm_do_not_contact: a salted hash of
--   the email and of the phone number, who erased and when. A lead with that
--   email or number is never added again: the database leaves it out, whoever
--   adds it (Find leads, an import, a form, a saved search).
--
-- Only the server calls these (the service key), after it checked who asks.
-- The function checks again.
--
-- Safe to run more than once.

-- ── A. Buying signals ───────────────────────────────────────────────────────

create table if not exists public.crm_signal_settings (
  workspace_id uuid primary key references public.workspaces(workspace_id) on delete cascade,
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  enabled boolean not null default false,
  job_changes boolean not null default true,
  hiring boolean not null default true,
  -- The words a job title must have for a hiring signal ("sales", "marketing manager"). None: every title.
  hiring_titles text[] not null default '{}',
  -- Make the follow-up without being asked (for the lead's owner). Still nothing is sent.
  auto_tasks boolean not null default false,
  daily_cap integer not null default 10 check (daily_cap between 1 and 50),
  monthly_cap integer not null default 100 check (monthly_cap between 1 and 1000),
  -- Where the last run stopped: the data version looked at, and the people still to look up.
  job_version text,
  job_pending text[] not null default '{}',
  hiring_since date,
  -- Whether the lead search account may ask for job postings ('no': it has to be switched on there).
  hiring_access text not null default 'unknown' check (hiring_access in ('unknown', 'yes', 'no')),
  last_run_at timestamptz,
  last_run_found integer not null default 0,
  last_run_note text,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create index if not exists crm_signal_settings_due on public.crm_signal_settings (last_run_at) where enabled;

alter table public.crm_signal_settings enable row level security;
revoke all on public.crm_signal_settings from public, anon, authenticated;
grant all on public.crm_signal_settings to service_role;

create table if not exists public.crm_signal_usage (
  workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
  day date not null,
  found integer not null default 0,
  primary key (workspace_id, day)
);
alter table public.crm_signal_usage enable row level security;
revoke all on public.crm_signal_usage from public, anon, authenticated;
grant all on public.crm_signal_usage to service_role;

create table if not exists public.crm_signals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
  kind text not null check (kind in ('job_change', 'hiring')),
  contact_id uuid references public.crm_contacts(id) on delete cascade,
  company_id uuid references public.crm_companies(id) on delete cascade,
  summary text not null check (char_length(summary) between 1 and 300),
  detail jsonb not null default '{}'::jsonb,
  -- The same thing found twice is one signal.
  dedupe_key text not null,
  status text not null default 'new' check (status in ('new', 'task', 'dismissed')),
  task_id uuid references public.crm_tasks(id) on delete set null,
  acted_by uuid,
  acted_at timestamptz,
  found_at timestamptz not null default now(),
  check (contact_id is not null or company_id is not null)
);
create unique index if not exists crm_signals_once on public.crm_signals (workspace_id, dedupe_key);
create index if not exists crm_signals_list on public.crm_signals (workspace_id, status, found_at desc);
create index if not exists crm_signals_contact on public.crm_signals (contact_id) where contact_id is not null;
create index if not exists crm_signals_company on public.crm_signals (company_id) where company_id is not null;

alter table public.crm_signals enable row level security;
revoke all on public.crm_signals from public, anon, authenticated;
grant select on public.crm_signals to authenticated;
-- A person only says what they did with a signal. What it says is the server's.
grant update (status, task_id, acted_by, acted_at) on public.crm_signals to authenticated;
grant all on public.crm_signals to service_role;

-- Seen by whoever can open the workspace's CRM and can see the lead (or the
-- company) it is about: the lead's own rules decide, also "own leads only".
drop policy if exists crm_signals_read on public.crm_signals;
create policy crm_signals_read on public.crm_signals for select to authenticated
  using (
    public.can_access_crm_scope(organization_id, workspace_id)
    and (contact_id is null or exists (select 1 from public.crm_contacts c where c.id = crm_signals.contact_id))
    and (company_id is null or exists (select 1 from public.crm_companies k where k.id = crm_signals.company_id))
  );

drop policy if exists crm_signals_change on public.crm_signals;
create policy crm_signals_change on public.crm_signals for update to authenticated
  using (
    public.can_access_crm_scope(organization_id, workspace_id)
    and not public.is_org_viewer(organization_id)
    and (contact_id is null or exists (select 1 from public.crm_contacts c where c.id = crm_signals.contact_id))
    and (company_id is null or exists (select 1 from public.crm_companies k where k.id = crm_signals.company_id))
  )
  with check (
    public.can_access_crm_scope(organization_id, workspace_id)
    and not public.is_org_viewer(organization_id)
  );

-- One more signal found today, for the limits.
create or replace function public.crm_signal_count(p_workspace uuid, p_day date, p_found integer)
returns void
language sql
security definer
set search_path = public, pg_catalog
as $$
  insert into public.crm_signal_usage (workspace_id, day, found) values (p_workspace, p_day, greatest(p_found, 0))
  on conflict (workspace_id, day) do update set found = public.crm_signal_usage.found + greatest(p_found, 0);
$$;
revoke all on function public.crm_signal_count(uuid, date, integer) from public, anon, authenticated;
grant execute on function public.crm_signal_count(uuid, date, integer) to service_role;

-- ── B. The do-not-contact list ──────────────────────────────────────────────

-- One secret for each organisation. Nobody reads it but the functions below.
create table if not exists public.crm_privacy_salts (
  organization_id uuid primary key references public.organizations(organization_id) on delete cascade,
  salt text not null
);
alter table public.crm_privacy_salts enable row level security;
revoke all on public.crm_privacy_salts from public, anon, authenticated, service_role;

create table if not exists public.crm_do_not_contact (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(organization_id) on delete cascade,
  email_hash text,
  phone_hash text,
  erased_by uuid,
  erased_at timestamptz not null default now(),
  check (email_hash is not null or phone_hash is not null)
);
create unique index if not exists crm_do_not_contact_email on public.crm_do_not_contact (organization_id, email_hash) where email_hash is not null;
create index if not exists crm_do_not_contact_phone on public.crm_do_not_contact (organization_id, phone_hash) where phone_hash is not null;

alter table public.crm_do_not_contact enable row level security;
revoke all on public.crm_do_not_contact from public, anon, authenticated;
grant all on public.crm_do_not_contact to service_role;

-- An email as it is compared: small letters, no spaces around it.
create or replace function public.crm_dnc_email(p text)
returns text language sql immutable
as $$ select nullif(lower(btrim(coalesce(p, ''))), '') $$;

-- A phone number as it is compared: its last nine digits, so "+44 7700 900123"
-- and "07700 900123" are the same number. Fewer than seven digits is no number.
create or replace function public.crm_dnc_phone(p text)
returns text language sql immutable
as $$
  select case when length(d) >= 7 then right(d, 9) end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x
$$;

-- The salted hash of an email or a number, for one organisation.
create or replace function public.crm_dnc_hash(p_org uuid, p_kind text, p_value text)
returns text
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_salt text;
begin
  if p_org is null or p_value is null then
    return null;
  end if;
  select s.salt into v_salt from public.crm_privacy_salts s where s.organization_id = p_org;
  if v_salt is null then
    insert into public.crm_privacy_salts (organization_id, salt)
    values (p_org, encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex'))
    on conflict (organization_id) do nothing;
    select s.salt into v_salt from public.crm_privacy_salts s where s.organization_id = p_org;
  end if;
  return encode(sha256(convert_to(v_salt || ':' || p_kind || ':' || p_value, 'UTF8')), 'hex');
end;
$$;
revoke all on function public.crm_dnc_hash(uuid, text, text) from public, anon, authenticated;
grant execute on function public.crm_dnc_hash(uuid, text, text) to service_role;

-- True when this email or this number is on the organisation's list.
create or replace function public.crm_dnc_blocked(p_org uuid, p_email text, p_phone text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  v_email text := public.crm_dnc_email(p_email);
  v_phone text := public.crm_dnc_phone(p_phone);
begin
  -- An organisation that erased nobody: nothing to look up, and no secret is made.
  if p_org is null or not exists (select 1 from public.crm_do_not_contact d where d.organization_id = p_org) then
    return false;
  end if;
  if v_email is not null and exists (
    select 1 from public.crm_do_not_contact d
    where d.organization_id = p_org and d.email_hash = public.crm_dnc_hash(p_org, 'email', v_email)
  ) then
    return true;
  end if;
  return v_phone is not null and exists (
    select 1 from public.crm_do_not_contact d
    where d.organization_id = p_org and d.phone_hash = public.crm_dnc_hash(p_org, 'phone', v_phone)
  );
end;
$$;
revoke all on function public.crm_dnc_blocked(uuid, text, text) from public, anon, authenticated;
grant execute on function public.crm_dnc_blocked(uuid, text, text) to service_role;

-- Which of these emails and numbers are on the list: for a page that wants to
-- say so before it adds somebody. For people of the organisation and the server.
create or replace function public.crm_do_not_contact_check(p_org uuid, p_emails text[], p_phones text[])
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if auth.uid() is not null and not public.is_org_member(p_org) then
    raise exception 'You do not have permission to do this.' using errcode = '42501';
  end if;
  if coalesce(array_length(p_emails, 1), 0) > 2000 or coalesce(array_length(p_phones, 1), 0) > 2000 then
    raise exception 'Check fewer people at a time.' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'emails', coalesce((select jsonb_agg(distinct e) from unnest(coalesce(p_emails, '{}')) e where public.crm_dnc_blocked(p_org, e, null)), '[]'::jsonb),
    'phones', coalesce((select jsonb_agg(distinct p) from unnest(coalesce(p_phones, '{}')) p where public.crm_dnc_blocked(p_org, null, p)), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.crm_do_not_contact_check(uuid, text[], text[]) from public, anon;
grant execute on function public.crm_do_not_contact_check(uuid, text[], text[]) to authenticated, service_role;

-- The rule itself, where no page and no server can go around it: a lead whose
-- email or number is on the list is left out when it is added (without an
-- error, so an import or a search goes on with the other people), and an
-- existing lead cannot be given such an email or number.
create or replace function public.crm_contacts_do_not_contact()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if tg_op = 'UPDATE' then
    if new.email is not distinct from old.email and new.phone is not distinct from old.phone then
      return new;
    end if;
    if public.crm_dnc_blocked(
      new.organization_id,
      case when new.email is distinct from old.email then new.email end,
      case when new.phone is distinct from old.phone then new.phone end
    ) then
      raise exception 'This person asked to be deleted. They are on your do-not-contact list and cannot be added again.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if public.crm_dnc_blocked(new.organization_id, new.email, new.phone) then
    return null;
  end if;
  return new;
end;
$$;
revoke all on function public.crm_contacts_do_not_contact() from public, anon, authenticated;

drop trigger if exists trg_crm_contacts_do_not_contact on public.crm_contacts;
create trigger trg_crm_contacts_do_not_contact
  before insert or update of email, phone on public.crm_contacts
  for each row execute function public.crm_contacts_do_not_contact();

-- ── B. Who a person is in the organisation, and what would be deleted ───────

-- Every lead of the organisation that is this person: the lead itself, and the
-- leads with the same email (the same person added twice, or in two workspaces).
create or replace function public.crm_erase_ids(p_contact uuid)
returns uuid[]
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select coalesce(array_agg(x.id), '{}')
  from public.crm_contacts c
  join public.crm_contacts x
    on x.organization_id = c.organization_id
   and (x.id = c.id or (public.crm_dnc_email(c.email) is not null and public.crm_dnc_email(x.email) = public.crm_dnc_email(c.email)))
  where c.id = p_contact;
$$;
revoke all on function public.crm_erase_ids(uuid) from public, anon, authenticated;
grant execute on function public.crm_erase_ids(uuid) to service_role;

-- The number of this person, when it is theirs alone: a number another lead or
-- a company has too is a shared line, and is not put on the list.
create or replace function public.crm_erase_own_phone(p_contact uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select case
    when public.crm_dnc_phone(c.phone) is null then null
    when exists (
      select 1 from public.crm_contacts x
      where x.organization_id = c.organization_id
        and not (x.id = any(public.crm_erase_ids(p_contact)))
        and public.crm_dnc_phone(x.phone) = public.crm_dnc_phone(c.phone)
    ) then null
    when exists (
      select 1 from public.crm_companies k
      where k.organization_id = c.organization_id and public.crm_dnc_phone(k.phone) = public.crm_dnc_phone(c.phone)
    ) then null
    else public.crm_dnc_phone(c.phone)
  end
  from public.crm_contacts c where c.id = p_contact;
$$;
revoke all on function public.crm_erase_own_phone(uuid) from public, anon, authenticated;
grant execute on function public.crm_erase_own_phone(uuid) to service_role;

-- What erasing this person would delete and keep, in numbers, for the window
-- that asks "are you sure". Also the call recordings and the note files, which
-- live outside the database: the server deletes those first.
create or replace function public.crm_erase_preview(p_contact uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_catalog
as $$
declare
  c public.crm_contacts%rowtype;
  v_ids uuid[];
  v_email text;
  v_phone text;
  n bigint;
  v_out jsonb;
  v_sids jsonb := '[]'::jsonb;
  v_files jsonb := '[]'::jsonb;
begin
  select * into c from public.crm_contacts where id = p_contact;
  if not found then
    return null;
  end if;
  v_ids := public.crm_erase_ids(p_contact);
  v_email := public.crm_dnc_email(c.email);
  v_phone := public.crm_erase_own_phone(p_contact);
  v_out := jsonb_build_object('leads', coalesce(array_length(v_ids, 1), 0), 'hasEmail', v_email is not null, 'hasPhone', v_phone is not null);

  select count(*) into n from public.crm_notes where contact_id = any(v_ids);
  v_out := v_out || jsonb_build_object('notes', n);
  select count(*) into n from public.crm_tasks where contact_id = any(v_ids);
  v_out := v_out || jsonb_build_object('followUps', n);
  select count(*) into n from public.crm_deals where contact_id = any(v_ids);
  v_out := v_out || jsonb_build_object('deals', n);
  select count(*) into n from public.crm_signals where contact_id = any(v_ids);
  v_out := v_out || jsonb_build_object('signals', n);

  if to_regclass('public.crm_note_attachments') is not null then
    execute 'select coalesce(jsonb_agg(a.storage_path), ''[]''::jsonb) from public.crm_note_attachments a join public.crm_notes n on n.id = a.note_id where n.contact_id = any($1)'
      into v_files using v_ids;
  end if;
  if to_regclass('public.email_messages') is not null then
    execute 'select count(*) from public.email_messages where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      into n using v_ids, c.organization_id, v_email;
    v_out := v_out || jsonb_build_object('emails', n);
  end if;
  if to_regclass('public.crm_lead_emails') is not null then
    execute 'select count(*) from public.crm_lead_emails where contact_id = any($1)' into n using v_ids;
    v_out := v_out || jsonb_build_object('emails', coalesce((v_out->>'emails')::bigint, 0) + n);
  end if;
  if to_regclass('public.email_sequence_enrollments') is not null then
    execute 'select count(*) from public.email_sequence_enrollments where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      into n using v_ids, c.organization_id, v_email;
    v_out := v_out || jsonb_build_object('sequences', n);
  end if;
  if to_regclass('public.crm_meetings') is not null then
    execute 'select count(*) from public.crm_meetings where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(invited_email) = $3)'
      into n using v_ids, c.organization_id, v_email;
    v_out := v_out || jsonb_build_object('meetings', n);
  end if;
  if to_regclass('public.crm_calls') is not null then
    execute 'select count(*), coalesce(jsonb_agg(recording_sid) filter (where recording_sid is not null), ''[]''::jsonb)
             from public.crm_calls
             where contact_id = any($1)
                or (organization_id = $2 and contact_id is null and $3::text is not null
                    and (public.crm_dnc_phone(to_number) = $3 or public.crm_dnc_phone(from_number) = $3))'
      into n, v_sids using v_ids, c.organization_id, v_phone;
    v_out := v_out || jsonb_build_object('calls', n);
  end if;
  if to_regclass('public.crm_client_accounts') is not null then
    execute 'select count(*) from public.crm_client_accounts where contact_id = any($1)' into n using v_ids;
    v_out := v_out || jsonb_build_object('accounts', n);
  end if;

  return v_out || jsonb_build_object(
    'firstName', c.first_name, 'lastName', c.last_name,
    'organizationId', c.organization_id, 'workspaceId', c.workspace_id, 'ownerId', c.owner_id,
    'recordings', v_sids, 'files', v_files
  );
end;
$$;
revoke all on function public.crm_erase_preview(uuid) from public, anon, authenticated;
grant execute on function public.crm_erase_preview(uuid) to service_role;

-- ── B. Delete this person everywhere ────────────────────────────────────────

create or replace function public.crm_erase_person_everywhere(p_contact uuid, p_by uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
declare
  c public.crm_contacts%rowtype;
  v_org uuid;
  v_role text;
  v_closed boolean := false;
  v_crm_off boolean := false;
  v_crm_given boolean := true;
  v_ids uuid[];
  v_id_texts text[];
  v_email text;
  v_phone text;
  v_email_hash text;
  v_phone_hash text;
  v_dnc uuid;
  n bigint;
  v_done jsonb := '{}'::jsonb;
begin
  if p_contact is null then
    raise exception 'Choose a lead.' using errcode = '22023';
  end if;

  select * into c from public.crm_contacts where id = p_contact for update;
  -- Already gone: asking twice is not a mistake.
  if not found then
    return jsonb_build_object('gone', true);
  end if;
  v_org := c.organization_id;

  -- Who asks: a person of this organisation who has the CRM and may delete.
  select case
    when o.owner_id = p_by then 'owner'
    else (
      select m->>'role' from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
      where coalesce(m->>'userId', m->>'user_id') = p_by::text and coalesce(m->>'status', 'active') = 'active'
      limit 1
    )
  end into v_role
  from public.organizations o where o.organization_id = v_org;
  if p_by is null or v_role is null or v_role = 'viewer' then
    raise exception 'You do not have permission to delete this person.' using errcode = '42501';
  end if;
  if v_role <> 'owner' and to_regclass('public.org_member_access') is not null then
    execute 'select
        exists (select 1 from public.org_member_access a where a.organization_id = $1 and a.user_id = $2 and a.area in (''action_delete'', ''crm_leads'') and a.level = ''off''),
        exists (select 1 from public.org_member_access a where a.organization_id = $1 and a.user_id = $2 and a.area = ''crm'' and a.level = ''off''),
        exists (select 1 from public.org_member_access a where a.organization_id = $1 and a.user_id = $2 and a.area = ''crm'' and a.level in (''use'', ''manage''))'
      into v_closed, v_crm_off, v_crm_given using v_org, p_by;
    if v_closed or v_crm_off or (v_role <> 'admin' and not v_crm_given) then
      raise exception 'You do not have permission to delete this person.' using errcode = '42501';
    end if;
  end if;

  v_ids := public.crm_erase_ids(p_contact);
  v_id_texts := array(select x::text from unnest(v_ids) x);
  v_email := public.crm_dnc_email(c.email);
  v_phone := public.crm_erase_own_phone(p_contact);
  perform 1 from public.crm_contacts where id = any(v_ids) for update;

  -- Nothing of this person goes to the recycle bin (197): erased means no copy is kept.
  perform set_config('crm.skip_trash', 'on', true);

  -- 1. The do-not-contact record: hashes only, who and when.
  v_email_hash := public.crm_dnc_hash(v_org, 'email', v_email);
  v_phone_hash := public.crm_dnc_hash(v_org, 'phone', v_phone);
  if v_email_hash is not null then
    select d.id into v_dnc from public.crm_do_not_contact d where d.organization_id = v_org and d.email_hash = v_email_hash;
  elsif v_phone_hash is not null then
    select d.id into v_dnc from public.crm_do_not_contact d where d.organization_id = v_org and d.email_hash is null and d.phone_hash = v_phone_hash limit 1;
  end if;
  if v_dnc is not null then
    update public.crm_do_not_contact set phone_hash = coalesce(phone_hash, v_phone_hash) where id = v_dnc;
  elsif v_email_hash is not null or v_phone_hash is not null then
    insert into public.crm_do_not_contact (organization_id, email_hash, phone_hash, erased_by)
    values (v_org, v_email_hash, v_phone_hash, p_by) returning id into v_dnc;
  end if;

  -- 2. Calls, with their line on the timeline. The recordings are at the phone
  --    company: the server deleted them before it called this.
  if to_regclass('public.crm_calls') is not null then
    execute 'delete from public.crm_activities a using public.crm_calls k
             where a.id = k.id and a.type::text = ''call''
               and (k.contact_id = any($1) or (k.organization_id = $2 and k.contact_id is null and $3::text is not null
                    and (public.crm_dnc_phone(k.to_number) = $3 or public.crm_dnc_phone(k.from_number) = $3)))'
      using v_ids, v_org, v_phone;
    execute 'delete from public.crm_calls k
             where k.contact_id = any($1) or (k.organization_id = $2 and k.contact_id is null and $3::text is not null
                    and (public.crm_dnc_phone(k.to_number) = $3 or public.crm_dnc_phone(k.from_number) = $3))'
      using v_ids, v_org, v_phone;
    get diagnostics n = row_count;
    v_done := v_done || jsonb_build_object('calls', n);
  end if;

  -- 3. Follow-ups and signals.
  delete from public.crm_tasks where contact_id = any(v_ids);
  get diagnostics n = row_count;
  v_done := v_done || jsonb_build_object('followUps', n);
  delete from public.crm_signals where contact_id = any(v_ids);
  get diagnostics n = row_count;
  v_done := v_done || jsonb_build_object('signals', n);

  -- 4. Email: an email written for this one person, the place in every
  --    sequence (so no step waits to be sent), what was sent, and what came back.
  if to_regclass('public.email_messages') is not null then
    -- Counted first: an email written for one person takes its message with it.
    execute 'select count(*) from public.email_messages where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      into n using v_ids, v_org, v_email;
    v_done := v_done || jsonb_build_object('emails', n);
    if to_regclass('public.email_campaigns') is not null then
      execute 'delete from public.email_campaigns g
               where g.organization_id = $2 and g.kind = ''single''
                 and exists (select 1 from public.email_messages m where m.campaign_id = g.id
                             and (m.contact_id = any($1) or ($3::text is not null and lower(m.to_email) = $3)))
                 and not exists (select 1 from public.email_messages m where m.campaign_id = g.id
                             and not (coalesce(m.contact_id = any($1), false) or ($3::text is not null and lower(m.to_email) = $3)))'
        using v_ids, v_org, v_email;
    end if;
    if to_regclass('public.email_sequence_enrollments') is not null then
      execute 'delete from public.email_sequence_enrollments where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
        using v_ids, v_org, v_email;
      get diagnostics n = row_count;
      v_done := v_done || jsonb_build_object('sequences', n);
    end if;
    execute 'delete from public.email_messages where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(to_email) = $3)'
      using v_ids, v_org, v_email;
  end if;
  if v_email is not null and to_regclass('public.email_inbox_events') is not null then
    execute 'delete from public.email_inbox_events where organization_id = $1 and lower(address) = $2' using v_org, v_email;
  end if;
  -- Kept on purpose: the address alone on the do-not-email list, which the mail worker reads.
  if v_email is not null and to_regclass('public.email_suppressions') is not null then
    execute 'insert into public.email_suppressions (organization_id, email, reason) values ($1, $2, ''manual'') on conflict (organization_id, email) do nothing'
      using v_org, v_email;
  end if;
  -- The delivery log of emails written from a lead's page, of meeting invitations and of the
  -- agents. Never the log of an invoice or an agreement: those rows name a document, and stay.
  if v_email is not null and to_regclass('public.sr_deliveries') is not null then
    execute 'delete from public.sr_deliveries d
             where d.invoice_id is null and d.agreement_id is null
               and d.purpose in (''lead-email'', ''meeting-invite'', ''automation'')
               and lower(d.recipient) = $2
               and d.workspace_id in (select w.workspace_id from public.workspaces w where w.organization_id = $1)'
      using v_org, v_email;
  end if;

  -- 5. Meetings and bookings made for this person, with their notes.
  if to_regclass('public.crm_meetings') is not null then
    execute 'delete from public.crm_meetings where contact_id = any($1) or (organization_id = $2 and $3::text is not null and lower(invited_email) = $3)'
      using v_ids, v_org, v_email;
    get diagnostics n = row_count;
    v_done := v_done || jsonb_build_object('meetings', n);
  end if;

  -- 6. What the forms, the agents and the bell kept about this lead.
  if to_regclass('public.crm_lead_form_submissions') is not null then
    execute 'delete from public.crm_lead_form_submissions where contact_id = any($1)' using v_ids;
  end if;
  if to_regclass('public.auto_approvals') is not null then
    execute 'delete from public.auto_approvals where contact_id = any($1)' using v_ids;
  end if;
  if to_regclass('public.auto_events') is not null then
    execute 'delete from public.auto_events where contact_id = any($1)' using v_ids;
  end if;
  if to_regclass('public.auto_marks') is not null then
    execute 'delete from public.auto_marks where entity_id::text = any($1)' using v_id_texts;
  end if;
  if to_regclass('public.notifications') is not null then
    execute 'delete from public.notifications x where exists (select 1 from unnest($1::text[]) i where position(''/crm/contacts/'' || i in coalesce(x.link, '''')) > 0)'
      using v_id_texts;
  end if;
  if to_regclass('public.ai_chat_messages') is not null and to_regclass('public.ai_chats') is not null then
    execute 'delete from public.ai_chat_messages m
             where m.chat_id in (select h.id from public.ai_chats h where h.organization_id = $1)
               and (exists (select 1 from unnest($2::text[]) i where position(i in m.content) > 0 or position(i in m.payload::text) > 0)
                    or ($3::text is not null and (position($3 in lower(m.content)) > 0 or position($3 in lower(m.payload::text)) > 0)))'
      using v_org, v_id_texts, v_email;
  end if;

  -- 7. The change log and the recycle bin hold the person's details too (also
  --    a copy made when two leads of this person were merged).
  if to_regclass('public.crm_changes') is not null then
    execute 'delete from public.crm_changes where record_id = any($1)' using v_ids;
  end if;
  if to_regclass('public.crm_trash') is not null then
    execute 'delete from public.crm_trash where record_id = any($1) or (organization_id = $2 and $3::text is not null and lower(btrim(record->>''email'')) = $3)'
      using v_ids, v_org, v_email;
  end if;

  -- Kept: deals. They are business records and only lose their link to the person.
  select count(*) into n from public.crm_deals where contact_id = any(v_ids);
  v_done := v_done || jsonb_build_object('dealsKept', n);

  -- 8. Last: the leads. Notes, their files' rows, the timeline, tags, emails
  --    written on the lead's page and the agents' runs go with them.
  delete from public.crm_contacts where id = any(v_ids);
  get diagnostics n = row_count;
  v_done := v_done || jsonb_build_object('leads', n, 'doNotContact', v_dnc is not null);

  -- 9. One line for the audit log: who and when, and the numbers. No name, no address.
  if to_regclass('public.security_audit_log') is not null then
    execute 'insert into public.security_audit_log (organization_id, actor_user_id, action, target_type, target_id, metadata)
             values ($1, $2, ''person_erased'', ''do_not_contact'', $3, $4)'
      using v_org, p_by, v_dnc::text, v_done;
  end if;

  return v_done;
end;
$$;
revoke all on function public.crm_erase_person_everywhere(uuid, uuid) from public, anon, authenticated;
grant execute on function public.crm_erase_person_everywhere(uuid, uuid) to service_role;

comment on function public.crm_erase_person_everywhere(uuid, uuid) is
  'Deletes one person from the organisation: every lead with their email, notes, follow-ups, emails, sequences, meetings, calls, signals. Keeps deals, invoices and agreements, and a hashed do-not-contact record. Server only.';

notify pgrst, 'reload schema';

-- ▲▲▲ 279_buying_signals_and_erasure.sql ▲▲▲

-- ▼▼▼ 280_ai_drafts.sql ▼▼▼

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

-- ▲▲▲ 280_ai_drafts.sql ▲▲▲

-- ▼▼▼ 281_crm_booking_form_dates_video.sql ▼▼▼

-- 281_crm_booking_form_dates_video.sql
-- Booking pages, the second part: the person who sends the link chooses what
-- people fill in and which dates can be booked, and a meeting can be a video
-- call in TaskCalendar. It adds to the tables of 277; nothing is taken away.
--
--   crm_booking_pages
--     form         what a booker fills in besides the name and the email:
--                  {"phone":"optional","company":"hidden","about":"hidden",
--                   "questions":[{"id","label","kind","required","options"}]}
--                  phone, company and about ("What is this meeting about?")
--                  are each required, optional or hidden; up to eight
--                  questions of the person's own (short text, long text, one
--                  choice, yes or no). Empty ({}) for a page saved before
--                  this: its old plain questions (the column `questions`)
--                  are then asked as optional short texts.
--     days_off     dates when nothing can be booked:
--                  [{"from":"2026-12-24","to":"2027-01-02"}]
--     extra_days   single dates with hours of their own, used on that date in
--                  place of the weekly hours:
--                  [{"date":"2026-12-19","ranges":[{"from":"10:00","to":"12:00"}]}]
--     slot_step    start times every 15, 30 or 60 minutes; empty: the
--                  meeting's own length, up to half an hour
--     daily_max    the most bookings in one day; empty: no limit
--     location_kind may now also be 'video': a video call in TaskCalendar
--
--   crm_bookings
--     location_kind may now also be 'video'
--     room_name    the call room of a video booking: crm:<workspace>:<id>
--     join_url     the link the booker joins with (the short meeting link, or
--                  the long signed one)
--     meeting_id   the meeting it is written down as (crm_meetings), so the
--                  person finds it on the lead and joins the same room. No
--                  link kept by the database: a deleted meeting changes
--                  nothing here.
--     answers      may be larger: a longer form has more answers
--
-- Who can read and write is as in 277: a person their own page; a booking is
-- written by the server only. Two meetings of one person still never overlap:
-- the unique index and the trigger of 277 are not touched.
--
-- Safe to run more than once. It changes nothing when the booking pages (277)
-- are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_booking_pages') is null or to_regclass('public.crm_bookings') is null then
    raise notice 'Booking pages are not there yet: run 277_crm_booking.sql first, then this file again.';
    return;
  end if;

  -- ─── The page ─────────────────────────────────────────────────────────
  execute $q$alter table public.crm_booking_pages add column if not exists form jsonb not null default '{}'::jsonb$q$;
  execute $q$alter table public.crm_booking_pages add column if not exists days_off jsonb not null default '[]'::jsonb$q$;
  execute $q$alter table public.crm_booking_pages add column if not exists extra_days jsonb not null default '[]'::jsonb$q$;
  execute $q$alter table public.crm_booking_pages add column if not exists slot_step integer$q$;
  execute $q$alter table public.crm_booking_pages add column if not exists daily_max integer$q$;

  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_form_shape') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_form_shape
      check (jsonb_typeof(form) = 'object' and pg_column_size(form) <= 24000)$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_days_off_shape') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_days_off_shape
      check (jsonb_typeof(days_off) = 'array' and jsonb_array_length(days_off) <= 30 and pg_column_size(days_off) <= 4000)$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_extra_days_shape') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_extra_days_shape
      check (jsonb_typeof(extra_days) = 'array' and jsonb_array_length(extra_days) <= 30 and pg_column_size(extra_days) <= 8000)$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_slot_step_known') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_slot_step_known
      check (slot_step is null or slot_step in (15, 30, 60))$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_booking_pages_daily_max_range') then
    execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_daily_max_range
      check (daily_max is null or daily_max between 1 and 50)$q$;
  end if;

  -- Where the meeting happens: a video call in TaskCalendar is the third kind.
  -- (The person's own meeting link must still be https: that rule of 277 stays.)
  execute 'alter table public.crm_booking_pages drop constraint if exists crm_booking_pages_location_kind_check';
  execute $q$alter table public.crm_booking_pages add constraint crm_booking_pages_location_kind_check
    check (location_kind in ('phone', 'link', 'video'))$q$;

  -- ─── The booking ──────────────────────────────────────────────────────
  execute 'alter table public.crm_bookings add column if not exists meeting_id uuid';
  execute 'alter table public.crm_bookings add column if not exists room_name text';
  execute 'alter table public.crm_bookings add column if not exists join_url text';

  execute 'alter table public.crm_bookings drop constraint if exists crm_bookings_location_kind_check';
  execute $q$alter table public.crm_bookings add constraint crm_bookings_location_kind_check
    check (location_kind in ('phone', 'link', 'video'))$q$;

  if not exists (select 1 from pg_constraint where conname = 'crm_bookings_room_name_shape') then
    execute $q$alter table public.crm_bookings add constraint crm_bookings_room_name_shape
      check (room_name is null or room_name ~ '^crm:[A-Za-z0-9-]{1,64}:[A-Za-z0-9-]{1,64}$')$q$;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'crm_bookings_join_url_is_https') then
    execute $q$alter table public.crm_bookings add constraint crm_bookings_join_url_is_https
      check (join_url is null or (char_length(join_url) <= 5000 and join_url ~ '^https://[^[:space:]<>"]+$'))$q$;
  end if;

  -- A longer form has more answers: up to eight of the person's own questions, the company and what the meeting is about.
  execute 'alter table public.crm_bookings drop constraint if exists crm_bookings_answers_check';
  execute $q$alter table public.crm_bookings add constraint crm_bookings_answers_check
    check (jsonb_typeof(answers) = 'array' and pg_column_size(answers) <= 24000)$q$;
end
$do$;

-- Tell the API about the new columns straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 281_crm_booking_form_dates_video.sql ▲▲▲

-- ▼▼▼ 282_document_reminders.sql ▼▼▼

-- 282: automatic reminders for agreements and invoices.
--
-- A signer who has not signed, and a client whose invoice is not marked paid,
-- get one short reminder 2 days before the deadline and one on the deadline
-- day. Only for a document somebody said yes for: the tick "Send reminders
-- automatically" in its send window, or the button on its page.
--
--   sr_reminder_plans   that yes: one row for a document, switched on or off.
--                       A document with no row gets no reminder, which is
--                       every document sent before this file was run.
--   sr_reminders        each reminder to each person: sent, tried or left
--                       out, and why. (plan, kind, person) is unique, which
--                       is what makes a reminder go once only, also when two
--                       runs of the 5-minute timer overlap.
--   sr_workspaces.auto_reminders   the workspace's choice for new documents:
--                       whether the tick starts on in the send windows.
--
-- They are tables of their own on purpose. An agreement's own history
-- (sr_agreements.events) is the signing record: it is frozen and hashed into
-- the evidence when the agreement is signed, and it is not touched here.
--
-- Like every sr_ table (184): row level security on with no policy, so the
-- browser reads and writes nothing; only the server does.
--
-- Safe to run more than once. Left alone when Signroom (184) is not there.

set search_path = public;

do $$
begin
  if to_regclass('public.sr_agreements') is null
     or to_regclass('public.sr_invoices') is null
     or to_regclass('public.sr_workspaces') is null then
    return;
  end if;

  alter table public.sr_workspaces add column if not exists auto_reminders boolean not null default true;

  create table if not exists public.sr_reminder_plans (
    id uuid primary key default gen_random_uuid(),
    workspace_id uuid not null references public.sr_workspaces (id) on delete cascade,
    -- One of the two: the agreement or the invoice the reminders are for. At most one row for each document.
    agreement_id uuid unique references public.sr_agreements (id) on delete cascade,
    invoice_id uuid unique references public.sr_invoices (id) on delete cascade,
    active boolean not null default true,
    -- The deadline as it was when reminders were switched on (a sent document's deadline does not change).
    -- Empty for an agreement with no deadline whose reminders were stopped.
    due_date date,
    -- An invoice's reminder goes the way the invoice went: the PDF attached, a private link, or both.
    attach_pdf boolean not null default true,
    include_link boolean not null default false,
    link_origin text,
    changed_by text not null default '',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint sr_reminder_plans_one_document check ((agreement_id is null) <> (invoice_id is null))
  );
  create index if not exists sr_reminder_plans_due on public.sr_reminder_plans (due_date) where active;
  create index if not exists sr_reminder_plans_workspace on public.sr_reminder_plans (workspace_id);

  create table if not exists public.sr_reminders (
    id uuid primary key default gen_random_uuid(),
    plan_id uuid not null references public.sr_reminder_plans (id) on delete cascade,
    workspace_id uuid not null references public.sr_workspaces (id) on delete cascade,
    -- 'before': 2 days before the deadline. 'due': on the deadline day.
    kind text not null check (kind in ('before', 'due')),
    -- The signer's id in an agreement; the email address for an invoice.
    recipient_key text not null,
    recipient text not null default '',
    status text not null check (status in ('sending', 'queued', 'sent', 'failed', 'skipped')),
    reason text,
    -- A failed one that may be tried again on a later run.
    retry boolean not null default false,
    attempts int not null default 1,
    -- The mail job of an agreement reminder. No foreign key: done jobs are purged.
    job_id uuid,
    claimed_at timestamptz not null default now(),
    sent_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    constraint sr_reminders_once unique (plan_id, kind, recipient_key)
  );
  create index if not exists sr_reminders_queued on public.sr_reminders (claimed_at) where status = 'queued';
  create index if not exists sr_reminders_workspace on public.sr_reminders (workspace_id);

  alter table public.sr_reminder_plans enable row level security;
  alter table public.sr_reminders enable row level security;
  revoke all on public.sr_reminder_plans, public.sr_reminders from public, anon, authenticated;
  grant all on public.sr_reminder_plans, public.sr_reminders to service_role;
end;
$$;

-- ▲▲▲ 282_document_reminders.sql ▲▲▲

-- ▼▼▼ 283_free_plan_one_person.sql ▼▼▼

-- 283: the free plan is for one person.
--
-- Starter had 2 seats; the owner made it 1 on 2026-12-12. Nobody who is in a
-- free team already is removed: a plan only refuses adding (230). A free team
-- of two keeps both people and cannot invite a third or replace one who left.
--
-- Safe to run more than once. Does nothing before 230 was run.

do $$
begin
  if to_regclass('public.plan_limits') is null then
    return;
  end if;
  update public.plan_limits set seats = 1 where tier = 'starter' and seats is distinct from 1;
end
$$;

-- ▲▲▲ 283_free_plan_one_person.sql ▲▲▲

-- ▼▼▼ 284_booking_page_activity_reminders.sql ▼▼▼

-- 284_booking_page_activity_reminders.sql
-- Booking, the third part: Booking is a page of its own (no longer a part of
-- the CRM), it keeps a log of what happened, and it reminds people before a
-- booked meeting. It adds to the tables of 277 and 281; nothing is taken away.
--
--   crm_booking_pages
--     send_reminders   the person's yes to reminders before the meeting. On
--                      for every page (also the ones made before this) until
--                      its person switches it off on the set-up page.
--
--   crm_bookings
--     moved_at           when the booker last moved the meeting. A reminder
--                        is planned from when the meeting got its time.
--     remind_token_hash  the fingerprint (SHA-256) of the private link the
--                        reminder emails carry. The link of the confirmation
--                        cannot be sent again (only its fingerprint was ever
--                        kept), so a reminder has a second one. As with the
--                        first, the link itself is never kept.
--
--   crm_booking_events   the Activity tab: one row for each thing that
--                        happened. A page was created, switched on or off,
--                        its link name or its settings were changed (written
--                        by the database itself when the page is saved, with
--                        the account that saved it); somebody booked, moved
--                        or cancelled, a reminder was sent or could not be
--                        (written by the server). It holds no words of a
--                        stranger: the booker's name is read from the booking.
--
--   crm_booking_reminders  one row for each reminder: which meeting and which
--                        of its times, which reminder (a day or an hour
--                        before), and to whom (the booker, the person in the
--                        app, the person by email). Only ONE such row can
--                        exist, so two runs of the timer can never both send
--                        the same reminder. Server only.
--
-- Who can read and write:
--   - the log is read like the bookings: a person their own, the owner and
--     admins the workspace's. Nobody writes it from a browser: who did what
--     is decided by the database (auth.uid()) and the server, never by a page;
--   - the reminders are read and written by the server only.
--
-- People who had Booking yesterday still have it: Booking was a part of the
-- CRM ("crm_booking" in org_member_access), so every person's choice for the
-- CRM is copied to the new page "booking", once. A person whose CRM is closed,
-- or whose "Booking page" part was closed, has Booking closed. The old part's
-- rows are then taken away.
--
-- Safe to run more than once. It changes nothing when the booking pages (277)
-- are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_booking_pages') is null or to_regclass('public.crm_bookings') is null then
    raise notice 'Booking pages are not there yet: run 277_crm_booking.sql first, then this file again.';
    return;
  end if;

  -- ─── 1. New columns ───────────────────────────────────────────────────
  execute 'alter table public.crm_booking_pages add column if not exists send_reminders boolean not null default true';
  execute 'alter table public.crm_bookings add column if not exists moved_at timestamptz';
  execute 'alter table public.crm_bookings add column if not exists remind_token_hash text';
  if not exists (select 1 from pg_constraint where conname = 'crm_bookings_remind_token_shape') then
    execute $q$alter table public.crm_bookings add constraint crm_bookings_remind_token_shape
      check (remind_token_hash is null or remind_token_hash ~ '^[0-9a-f]{64}$')$q$;
  end if;
  execute 'create unique index if not exists crm_bookings_remind_token_key on public.crm_bookings (remind_token_hash) where remind_token_hash is not null';

  -- ─── 2. The log of what happened ──────────────────────────────────────
  execute $q$
    create table if not exists public.crm_booking_events (
      id uuid primary key default gen_random_uuid(),
      organization_id uuid not null references public.organizations(organization_id) on delete cascade,
      workspace_id uuid not null references public.workspaces(workspace_id) on delete cascade,
      -- Whose page or meeting it is: the log is theirs to read.
      user_id uuid not null references auth.users(id) on delete cascade,
      -- Kept when the page is deleted: it still happened.
      page_id uuid references public.crm_booking_pages(id) on delete set null,
      -- Gone with the booking: the log names nobody by itself.
      booking_id uuid references public.crm_bookings(id) on delete cascade,
      kind text not null check (kind in (
        'page_created', 'page_on', 'page_off', 'link_changed', 'settings_changed',
        'booked', 'moved', 'cancelled', 'reminder_sent', 'reminder_failed')),
      -- Who did it: a member of the team (actor_id), the person who booked, or the app itself.
      actor_kind text not null default 'system' check (actor_kind in ('member', 'booker', 'system')),
      actor_id uuid,
      detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and pg_column_size(detail) <= 4000),
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_crm_booking_events_workspace on public.crm_booking_events (workspace_id, created_at desc)';
  execute 'create index if not exists idx_crm_booking_events_user on public.crm_booking_events (user_id, created_at desc)';
  execute 'create index if not exists idx_crm_booking_events_booking on public.crm_booking_events (booking_id) where booking_id is not null';

  execute 'alter table public.crm_booking_events enable row level security';
  execute 'revoke all on public.crm_booking_events from public, anon, authenticated';
  -- Read only: nobody writes the log from a browser.
  execute 'grant select on public.crm_booking_events to authenticated';
  execute 'grant all on public.crm_booking_events to service_role';

  execute 'drop policy if exists crm_booking_events_read on public.crm_booking_events';
  execute $q$
    create policy crm_booking_events_read on public.crm_booking_events for select to authenticated
      using (
        user_id = auth.uid()
        or (public.is_org_admin_or_owner(organization_id) and public.can_access_crm_scope(organization_id, workspace_id))
      )
  $q$;

  -- ─── 3. The reminders, each written down once ─────────────────────────
  execute $q$
    create table if not exists public.crm_booking_reminders (
      id uuid primary key default gen_random_uuid(),
      booking_id uuid not null references public.crm_bookings(id) on delete cascade,
      -- day: a day before the meeting. hour: an hour before.
      kind text not null check (kind in ('day', 'hour')),
      -- booker: an email to the person who booked. host: a notice in the app. host_email: an email to the person the meeting is with.
      recipient text not null check (recipient in ('booker', 'host', 'host_email')),
      -- The time of the meeting it is for. A meeting that moves gets reminders of its own for the new time.
      starts_at timestamptz not null,
      -- claimed: a run is sending it. sent. failed: it will be tried again. skipped: not to be sent (no more email asked, no address).
      status text not null default 'claimed' check (status in ('claimed', 'sent', 'failed', 'skipped')),
      attempts integer not null default 1 check (attempts between 0 and 100),
      -- A short word for what went wrong. Never an address or the text of a message.
      problem text check (problem is null or char_length(problem) <= 60),
      claimed_at timestamptz not null default now(),
      sent_at timestamptz,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      -- The rule that makes a reminder go once: one row for a meeting, its time, the reminder and the reader.
      constraint crm_booking_reminders_once unique (booking_id, kind, recipient, starts_at)
    )
  $q$;
  execute 'alter table public.crm_booking_reminders enable row level security';
  -- The server only: no policy, and nothing granted to a browser.
  execute 'revoke all on public.crm_booking_reminders from public, anon, authenticated';
  execute 'grant all on public.crm_booking_reminders to service_role';

  -- ─── 4. A saved page writes its own lines ─────────────────────────────
  -- Who saved it is the signed-in account as the database knows it. A page
  -- cannot say it was somebody else, and cannot leave the line out.
  execute $q$
    create or replace function public.crm_booking_pages_log()
    returns trigger
    language plpgsql
    security definer
    set search_path = public
    as $f$
    declare
      v_actor uuid := auth.uid();
      v_kind text := case when auth.uid() is null then 'system' else 'member' end;
      v_changed jsonb;
    begin
      if tg_op = 'INSERT' then
        insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id, detail)
        values (new.organization_id, new.workspace_id, new.user_id, new.id, 'page_created', v_kind, v_actor,
                jsonb_build_object('slug', new.slug, 'enabled', new.enabled));
        return new;
      end if;

      if new.enabled is distinct from old.enabled then
        insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id)
        values (new.organization_id, new.workspace_id, new.user_id, new.id, case when new.enabled then 'page_on' else 'page_off' end, v_kind, v_actor);
      end if;

      if new.slug is distinct from old.slug then
        insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id, detail)
        values (new.organization_id, new.workspace_id, new.user_id, new.id, 'link_changed', v_kind, v_actor,
                jsonb_build_object('from', old.slug, 'to', new.slug));
      end if;

      -- Everything else that is not the same as before, by the name of its column.
      select coalesce(jsonb_agg(n.key order by n.key), '[]'::jsonb) into v_changed
      from jsonb_each(to_jsonb(new)) n
      where n.key not in ('id', 'organization_id', 'workspace_id', 'user_id', 'slug', 'enabled', 'created_at', 'updated_at')
        and n.value is distinct from (to_jsonb(old) -> n.key);
      if jsonb_array_length(v_changed) > 0 then
        insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id, detail)
        values (new.organization_id, new.workspace_id, new.user_id, new.id, 'settings_changed', v_kind, v_actor,
                jsonb_build_object('changed', v_changed));
      end if;
      return new;
    end
    $f$
  $q$;
  execute 'revoke all on function public.crm_booking_pages_log() from public, anon, authenticated';
  execute 'drop trigger if exists crm_booking_pages_log_trg on public.crm_booking_pages';
  execute $q$
    create trigger crm_booking_pages_log_trg
      after insert or update on public.crm_booking_pages
      for each row execute function public.crm_booking_pages_log()
  $q$;

  -- ─── 5. What happened before this file ────────────────────────────────
  -- So the Activity tab is not empty: each page was created by its person
  -- when the page says so, and each booking was booked (and cancelled) when
  -- the booking says so. Written once: a line that is there is not added again.
  execute $q$
    insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, kind, actor_kind, actor_id, detail, created_at)
    select p.organization_id, p.workspace_id, p.user_id, p.id, 'page_created', 'member', p.user_id, jsonb_build_object('slug', p.slug), p.created_at
    from public.crm_booking_pages p
    where not exists (select 1 from public.crm_booking_events e where e.page_id = p.id and e.kind = 'page_created')
  $q$;
  execute $q$
    insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, booking_id, kind, actor_kind, detail, created_at)
    select b.organization_id, b.workspace_id, b.user_id, b.page_id, b.id, 'booked', 'booker', '{}'::jsonb, b.created_at
    from public.crm_bookings b
    where not exists (select 1 from public.crm_booking_events e where e.booking_id = b.id and e.kind = 'booked')
  $q$;
  execute $q$
    insert into public.crm_booking_events (organization_id, workspace_id, user_id, page_id, booking_id, kind, actor_kind, detail, created_at)
    select b.organization_id, b.workspace_id, b.user_id, b.page_id, b.id, 'cancelled',
           -- Which member of the team cancelled was not kept before this file: only that it was done from the app.
           case when b.cancelled_by = 'booker' then 'booker' else 'system' end,
           jsonb_build_object('by', coalesce(b.cancelled_by, 'host'), 'startsAt', b.starts_at),
           coalesce(b.cancelled_at, b.updated_at)
    from public.crm_bookings b
    where b.status = 'cancelled'
      and not exists (select 1 from public.crm_booking_events e where e.booking_id = b.id and e.kind = 'cancelled')
  $q$;
end
$do$;

-- ─── 6. Booking is a page of its own: who has it ──────────────────────────
-- Until now Booking was a part of the CRM. Each person's choice for the CRM is
-- copied to the page "booking", so whoever could use Booking still can and
-- nobody else gets it:
--   CRM open (use, manage)                      -> Booking open
--   CRM closed (off)                            -> Booking closed
--   the part "Booking page" closed (crm_booking) -> Booking closed
-- A person with no choice for the CRM gets no row: an admin has Booking until
-- the owner closes it, like every page. A row for "booking" that is already
-- there (the owner chose) is never changed, so running this again is safe.
do $do$
begin
  if to_regclass('public.org_member_access') is null then
    return;
  end if;

  insert into public.org_member_access (organization_id, user_id, area, level, granted_by, updated_at)
  select a.organization_id, a.user_id, 'booking',
         case
           when a.level = 'off' then 'off'
           when exists (
             select 1 from public.org_member_access p
             where p.organization_id = a.organization_id and p.user_id = a.user_id and p.area = 'crm_booking' and p.level = 'off'
           ) then 'off'
           else 'use'
         end,
         a.granted_by, now()
  from public.org_member_access a
  where a.area = 'crm'
  on conflict (organization_id, user_id, area) do nothing;

  -- Somebody with no choice for the CRM whose "Booking page" part was closed (an admin, mostly).
  insert into public.org_member_access (organization_id, user_id, area, level, granted_by, updated_at)
  select p.organization_id, p.user_id, 'booking', 'off', p.granted_by, now()
  from public.org_member_access p
  where p.area = 'crm_booking' and p.level = 'off'
  on conflict (organization_id, user_id, area) do nothing;

  -- The old part says nothing any more.
  delete from public.org_member_access where area = 'crm_booking';
end
$do$;

-- Tell the API about the new tables and columns straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 284_booking_page_activity_reminders.sql ▲▲▲

-- ▼▼▼ 285_reminders.sql ▼▼▼

-- 285: reminders. The groundwork every reminder stands on, and email for
-- notices that are not about a task.
--
--   reminder_log             exactly once. One row for a kind of reminder, the
--                            thing it is about, the person and a slot (a day,
--                            a week, a moment). A reminder is sent only by the
--                            call that wrote its row (claim_reminder), so it
--                            goes out once however often the scheduled run
--                            looks, and it does not come back when the person
--                            deletes the notice in the app.
--
--   notification_email_types which notices are emailed as well as shown in the
--                            bell, and the switch of the person's own settings
--                            each one obeys (Settings, Notifications). The
--                            seven task notices are emailed as before; a notice
--                            of a type listed here is now emailed too. A new
--                            reminder adds its row here and needs nothing else
--                            from the database.
--
--   notifications.details    what the email lists under the message: groups of
--                            lines, each with the page of the app it opens
--                            (the morning summary, the deals going cold).
--
--   claim_notification_emails()
--                            also gives the notice's page (link), its lists
--                            (details) and its switch (pref_key), so the email
--                            of a reminder opens the right page and says
--                            honestly why it came.
--
--   reminder_time_zones(), reminder_people_to_serve()
--                            how the scheduled run finds the people whose
--                            morning (or Monday) has come and who were not
--                            looked at yet. The time itself is worked out by
--                            the server (api/_reminders/times.ts).
--
-- Who can do what: reminder_log and notification_email_types have row level
-- security ON and no policy, and nothing is granted to anon or authenticated.
-- Only the server (service role) reads and writes them. The functions are for
-- the service role only.
--
-- Until this file is run the app works as before: the follow-up reminders of
-- before go on, and no new reminder is sent.
--
-- Safe to run more than once.

set search_path = public;

-- ── exactly once ────────────────────────────────────────────────────────────

create table if not exists public.reminder_log (
  -- What reminder it is: 'crm_follow_up_due', 'morning', 'crm_deals_cold'.
  kind text not null check (char_length(kind) between 1 and 60),
  -- The thing it is about: a follow-up's id, a reply's id; the person's own id for a summary.
  subject_id text not null check (char_length(subject_id) between 1 and 200),
  -- The person it is for. All zeros: looked at, and there was nobody to tell.
  user_id uuid not null,
  -- When it counts for: a day '2026-12-11', a week '2026-W50', a moment, or 'once'.
  slot text not null check (char_length(slot) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (kind, subject_id, user_id, slot)
);

create index if not exists reminder_log_created_idx on public.reminder_log (created_at);

alter table public.reminder_log enable row level security;
revoke all on public.reminder_log from public, anon, authenticated;
grant all on public.reminder_log to service_role;

-- Takes the one chance to send a reminder. True only for the call that wrote
-- the row: send then, and only then.
create or replace function public.claim_reminder(p_kind text, p_subject text, p_user uuid, p_slot text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(p_kind, '')), '') is null or nullif(btrim(coalesce(p_subject, '')), '') is null
     or p_user is null or nullif(btrim(coalesce(p_slot, '')), '') is null then
    return false;
  end if;
  insert into public.reminder_log (kind, subject_id, user_id, slot)
  values (p_kind, p_subject, p_user, p_slot)
  on conflict do nothing;
  return found;
end;
$$;

revoke all on function public.claim_reminder(text, text, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_reminder(text, text, uuid, text) to service_role;

-- ── which notices are emailed ───────────────────────────────────────────────

create table if not exists public.notification_email_types (
  type text primary key check (char_length(type) between 1 and 60),
  -- The key of user_profiles.notification_preferences that switches it off. A key that is missing there counts as on.
  pref_key text not null check (pref_key ~ '^[a-zA-Z][a-zA-Z0-9]{1,39}$'),
  created_at timestamptz not null default now()
);

alter table public.notification_email_types enable row level security;
revoke all on public.notification_email_types from public, anon, authenticated;
grant all on public.notification_email_types to service_role;

-- The same list as api/_reminders/shared/types.ts (a test keeps them the same).
insert into public.notification_email_types (type, pref_key) values
  ('crm_follow_up', 'crmReminders'),
  ('crm_lead_reply', 'crmReminders'),
  ('crm_lead_waiting', 'crmReminders'),
  ('crm_deals_cold', 'crmReminders'),
  ('daily_summary', 'dailySummary'),
  ('crm_reminder', 'crmReminders'),
  ('hr_reminder', 'hrReminders'),
  ('money_alert', 'moneyAlerts')
on conflict (type) do update set pref_key = excluded.pref_key;

-- ── what a notice carries ───────────────────────────────────────────────────

do $$
begin
  if to_regclass('public.notifications') is null then
    return;
  end if;
  -- 270 adds this one too; here so this file stands on its own.
  alter table public.notifications add column if not exists workspace_id uuid;
  alter table public.notifications add column if not exists details jsonb;
end;
$$;

-- ── queueing the email of a notice ──────────────────────────────────────────

-- As 175 left it, with one more way in: a type listed in
-- notification_email_types. Never an email about a person's own action; chat
-- messages stay in the app.
create or replace function public.notifications_enqueue_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.type in ('task_assigned', 'task_updated', 'task_completed', 'task_reminder',
                   'task_overdue', 'comment_mention', 'comment_added')
      or exists (select 1 from public.notification_email_types t where t.type = new.type))
     and (new.actor_user_id is null or new.actor_user_id <> new.user_id) then
    if new.type = 'task_updated' and new.task_id is not null then
      update public.notification_email_outbox o
        set status = 'skipped', last_error = 'superseded by a newer update'
        from public.notifications n
        where n.notification_id = o.notification_id
          and o.status = 'pending'
          and n.user_id = new.user_id
          and n.task_id = new.task_id
          and n.type = 'task_updated'
          and n.notification_id <> new.notification_id;
    end if;
    insert into public.notification_email_outbox (notification_id)
    values (new.notification_id)
    on conflict do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.notifications_enqueue_email() from public, anon, authenticated;

-- The return type changes, so drop and make again. As 175 left it, with three
-- more columns at the end: link, details and pref_key.
drop function if exists public.claim_notification_emails(integer);

create or replace function public.claim_notification_emails(p_limit integer default 50)
returns table (
  notification_id uuid,
  type text,
  title text,
  message text,
  task_id uuid,
  project_id uuid,
  recipient_email text,
  recipient_name text,
  prefs jsonb,
  timezone text,
  task_title text,
  task_due_date timestamptz,
  task_priority text,
  task_urgent boolean,
  task_status_label text,
  project_name text,
  task_meeting_at timestamptz,
  task_meeting_minutes integer,
  link text,
  details jsonb,
  pref_key text
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  return query
  with picked as (
    select o.notification_id
    from public.notification_email_outbox o
    join public.notifications nn on nn.notification_id = o.notification_id
    where (
         o.status = 'pending'
         or (o.status = 'failed' and o.attempts < 5 and o.claimed_at < now() - interval '5 minutes')
         or (o.status = 'sending' and o.claimed_at < now() - interval '10 minutes')
      )
      -- "Task updated" waits 90 s so a burst of edits (the task form
      -- auto-saves) becomes one email about the latest state.
      and (nn.type <> 'task_updated' or o.created_at < now() - interval '90 seconds')
    order by o.created_at
    limit greatest(1, least(coalesce(p_limit, 50), 200))
    for update of o skip locked
  ),
  claimed as (
    update public.notification_email_outbox o
      set status = 'sending', attempts = o.attempts + 1, claimed_at = now()
      from picked
      where o.notification_id = picked.notification_id
      returning o.notification_id
  )
  select
    n.notification_id,
    n.type,
    n.title,
    n.message,
    n.task_id,
    n.project_id,
    coalesce(nullif(trim(up.email), ''), u.email)::text,
    coalesce(nullif(trim(up.display_name), ''), split_part(u.email, '@', 1))::text,
    coalesce(up.notification_preferences, '{}'::jsonb),
    coalesce(nullif(trim(up.timezone), ''), 'UTC')::text,
    t.title,
    t.due_date,
    t.priority,
    coalesce(t.urgent, false),
    coalesce(
      (select c->>'title' from jsonb_array_elements(coalesce(p.columns, '[]'::jsonb)) c
        where c->>'id' = t.status limit 1),
      case t.status
        when 'undefined' then 'Undefined task'
        when 'todo' then 'To-do'
        when 'inprogress' then 'On-Progress'
        when 'done' then 'Done'
        when 'needreview' then 'Need review'
        else t.status
      end
    )::text,
    p.name,
    t.meeting_starts_at,
    t.meeting_duration_minutes,
    n.link,
    n.details,
    et.pref_key
  from claimed cl
  join public.notifications n on n.notification_id = cl.notification_id
  left join auth.users u on u.id = n.user_id
  left join public.user_profiles up on up.id = n.user_id
  left join public.tasks t on t.task_id = n.task_id
  left join public.projects p on p.project_id = coalesce(n.project_id, t.project_id)
  left join public.notification_email_types et on et.type = n.type;
end;
$$;

revoke all on function public.claim_notification_emails(integer) from public, anon, authenticated;
grant execute on function public.claim_notification_emails(integer) to service_role;

-- ── the people whose time has come ──────────────────────────────────────────

-- Every time zone people have stored, as stored ('' for none).
create or replace function public.reminder_time_zones()
returns setof text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return query select distinct coalesce(btrim(up.timezone), '') from public.user_profiles up;
end;
$$;

revoke all on function public.reminder_time_zones() from public, anon, authenticated;
grant execute on function public.reminder_time_zones() to service_role;

-- The people whose stored zone is one of p_zones ([{"zone": "Europe/London",
-- "slot": "2026-12-11"}, ...]) and who have no row of p_kind for themselves in
-- that zone's slot yet. In a steady order, so every person's turn comes.
create or replace function public.reminder_people_to_serve(p_kind text, p_zones jsonb, p_limit integer)
returns table (user_id uuid, time_zone text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if nullif(btrim(coalesce(p_kind, '')), '') is null or p_zones is null or jsonb_typeof(p_zones) <> 'array' then
    return;
  end if;
  return query
    select up.id, z.zone
      from public.user_profiles up
      join jsonb_to_recordset(p_zones) as z(zone text, slot text)
        on z.zone = coalesce(btrim(up.timezone), '')
     where z.slot is not null
       and not exists (
         select 1 from public.reminder_log l
          where l.kind = p_kind and l.subject_id = up.id::text and l.user_id = up.id and l.slot = z.slot
       )
     order by up.id
     limit least(greatest(coalesce(p_limit, 0), 0), 500);
end;
$$;

revoke all on function public.reminder_people_to_serve(text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.reminder_people_to_serve(text, jsonb, integer) to service_role;

-- ── a person's switches ─────────────────────────────────────────────────────

-- The four new switches in what somebody with no saved choices gets. A key
-- that is missing counts as on everywhere, so saved choices need no change.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'notification_preferences'
  ) then
    return;
  end if;

  execute $f$
    create or replace function public.get_notification_preferences(p_user_id uuid)
    returns jsonb
    language sql
    stable
    security definer
    set search_path = public
    as $fn$
      select coalesce(
        (select notification_preferences from public.user_profiles where id = p_user_id),
        '{
          "email": true,
          "push": true,
          "taskAssigned": true,
          "taskCompleted": true,
          "projectUpdates": true,
          "projectChatMessage": true,
          "crmReminders": true,
          "hrReminders": true,
          "moneyAlerts": true,
          "dailySummary": true
        }'::jsonb
      );
    $fn$
  $f$;
  execute 'revoke all on function public.get_notification_preferences(uuid) from public';
  execute 'grant execute on function public.get_notification_preferences(uuid) to authenticated, service_role';
end;
$$;

-- ── the follow-ups that were already announced ──────────────────────────────

-- Until now a follow-up's "due" notice was remembered by the notice itself.
-- The ones sent in the last days are written into the log, so the first run
-- after this file does not announce today's follow-ups a second time. The day
-- is the person's own (the written day for a follow-up with no time), exactly
-- as the server works it out. A failure here loses nothing but that courtesy.
do $$
begin
  if to_regclass('public.notifications') is null or to_regclass('public.crm_tasks') is null
     or to_regclass('public.user_profiles') is null then
    return;
  end if;
  begin
    insert into public.reminder_log (kind, subject_id, user_id, slot)
    select distinct 'crm_follow_up_due', t.id::text, n.user_id,
           'due:' || to_char(
             case when t.due_date = date_trunc('day', t.due_date at time zone 'UTC') at time zone 'UTC'
                  then (t.due_date at time zone 'UTC')::date
                  else (t.due_date at time zone coalesce(tz.name, 'UTC'))::date
             end, 'YYYY-MM-DD')
      from public.notifications n
      join public.crm_tasks t on n.link = '/crm/tasks?follow-up=' || t.id::text
      left join public.user_profiles up on up.id = n.user_id
      left join pg_timezone_names tz on tz.name = nullif(btrim(up.timezone), '')
     where n.type = 'task_reminder'
       and n.created_at > now() - interval '3 days'
       and t.due_date is not null
    on conflict do nothing;
  exception when others then
    null;
  end;
end;
$$;

-- Tell the API about the new tables, columns and functions straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 285_reminders.sql ▲▲▲

-- ▼▼▼ 286_booking_link_emailed.sql ▼▼▼

-- 286_booking_link_emailed.sql
-- Booking, "Email this link": the Share box of the Booking page sends the
-- person's booking link from the CRM's mailbox. Each send is one line of the
-- Activity tab ("Sam emailed the booking link to 12 people").
--
--   crm_booking_events
--     kind   one more kind of line: 'link_emailed'. Its detail is two
--            numbers (how many were sent, how many wait for the sending
--            hours). It holds nobody's address and belongs to no booking.
--
-- Nothing else changes: who may read the log stays as 284 made it, and the
-- log is still written by the server only.
--
-- Before this file is run the link is emailed all the same; only the line in
-- the Activity tab is not written.
--
-- Safe to run more than once. It changes nothing when the log (284) is not
-- there yet.

set search_path = public;

do $do$
declare
  v_old text;
begin
  if to_regclass('public.crm_booking_events') is null then
    raise notice 'The booking activity log is not there yet: run 284_booking_page_activity_reminders.sql first, then this file again.';
    return;
  end if;

  -- The list of kinds is a check on the column. Every check that names the kinds is taken away
  -- (the one 284 made, and the one this file made before), then the full list is put back.
  for v_old in
    select c.conname
    from pg_constraint c
    where c.conrelid = 'public.crm_booking_events'::regclass
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) like '%page_created%'
  loop
    execute format('alter table public.crm_booking_events drop constraint %I', v_old);
  end loop;

  execute $q$
    alter table public.crm_booking_events add constraint crm_booking_events_kind_check
      check (kind in (
        'page_created', 'page_on', 'page_off', 'link_changed', 'settings_changed',
        'booked', 'moved', 'cancelled', 'reminder_sent', 'reminder_failed',
        'link_emailed'))
  $q$;
end
$do$;

-- Tell the API straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 286_booking_link_emailed.sql ▲▲▲

-- ▼▼▼ 287_more_reminders.sql ▼▼▼

-- 287: more reminders, on the groundwork of 285 (reminder_log, claim_reminder,
-- notification_email_types). What this file adds to the database:
--
--   crm_meetings.remind_lead  the switch "Remind the lead by email" of one
--                             meeting planned by hand. Off unless somebody
--                             ticks it. Only then does the lead get one email
--                             the day before (api/_automation/meetingReminders.ts).
--
--   notification_email_types  two more rows: social media alerts under their
--                             own switch, and "out of credits", which is
--                             always sent (the key 'always' is no person's
--                             switch).
--
--   reminder_notify()         the one way the database tells a person
--                             something: it reads the person's own switch
--                             and writes the bell row; the email follows by
--                             itself (285).
--   hr_deciders()             who decides in HR: the owner, and the active
--                             members and admins who were given HR
--                             (the same people has_hr_access lets in, 254).
--
--   leave_requests            a notice to the people who decide when leave is
--                             asked for, and to the person when it is decided.
--   payroll_runs              "Your payslip is ready" to everybody on a pay
--                             run when it is finalised (or marked paid), once
--                             per person per run.
--   credit_wallets            the two credit notices (80% used, out of
--                             credits) are now emailed too, and go to the
--                             admins as well as the owner. "Out of credits"
--                             is always sent; the 80% warning obeys the
--                             switch "Money alerts".
--
-- A notice here never decides anything: no leave is approved, no pay run is
-- changed and nothing is topped up by this file.
--
-- Every other new reminder is read by the server from tables that are
-- already there (api/_reminders).
--
-- Until this file is run the app works as before: the switch on a meeting is
-- not offered, and nothing new is written by the database.
--
-- Safe to run more than once. It needs 285 for the emails and for the
-- payslip notice; without 285 the bell rows are still written.

set search_path = public;

-- ── a meeting's reminder for the lead ───────────────────────────────────────

do $$
begin
  if to_regclass('public.crm_meetings') is null then
    return;
  end if;
  -- The people who may change a meeting may change its switch: the table's own row rules (221) cover the column.
  alter table public.crm_meetings add column if not exists remind_lead boolean not null default false;
end;
$$;

-- ── which notices are emailed ───────────────────────────────────────────────

-- The same list as api/_reminders/shared/types.ts (a test keeps them the same).
do $$
begin
  if to_regclass('public.notification_email_types') is null then
    return;
  end if;
  insert into public.notification_email_types (type, pref_key) values
  ('social_alert', 'socialAlerts'),
  ('credits_out', 'always')
  on conflict (type) do update set pref_key = excluded.pref_key;
end;
$$;

-- ── a person's switches ─────────────────────────────────────────────────────

-- One more switch (social media alerts) in what somebody with no saved
-- choices gets. A key that is missing counts as on everywhere.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'notification_preferences'
  ) then
    return;
  end if;

  execute $f$
    create or replace function public.get_notification_preferences(p_user_id uuid)
    returns jsonb
    language sql
    stable
    security definer
    set search_path = public
    as $fn$
      select coalesce(
        (select notification_preferences from public.user_profiles where id = p_user_id),
        '{
          "email": true,
          "push": true,
          "taskAssigned": true,
          "taskCompleted": true,
          "projectUpdates": true,
          "projectChatMessage": true,
          "crmReminders": true,
          "hrReminders": true,
          "moneyAlerts": true,
          "socialAlerts": true,
          "dailySummary": true
        }'::jsonb
      );
    $fn$
  $f$;
  execute 'revoke all on function public.get_notification_preferences(uuid) from public';
  execute 'grant execute on function public.get_notification_preferences(uuid) to authenticated, service_role';
end;
$$;

-- ── telling a person, from the database ─────────────────────────────────────

-- Writes one notice for one person. With p_pref (a key of the person's
-- notification settings) nothing is written when they switched that kind
-- off; a key that is missing counts as on. True when the notice was written.
create or replace function public.reminder_notify(p_user uuid, p_type text, p_title text, p_message text, p_link text, p_pref text default null)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_prefs jsonb;
begin
  if p_user is null or to_regclass('public.notifications') is null then
    return false;
  end if;
  if p_pref is not null then
    begin
      execute 'select notification_preferences from public.user_profiles where id = $1' into v_prefs using p_user;
    exception when others then
      v_prefs := null;
    end;
    if v_prefs ->> p_pref = 'false' then
      return false;
    end if;
  end if;
  insert into public.notifications (user_id, type, title, message, read, link)
  values (p_user, p_type, left(p_title, 200), left(p_message, 1000), false, p_link);
  return true;
end;
$$;

revoke all on function public.reminder_notify(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.reminder_notify(uuid, text, text, text, text, text) to service_role;

-- The people who decide in HR for an organisation: the owner, and the active
-- members and admins who were given HR at this level ('use': leave, clock-outs
-- and time fixes; 'manage': expenses and pay too). As has_hr_access (254),
-- for a caller that is not the person.
create or replace function public.hr_deciders(p_org uuid, p_level text default 'use')
returns setof uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  return query
    select o.owner_id from public.organizations o
     where o.organization_id = p_org and o.owner_id is not null;
  if to_regclass('public.org_member_access') is null then
    return;
  end if;
  return query execute $q$
    select a.user_id
      from public.org_member_access a
      join public.organizations o on o.organization_id = a.organization_id
     where a.organization_id = $1
       and a.area = 'hr'
       and (a.level = 'manage' or ($2 = 'use' and a.level = 'use'))
       and a.user_id is distinct from o.owner_id
       and exists (
         select 1 from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where (m->>'userId') = a.user_id::text
            and coalesce(m->>'status', 'active') = 'active'
            and (m->>'role') in ('member', 'admin')
       )
  $q$ using p_org, p_level;
end;
$$;

revoke all on function public.hr_deciders(uuid, text) from public, anon, authenticated;
grant execute on function public.hr_deciders(uuid, text) to service_role;

-- ── leave: asked for, and decided ───────────────────────────────────────────

do $$
begin
  if to_regclass('public.leave_requests') is null then
    return;
  end if;

  execute $q$
    create or replace function public.leave_requests_notify()
    returns trigger
    language plpgsql
    security definer
    set search_path = public, pg_temp
    as $f$
    declare
      v_who uuid;
      v_name text;
      v_days text;
      v_actor uuid := auth.uid();
    begin
      -- A notice that cannot be written never stands in the way of the leave itself.
      begin
        v_days := to_char(new.start_date, 'FMDD Mon YYYY')
          || case when new.end_date is distinct from new.start_date then ' to ' || to_char(new.end_date, 'FMDD Mon YYYY') else '' end;

        if tg_op = 'INSERT' and new.status = 'pending' then
          select coalesce(nullif(btrim(m->>'displayName'), ''), nullif(btrim(m->>'name'), ''), 'A team member')
            into v_name
            from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
           where o.organization_id = new.organization_id and (m->>'userId') = new.user_id::text
           limit 1;
          v_name := coalesce(v_name, 'A team member');
          -- To the people who decide: never the person themself, never whoever just wrote the request.
          for v_who in select d from public.hr_deciders(new.organization_id, 'use') d loop
            if v_who is distinct from new.user_id and v_who is distinct from v_actor then
              perform public.reminder_notify(v_who, 'hr_reminder', 'Leave request to decide',
                v_name || ' asks for leave: ' || v_days || '.', '/hr?tab=leave', 'hrReminders');
            end if;
          end loop;

        elsif tg_op = 'INSERT' and new.status = 'approved' then
          -- Leave somebody else wrote down for the person, already approved.
          if new.user_id is distinct from v_actor then
            perform public.reminder_notify(new.user_id, 'hr_reminder', 'Leave recorded for you',
              'Leave was recorded for you: ' || v_days || '.', '/hr?tab=me&me=leave', null);
          end if;

        elsif tg_op = 'UPDATE' and old.status = 'pending' and new.status in ('approved', 'rejected') then
          -- To the person who asked, unless they decided it themself (the owner's own leave).
          if new.user_id is distinct from v_actor then
            perform public.reminder_notify(new.user_id, 'hr_reminder',
              case when new.status = 'approved' then 'Leave approved' else 'Leave not approved' end,
              'Your leave (' || v_days || ') was ' || case when new.status = 'approved' then 'approved' else 'not approved' end || '.'
                || case when nullif(btrim(coalesce(new.decision_note, '')), '') is not null then ' Note: ' || left(btrim(new.decision_note), 200) else '' end,
              '/hr?tab=me&me=leave', null);
          end if;
        end if;
      exception when others then
        null;
      end;
      return new;
    end;
    $f$
  $q$;
  execute 'revoke all on function public.leave_requests_notify() from public, anon, authenticated';

  execute 'drop trigger if exists leave_requests_notify on public.leave_requests';
  execute 'create trigger leave_requests_notify after insert or update of status on public.leave_requests
    for each row execute function public.leave_requests_notify()';
end;
$$;

-- ── "Your payslip is ready" ─────────────────────────────────────────────────

do $$
begin
  if to_regclass('public.payroll_runs') is null or to_regclass('public.payroll_items') is null then
    return;
  end if;

  execute $q$
    create or replace function public.payroll_runs_payslips_ready()
    returns trigger
    language plpgsql
    security definer
    set search_path = public, pg_temp
    as $f$
    declare
      v_who uuid;
      v_actor uuid := auth.uid();
    begin
      -- A notice that cannot be written never stands in the way of the pay run.
      begin
        if new.status in ('finalized', 'paid')
           and (tg_op = 'INSERT' or old.status is distinct from new.status)
           and to_regprocedure('public.claim_reminder(text,text,uuid,text)') is not null then
          for v_who in select i.user_id from public.payroll_items i where i.run_id = new.run_id and i.user_id is not null loop
            -- Once per person per run: finalised and then paid is still one notice.
            if public.claim_reminder('payslip_ready', new.run_id::text, v_who, 'once') and v_who is distinct from v_actor then
              perform public.reminder_notify(v_who, 'hr_reminder', 'Your payslip is ready',
                'Your payslip for ' || to_char(new.period_start, 'FMDD Mon') || ' to ' || to_char(new.period_end, 'FMDD Mon YYYY') || ' is ready.',
                '/hr?tab=me&me=payslips', null);
            end if;
          end loop;
        end if;
      exception when others then
        null;
      end;
      return new;
    end;
    $f$
  $q$;
  execute 'revoke all on function public.payroll_runs_payslips_ready() from public, anon, authenticated';

  execute 'drop trigger if exists payroll_runs_payslips_ready on public.payroll_runs';
  execute 'create trigger payroll_runs_payslips_ready after insert or update of status on public.payroll_runs
    for each row execute function public.payroll_runs_payslips_ready()';
end;
$$;

-- ── credits: 80% used, and out of credits ───────────────────────────────────

-- As 230 left it (once in a month of the plan each), with three changes: the
-- notices have types that are emailed (285), "out of credits" is always sent
-- while the 80% warning obeys the switch "Money alerts", and the admins of
-- the owner's organisations are told as well as the owner. Only the owner
-- can top up, so an admin is told to ask them. Nothing is topped up here.
create or replace function public.credit_wallet_notices()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_who uuid;
  v_owner boolean;
begin
  if new.period_start is distinct from old.period_start then
    new.warned_80 := false;
    new.warned_100 := false;
  end if;
  if new.unlimited then return new; end if;
  if not (new.plan_credits < old.plan_credits or new.topup_credits < old.topup_credits) then return new; end if;

  if not new.warned_80 and new.plan_grant > 0 and (new.plan_grant - new.plan_credits) >= 0.8 * new.plan_grant then
    new.warned_80 := true;
    begin
      for v_who in select w from public.credit_wallet_people(new.owner_id) w loop
        v_owner := v_who = new.owner_id;
        perform public.reminder_notify(v_who, 'money_alert', '80% of this month''s credits are used',
          case when v_owner then 'Your team has used most of this month''s plan credits. Top up to keep everything running.'
               else 'Your team has used most of this month''s plan credits. The owner can top up to keep everything running.' end,
          case when v_owner then '/settings?tab=subscription' else '/settings?tab=credits-used' end, 'moneyAlerts');
      end loop;
    exception when others then
      null;
    end;
  end if;

  if not new.warned_100 and new.plan_credits + new.topup_credits <= 0 then
    new.warned_100 := true;
    begin
      for v_who in select w from public.credit_wallet_people(new.owner_id) w loop
        v_owner := v_who = new.owner_id;
        -- No switch stops this one: without credits the team's calls, emails and AI stop.
        perform public.reminder_notify(v_who, 'credits_out', 'Your team is out of credits',
          case when v_owner then 'Top up to continue.' else 'The owner can top up to continue.' end,
          case when v_owner then '/settings?tab=subscription' else '/settings?tab=credits-used' end, null);
      end loop;
    exception when others then
      null;
    end;
  end if;
  return new;
end
$$;

-- The people told about a wallet: its owner, and the active admins of the organisations that owner owns.
create or replace function public.credit_wallet_people(p_owner uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_owner where p_owner is not null
  union
  select (m->>'userId')::uuid
    from public.organizations o, jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
   where o.owner_id = p_owner
     and (m->>'role') = 'admin'
     and coalesce(m->>'status', 'active') = 'active'
     and (m->>'userId') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
$$;

revoke all on function public.credit_wallet_people(uuid) from public, anon, authenticated;
grant execute on function public.credit_wallet_people(uuid) to service_role;
revoke all on function public.credit_wallet_notices() from public, anon, authenticated;

-- ▲▲▲ 287_more_reminders.sql ▲▲▲

-- ▼▼▼ 288_social_ad_views.sql ▼▼▼

-- 288_social_ad_views.sql
-- Views from ads against normal views, for the Analytics tab of the Social
-- page ("From ads vs normal").
--
--   social_feed_posts   ad_views, organic_views: of each post, the views that
--                       came from ads and the ones that came the normal way,
--                       only where the platform says which is which (today:
--                       Facebook videos, paid and organic 3-second views).
--                       Null: the platform did not say. Nothing is guessed.
--
-- Before this file is run the server keeps everything else as before, and the
-- tab works the split out of the raw numbers it already keeps (metrics).
--
-- Safe to run more than once. It changes nothing when the autopilot's tables
-- (207) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.social_feed_posts') is null then
    raise notice 'The autopilot tables (207) are not there yet: nothing was changed. Run 207_social_autopilot.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.social_feed_posts add column if not exists ad_views bigint';
  execute 'alter table public.social_feed_posts add column if not exists organic_views bigint';
  execute 'alter table public.social_feed_posts drop constraint if exists social_feed_posts_ad_views_check';
  execute $q$alter table public.social_feed_posts add constraint social_feed_posts_ad_views_check
    check ((ad_views is null or ad_views >= 0) and (organic_views is null or organic_views >= 0))$q$;
end
$do$;

notify pgrst, 'reload schema';

-- ▲▲▲ 288_social_ad_views.sql ▲▲▲

-- ▼▼▼ 289_agreement_deadline.sql ▼▼▼

-- 289_agreement_deadline.sql
-- A new deadline for a sent agreement (Documents → Agreements, "Change
-- deadline"), also to open an agreement again that expired because its
-- deadline passed.
--
-- sr_agreements_guard (184) is replaced with the same rules and two more:
--   * an agreement awaiting signatures may change its deadline;
--   * an Expired agreement may go back to "Awaiting signatures", together
--     with a deadline of today or later (UTC), and nothing else but the
--     columns any finished agreement may change, its events (append-only as
--     always) and last_reminder_at.
-- Nothing else changes: the frozen snapshot (with the deadline as sent), the
-- signatures, the sender-signed PDF, the final files and the evidence history
-- stay as they are.
--
-- Before this file is run the server refuses a deadline change with a plain
-- sentence and changes nothing.
--
-- Safe to run more than once. It changes nothing when the Documents tables
-- (184) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.sr_agreements') is null then
    raise notice 'The Documents tables (184) are not there yet: nothing was changed. Run 184_signroom.sql first, then this file again.';
    return;
  end if;

  execute $fn$
create or replace function public.sr_agreements_guard()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_free text[];
  v_deal_removed boolean;
begin
  if tg_op = 'DELETE' then
    if pg_trigger_depth() > 1 then
      return old;
    end if;
    if old.deletion_at is not null
       and old.deletion_at <= now()
       and not old.legal_hold
       and old.status not in ('Awaiting signatures', 'Finalising') then
      return old;
    end if;
    raise exception 'Agreements cannot be deleted.' using errcode = 'P0001';
  end if;

  new.row_version := old.row_version + 1;
  new.updated_at := now();

  v_deal_removed := pg_trigger_depth() > 1 and old.crm_deal_id is not null and new.crm_deal_id is null;
  if new.crm_deal_id is distinct from old.crm_deal_id and not v_deal_removed then
    raise exception 'The linked deal cannot change.' using errcode = 'P0001';
  end if;

  if jsonb_array_length(new.events) >= jsonb_array_length(old.events) then
    if exists (
      select 1
      from jsonb_array_elements(old.events) with ordinality as o(e, i)
      where (new.events -> (o.i - 1)::int) is distinct from o.e
    ) then
      raise exception 'Evidence history is append-only.' using errcode = 'P0001';
    end if;
  else
    raise exception 'Evidence history is append-only.' using errcode = 'P0001';
  end if;

  if old.sender_signed_hash is not null and new.sender_signed_hash is distinct from old.sender_signed_hash then
    raise exception 'Sender-signed document is immutable.' using errcode = 'P0001';
  end if;

  if old.artifacts is not null and new.artifacts is distinct from old.artifacts then
    raise exception 'Completed artifacts are immutable.' using errcode = 'P0001';
  end if;

  if old.final_snapshot is not null and new.final_snapshot is distinct from old.final_snapshot then
    raise exception 'The final evidence snapshot is immutable.' using errcode = 'P0001';
  end if;

  if old.status = 'Draft' then
    return new;
  end if;

  if old.status = 'Expired' and new.status = 'Awaiting signatures' then
    -- 289: opened again with a new deadline, of today or later.
    if new.deadline is null or new.deadline < (now() at time zone 'UTC')::date then
      raise exception 'An agreement opens again only with a deadline of today or later.' using errcode = 'P0001';
    end if;
    v_free := array['status', 'deadline', 'last_reminder_at', 'archived_at', 'trashed_at', 'legal_hold', 'events', 'row_version', 'updated_at'];
  elsif old.status = 'Awaiting signatures' then
    -- 289: the deadline too.
    v_free := array['status', 'sent_at', 'completed_at', 'last_reminder_at', 'participants', 'sender_release_pending', 'sender_signed_hash', 'archived_at', 'trashed_at', 'legal_hold', 'events', 'row_version', 'updated_at', 'final_snapshot', 'artifacts', 'deadline'];
  elsif old.status = 'Finalising' then
    v_free := array['status', 'sent_at', 'completed_at', 'last_reminder_at', 'participants', 'sender_release_pending', 'sender_signed_hash', 'archived_at', 'trashed_at', 'legal_hold', 'events', 'row_version', 'updated_at', 'final_snapshot', 'artifacts'];
  else
    v_free := array['archived_at', 'trashed_at', 'legal_hold', 'events', 'row_version', 'updated_at', 'exported_at', 'deletion_at'];
  end if;
  if v_deal_removed then
    v_free := array_append(v_free, 'crm_deal_id');
  end if;
  -- Deleting a user sets sender_id to null through a foreign-key action (one
  -- trigger level deeper). That one change is let through; a direct update is not.
  if pg_trigger_depth() > 1 and old.sender_id is not null and new.sender_id is null then
    v_free := array_append(v_free, 'sender_id');
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'Sent and finished agreements cannot change.' using errcode = 'P0001';
  end if;
  return new;
end;
$$
$fn$;

  -- As in 184: the trigger function is for the service role only.
  execute 'revoke all on function public.sr_agreements_guard() from public, anon, authenticated';
  execute 'grant execute on function public.sr_agreements_guard() to service_role';
end
$do$;

-- ▲▲▲ 289_agreement_deadline.sql ▲▲▲

-- ▼▼▼ 290_invoice_due_date.sql ▼▼▼

-- 290_invoice_due_date.sql
-- A new due date for a sent invoice that is not paid (as Xero allows until an
-- invoice is paid).
--
-- 184's rule (sr_invoices_freeze) keeps an issued invoice frozen. This file
-- lets one change through: a new due_date together with the invoice_hash of
-- the PDF made for it, and only while the invoice is 'Issued' (not part paid,
-- paid or voided), has no payment recorded, and the new date is not before
-- the invoice date. The number, the lines, the amounts, the customer and
-- everything else stay frozen. The history is sr_invoice_events, which stays
-- append-only; the earlier PDF stays stored.
--
-- Before this file is run the server refuses a new due date with a sentence
-- saying the database update is needed; nothing else changes.
--
-- Safe to run more than once. It changes nothing when 184 is not run yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.sr_invoices') is null or to_regclass('public.sr_payments') is null then
    raise notice 'The documents tables (184) are not there yet: nothing was changed. Run 184_signroom.sql first, then this file again.';
    return;
  end if;

  execute $fn$
create or replace function public.sr_invoices_freeze()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_free text[] := array['status', 'sent_at', 'revision', 'updated_at', 'invoice_hash'];
  -- Deleting a deal sets crm_deal_id to null through a foreign-key action (one
  -- trigger level deeper). That one change is let through; a direct update is not.
  v_deal_removed boolean := pg_trigger_depth() > 1 and old.crm_deal_id is not null and new.crm_deal_id is null;
  -- 290: a new due date and its new PDF, on an issued invoice with no payment.
  v_new_due boolean := false;
begin
  if new.crm_deal_id is distinct from old.crm_deal_id and not v_deal_removed then
    raise exception 'The linked deal cannot change.' using errcode = 'P0001';
  end if;
  if old.status = 'Draft' then
    return new;
  end if;
  if v_deal_removed then
    v_free := array_append(v_free, 'crm_deal_id');
  end if;
  -- Deleting a user sets created_by to null through a foreign-key action (one
  -- trigger level deeper). That one change is let through; a direct update is not.
  if pg_trigger_depth() > 1 and old.created_by is not null and new.created_by is null then
    v_free := array_append(v_free, 'created_by');
  end if;
  v_new_due := old.status = 'Issued' and new.status = 'Issued'
    and new.due_date is distinct from old.due_date
    and new.due_date is not null
    and (old.issue_date is null or new.due_date >= old.issue_date)
    and new.invoice_hash is not null
    and new.invoice_hash is distinct from old.invoice_hash
    and not exists (select 1 from public.sr_payments p where p.invoice_id = old.id);
  if v_new_due then
    v_free := array_append(v_free, 'due_date');
  end if;
  if (to_jsonb(new) - v_free) is distinct from (to_jsonb(old) - v_free) then
    raise exception 'An issued invoice cannot be changed.' using errcode = 'P0001';
  end if;
  if new.invoice_hash is distinct from old.invoice_hash and old.invoice_hash is not null and not v_new_due then
    raise exception 'An issued invoice cannot be changed.' using errcode = 'P0001';
  end if;
  return new;
end;
$$
$fn$;

  execute 'drop trigger if exists sr_invoices_freeze on public.sr_invoices';
  execute 'create trigger sr_invoices_freeze before update on public.sr_invoices for each row execute function public.sr_invoices_freeze()';
end
$do$;

-- ▲▲▲ 290_invoice_due_date.sql ▲▲▲

-- ▼▼▼ 291_ai_social_agent.sql ▼▼▼

-- 291_ai_social_agent.sql
-- The Social agent on the AI page ("AI · Social" on Team -> Pages).
--
-- The owner decided: the AI Assistant has one more agent, for social media.
-- The owner and the Org admin give it to a person on the Team page, the same
-- way as the other agents (262, 275):
--   - the key in org_member_access.area is 'ai_social';
--   - for a member and a viewer it is off until given (a row 'use'); for an
--     admin on until closed ('off'); the owner always has it. The server of
--     the AI page checks this (api/_automation/aiChat.ts), and it also needs
--     the Social page ('social'), as Email & marketing needs the Email page;
--   - an admin may give it to a member or a viewer, or take it away, only
--     with 'use' or 'off', and only when none of the admin's own rows for
--     action_ai, ai_social and social says 'off'.
--
-- This file adds the key to ai_access_keys() and the page it needs to
-- admin_may_set_ai(); everything else of 262 and 275 stays as it is. Nobody
-- is given the Social agent by this file: the owner decided to give it by
-- hand on Team -> Pages (reels moved there from the Email agent). The
-- policies of 262 call admin_may_set_ai by name, so they are not made again.
-- Until this file is run, the owner can already give the switch (the owner
-- may write every row); only an admin's change is refused.
--
-- Safe to run more than once. It changes nothing when 262 and 275 have not
-- been run yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.org_member_access') is null
     or to_regprocedure('public.ai_access_keys()') is null
     or to_regprocedure('public.ai_access_role_of(uuid, uuid)') is null then
    raise notice 'The AI switches of admins are not there yet: run 262_ai_access_by_admins.sql and 275_buyer_groups.sql first, then this file again.';
    return;
  end if;

  -- ── The AI keys: the AI page and each agent ───────────────────────────────
  execute $q$
    create or replace function public.ai_access_keys()
    returns text[]
    language sql
    immutable
    set search_path = public
    as $f$
      select array['action_ai', 'ai_projects', 'ai_sales', 'ai_email', 'ai_social', 'ai_hr', 'ai_money', 'ai_reports']::text[];
    $f$
  $q$;
  execute 'revoke all on function public.ai_access_keys() from public, anon';
  execute 'grant execute on function public.ai_access_keys() to authenticated, service_role';

  -- ── Whether an admin may set one row: as in 275, with the Social page for the Social agent ──
  execute $q$
    create or replace function public.admin_may_set_ai(p_org uuid, p_user uuid, p_key text, p_level text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select coalesce(
        p_level in ('use', 'off')
        and p_user is distinct from auth.uid()
        and public.ai_access_role_of(p_org, auth.uid()) = 'admin'
        and public.ai_access_role_of(p_org, p_user) in ('member', 'viewer')
        and case
          -- The AI page and its agents: nothing of the switch is closed for the admin.
          when p_key = any(public.ai_access_keys()) then not exists (
            select 1 from public.org_member_access a
            where a.organization_id = p_org
              and a.user_id = auth.uid()
              and a.level = 'off'
              and a.area in (
                'action_ai',
                p_key,
                case p_key
                  when 'ai_projects' then 'dashboard'
                  when 'ai_sales' then 'crm'
                  when 'ai_email' then 'email'
                  when 'ai_social' then 'social'
                  when 'ai_money' then 'crm'
                  else 'action_ai'
                end,
                case p_key when 'ai_money' then 'crm_invoices' else 'action_ai' end
              )
          )
          -- Buyer groups: on for an admin until closed, with Find leads and the CRM page.
          when p_key = 'crm_buyer_groups' then not exists (
            select 1 from public.org_member_access a
            where a.organization_id = p_org
              and a.user_id = auth.uid()
              and a.level = 'off'
              and a.area in ('crm', 'crm_find_leads', 'crm_buyer_groups')
          )
          -- Payroll tax: an admin has it only when the owner gave it, with HR; Payroll must not be closed.
          when p_key = 'hr_payroll_tax' then
            exists (
              select 1 from public.org_member_access a
              where a.organization_id = p_org and a.user_id = auth.uid()
                and a.area = 'hr_payroll_tax' and a.level in ('use', 'manage')
            )
            and exists (
              select 1 from public.org_member_access a
              where a.organization_id = p_org and a.user_id = auth.uid()
                and a.area = 'hr' and a.level in ('use', 'manage')
            )
            and not exists (
              select 1 from public.org_member_access a
              where a.organization_id = p_org and a.user_id = auth.uid()
                and a.area = 'hr_payroll' and a.level = 'off'
            )
          else false
        end,
        false
      );
    $f$
  $q$;
  execute 'revoke all on function public.admin_may_set_ai(uuid, uuid, text, text) from public, anon';
  execute 'grant execute on function public.admin_may_set_ai(uuid, uuid, text, text) to authenticated, service_role';

end
$do$;

-- Tell the API about the changed functions straight away.
notify pgrst, 'reload schema';

-- ▲▲▲ 291_ai_social_agent.sql ▲▲▲
