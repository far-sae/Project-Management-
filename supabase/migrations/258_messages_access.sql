-- 258_messages_access.sql
-- Who may send a one-to-one message (the round Messages button), as the owner
-- chooses on the Team page, "Pages", for one person:
--
--   'messages'         Messages on or off. Off: the person sends no direct
--                      messages. A row 'off' closes it; no row: on.
--   'messages_anyone'  Who they can message. Open: everyone in the team.
--                      Closed: only people who are on a project with them.
--                      A member and an admin are open until a row says 'off'.
--                      A viewer (a client) is closed until a row says 'use'.
--
-- The same keys are in src/lib/memberAccess.ts (ACCESS_PARTS) and the screens
-- follow them; this file makes the database refuse the rest:
--
--   1. org_role_of(organisation, person): 'owner', or the person's role in the
--      team when they are active in it, else null. For the functions below
--      only: the browser cannot call it.
--
--   2. access_part_open(organisation, person, key): whether a part is open for
--      that person, as above (also 'action_ai' and 'project_ai', which a viewer
--      does not have until the owner gives them). For the functions below only.
--
--   3. may_message(organisation, recipient): true when the signed-in person
--      may write to the recipient in that team: both are in the team; the
--      owner always may; else Messages must be on, and either "everyone" is
--      open or the two share a project of that team.
--
--   4. A message without its team gets the team the two are both in (the
--      oldest one), so the rule above always has a team to look at.
--
--   5. A RESTRICTIVE insert policy on direct_messages: a message is only kept
--      when may_message says yes. It takes away and never gives: the older
--      policy (033) still asks that the sender is the person signed in.
--      Reading, marking read and the conversations already there are not
--      changed: a person still reads their own conversations.
--
-- Safe to run more than once. It changes nothing when the tables it needs
-- (033 direct messages, 213/214 people's pages) are not there yet. No check
-- constraint is touched.

set search_path = public;

do $do$
begin
  if to_regclass('public.direct_messages') is null
     or to_regclass('public.org_member_access') is null
     or to_regclass('public.organizations') is null
     or to_regclass('public.projects') is null then
    raise notice 'Direct messages (033) or people''s pages (213, 214) are not there yet: run them first, then this file again.';
    return;
  end if;

  -- ── 1. The role of one person in one team ─────────────────────────────────
  execute $q$
    create or replace function public.org_role_of(p_org uuid, p_user uuid)
    returns text
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select case
        when o.owner_id = p_user then 'owner'
        else (
          select m->>'role'
          from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m
          where coalesce(m->>'userId', m->>'user_id') = p_user::text
            and coalesce(m->>'status', 'active') = 'active'
          limit 1
        )
      end
      from public.organizations o
      where o.organization_id = p_org;
    $f$
  $q$;
  execute 'revoke all on function public.org_role_of(uuid, uuid) from public, anon, authenticated';
  execute 'grant execute on function public.org_role_of(uuid, uuid) to service_role';

  -- ── 2. One part, for one person, by their role ────────────────────────────
  execute $q$
    create or replace function public.access_part_open(p_org uuid, p_user uuid, p_key text)
    returns boolean
    language sql
    stable
    security definer
    set search_path = public
    as $f$
      select case
        when r.role is null then false
        when r.role = 'owner' then true
        -- A viewer has these only when the owner gives them.
        when r.role = 'viewer' and p_key in ('messages_anyone', 'action_ai', 'project_ai') then exists (
          select 1 from public.org_member_access a
          where a.organization_id = p_org and a.user_id = p_user and a.area = p_key and a.level in ('use', 'manage')
        )
        else not exists (
          select 1 from public.org_member_access a
          where a.organization_id = p_org and a.user_id = p_user and a.area = p_key and a.level = 'off'
        )
      end
      from (select public.org_role_of(p_org, p_user) as role) r;
    $f$
  $q$;
  execute 'revoke all on function public.access_part_open(uuid, uuid, text) from public, anon, authenticated';
  execute 'grant execute on function public.access_part_open(uuid, uuid, text) to service_role';

  -- ── 3. May the signed-in person write to this one? ────────────────────────
  execute $q$
    create or replace function public.may_message(p_org uuid, p_recipient uuid)
    returns boolean
    language plpgsql
    stable
    security definer
    set search_path = public
    as $f$
    declare
      me uuid := auth.uid();
      my_role text;
    begin
      if me is null or p_org is null or p_recipient is null or p_recipient = me then
        return false;
      end if;
      my_role := public.org_role_of(p_org, me);
      if my_role is null or public.org_role_of(p_org, p_recipient) is null then
        return false;
      end if;
      if my_role = 'owner' then
        return true;
      end if;
      if not public.access_part_open(p_org, me, 'messages') then
        return false;
      end if;
      if public.access_part_open(p_org, me, 'messages_anyone') then
        return true;
      end if;
      -- Only people in their projects: a project of this team that both are on.
      return exists (
        select 1 from public.projects p
        where p.organization_id = p_org
          and (p.owner_id = me or exists (
            select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
            where coalesce(m->>'userId', m->>'user_id') = me::text
          ))
          and (p.owner_id = p_recipient or exists (
            select 1 from jsonb_array_elements(coalesce(p.members, '[]'::jsonb)) m
            where coalesce(m->>'userId', m->>'user_id') = p_recipient::text
          ))
      );
    end;
    $f$
  $q$;
  execute 'revoke all on function public.may_message(uuid, uuid) from public, anon';
  execute 'grant execute on function public.may_message(uuid, uuid) to authenticated, service_role';

  -- ── 4. A message without its team gets the one the two are both in ────────
  execute $q$
    create or replace function public.direct_messages_fill_org()
    returns trigger
    language plpgsql
    security definer
    set search_path = public
    as $f$
    begin
      if new.organization_id is null then
        select o.organization_id into new.organization_id
        from public.organizations o
        where (o.owner_id = new.sender_id
               or o.members @> jsonb_build_array(jsonb_build_object('userId', new.sender_id::text)))
          and public.org_role_of(o.organization_id, new.sender_id) is not null
          and public.org_role_of(o.organization_id, new.recipient_id) is not null
        order by o.created_at
        limit 1;
      end if;
      return new;
    end;
    $f$
  $q$;
  execute 'revoke all on function public.direct_messages_fill_org() from public, anon, authenticated';
  execute 'drop trigger if exists direct_messages_fill_org on public.direct_messages';
  execute 'create trigger direct_messages_fill_org before insert on public.direct_messages for each row execute function public.direct_messages_fill_org()';

  -- ── 5. A message is kept only when the sender may write to that person ─────
  execute 'drop policy if exists direct_messages_may_message on public.direct_messages';
  execute $q$
    create policy direct_messages_may_message on public.direct_messages
      as restrictive for insert to authenticated
      with check (public.may_message(organization_id, recipient_id))
  $q$;
end
$do$;

-- Tell the API about the new functions and policy straight away.
notify pgrst, 'reload schema';
