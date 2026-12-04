// @vitest-environment node
// Where a team's credits went (234): one read-only answer for the owner and
// the admins, added up by action, by person and by day, with the last lines
// of the ledger. Nobody else can read it, and nobody can read another team's.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const MEMBER = '33333333-3333-4333-8333-333333333333';
const OUTSIDER = '77777777-7777-4777-8777-777777777777';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

type Usage = {
  allowed: boolean; days: number;
  used: number; owed: number; bought: number;
  byAction: Array<{ action: string; credits: number; units: number; times: number }>;
  byPerson: Array<{ userId: string | null; credits: number }>;
  recent: Array<{ at: string; kind: string; action: string | null; credits: number; owed: number; times: number; userId: string | null; note: string | null }>;
};

async function team(): Promise<PGlite> {
  const db = await openDb('228_credits.sql', '234_credit_usage.sql');
  await db.query(`insert into subscriptions (user_id, status, plan, stripe_subscription_id, current_period_end) values ($1, 'active', 'advanced', 'sub_1', now() + interval '20 days')`, [OWNER]);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([{ userId: OWNER, role: 'owner' }, { userId: ADMIN, role: 'admin' }, { userId: MEMBER, role: 'member' }]),
  ]);
  await db.query(`insert into user_profiles (id, organization_id) values ($1, $4), ($2, $4), ($3, $4)`, [OWNER, ADMIN, MEMBER, ORG]);
  return db;
}
const spend = (db: PGlite, action: string, units: number, user: string | null, ref: string) =>
  asService(db, () => db.query(`select credits_spend($1, null, $2, $3, $4, $5, null, 'settle')`, [ORG, user, action, units, ref]));
const usage = (db: PGlite, who: string, days: number | null = 30) => asUser(db, who, () => one<Usage | null>(db, `select my_credit_usage($1)`, [days]));

describe('where the credits went', () => {
  it('adds up what was used, by action, by person and by day, without what was given back', async () => {
    const db = await team();
    await spend(db, 'ai_short', 2, OWNER, 'a1');          // 8
    await spend(db, 'ai_short', 1, MEMBER, 'a2');         // 4
    await spend(db, 'call_minute_home', 3, MEMBER, 'c1'); // 15
    await spend(db, 'email_sent', 50, null, 'e1');        // 5, by no person (the mail worker)
    await spend(db, 'lead_found', 1, ADMIN, 'l1');        // 40
    await asService(db, () => db.query(`select credits_refund('l1')`));
    await asService(db, () => db.query(`select credits_grant_topup($1, 1000, 'topup:cs_1')`, [OWNER]));
    const u = (await usage(db, OWNER))!;
    expect(u).toMatchObject({ allowed: true, days: 30, used: 32, owed: 0, bought: 1000 });
    expect(u.byAction).toEqual([
      { action: 'call_minute_home', credits: 15, units: 3, times: 1 },
      { action: 'ai_short', credits: 12, units: 3, times: 2 },
      { action: 'email_sent', credits: 5, units: 50, times: 1 },
    ]);
    expect(u.byPerson).toEqual([{ userId: MEMBER, credits: 19 }, { userId: OWNER, credits: 8 }, { userId: null, credits: 5 }]);
    expect(u).not.toHaveProperty('byDay');
  });

  it('lists the last lines, newest first: what was used and what was bought, without what was given back or the monthly filling', async () => {
    const db = await team();
    await spend(db, 'ai_short', 1, OWNER, 'a1');
    await spend(db, 'lead_found', 1, ADMIN, 'l1');
    await asService(db, () => db.query(`select credits_refund('l1')`));
    await asService(db, () => db.query(`select credits_grant_topup($1, 1000, 'topup:cs_1')`, [OWNER]));
    await db.exec(`update credit_ledger set created_at = created_at + (case when ref = 'a1' then interval '1 second' when ref = 'topup:cs_1' then interval '4 seconds' else interval '0' end)`);
    const u = (await usage(db, OWNER))!;
    expect(u.recent.map((r) => [r.kind, r.action, r.credits, r.userId])).toEqual([
      ['grant', null, 1000, null],
      ['spend', 'ai_short', 4, OWNER],
    ]);
    expect(u.recent[0].note).toBe('Top-up');
  });

  it('folds the emails of a day into one line, so one campaign does not push everything else out', async () => {
    const db = await team();
    await spend(db, 'ai_short', 1, OWNER, 'a1');
    for (let i = 0; i < 60; i++) await spend(db, 'email_sent', 1, null, `email:${i}`);
    const u = (await usage(db, OWNER))!;
    expect(u.recent).toHaveLength(2);
    expect(u.recent.find((r) => r.action === 'email_sent')).toMatchObject({ kind: 'spend', credits: 6, times: 60, userId: null });
    expect(u.recent.find((r) => r.action === 'ai_short')).toMatchObject({ credits: 4, times: 1 });
    expect(u.byAction.find((a) => a.action === 'email_sent')).toMatchObject({ credits: 6, units: 60, times: 60 });
  });

  it('covers the days asked for, between one and a year, thirty when nothing is said', async () => {
    const db = await team();
    await spend(db, 'ai_short', 1, OWNER, 'old');
    await db.exec(`update credit_ledger set created_at = now() - interval '40 days' where ref = 'old'`);
    await spend(db, 'ai_short', 1, OWNER, 'new');
    expect((await usage(db, OWNER, 30))!.used).toBe(4);
    expect((await usage(db, OWNER, 90))!.used).toBe(8);
    expect((await usage(db, OWNER, null))!).toMatchObject({ days: 30, used: 4 });
    expect((await usage(db, OWNER, 0))!.days).toBe(1);
    expect((await usage(db, OWNER, 99999))!.days).toBe(366);
  });

  it('counts use that was not paid for as use, in every sum, and says how much of it was not paid', async () => {
    const db = await team();
    await db.query(`select credits_refresh($1)`, [OWNER]);
    await db.query(`update credit_wallets set plan_credits = 10, topup_credits = 0 where owner_id = $1`, [OWNER]);
    await spend(db, 'call_minute_home', 3, MEMBER, 'c1'); // 15: 10 taken, 5 could not be
    await spend(db, 'ai_short', 1, OWNER, 'a1');          // 4: nothing left to take
    const u = (await usage(db, OWNER))!;
    expect(u).toMatchObject({ used: 19, owed: 9 });
    expect(u.byAction).toEqual([{ action: 'call_minute_home', credits: 15, units: 3, times: 1 }, { action: 'ai_short', credits: 4, units: 1, times: 1 }]);
    expect(u.byPerson).toEqual([{ userId: MEMBER, credits: 15 }, { userId: OWNER, credits: 4 }]);
    expect(u.recent.map((r) => [r.action, r.credits, r.owed])).toEqual(expect.arrayContaining([['call_minute_home', 15, 5], ['ai_short', 4, 4]]));
  });

  it('never counts what was given back: on an account that never runs out, and when the giving back comes in a later time than the use', async () => {
    const lifetime = await team();
    await lifetime.exec(`update subscriptions set stripe_subscription_id = null, current_period_end = '2099-12-31T00:00:00Z'`);
    await spend(lifetime, 'lead_found', 1, OWNER, 'l1');
    await spend(lifetime, 'ai_short', 1, OWNER, 'a1');
    await asService(lifetime, () => lifetime.query(`select credits_refund('l1')`));
    expect((await usage(lifetime, OWNER))!).toMatchObject({ used: 4, byAction: [{ action: 'ai_short', credits: 4, units: 1, times: 1 }] });

    const db = await team();
    await spend(db, 'phone_number_month_us', 1, OWNER, 'n1'); // 300
    await spend(db, 'ai_short', 1, MEMBER, 'a1');
    await db.exec(`update credit_ledger set created_at = now() - interval '8 days' where ref = 'n1'`);
    await asService(db, () => db.query(`select credits_refund('n1')`));
    const week = (await usage(db, OWNER, 7))!;
    expect(week).toMatchObject({ used: 4, byPerson: [{ userId: MEMBER, credits: 4 }] });
    expect((await usage(db, OWNER, 30))!.used).toBe(4);
  });

  it('is for the owner and the admins of the team; a member is told no and learns nothing', async () => {
    const db = await team();
    await spend(db, 'ai_short', 1, MEMBER, 'a1');
    expect((await usage(db, ADMIN))!).toMatchObject({ allowed: true, used: 4 });
    expect(await usage(db, MEMBER)).toEqual({ allowed: false });
  });

  it('gives an admin of one team nothing of another team they are only a member of', async () => {
    const db = await team();
    const THEIRS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const BOSS = '88888888-8888-4888-8888-888888888888';
    // The admin of Northwind is a plain member of somebody else's team, and their profile points there.
    await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Harbour Dental', $3::jsonb)`, [THEIRS, BOSS, JSON.stringify([{ userId: BOSS, role: 'owner' }, { userId: ADMIN, role: 'member' }])]);
    await asService(db, () => db.query(`select credits_spend($1, null, $2, 'ai_big', 1, 'theirs', null, 'settle')`, [THEIRS, BOSS]));
    await db.query(`update user_profiles set organization_id = $2 where id = $1`, [ADMIN, THEIRS]);
    expect(await usage(db, ADMIN)).toEqual({ allowed: false });
    // And a removed admin of Northwind is nobody there any more.
    await db.query(`update user_profiles set organization_id = $2 where id = $1`, [ADMIN, ORG]);
    await db.query(`update organizations set members = $2::jsonb where organization_id = $1`, [ORG, JSON.stringify([{ userId: OWNER, role: 'owner' }, { userId: ADMIN, role: 'admin', status: 'removed' }])]);
    expect((await usage(db, ADMIN))!).not.toMatchObject({ used: 4 });
  });

  it('never shows one team the credits of another, and nothing to somebody who is not signed in', async () => {
    const db = await team();
    await spend(db, 'ai_short', 1, OWNER, 'a1');
    // Somebody on their own: their own (empty) wallet, not this team's.
    expect((await usage(db, OUTSIDER))!).toMatchObject({ allowed: true, used: 0, byAction: [], byPerson: [], recent: [] });
    expect(await one(db, `select my_credit_usage(30)`)).toBeNull();
    await db.exec(`set role anon`);
    await expect(db.query(`select my_credit_usage(30)`)).rejects.toThrow(/permission denied/);
    await db.exec(`reset role`);
    await expect(asUser(db, OWNER, () => db.query(`select * from credit_ledger`))).rejects.toThrow(/permission denied/);
  });

  it('changes nothing, and does not fail, where the credits (228) are not there yet', async () => {
    const bare = await openDb('234_credit_usage.sql');
    expect(await one(bare, `select to_regprocedure('public.my_credit_usage(integer)') is not null`)).toBe(true);
    await expect(asUser(bare, OWNER, () => one(bare, `select my_credit_usage(30)`))).resolves.toBeNull();
  });
});
