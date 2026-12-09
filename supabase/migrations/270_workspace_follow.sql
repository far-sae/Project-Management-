-- 270: the AI page and the Inbox follow the workspace switcher.
--
--   ai_chats.workspace_id       the workspace a chat was started in. The AI
--                               page lists the chats of the workspace the
--                               person is in. A chat from before this file
--                               gets the workspace its answers were made in,
--                               where the AI's use was recorded (auto_usage);
--                               a chat that cannot be placed keeps none and
--                               shows in every workspace.
--   notifications.workspace_id  the workspace a notice belongs to, when it is
--                               about a lead, a deal, a company, a follow-up
--                               or an automation run. The database fills it
--                               in itself from the notice's link, so every
--                               writer (server, mail worker, other SQL) stays
--                               as it is. A notice about a project goes with
--                               its project and a notice about the whole team
--                               (billing, HR, calls) has no workspace: the
--                               page sorts those as before.
--
-- Safe to run more than once. Each part is left alone when its table is not
-- there.

set search_path = public;

-- ── chats ───────────────────────────────────────────────────────────────────

do $$
begin
  if to_regclass('public.ai_chats') is null then
    return;
  end if;

  alter table public.ai_chats
    add column if not exists workspace_id uuid references public.workspaces(workspace_id) on delete set null;
  create index if not exists ai_chats_workspace_idx on public.ai_chats (user_id, workspace_id, updated_at desc);

  -- The chats from before: the workspace most of the chat's answers were made
  -- in. An answer is the AI page's own use by the same person, between the
  -- chat's first and last moment (with a little room for the clock).
  if to_regclass('public.auto_usage') is not null then
    update public.ai_chats c
       set workspace_id = found.workspace_id
      from (
        select distinct on (c2.id) c2.id, u.workspace_id
          from public.ai_chats c2
          join public.auto_usage u
            on u.user_id = c2.user_id
           and u.feature = 'ai_chat'
           and u.created_at >= c2.created_at - interval '1 minute'
           and u.created_at <= c2.updated_at + interval '5 minutes'
          join public.workspaces w on w.workspace_id = u.workspace_id
         where c2.workspace_id is null
         group by c2.id, u.workspace_id
         order by c2.id, count(*) desc, max(u.created_at) desc
      ) found
     where c.id = found.id
       and c.workspace_id is null;
  end if;
end;
$$;

-- ── notices ─────────────────────────────────────────────────────────────────

-- The workspace of what a link points at, or null. Never raises: a notice is
-- written whatever its link is.
create or replace function public.notification_workspace(p_link text)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_part text[];
  v_id uuid;
  v_workspace uuid;
begin
  if p_link is null or p_link not like '/crm/%' then
    return null;
  end if;

  begin
    v_part := regexp_match(p_link, '^/crm/(contacts|deals|companies)/([0-9a-fA-F-]{36})(?:[/?#]|$)');
    if v_part is not null then
      v_id := v_part[2]::uuid;
      if v_part[1] = 'contacts' then
        select workspace_id into v_workspace from public.crm_contacts where id = v_id;
      elsif v_part[1] = 'deals' then
        select workspace_id into v_workspace from public.crm_deals where id = v_id;
      else
        select workspace_id into v_workspace from public.crm_companies where id = v_id;
      end if;
      return v_workspace;
    end if;

    v_part := regexp_match(p_link, '^/crm/tasks\?follow-up=([0-9a-fA-F-]{36})(?:[&#]|$)');
    if v_part is not null then
      select workspace_id into v_workspace from public.crm_tasks where id = v_part[1]::uuid;
      return v_workspace;
    end if;

    v_part := regexp_match(p_link, '^/crm/automation/runs/([0-9a-fA-F-]{36})(?:[/?#]|$)');
    if v_part is not null then
      select workspace_id into v_workspace from public.auto_runs where id = v_part[1]::uuid;
      return v_workspace;
    end if;
  exception when others then
    -- A table that is not there, or an id that is not one.
    return null;
  end;

  return null;
end;
$$;

revoke all on function public.notification_workspace(text) from public, anon, authenticated;
grant execute on function public.notification_workspace(text) to service_role;

do $$
begin
  if to_regclass('public.notifications') is null then
    return;
  end if;

  alter table public.notifications add column if not exists workspace_id uuid;

  -- The notices from before.
  update public.notifications n
     set workspace_id = public.notification_workspace(n.link)
   where n.workspace_id is null
     and n.link like '/crm/%'
     and public.notification_workspace(n.link) is not null;
end;
$$;

create or replace function public.notifications_set_workspace()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.workspace_id is null then
    begin
      new.workspace_id := public.notification_workspace(new.link);
    exception when others then
      new.workspace_id := null;
    end;
  end if;
  return new;
end;
$$;

revoke all on function public.notifications_set_workspace() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.notifications') is null then
    return;
  end if;
  drop trigger if exists notifications_set_workspace on public.notifications;
  create trigger notifications_set_workspace
    before insert on public.notifications
    for each row execute function public.notifications_set_workspace();
end;
$$;
