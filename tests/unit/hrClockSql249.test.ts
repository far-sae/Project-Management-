// @vitest-environment node
// supabase/migrations/249_hr_clock_safe.sql, read as text (the owner runs it by
// hand). The clock takes the server's time, one shift is open per person, no
// member can write hours of their own, a fix by the owner has limits and a
// reason, and every fix is kept.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const raw = readFileSync(resolve(process.cwd(), 'supabase/migrations/249_hr_clock_safe.sql'), 'utf8');
const code = raw
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n');
const flat = code.replace(/\s+/g, ' ').toLowerCase();

/** The body of one function, from its "create or replace function" to the end of its $$ block. */
const fn = (name: string) => {
  const start = flat.indexOf(`create or replace function public.${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  const open = flat.indexOf('$$', start);
  const close = flat.indexOf('$$', open + 2);
  return { head: flat.slice(start, open), body: flat.slice(open, close) };
};

describe('migration 249: a safe clock', () => {
  it('says in plain words what it does and that it is safe to run again', () => {
    const head = raw.slice(0, 2500).toLowerCase();
    expect(head).toContain('safe to run more than once');
    expect(head).toContain('server');
  });

  it('can be run twice', () => {
    expect(flat).not.toMatch(/create table (?!if not exists)/);
    expect(flat).not.toMatch(/create (unique )?index (?!if not exists)/);
    expect(flat).not.toMatch(/create function /);
    for (const m of flat.matchAll(/create policy (\w+) on (public\.\w+)/g)) {
      expect(flat, m[1]).toContain(`drop policy if exists ${m[1]} on ${m[2]}`);
    }
    for (const m of flat.matchAll(/create trigger (\w+) /g)) {
      expect(flat, m[1]).toContain(`drop trigger if exists ${m[1]} `);
    }
    expect(flat.trim().endsWith("notify pgrst, 'reload schema';")).toBe(true);
  });

  it('allows one open shift per person in a team', () => {
    expect(flat).toMatch(/create unique index if not exists \w+ on public\.time_entries \(organization_id, user_id\) where clocked_out_at is null/);
  });

  it('clocks in with the server time, for a member of the team only, and gives back a shift that is open', () => {
    const { head, body } = fn('hr_clock_in');
    expect(head).toContain('security definer');
    expect(head).toContain('set search_path = public');
    expect(body).toContain('is_org_member(p_org)');
    expect(body).toContain('now()');
    expect(body).toContain('already_open');
    expect(head).not.toMatch(/timestamptz/);
  });

  it('clocks out with the server time, only the person\'s own shift', () => {
    const { head, body } = fn('hr_clock_out');
    expect(head).toContain('security definer');
    expect(body).toContain('auth.uid()');
    expect(body).toContain('clocked_out_at = now()');
    expect(head).not.toMatch(/timestamptz/);
  });

  it('lets only the owner or HR "manage" fix a shift, never into the future, never before it starts, at most 24 hours, with a reason, and keeps the change', () => {
    const { head, body } = fn('hr_fix_time_entry');
    expect(head).toContain('security definer');
    expect(body).toContain('is_org_owner(');
    expect(body).toContain("has_hr_access(");
    expect(body).toContain("'manage'");
    expect(body).toContain('> now()');
    expect(body).toContain("interval '24 hours'");
    expect(body).toContain('please say why you are changing the time.');
    expect(body).toContain('a shift cannot end in the future.');
    expect(body).toContain('a shift must end after it starts.');
    expect(body).toContain('a shift can be 24 hours at most.');
    expect(body).toContain('insert into public.time_entry_changes');
  });

  it('takes away the ways a member wrote their own hours', () => {
    expect(flat).toContain('drop policy if exists "members_clock_in_own" on public.time_entries');
    expect(flat).toContain('drop policy if exists "members_clock_out_own_open" on public.time_entries');
    // No new policy lets a signed-in person insert a shift.
    expect(flat).not.toMatch(/create policy \w+ on public\.time_entries for insert/);
  });

  it('refuses a time written straight from the app, also by the owner', () => {
    const { body } = fn('hr_time_entries_guard');
    expect(body).toMatch(/current_user in \('authenticated', 'anon'\)/);
    expect(body).toContain("tg_op = 'insert'");
    expect(body).toContain('clocked_in_at');
    expect(body).toContain('clocked_out_at');
    expect(flat).toMatch(/create trigger hr_time_entries_guard before insert or update on public\.time_entries/);
    // The older trigger that let a member set their own clock-out is gone.
    expect(flat).toContain('drop trigger if exists enforce_clock_out_only_update on public.time_entries');
  });

  it('keeps every change in a table nobody can write to from the app', () => {
    expect(flat).toContain('create table if not exists public.time_entry_changes');
    for (const col of ['changed_by', 'changed_by_name', 'changed_at', 'old_clocked_in_at', 'new_clocked_in_at', 'old_clocked_out_at', 'new_clocked_out_at', 'reason']) {
      expect(flat, col).toMatch(new RegExp(`create table if not exists public\\.time_entry_changes \\([^;]*\\b${col}\\b`));
    }
    expect(flat).toContain('alter table public.time_entry_changes enable row level security');
    expect(flat).toContain('revoke all on public.time_entry_changes from public, anon, authenticated');
    expect(flat).toContain('grant select on public.time_entry_changes to authenticated');
    expect(flat).not.toMatch(/create policy \w+ on public\.time_entry_changes for (insert|update|delete|all)/);
  });

  it('lets only signed-in people run the functions', () => {
    for (const name of ['hr_clock_in', 'hr_clock_out', 'hr_fix_time_entry']) {
      expect(flat, name).toMatch(new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon`));
      expect(flat, name).toMatch(new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated`));
    }
  });

  it('closes nobody\'s shift: no job and no time limit on an open shift', () => {
    expect(flat).not.toContain('cron.schedule');
    expect(flat).not.toContain('close_stale_time_entries(');
  });
});
