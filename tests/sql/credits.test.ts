// @vitest-environment node
// The credits wallet, run for real: who pays, what is taken first, what is
// never taken twice, what a new month does, and what the browser may not touch.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, runFile } from './harness';

// Each test starts a database of its own; a few start several.
vi.setConfig({ testTimeout: 60_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';
const LONER = '33333333-3333-4333-8333-333333333333';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

type Spent = { ok: boolean; charged: number; owed: number; balance: number | null; enforced: boolean; repeat: boolean };
type Args = { org?: string | null; workspace?: string | null; user?: string | null; action?: string; units?: number; ref?: string | null; mode?: string };

async function team(): Promise<PGlite> {
  const db = await openDb('228_credits.sql');
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([{ userId: MEMBER, status: 'active', role: 'member' }]),
  ]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Sales')`, [WS, ORG]);
  await db.query(`insert into user_profiles (id, organization_id) values ($1, $2), ($3, $2)`, [OWNER, ORG, MEMBER]);
  return db;
}

let n = 0;
const spend = (db: PGlite, a: Args = {}): Promise<Spent> =>
  asService(db, () =>
    one<Spent>(db, `select credits_spend($1, $2, $3, $4, $5, $6, null, $7)`, [
      a.org === undefined ? ORG : a.org, a.workspace ?? null, a.user ?? null, a.action ?? 'ai_short', a.units ?? 1,
      a.ref === undefined ? `t:${++n}` : a.ref, a.mode ?? 'charge',
    ]),
  );
const wallet = async (db: PGlite, owner = OWNER) =>
  (await db.query<{ plan: number; topup: number }>(`select plan_credits::float8 as plan, topup_credits::float8 as topup from credit_wallets where owner_id = $1`, [owner])).rows[0];
const ledger = async (db: PGlite, kind: string) =>
  (await db.query<{ credits: number; plan_delta: number; topup_delta: number; owed: number; action: string | null; ref: string | null }>(
    `select credits::float8 as credits, plan_delta::float8 as plan_delta, topup_delta::float8 as topup_delta, owed::float8 as owed, action, ref from credit_ledger where kind = $1 order by created_at, id`, [kind])).rows;
const topUp = (db: PGlite, credits: number, ref: string) => asService(db, () => one(db, `select credits_grant_topup($1, $2, $3)`, [OWNER, credits, ref]));
const refund = (db: PGlite, ref: string) => asService(db, () => one<{ ok: boolean; refunded: number }>(db, `select credits_refund($1)`, [ref]));
const enforce = (db: PGlite) => db.exec(`update credit_settings set enforce = true`);

describe('the credits wallet', () => {
  it('gives a Starter account 50 plan credits and takes plan credits first', async () => {
    const db = await team();
    expect(await spend(db)).toMatchObject({ ok: true, charged: 4, owed: 0, balance: 46, repeat: false });
    expect(await wallet(db)).toEqual({ plan: 46, topup: 0 });
  });

  it("charges the owner's wallet whoever in the team spends, found by organisation, workspace or user", async () => {
    const db = await team();
    await spend(db, { org: ORG });
    await spend(db, { org: null, workspace: WS });
    await spend(db, { org: null, user: MEMBER });
    expect(await wallet(db)).toEqual({ plan: 38, topup: 0 });
    expect(await one(db, `select count(*)::int from credit_wallets`)).toBe(1);
  });

  it('charges a person without a team to themselves', async () => {
    const db = await team();
    expect(await spend(db, { org: null, user: LONER })).toMatchObject({ ok: true, charged: 4, balance: 46 });
    expect(await wallet(db, LONER)).toEqual({ plan: 46, topup: 0 });
  });

  it("never charges, or shows, a team to somebody who only says they are in it", async () => {
    const db = await team();
    await topUp(db, 1000, 'pack-1');
    const OUTSIDER = '44444444-4444-4444-8444-444444444444';
    const REMOVED = '55555555-5555-4555-8555-555555555555';
    const INVITED = '66666666-6666-4666-8666-666666666666';
    // The profile row is the person's own to write: each of these points theirs at the team.
    await db.query(`insert into user_profiles (id, organization_id) values ($1, $4), ($2, $4), ($3, $4)`, [OUTSIDER, REMOVED, INVITED, ORG]);
    await db.query(`update organizations set members = members || $1::jsonb`, [
      JSON.stringify([{ userId: REMOVED, status: 'removed' }, { userId: INVITED, status: 'invited' }]),
    ]);
    for (const who of [OUTSIDER, REMOVED, INVITED]) {
      // They pay for themselves, from a Starter wallet of their own.
      expect(await spend(db, { org: null, user: who }), who).toMatchObject({ ok: true, charged: 4, balance: 46 });
      expect(await wallet(db, who)).toEqual({ plan: 46, topup: 0 });
      // And they are shown their own balance, not the team's.
      expect(await asUser(db, who, () => one<Record<string, unknown>>(db, `select my_credits()`))).toMatchObject({ balance: 46, topup: 0 });
    }
    expect(await wallet(db)).toEqual({ plan: 50, topup: 1000 });
    // A real member, and the owner, still spend the team's.
    await spend(db, { org: null, user: MEMBER });
    await spend(db, { org: null, user: OWNER });
    expect(await wallet(db)).toEqual({ plan: 42, topup: 1000 });
    // A profile written with the old "local-" prefix is still the team's for a real member.
    await db.query(`update user_profiles set organization_id = 'local-' || $2 where id = $1`, [MEMBER, ORG]);
    await spend(db, { org: null, user: MEMBER });
    expect(await wallet(db)).toEqual({ plan: 38, topup: 1000 });
  });

  it('uses top-up credits only when the plan credits are gone', async () => {
    const db = await team();
    await topUp(db, 100, 'pack-1');
    expect(await spend(db, { action: 'lead_found', units: 2 })).toMatchObject({ ok: true, charged: 80, owed: 0, balance: 70 });
    expect(await wallet(db)).toEqual({ plan: 0, topup: 70 });
    expect((await ledger(db, 'spend'))[0]).toMatchObject({ credits: -80, plan_delta: -50, topup_delta: -30 });
  });

  it('adds a top-up once', async () => {
    const db = await team();
    await topUp(db, 100, 'pack-1');
    await topUp(db, 100, 'pack-1');
    expect((await wallet(db)).topup).toBe(100);
  });

  it('charges one event once', async () => {
    const db = await team();
    await spend(db, { ref: 'call:1' });
    expect(await spend(db, { ref: 'call:1' })).toMatchObject({ ok: true, repeat: true, charged: 0 });
    expect(await ledger(db, 'spend')).toHaveLength(1);
    expect(await wallet(db)).toEqual({ plan: 46, topup: 0 });
  });

  it('counts but never refuses while the switch is off, and writes down what is owed', async () => {
    const db = await team();
    expect(await spend(db, { action: 'ai_big', units: 3 })).toMatchObject({ ok: true, charged: 50, owed: 40, balance: 0, enforced: false });
    expect((await ledger(db, 'spend'))[0]).toMatchObject({ credits: -50, owed: 40 });
  });

  it('refuses a charge the team cannot pay once the switch is on, and takes nothing', async () => {
    const db = await team();
    await enforce(db);
    expect(await spend(db, { action: 'ai_big', units: 3 })).toMatchObject({ ok: false, charged: 0, balance: 50, enforced: true });
    expect(await ledger(db, 'spend')).toHaveLength(0);
    expect(await wallet(db)).toEqual({ plan: 50, topup: 0 });
    // What it can pay still goes through.
    expect(await spend(db, { action: 'ai_big', units: 1 })).toMatchObject({ ok: true, charged: 30, balance: 20 });
  });

  it('settles use that already happened also when the switch is on', async () => {
    const db = await team();
    await enforce(db);
    expect(await spend(db, { action: 'ai_big', units: 3, mode: 'settle' })).toMatchObject({ ok: true, charged: 50, owed: 40, balance: 0 });
  });

  it('check takes nothing, and says no only when the switch is on', async () => {
    const db = await team();
    expect(await spend(db, { action: 'ai_big', units: 3, mode: 'check', ref: null })).toMatchObject({ ok: true, charged: 0, balance: 50 });
    await enforce(db);
    expect(await spend(db, { action: 'ai_big', units: 3, mode: 'check', ref: null })).toMatchObject({ ok: false, charged: 0, balance: 50 });
    expect(await spend(db, { action: 'ai_big', units: 1, mode: 'check', ref: null })).toMatchObject({ ok: true });
    expect(await ledger(db, 'spend')).toHaveLength(0);
    expect(await wallet(db)).toEqual({ plan: 50, topup: 0 });
  });

  it('writes nothing for nothing', async () => {
    const db = await team();
    expect(await spend(db, { units: 0 })).toMatchObject({ ok: true, charged: 0 });
    expect(await spend(db, { org: null })).toMatchObject({ ok: true, charged: 0 });
    expect(await one(db, `select count(*)::int from credit_wallets`)).toBe(0);
    expect(await one(db, `select count(*)::int from credit_ledger`)).toBe(0);
  });

  it('refuses an action it does not know, and a way of charging it does not know', async () => {
    const db = await team();
    await expect(spend(db, { action: 'free_lunch' })).rejects.toThrow(/unknown credit action/);
    await expect(spend(db, { mode: 'take' })).rejects.toThrow(/unknown credit mode/);
  });

  it('charges a tenth of a credit for an email', async () => {
    const db = await team();
    for (let i = 0; i < 3; i++) await spend(db, { action: 'email_sent', mode: 'settle' });
    expect((await wallet(db)).plan).toBe(49.7);
  });

  it('gives the credits back once when an action failed', async () => {
    const db = await team();
    await spend(db, { ref: 'ai:1' });
    expect(await refund(db, 'ai:1')).toMatchObject({ ok: true, refunded: 4 });
    expect(await refund(db, 'ai:1')).toMatchObject({ ok: true, refunded: 0 });
    expect(await refund(db, 'ai:never')).toMatchObject({ ok: true, refunded: 0 });
    expect(await wallet(db)).toEqual({ plan: 50, topup: 0 });
  });

  it("sets plan credits to the plan's number when the month is over, keeps top-ups, and gives back no plan credits for last month", async () => {
    const db = await team();
    await spend(db, { ref: 'ai:old' });
    await topUp(db, 100, 'pack-1');
    await db.exec(`update credit_wallets set period_end = now() - interval '1 day', period_start = now() - interval '32 days';
                   update credit_ledger set created_at = created_at - interval '2 days'`);
    await spend(db, { units: 0.5 }); // 2 credits, in the new month
    expect(await wallet(db)).toEqual({ plan: 48, topup: 100 });
    expect((await ledger(db, 'expire')).map((r) => r.credits)).toEqual([-46]);
    expect((await ledger(db, 'grant')).filter((r) => r.plan_delta > 0).map((r) => r.plan_delta)).toEqual([50, 50]);
    expect(await refund(db, 'ai:old')).toMatchObject({ refunded: 0 });
    expect(await wallet(db)).toEqual({ plan: 48, topup: 100 });
  });

  it('follows the plan: trial 500 until the trial ends, a paid plan its own number, a changed plan at once', async () => {
    const db = await team();
    await db.query(`insert into subscriptions (user_id, status, plan, trial_ends_at) values ($1, 'trial', 'advanced', now() + interval '5 days')`, [OWNER]);
    expect((await spend(db)).balance).toBe(496);
    expect(await one(db, `select (period_end = (select trial_ends_at from subscriptions))::bool from credit_wallets`)).toBe(true);
    await db.exec(`update subscriptions set status = 'active', plan = 'basic', trial_ends_at = null, current_period_end = now() + interval '10 days'`);
    expect((await spend(db)).balance).toBe(996);
    // The month of a paid plan ends when the plan's own period does, when that is sooner than a month away.
    expect(await one(db, `select (period_end = (select current_period_end from subscriptions))::bool from credit_wallets`)).toBe(true);
    await db.exec(`update subscriptions set plan = 'premium'`);
    expect((await spend(db)).balance).toBe(14996);
    // A trial whose day has passed, and a plan that was cancelled, are Starter.
    await db.exec(`update subscriptions set status = 'trial', plan = 'advanced', trial_ends_at = now() - interval '1 day'`);
    expect((await spend(db)).balance).toBe(46);
    await db.exec(`update subscriptions set status = 'expired', plan = 'starter'`);
    expect((await spend(db)).balance).toBe(42);
  });

  it('never runs out for an account with lifetime access, and still writes the use down', async () => {
    const db = await team();
    await db.query(`insert into subscriptions (user_id, status, plan, current_period_end) values ($1, 'active', 'premium', '2099-12-31T23:59:59Z')`, [OWNER]);
    await enforce(db);
    expect(await spend(db, { action: 'lead_found', units: 1000 })).toMatchObject({ ok: true, balance: 15000 });
    expect(await spend(db, { action: 'lead_found', units: 1000, mode: 'check', ref: null })).toMatchObject({ ok: true });
    expect(await ledger(db, 'spend')).toEqual([expect.objectContaining({ credits: -40000, plan_delta: 0, topup_delta: 0, action: 'lead_found' })]);
    // A paid plan with a far end date bought through the payment provider is not lifetime access.
    await db.exec(`update subscriptions set stripe_subscription_id = 'sub_1'`);
    expect(await spend(db, { action: 'lead_found', units: 1000 })).toMatchObject({ ok: false });
  });

  it("lets a signed-in person read their team's balance and the costs, and nothing else", async () => {
    const db = await team();
    await spend(db);
    const mine = await asUser(db, MEMBER, () => one<Record<string, unknown>>(db, `select my_credits()`));
    expect(mine).toMatchObject({ plan: 46, topup: 0, balance: 46, planGrant: 50, tier: 'starter', unlimited: false, enforced: false });
    expect(typeof mine.periodEnd).toBe('string');
    expect(mine.costs).toMatchObject({ ai_short: 4, email_sent: 0.1, lead_found: 40 });
    for (const sql of [
      `select * from credit_wallets`, `select * from credit_ledger`, `select * from credit_costs`, `update credit_settings set enforce = false`,
      `update credit_wallets set topup_credits = 999999`,
      `select credits_spend(null, null, '${MEMBER}', 'ai_short', 1, 'x', null, 'charge')`,
      `select credits_grant_topup('${MEMBER}', 999999, 'gift')`, `select credits_refund('x')`, `select credits_refresh('${MEMBER}')`,
    ]) {
      await expect(asUser(db, MEMBER, () => db.query(sql)), sql).rejects.toThrow(/permission denied/);
    }
  });

  it('keeps a cost that was changed by hand when the file is run again', async () => {
    const db = await team();
    await db.exec(`update credit_costs set credits = 7 where action = 'ai_short'; update credit_settings set enforce = true`);
    await runFile(db, '228_credits.sql');
    expect(await one(db, `select credits::float8 from credit_costs where action = 'ai_short'`)).toBe(7);
    expect(await one(db, `select enforce from credit_settings`)).toBe(true);
  });
});
