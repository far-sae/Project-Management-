// @vitest-environment node
// Two-factor held by the database (269_two_factor_in_database.sql): a person
// who switched two-factor on reads and writes only in a session where the
// code was given. Everybody else, and the server, are as before.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, openDbWith } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const SAM = '55555555-5555-4555-8555-555555555555'; // two-factor on
const DANA = '66666666-6666-4666-8666-666666666666'; // no two-factor
const TOM = '22222222-2222-4222-8222-222222222222'; // started setting it up, never finished

// What Supabase has that the harness does not: the session's claims and the table of authenticators.
// And one table of the app with row rules: everybody signed in may read and write their own notes.
const PRELUDE = `
  create function auth.jwt() returns jsonb language sql stable
    as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb) $$;
  grant execute on function auth.jwt() to anon, authenticated, service_role;
  create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid not null, status text not null);
  create table public.notes (id uuid primary key default gen_random_uuid(), user_id uuid not null, body text);
  alter table public.notes enable row level security;
  create policy "own notes" on public.notes for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
  create table public.open_list (id int primary key);
`;

async function world(): Promise<PGlite> {
  const db = await openDbWith(PRELUDE, '269_two_factor_in_database.sql');
  await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified'), ($2, 'unverified')`, [SAM, TOM]);
  await db.query(`insert into public.notes (user_id, body) values ($1, 'Sam''s note'), ($2, 'Dana''s note'), ($3, 'Tom''s note')`, [SAM, DANA, TOM]);
  return db;
}

/** What a signed-in person's browser can do, in a session where the code was given (aal2) or was not (aal1). */
async function as<T>(db: PGlite, userId: string, level: 'aal1' | 'aal2', fn: () => Promise<T>): Promise<T> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false); select set_config('request.jwt.claims', '{"aal":"${level}"}', false);`);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role; select set_config('request.jwt.claim.sub', '', false); select set_config('request.jwt.claims', '', false);`);
  }
}
const bodies = async (db: PGlite) => (await db.query<{ body: string }>(`select body from notes order by body`)).rows.map((r) => r.body);

describe('two-factor in the database', () => {
  it('lets a person with two-factor read only after the code was given', async () => {
    const db = await world();
    expect(await as(db, SAM, 'aal1', () => bodies(db))).toEqual([]);
    expect(await as(db, SAM, 'aal2', () => bodies(db))).toEqual(["Sam's note"]);
  });

  it('lets them write only after the code was given', async () => {
    const db = await world();
    await expect(as(db, SAM, 'aal1', () => db.query(`insert into notes (user_id, body) values ($1, 'sneaked in')`, [SAM]))).rejects.toThrow(/row-level security/);
    await as(db, SAM, 'aal1', () => db.query(`update notes set body = 'changed' where user_id = $1`, [SAM]));
    await as(db, SAM, 'aal1', () => db.query(`delete from notes where user_id = $1`, [SAM]));
    expect(await as(db, SAM, 'aal2', () => bodies(db))).toEqual(["Sam's note"]);
    await as(db, SAM, 'aal2', () => db.query(`insert into notes (user_id, body) values ($1, 'A second note')`, [SAM]));
    expect(await as(db, SAM, 'aal2', () => bodies(db))).toEqual(['A second note', "Sam's note"]);
  });

  it('does not change a person without two-factor, or one who never finished setting it up', async () => {
    const db = await world();
    expect(await as(db, DANA, 'aal1', () => bodies(db))).toEqual(["Dana's note"]);
    expect(await as(db, TOM, 'aal1', () => bodies(db))).toEqual(["Tom's note"]);
    await as(db, DANA, 'aal1', () => db.query(`insert into notes (user_id, body) values ($1, 'Another')`, [DANA]));
  });

  it('does not change the server', async () => {
    const db = await world();
    expect(await asService(db, () => bodies(db))).toEqual(["Dana's note", "Sam's note", "Tom's note"]);
  });

  it('is on every table that has row rules, also one made later once the rule is applied again', async () => {
    const db = await world();
    const withRule = async () => (await db.query<{ tablename: string }>(`select tablename from pg_policies where schemaname = 'public' and policyname = 'two_factor_required' order by tablename`)).rows.map((r) => r.tablename);
    expect(await withRule()).toContain('notes');
    // A table without row rules is left alone.
    expect(await withRule()).not.toContain('open_list');
    await db.exec(`create table public.later (id int primary key, user_id uuid); alter table public.later enable row level security;
      create policy "own" on public.later for all to authenticated using (user_id = auth.uid());`);
    expect(await withRule()).not.toContain('later');
    await db.query(`select public.apply_two_factor_rule()`);
    expect(await withRule()).toContain('later');
    // A browser cannot run it.
    await expect(as(db, DANA, 'aal1', () => db.query(`select public.apply_two_factor_rule()`))).rejects.toThrow(/permission denied/);
  });
});
