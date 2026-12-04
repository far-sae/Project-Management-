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
