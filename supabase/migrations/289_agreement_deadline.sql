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
