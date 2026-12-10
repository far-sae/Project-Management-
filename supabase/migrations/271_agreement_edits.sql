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
