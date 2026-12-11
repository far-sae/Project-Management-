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
