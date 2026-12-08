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
