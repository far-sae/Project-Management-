-- 239_prospect_triggers.sql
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
