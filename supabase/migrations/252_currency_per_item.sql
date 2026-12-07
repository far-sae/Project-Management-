-- 252_currency_per_item.sql
-- Every money item can be in its own currency.
--
-- The company currency (Settings → Company currency) is now the default for
-- new items. Each deal, service, invoice, billing plan, expense, salary and
-- payslip keeps the currency it was entered in. The app never adds two
-- currencies together: totals are shown as "£4,200 + $1,150".
--
-- What this file does:
--   1. company_currency(org): the company currency the way the app works it
--      out: the one set in the company settings, else the one of the
--      company's country, else US dollars.
--   2. Rows that have no currency yet (deals, services, invoices) get the
--      company currency, so they keep meaning what they mean today even if
--      the company currency is changed later. No amount is changed.
--   3. A new row saved without a currency gets the company currency, not US
--      dollars (deals, services, expenses, salaries, pay runs, payslips).
--   4. A billing plan may be in any three-letter currency, not only eight.
--
-- Safe to run more than once.

-- ---------------------------------------------------------------- 1. company currency

create or replace function public.company_currency(p_org uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_settings jsonb;
  v_country text;
  v_code text;
begin
  select o.settings, o.country into v_settings, v_country
  from public.organizations o
  where o.organization_id = p_org;

  v_code := upper(btrim(coalesce(v_settings->>'currency', '')));
  if v_code ~ '^[A-Z]{3}$' then
    return v_code;
  end if;

  -- The same list as src/lib/countries.ts.
  v_code := case upper(btrim(coalesce(v_country, '')))
      when 'AE' then 'AED' when 'AR' then 'ARS' when 'AT' then 'EUR' when 'AU' then 'AUD' when 'BD' then 'BDT' when 'BE' then 'EUR'
      when 'BR' then 'BRL' when 'CA' then 'CAD' when 'CH' then 'CHF' when 'CL' then 'CLP' when 'CN' then 'CNY' when 'CO' then 'COP'
      when 'CZ' then 'CZK' when 'DE' then 'EUR' when 'DK' then 'DKK' when 'EG' then 'EGP' when 'ES' then 'EUR' when 'FI' then 'EUR'
      when 'FR' then 'EUR' when 'GB' then 'GBP' when 'GR' then 'EUR' when 'HK' then 'HKD' when 'HU' then 'HUF' when 'ID' then 'IDR'
      when 'IE' then 'EUR' when 'IL' then 'ILS' when 'IN' then 'INR' when 'IT' then 'EUR' when 'JP' then 'JPY' when 'KE' then 'KES'
      when 'KR' then 'KRW' when 'KW' then 'KWD' when 'LK' then 'LKR' when 'MA' then 'MAD' when 'MX' then 'MXN' when 'MY' then 'MYR'
      when 'NG' then 'NGN' when 'NL' then 'EUR' when 'NO' then 'NOK' when 'NZ' then 'NZD' when 'PE' then 'PEN' when 'PH' then 'PHP'
      when 'PK' then 'PKR' when 'PL' then 'PLN' when 'PT' then 'EUR' when 'QA' then 'QAR' when 'RO' then 'RON' when 'RU' then 'RUB'
      when 'SA' then 'SAR' when 'SE' then 'SEK' when 'SG' then 'SGD' when 'TH' then 'THB' when 'TR' then 'TRY' when 'TW' then 'TWD'
      when 'UA' then 'UAH' when 'US' then 'USD' when 'VN' then 'VND' when 'ZA' then 'ZAR'
      else null
    end;
  return coalesce(v_code, 'USD');
end;
$$;

comment on function public.company_currency(uuid) is
  'The company currency: settings.currency, else the currency of the company''s country, else USD. The default for new money items.';

revoke all on function public.company_currency(uuid) from public;
revoke all on function public.company_currency(uuid) from anon;
grant execute on function public.company_currency(uuid) to authenticated, service_role;

-- A row saved without a currency gets the company currency.
create or replace function public.fill_company_currency()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.currency is null or btrim(new.currency) = '' then
    new.currency := public.company_currency(new.organization_id);
  else
    new.currency := upper(btrim(new.currency));
  end if;
  return new;
end;
$$;

revoke all on function public.fill_company_currency() from public;
revoke all on function public.fill_company_currency() from anon;

-- ---------------------------------------------------------------- 2 and 3. each table

do $$
declare
  t text;
begin
  foreach t in array array['crm_deals', 'crm_client_accounts', 'expenses', 'employee_profiles', 'payroll_runs', 'payroll_items']
  loop
    if to_regclass('public.' || t) is null or not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = t and column_name = 'currency'
    ) then
      continue;
    end if;

    -- Old rows without a currency: the company currency. Amounts stay as they are.
    -- Only the currency is filled in, so the table's own checks are switched off
    -- for this one step: an old row that a check would refuse for another reason
    -- (a deal linked to a lead of another workspace) must not stop the file.
    -- (The same is done in 204. If anything fails, all of it is undone.)
    execute format('alter table public.%I disable trigger user', t);
    execute format(
      'update public.%I set currency = public.company_currency(organization_id) where currency is null or btrim(currency) = %L',
      t, '');
    execute format('alter table public.%I enable trigger user', t);

    -- New rows without a currency: the company currency, not a fixed default.
    execute format('drop trigger if exists %I on public.%I', t || '_company_currency', t);
    execute format(
      'create trigger %I before insert or update of currency on public.%I for each row execute function public.fill_company_currency()',
      t || '_company_currency', t);
    execute format('alter table public.%I alter column currency drop default', t);
  end loop;
end $$;

-- Invoices belong to a workspace; the workspace belongs to the company.
do $$
begin
  if to_regclass('public.sr_invoices') is not null and to_regclass('public.workspaces') is not null then
    alter table public.sr_invoices disable trigger user;
    update public.sr_invoices i
       set currency = public.company_currency(w.organization_id)
      from public.workspaces w
     where w.workspace_id = i.workspace_id
       and (i.currency is null or btrim(i.currency) = '');
    alter table public.sr_invoices enable trigger user;
  end if;
end $$;

-- ---------------------------------------------------------------- 4. billing plans in any currency

do $$
begin
  if to_regclass('public.sr_projects') is not null then
    alter table public.sr_projects drop constraint if exists sr_projects_currency_check;
    if not exists (
      select 1 from pg_constraint
      where conname = 'sr_projects_currency_code'
        and conrelid = 'public.sr_projects'::regclass
    ) then
      alter table public.sr_projects
        add constraint sr_projects_currency_code check (currency ~ '^[A-Z]{3}$');
    end if;
  end if;
end $$;

-- The API learns the change at once.
notify pgrst, 'reload schema';
