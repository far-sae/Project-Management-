-- 227_crm_note_attachments.sql
-- Files on CRM notes: pictures, PDFs, documents, any kind of file.
--
-- A note on a lead, a company or a deal could hold words only. A photo of a
-- whiteboard, a signed form or a client's brief had nowhere to go.
--
--   crm_note_attachments   one row for a file on a note: its name, kind, size
--                          and where it is kept
--   crm-files              a private store for the files. They are opened
--                          through links that run out after a few minutes,
--                          never through a public address.
--
-- Who can see and add them: the same people who can see the note (the people
-- of the organisation). A file must be on a note of the same organisation.
-- The rows go with their note; the page takes the files out of the store
-- when it deletes a note.
--
-- Path of a file in the store: <organization_id>/<note_id>/<random>-<file name>
--
-- Safe to run more than once. It changes nothing when the notes table has not
-- been made yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.crm_notes') is null or to_regprocedure('public.is_org_member(uuid)') is null then
    raise notice 'The CRM notes are not there yet: run 144_crm_hub_schema.sql first, then this file again.';
    return;
  end if;

  execute $q$
    create table if not exists public.crm_note_attachments (
      id uuid primary key default gen_random_uuid(),
      note_id uuid not null references public.crm_notes(id) on delete cascade,
      organization_id uuid not null,
      file_name text not null check (char_length(btrim(file_name)) between 1 and 200),
      file_type text not null default 'application/octet-stream' check (char_length(file_type) <= 120),
      file_size bigint not null default 0 check (file_size between 0 and 26214400),
      storage_path text not null check (char_length(storage_path) between 1 and 500),
      uploaded_by uuid default auth.uid(),
      created_at timestamptz not null default now()
    )
  $q$;
  execute 'create index if not exists idx_crm_note_attachments_note on public.crm_note_attachments(note_id, created_at)';
  execute 'create unique index if not exists idx_crm_note_attachments_path on public.crm_note_attachments(storage_path)';

  execute 'alter table public.crm_note_attachments enable row level security';
  execute 'revoke all on public.crm_note_attachments from public, anon';
  execute 'grant select, insert, delete on public.crm_note_attachments to authenticated';
  execute 'grant all on public.crm_note_attachments to service_role';

  execute 'drop policy if exists crm_note_attachments_read on public.crm_note_attachments';
  execute $q$
    create policy crm_note_attachments_read on public.crm_note_attachments for select to authenticated
      using (public.is_org_member(organization_id))
  $q$;

  -- On a note of the same organisation, kept under that organisation's and that note's folder.
  execute 'drop policy if exists crm_note_attachments_add on public.crm_note_attachments';
  execute $q$
    create policy crm_note_attachments_add on public.crm_note_attachments for insert to authenticated
      with check (
        public.is_org_member(organization_id)
        and exists (select 1 from public.crm_notes n where n.id = crm_note_attachments.note_id and n.organization_id = crm_note_attachments.organization_id)
        and storage_path like (organization_id::text || '/' || note_id::text || '/%')
      )
  $q$;

  execute 'drop policy if exists crm_note_attachments_remove on public.crm_note_attachments';
  execute $q$
    create policy crm_note_attachments_remove on public.crm_note_attachments for delete to authenticated
      using (public.is_org_member(organization_id))
  $q$;

  -- The organisation a stored file belongs to, from the first folder of its path. Null for a path that names none.
  execute $q$
    create or replace function public.crm_file_org(p_name text)
    returns uuid
    language sql
    immutable
    as $f$
      select case
        when split_part(p_name, '/', 1) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
          then split_part(p_name, '/', 1)::uuid
        else null
      end
    $f$
  $q$;

  if to_regclass('storage.buckets') is not null and to_regclass('storage.objects') is not null then
    -- Private, 25 MB a file.
    execute $q$
      insert into storage.buckets (id, name, public, file_size_limit)
        values ('crm-files', 'crm-files', false, 26214400)
        on conflict (id) do update set public = false, file_size_limit = 26214400
    $q$;

    execute 'drop policy if exists crm_files_read on storage.objects';
    execute $q$
      create policy crm_files_read on storage.objects for select to authenticated
        using (bucket_id = 'crm-files' and public.is_org_member(public.crm_file_org(name)))
    $q$;
    execute 'drop policy if exists crm_files_write on storage.objects';
    execute $q$
      create policy crm_files_write on storage.objects for insert to authenticated
        with check (bucket_id = 'crm-files' and public.is_org_member(public.crm_file_org(name)))
    $q$;
    execute 'drop policy if exists crm_files_delete on storage.objects';
    execute $q$
      create policy crm_files_delete on storage.objects for delete to authenticated
        using (bucket_id = 'crm-files' and public.is_org_member(public.crm_file_org(name)))
    $q$;
  end if;
end
$do$;

-- Tell the API about the new table straight away.
notify pgrst, 'reload schema';
