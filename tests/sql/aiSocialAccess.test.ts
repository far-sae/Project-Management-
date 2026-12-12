// @vitest-environment node
// The Social agent's switch, "AI · Social" (291): an admin may give it to a
// member or a viewer, or take it away, only when the admin has it and the
// Social page themselves. Everything else stays as 262 and 275 made it.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111'; // the owner of Kestrel Gym
const DANA = '22222222-2222-4222-8222-222222222222'; // Dana: an admin, nothing closed
const KIT = '77777777-7777-4777-8777-777777777777'; // Kit: an admin, the Social page closed
const SAM = '33333333-3333-4333-8333-333333333333'; // Sam: an admin, the Social agent closed
const TOM = '44444444-4444-4444-8444-444444444444'; // Tom: a member
const VIC = '55555555-5555-4555-8555-555555555555'; // Vic: a viewer
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const FILE = '291_ai_social_agent.sql';
const FILES = ['036_time_tracking_and_expenses.sql', '213_member_access.sql', '214_member_page_access.sql', '242_owner_controls_access.sql', '262_ai_access_by_admins.sql', '275_buyer_groups.sql', FILE];

async function team(): Promise<PGlite> {
  const db = await openDb(...FILES);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Kestrel Gym', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      { userId: OWNER, role: 'owner', status: 'active' },
      { userId: DANA, role: 'admin', status: 'active' },
      { userId: KIT, role: 'admin', status: 'active' },
      { userId: SAM, role: 'admin', status: 'active' },
      { userId: TOM, role: 'member', status: 'active' },
      { userId: VIC, role: 'viewer', status: 'active' },
    ]),
  ]);
  await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'social', 'off'), ($1, $3, 'ai_social', 'off')`, [ORG, KIT, SAM]);
  return db;
}

const set = async (db: PGlite, who: string, user: string, area: string, level = 'use'): Promise<boolean> => {
  try {
    await asUser(db, who, () => db.query(
      `insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, $3, $4)
       on conflict (organization_id, user_id, area) do update set level = excluded.level`,
      [ORG, user, area, level],
    ));
    return true;
  } catch {
    return false;
  }
};
const levelOf = (db: PGlite, user: string, area: string) =>
  one<string | undefined>(db, `select level from org_member_access where organization_id = $1 and user_id = $2 and area = $3`, [ORG, user, area]);
const take = (db: PGlite, who: string, user: string, area: string) =>
  asUser(db, who, () => db.query(`delete from org_member_access where organization_id = $1 and user_id = $2 and area = $3`, [ORG, user, area]));

describe('nobody loses reels: a member who had them through the Email agent is given the Social agent, once', () => {
  it('only a member with the Email agent and the Social page; never again after the first run', async () => {
    const db = await openDb(...FILES.filter((f) => f !== FILE));
    const MIA = '88888888-8888-4888-8888-888888888888'; // Mia: a member with the Email agent, no Social page
    await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Kestrel Gym', $3::jsonb)`, [
      ORG, OWNER, JSON.stringify([
        { userId: OWNER, role: 'owner', status: 'active' },
        { userId: DANA, role: 'admin', status: 'active' },
        { userId: TOM, role: 'member', status: 'active' },
        { userId: MIA, role: 'member', status: 'active' },
        { userId: VIC, role: 'viewer', status: 'active' },
      ]),
    ]);
    const rows = [[TOM, 'ai_email', 'use'], [TOM, 'social', 'use'], [MIA, 'ai_email', 'use'], [VIC, 'ai_email', 'use'], [VIC, 'social', 'use'], [DANA, 'ai_email', 'use']];
    for (const [user, area, level] of rows) {
      await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, $3, $4)`, [ORG, user, area, level]);
    }
    await runFile(db, FILE);
    expect(await levelOf(db, TOM, 'ai_social')).toBe('use');
    expect(await levelOf(db, MIA, 'ai_social')).toBeUndefined();
    expect(await levelOf(db, VIC, 'ai_social')).toBeUndefined();
    expect(await levelOf(db, DANA, 'ai_social')).toBeUndefined();
    // The owner takes it away again: running the file again does not give it back.
    await db.query(`delete from org_member_access where organization_id = $1 and user_id = $2 and area = 'ai_social'`, [ORG, TOM]);
    await runFile(db, FILE);
    expect(await levelOf(db, TOM, 'ai_social')).toBeUndefined();
  });
});

describe('AI · Social, set by an admin', () => {
  let db: PGlite;
  beforeAll(async () => { db = await team(); });

  it('the file can be run again; the AI keys have the Social agent; the policies of 262 stay', async () => {
    await runFile(db, FILE);
    await runFile(db, FILE);
    expect(await one(db, `select 'ai_social' = any(public.ai_access_keys())`)).toBe(true);
    expect(await one(db, `select array_length(public.ai_access_keys(), 1)`)).toBe(8);
    expect(await one(db, `select count(*)::int from pg_policies where tablename = 'org_member_access' and policyname like 'org_member_access_ai_admin_%'`)).toBe(3);
    expect(await one(db, `select count(*)::int from pg_proc where proname = 'admin_may_set_ai'`)).toBe(1);
  });

  it('an admin with the Social page gives a member and a viewer the Social agent, and takes it away again', async () => {
    expect(await set(db, DANA, TOM, 'ai_social')).toBe(true);
    expect(await levelOf(db, TOM, 'ai_social')).toBe('use');
    expect(await set(db, DANA, VIC, 'ai_social')).toBe(true);
    expect(await set(db, DANA, TOM, 'ai_social', 'off')).toBe(true);
    await take(db, DANA, TOM, 'ai_social');
    expect(await levelOf(db, TOM, 'ai_social')).toBeUndefined();
    // Never "manage", and never for another admin or the owner.
    expect(await set(db, DANA, TOM, 'ai_social', 'manage')).toBe(false);
    expect(await set(db, DANA, KIT, 'ai_social', 'off')).toBe(false);
    expect(await set(db, DANA, OWNER, 'ai_social', 'off')).toBe(false);
  });

  it('an admin whose Social page or Social agent is closed cannot give it', async () => {
    expect(await set(db, KIT, TOM, 'ai_social')).toBe(false);
    expect(await set(db, SAM, TOM, 'ai_social')).toBe(false);
    // Kit still gives the agents she has.
    expect(await set(db, KIT, TOM, 'ai_reports')).toBe(true);
  });

  it('the other AI switches and the given parts are as before', async () => {
    expect(await set(db, DANA, TOM, 'ai_email')).toBe(true);
    expect(await set(db, DANA, TOM, 'crm_buyer_groups')).toBe(true);
    expect(await set(db, DANA, TOM, 'hr_payroll_tax')).toBe(false);
    expect(await set(db, DANA, TOM, 'social')).toBe(false);
    // The owner sets every row.
    expect(await set(db, OWNER, TOM, 'ai_social')).toBe(true);
    expect(await set(db, OWNER, DANA, 'ai_social', 'off')).toBe(true);
  });
});
