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
