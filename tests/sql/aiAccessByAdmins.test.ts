// @vitest-environment node
// Who may set the AI switches on Team -> Pages (262): the owner, everything;
// an admin, only the AI keys, only 'use' or 'off', only for a member or a
// viewer, and only switches the admin has themselves. Every other row stays
// the owner's (242).
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111'; // Olivia, the owner
const DANA = '22222222-2222-4222-8222-222222222222'; // Dana: an admin
const RAJ = '33333333-3333-4333-8333-333333333333'; // Raj: another admin, CRM closed for him
const TOM = '44444444-4444-4444-8444-444444444444'; // Tom Okafor: a member
const VIC = '55555555-5555-4555-8555-555555555555'; // Vic: a viewer
const STRANGER = '66666666-6666-4666-8666-666666666666'; // not in the team
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ORG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const FILES = ['036_time_tracking_and_expenses.sql', '213_member_access.sql', '214_member_page_access.sql', '242_owner_controls_access.sql', '262_ai_access_by_admins.sql'];

async function team(): Promise<PGlite> {
  const db = await openDb(...FILES);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      { userId: OWNER, role: 'owner', status: 'active' },
      { userId: DANA, role: 'admin', status: 'active' },
      { userId: RAJ, role: 'admin', status: 'active' },
      { userId: TOM, role: 'member', status: 'active' },
      { userId: VIC, role: 'viewer', status: 'active' },
    ]),
  ]);
  // Tom is a member in another team too, where Dana is nobody.
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Side job', $3::jsonb)`, [
    OTHER_ORG, STRANGER, JSON.stringify([{ userId: TOM, role: 'member', status: 'active' }]),
  ]);
  // The owner closed the CRM for Raj.
  await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'crm', 'off')`, [ORG, RAJ]);
  return db;
}

const set = async (db: PGlite, who: string, user: string, area: string, level = 'use', org = ORG): Promise<boolean> => {
  try {
    await asUser(db, who, () => db.query(
      `insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, $3, $4)
       on conflict (organization_id, user_id, area) do update set level = excluded.level`,
      [org, user, area, level],
    ));
    return true;
  } catch {
    return false;
  }
};
const levelOf = (db: PGlite, user: string, area: string, org = ORG) =>
  one<string | undefined>(db, `select level from org_member_access where organization_id = $1 and user_id = $2 and area = $3`, [org, user, area]);
const take = (db: PGlite, who: string, user: string, area: string) =>
  asUser(db, who, () => db.query(`delete from org_member_access where organization_id = $1 and user_id = $2 and area = $3`, [ORG, user, area]));

describe('the AI switches, set by an admin', () => {
  let db: PGlite;
  beforeAll(async () => { db = await team(); });

  it('the file can be run again', async () => {
    await runFile(db, '262_ai_access_by_admins.sql');
    await runFile(db, '262_ai_access_by_admins.sql');
    expect(await one(db, `select count(*)::int from pg_policies where tablename = 'org_member_access' and policyname like 'org_member_access_ai_admin_%'`)).toBe(3);
    expect(await one(db, `select array_length(public.ai_access_keys(), 1)`)).toBe(7);
  });

  it('an admin gives a member the AI page and one agent, and takes it away again', async () => {
    expect(await set(db, DANA, TOM, 'action_ai')).toBe(true);
    expect(await set(db, DANA, TOM, 'ai_email')).toBe(true);
    expect(await levelOf(db, TOM, 'ai_email')).toBe('use');
    expect(await set(db, DANA, TOM, 'ai_email', 'off')).toBe(true);
    expect(await levelOf(db, TOM, 'ai_email')).toBe('off');
    await take(db, DANA, TOM, 'ai_email');
    expect(await levelOf(db, TOM, 'ai_email')).toBeUndefined();
  });

  it('an admin gives a viewer an agent', async () => {
    expect(await set(db, DANA, VIC, 'ai_reports')).toBe(true);
    expect(await levelOf(db, VIC, 'ai_reports')).toBe('use');
  });

  it('an admin cannot set the AI of another admin, the owner, or themselves', async () => {
    expect(await set(db, DANA, RAJ, 'action_ai', 'off')).toBe(false);
    expect(await set(db, DANA, OWNER, 'action_ai', 'off')).toBe(false);
    expect(await set(db, DANA, DANA, 'ai_money')).toBe(false);
    expect(await levelOf(db, RAJ, 'action_ai')).toBeUndefined();
  });

  it('an admin cannot set any other row, nor "manage"', async () => {
    expect(await set(db, DANA, TOM, 'crm')).toBe(false);
    expect(await set(db, DANA, TOM, 'action_delete', 'off')).toBe(false);
    expect(await set(db, DANA, TOM, 'project_ai')).toBe(false);
    expect(await set(db, DANA, TOM, 'ai_sales', 'manage')).toBe(false);
    expect(await levelOf(db, TOM, 'crm')).toBeUndefined();
    // Nor take away a row that is not an AI switch.
    await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'workload', 'use')`, [ORG, TOM]);
    await take(db, DANA, TOM, 'workload');
    expect(await levelOf(db, TOM, 'workload')).toBe('use');
  });

  it('an admin cannot give a switch they do not have: Raj has no CRM, so no Sales or Money', async () => {
    expect(await set(db, RAJ, TOM, 'ai_sales')).toBe(false);
    expect(await set(db, RAJ, TOM, 'ai_money')).toBe(false);
    expect(await set(db, RAJ, TOM, 'ai_reports')).toBe(true);
    // The owner closes the AI page for Raj: he can give nothing of the AI.
    await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'action_ai', 'off')`, [ORG, RAJ]);
    expect(await set(db, RAJ, TOM, 'ai_hr')).toBe(false);
  });

  it('an admin cannot set anything in a team where they are not an admin', async () => {
    expect(await set(db, DANA, TOM, 'action_ai', 'use', OTHER_ORG)).toBe(false);
    expect(await levelOf(db, TOM, 'action_ai', OTHER_ORG)).toBeUndefined();
  });

  it('a member or a viewer cannot set anything, not even their own AI', async () => {
    expect(await set(db, TOM, TOM, 'ai_projects')).toBe(false);
    expect(await set(db, TOM, VIC, 'ai_projects')).toBe(false);
    expect(await set(db, VIC, VIC, 'action_ai')).toBe(false);
  });

  it('the owner still sets every row, for anybody', async () => {
    expect(await set(db, OWNER, TOM, 'crm')).toBe(true);
    expect(await set(db, OWNER, RAJ, 'action_ai', 'off')).toBe(true);
    expect(await set(db, OWNER, DANA, 'ai_money', 'off')).toBe(true);
    expect(await set(db, OWNER, TOM, 'ai_sales')).toBe(true);
  });
});
