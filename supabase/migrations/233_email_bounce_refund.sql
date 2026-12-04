-- 233_email_bounce_refund.sql
-- An email that bounces costs nothing.
--
-- A campaign email is charged a tenth of a credit once the mail server has
-- taken it (the mail worker, ref "email:<message id>"). Some come back minutes
-- or hours later: the inbox scan then writes bounced_at on the message. From
-- that moment the email was not delivered, so what it cost is given back.
--
-- credits_refund (228) gives back what one charge took, once: a bounce that
-- is written twice gives back once, and an email that was never charged gives
-- back nothing. A failure of the credits never stands in the way of writing
-- the bounce down.
--
-- Safe to run more than once. It changes nothing while the outbox (152, 157)
-- or the credits (228) are not there yet.

set search_path = public;

create or replace function public.email_bounce_refund()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.bounced_at is not null and old.bounced_at is null then
    begin
      perform public.credits_refund('email:' || new.id::text);
    exception when others then
      null;
    end;
  end if;
  return new;
end
$$;

revoke all on function public.email_bounce_refund() from public, anon, authenticated;

do $do$
begin
  if to_regclass('public.email_messages') is null
     or to_regprocedure('public.credits_refund(text)') is null
     or not exists (
       select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'email_messages' and column_name = 'bounced_at'
     ) then
    raise notice 'The outbox or the credits are not there yet: nothing was changed. Run this file again later.';
    return;
  end if;
  execute 'drop trigger if exists email_bounce_refund on public.email_messages';
  execute 'create trigger email_bounce_refund after update of bounced_at on public.email_messages for each row execute function public.email_bounce_refund()';
end
$do$;
