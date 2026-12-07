-- 248_project_ai.sql
-- The AI assistant of the project pages ("Ask AI"): a person writes what they
-- want done with their tasks, the AI makes a plan, and the page makes the
-- changes after "Yes, do it".
--
--   credit_costs   a price for one plan: 'ai_assistant', 10 credits. A price
--                  already there is left as it is.
--   auto_usage     may also hold the cost of a plan (feature 'project_ai'),
--                  which is how "how often this hour" is counted.
--
-- Safe to run more than once. Changes nothing when credits (228) or
-- automation (187) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.credit_costs') is null then
    raise notice 'Credits (228) are not there yet: no price was added. Run 228_credits.sql first, then this file again.';
    return;
  end if;
  execute $q$
    insert into public.credit_costs (action, credits) values
      ('ai_assistant', 10)
    on conflict (action) do nothing
  $q$;
end
$do$;

do $do$
declare
  c record;
begin
  if to_regclass('public.auto_usage') is null then
    raise notice 'Automation (187) is not there yet: auto_usage was not changed.';
    return;
  end if;
  -- The check on feature (named by Postgres in 187) is replaced by one that also takes 'project_ai'.
  for c in
    select conname from pg_constraint
     where conrelid = 'public.auto_usage'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%feature%'
  loop
    execute format('alter table public.auto_usage drop constraint %I', c.conname);
  end loop;
  execute $q$
    alter table public.auto_usage add constraint auto_usage_feature_check
      -- Every kind known today, also the later ones (253's 'ai_chat'), so running this file again after
      -- them never refuses rows they wrote. 'not valid': only new rows are checked; an old row never stops the file.
      check (feature in ('step', 'web', 'assistant', 'test', 'project_ai', 'ai_chat')) not valid
  $q$;
end
$do$;
