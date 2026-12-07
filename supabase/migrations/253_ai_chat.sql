-- 253_ai_chat.sql
-- The AI page (/ai): a chat with AI agents, like Claude's own. Each agent knows
-- one part of the app (projects, sales, email, HR, money, reports). It answers,
-- and when something should change it shows a plan first; the page makes the
-- ticked changes only after "Yes, do it", with the person's own sign-in.
--
--   ai_chats           one row per chat: whose it is, its title. Private to the
--                      person who made it: nobody else reads, renames or
--                      deletes it (not the owner of the team either).
--   ai_chat_messages   the messages of a chat: what the person wrote, and what
--                      the agents answered (their steps, plan and result in
--                      `payload`). Private in the same way.
--   credit_costs       'ai_chat', 5 credits: one answer of an agent that only
--                      answers (Reports). An agent that may plan changes costs
--                      'ai_assistant' (10, from 248). A price already there is
--                      left as it is.
--   auto_usage         may also hold the cost of an answer (feature 'ai_chat'),
--                      which is how "how often this hour" is counted.
--
-- Safe to run more than once. The prices and the usage are left alone when
-- credits (228) or automation (187) are not there yet.

set search_path = public;

-- ── the chats ───────────────────────────────────────────────────────────────

create table if not exists public.ai_chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  organization_id uuid references public.organizations(organization_id) on delete cascade,
  title text not null default 'New chat' check (char_length(title) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_chats_user_idx on public.ai_chats (user_id, updated_at desc);

create table if not exists public.ai_chat_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.ai_chats(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null default '' check (char_length(content) <= 30000),
  payload jsonb not null default '{}'::jsonb check (pg_column_size(payload) <= 1000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_chat_messages_chat_idx on public.ai_chat_messages (chat_id, created_at);

-- Only the person, through their own sign-in. The browser's anon key gets nothing.
alter table public.ai_chats enable row level security;
alter table public.ai_chat_messages enable row level security;
revoke all on public.ai_chats from anon;
revoke all on public.ai_chat_messages from anon;
grant select, insert, update, delete on public.ai_chats to authenticated;
grant select, insert, update, delete on public.ai_chat_messages to authenticated;
grant all on public.ai_chats to service_role;
grant all on public.ai_chat_messages to service_role;

drop policy if exists ai_chats_own on public.ai_chats;
create policy ai_chats_own on public.ai_chats for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists ai_chat_messages_own on public.ai_chat_messages;
create policy ai_chat_messages_own on public.ai_chat_messages for all to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.ai_chats c where c.id = chat_id and c.user_id = auth.uid())
  );

-- A new message brings its chat to the top of the list.
create or replace function public.ai_chat_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.ai_chats set updated_at = now() where id = new.chat_id;
  return new;
end;
$$;
revoke all on function public.ai_chat_touch() from public, anon, authenticated;

drop trigger if exists ai_chat_messages_touch on public.ai_chat_messages;
create trigger ai_chat_messages_touch
  after insert on public.ai_chat_messages
  for each row execute function public.ai_chat_touch();

-- ── the price of an answer ──────────────────────────────────────────────────

do $do$
begin
  if to_regclass('public.credit_costs') is null then
    raise notice 'Credits (228) are not there yet: no price was added. Run 228_credits.sql first, then this file again.';
    return;
  end if;
  execute $q$
    insert into public.credit_costs (action, credits) values
      ('ai_chat', 5)
    on conflict (action) do nothing
  $q$;
end
$do$;

-- ── recording the AI use ────────────────────────────────────────────────────

do $do$
declare
  c record;
begin
  if to_regclass('public.auto_usage') is null then
    raise notice 'Automation (187) is not there yet: auto_usage was not changed.';
    return;
  end if;
  -- The check on feature is replaced by one that also takes 'ai_chat' (and everything 248 took).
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
