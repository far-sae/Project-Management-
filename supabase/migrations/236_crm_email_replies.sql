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
