// @vitest-environment node
// Who may give the parts that are off until given (275, part 2): buyer groups
// and lookalikes, and payroll tax. The owner, always. An admin, only 'use' or
// 'off', only for a member or a viewer, and only what the admin has: buyer
// groups unless closed for them; payroll tax only when the owner gave it to
// them. The AI switches stay as 262 made them.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111'; // Priya Nair, the owner
const DANA = '22222222-2222-4222-8222-222222222222'; // Dana: an admin, nothing closed, nothing given
const SAM = '33333333-3333-4333-8333-333333333333'; // Sam: an admin, given HR and payroll tax
const KIT = '77777777-7777-4777-8777-777777777777'; // Kit: an admin, buyer groups closed for them
const TOM = '44444444-4444-4444-8444-444444444444'; // Tom: a member
const VIC = '55555555-5555-4555-8555-555555555555'; // Vic: a viewer
const STRANGER = '66666666-6666-4666-8666-666666666666'; // not in the team
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ORG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const FILE = '275_buyer_groups.sql';
const FILES = ['036_time_tracking_and_expenses.sql', '213_member_access.sql', '214_member_page_access.sql', '242_owner_controls_access.sql', '262_ai_access_by_admins.sql', FILE];

async function team(): Promise<PGlite> {
  const db = await openDb(...FILES);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Harbour Dental', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      { userId: OWNER, role: 'owner', status: 'active' },
      { userId: DANA, role: 'admin', status: 'active' },
      { userId: SAM, role: 'admin', status: 'active' },
      { userId: KIT, role: 'admin', status: 'active' },
      { userId: TOM, role: 'member', status: 'active' },
      { userId: VIC, role: 'viewer', status: 'active' },
    ]),
  ]);
  // Tom is a member in another team too, where the admins are nobody.
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Kestrel Gym', $3::jsonb)`, [
    OTHER_ORG, STRANGER, JSON.stringify([{ userId: TOM, role: 'member', status: 'active' }]),
  ]);
  return db;
}

/** A row as the server keeps it, whoever may write it (the set-up of a test). */
const keep = (db: PGlite, user: string, area: string, level: string) => db.query(
  `insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, $3, $4)
   on conflict (organization_id, user_id, area) do update set level = excluded.level`,
  [ORG, user, area, level],
);
const drop = (db: PGlite, user: string, area: string) =>
  db.query(`delete from org_member_access where organization_id = $1 and user_id = $2 and area = $3`, [ORG, user, area]);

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

describe('the parts that are given, set by an admin', () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await team();
    await keep(db, SAM, 'hr', 'manage');
    await keep(db, SAM, 'hr_payroll_tax', 'use');
    await keep(db, KIT, 'crm_buyer_groups', 'off');
  });

  it('the file can be run again, and leaves the policies of 262 as they were', async () => {
    await runFile(db, FILE);
    await runFile(db, FILE);
    expect(await one(db, `select count(*)::int from pg_policies where tablename = 'org_member_access' and policyname like 'org_member_access_ai_admin_%'`)).toBe(3);
    expect(await one(db, `select array_length(public.ai_access_keys(), 1)`)).toBe(7);
    expect(await one(db, `select count(*)::int from pg_proc where proname = 'admin_may_set_ai'`)).toBe(1);
  });

  it('an admin who has buyer groups gives them to a member and a viewer, and takes them away again', async () => {
    expect(await set(db, DANA, TOM, 'crm_buyer_groups')).toBe(true);
    expect(await levelOf(db, TOM, 'crm_buyer_groups')).toBe('use');
    expect(await set(db, DANA, VIC, 'crm_buyer_groups')).toBe(true);
    expect(await set(db, DANA, TOM, 'crm_buyer_groups', 'off')).toBe(true);
    expect(await levelOf(db, TOM, 'crm_buyer_groups')).toBe('off');
    await take(db, DANA, TOM, 'crm_buyer_groups');
    expect(await levelOf(db, TOM, 'crm_buyer_groups')).toBeUndefined();
  });

  it('an admin for whom buyer groups, Find leads or the CRM is closed cannot give buyer groups', async () => {
    expect(await set(db, KIT, TOM, 'crm_buyer_groups')).toBe(false);
    await drop(db, KIT, 'crm_buyer_groups');
    expect(await set(db, KIT, TOM, 'crm_buyer_groups')).toBe(true);
    await drop(db, TOM, 'crm_buyer_groups');
    for (const closed of ['crm_find_leads', 'crm']) {
      await keep(db, KIT, closed, 'off');
      expect(await set(db, KIT, TOM, 'crm_buyer_groups'), closed).toBe(false);
      // Nor take away what somebody else gave.
      await keep(db, TOM, 'crm_buyer_groups', 'use');
      await take(db, KIT, TOM, 'crm_buyer_groups');
      expect(await levelOf(db, TOM, 'crm_buyer_groups'), closed).toBe('use');
      await drop(db, TOM, 'crm_buyer_groups');
      await drop(db, KIT, closed);
    }
    await keep(db, KIT, 'crm_buyer_groups', 'off');
    expect(await levelOf(db, TOM, 'crm_buyer_groups')).toBeUndefined();
  });

  it('an admin who was not given payroll tax cannot give it', async () => {
    expect(await set(db, DANA, TOM, 'hr_payroll_tax')).toBe(false);
    expect(await set(db, DANA, VIC, 'hr_payroll_tax')).toBe(false);
    // Not with HR alone either: the part itself must have been given.
    await keep(db, DANA, 'hr', 'manage');
    expect(await set(db, DANA, TOM, 'hr_payroll_tax')).toBe(false);
    // A row that closes it is not a row that gives it.
    await keep(db, DANA, 'hr_payroll_tax', 'off');
    expect(await set(db, DANA, TOM, 'hr_payroll_tax')).toBe(false);
    await drop(db, DANA, 'hr');
    await drop(db, DANA, 'hr_payroll_tax');
    expect(await levelOf(db, TOM, 'hr_payroll_tax')).toBeUndefined();
  });

  it('an admin who was given payroll tax, with HR, gives it to a member and takes it away again', async () => {
    expect(await set(db, SAM, TOM, 'hr_payroll_tax')).toBe(true);
    expect(await levelOf(db, TOM, 'hr_payroll_tax')).toBe('use');
    await take(db, SAM, TOM, 'hr_payroll_tax');
    expect(await levelOf(db, TOM, 'hr_payroll_tax')).toBeUndefined();
  });

  it('not once HR is taken from the admin, nor while Payroll is closed for them', async () => {
    await keep(db, SAM, 'hr_payroll', 'off');
    expect(await set(db, SAM, TOM, 'hr_payroll_tax')).toBe(false);
    await drop(db, SAM, 'hr_payroll');
    await keep(db, SAM, 'hr', 'off');
    expect(await set(db, SAM, TOM, 'hr_payroll_tax')).toBe(false);
    await drop(db, SAM, 'hr');
    expect(await set(db, SAM, TOM, 'hr_payroll_tax')).toBe(false);
    await keep(db, SAM, 'hr', 'manage');
    expect(await set(db, SAM, TOM, 'hr_payroll_tax')).toBe(true);
    await drop(db, TOM, 'hr_payroll_tax');
  });

  it('nobody but the owner gives either one to another admin, the owner, or themselves; never "manage"', async () => {
    expect(await set(db, DANA, KIT, 'crm_buyer_groups')).toBe(false);
    expect(await levelOf(db, KIT, 'crm_buyer_groups')).toBe('off');
    expect(await set(db, SAM, DANA, 'hr_payroll_tax')).toBe(false);
    expect(await set(db, DANA, OWNER, 'crm_buyer_groups', 'off')).toBe(false);
    expect(await set(db, DANA, DANA, 'hr_payroll_tax')).toBe(false);
    expect(await set(db, KIT, KIT, 'crm_buyer_groups')).toBe(false);
    expect(await set(db, DANA, TOM, 'crm_buyer_groups', 'manage')).toBe(false);
    expect(await set(db, SAM, TOM, 'hr_payroll_tax', 'manage')).toBe(false);
    expect(await levelOf(db, DANA, 'hr_payroll_tax')).toBeUndefined();
  });

  it('an admin still sets no other row: not the booking page, Find leads, Payroll or a page', async () => {
    for (const area of ['crm_booking', 'crm_find_leads', 'hr_payroll', 'crm', 'hr', 'action_delete']) {
      expect(await set(db, DANA, TOM, area, 'off'), area).toBe(false);
      expect(await set(db, SAM, TOM, area), area).toBe(false);
    }
    expect(await levelOf(db, TOM, 'crm_booking')).toBeUndefined();
  });

  it('not in a team where they are not an admin, and a member or a viewer gives nothing', async () => {
    expect(await set(db, DANA, TOM, 'crm_buyer_groups', 'use', OTHER_ORG)).toBe(false);
    expect(await set(db, SAM, TOM, 'hr_payroll_tax', 'use', OTHER_ORG)).toBe(false);
    expect(await levelOf(db, TOM, 'crm_buyer_groups', OTHER_ORG)).toBeUndefined();
    expect(await set(db, TOM, TOM, 'crm_buyer_groups')).toBe(false);
    expect(await set(db, TOM, VIC, 'hr_payroll_tax')).toBe(false);
    expect(await set(db, VIC, VIC, 'crm_buyer_groups')).toBe(false);
    expect(await set(db, STRANGER, TOM, 'crm_buyer_groups')).toBe(false);
  });

  it('the AI switches work as before', async () => {
    expect(await set(db, DANA, TOM, 'action_ai')).toBe(true);
    expect(await set(db, DANA, TOM, 'ai_sales')).toBe(true);
    expect(await set(db, DANA, TOM, 'ai_sales', 'manage')).toBe(false);
    expect(await set(db, DANA, SAM, 'action_ai', 'off')).toBe(false);
    // Buyer groups closed for Kit says nothing about the AI; the CRM closed does, for Sales and Money.
    expect(await set(db, KIT, TOM, 'ai_reports')).toBe(true);
    await keep(db, KIT, 'crm', 'off');
    expect(await set(db, KIT, TOM, 'ai_money')).toBe(false);
    expect(await set(db, KIT, TOM, 'ai_email')).toBe(true);
    // The AI page closed: nothing of the AI, but buyer groups do not hang on it.
    await keep(db, DANA, 'action_ai', 'off');
    expect(await set(db, DANA, TOM, 'ai_hr')).toBe(false);
    expect(await set(db, DANA, TOM, 'crm_buyer_groups')).toBe(true);
  });

  it('the owner still sets every row, for anybody', async () => {
    expect(await set(db, OWNER, DANA, 'hr_payroll_tax')).toBe(true);
    expect(await set(db, OWNER, KIT, 'crm_buyer_groups', 'off')).toBe(true);
    expect(await set(db, OWNER, TOM, 'crm_booking', 'off')).toBe(true);
    expect(await set(db, OWNER, TOM, 'hr_payroll_tax')).toBe(true);
    expect(await levelOf(db, DANA, 'hr_payroll_tax')).toBe('use');
  });
});
