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
