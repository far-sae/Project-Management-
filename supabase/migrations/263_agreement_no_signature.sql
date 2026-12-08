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
