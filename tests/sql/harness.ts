// A real Postgres in memory, set up the way the hosted database is, so the
// database files of this repo can be run and tested for what they do (not
// only for what they say).
//
// What is copied from the hosted database: the three roles the browser and the
// server come in as, `auth.uid()`, the handful of tables the files lean on, and
// the default grants that give every new table and function to the browser's
// roles (which is why the files have to take them away again).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

const BASE = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;

  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;

  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

  create table public.organizations (
    organization_id uuid primary key, owner_id uuid, name text,
    members jsonb not null default '[]'::jsonb, created_at timestamptz not null default now()
  );
  create table public.workspaces (workspace_id uuid primary key, organization_id uuid, name text);
  create table public.user_profiles (id uuid primary key, organization_id text);
  create table public.subscriptions (
    user_id uuid not null unique, status text, plan text, billing_cycle text,
    stripe_customer_id text, stripe_subscription_id text,
    current_period_start timestamptz, current_period_end timestamptz,
    cancel_at_period_end boolean default false,
    trial_starts_at timestamptz, trial_ends_at timestamptz,
    extra_seats integer not null default 0,
    created_at timestamptz default now(), updated_at timestamptz default now()
  );

  -- The tables people and things are added to, as far as the plan limits look at them.
  create table public.invitations (
    invitation_id uuid primary key default gen_random_uuid(), organization_id uuid, project_id uuid,
    email text, role text, status text default 'pending', token text, expires_at timestamptz, created_at timestamptz default now()
  );
  create table public.projects (
    project_id uuid primary key default gen_random_uuid(), organization_id uuid, workspace_id uuid, name text, owner_id uuid
  );
  create table public.email_accounts (id uuid primary key default gen_random_uuid(), organization_id uuid not null, label text);
  create table public.notifications (
    id uuid primary key default gen_random_uuid(), user_id uuid, type text, title text, message text,
    read boolean default false, link text, created_at timestamptz default now()
  );

  -- As 002 and 040 left the subscriptions table.
  alter table public.subscriptions enable row level security;
  create policy "Users can read own subscription" on public.subscriptions for select using (auth.uid() = user_id::uuid);
  create policy "Users can insert own subscription" on public.subscriptions for insert with check (auth.uid() = user_id::uuid);
  create policy "Users can update own subscription" on public.subscriptions for update using (auth.uid() = user_id::uuid);
  create policy "Org members can read owner subscription" on public.subscriptions for select to authenticated using (
    exists (
      select 1 from public.organizations o
      where o.owner_id = subscriptions.user_id
        and (o.owner_id = auth.uid() or exists (
          select 1 from jsonb_array_elements(coalesce(o.members, '[]'::jsonb)) m where (m->>'userId')::uuid = auth.uid()
        ))
    )
  );
`;

const migration = (name: string): string => readFileSync(join(process.cwd(), 'supabase', 'migrations', name), 'utf8');

/**
 * A fresh database with the named files of supabase/migrations run in order,
 * twice: every file says it is safe to run more than once, and here it is.
 */
export async function openDb(...files: string[]): Promise<PGlite> {
  return openDbWith('', ...files);
}

/**
 * Supabase Storage as far as the files lean on it: the buckets and the files in
 * them, with row level security on, as the hosted database has it. Not in BASE,
 * so files that skip storage when it is not there keep doing so in other tests.
 */
export const STORAGE = `
  create schema if not exists storage;
  create table if not exists storage.buckets (
    id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now()
  );
  create table if not exists storage.objects (
    id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
    name text not null, owner uuid, created_at timestamptz default now(), unique (bucket_id, name)
  );
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, update, delete on storage.objects to authenticated;
  grant select on storage.buckets to anon, authenticated;
  grant all on storage.objects, storage.buckets to service_role;
`;

/** Like openDb, with some SQL (STORAGE, say) run after the base and before the files. */
export async function openDbWith(prelude: string, ...files: string[]): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(BASE);
  if (prelude) await db.exec(prelude);
  for (let round = 0; round < 2; round++) for (const file of files) await db.exec(migration(file));
  return db;
}

/** Runs a file again (for "a second run changes nothing" tests). */
export const runFile = (db: PGlite, name: string): Promise<unknown> => db.exec(migration(name));

async function asRole<T>(db: PGlite, role: string, subject: string, fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}; select set_config('request.jwt.claim.sub', '${subject}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false);`);
  }
}

const UUID = /^[0-9a-f-]{36}$/i;

/** What a signed-in person's browser can do. */
export function asUser<T>(db: PGlite, userId: string, fn: () => Promise<T>): Promise<T> {
  if (!UUID.test(userId)) throw new Error('asUser needs a uuid');
  return asRole(db, 'authenticated', userId, fn);
}

/** What the server (the service key) can do. */
export const asService = <T>(db: PGlite, fn: () => Promise<T>): Promise<T> => asRole(db, 'service_role', '', fn);

/** The first column of the first row. */
export async function one<T = unknown>(db: PGlite, sql: string, params: unknown[] = []): Promise<T> {
  const r = await db.query<Record<string, T>>(sql, params);
  const row = r.rows[0];
  return row ? (Object.values(row)[0] as T) : (undefined as T);
}
