// @vitest-environment node
// Phone numbers a team bought, held by the database (232): how many the plan
// includes, who may buy, whether the wallet really holds a number's cost, and
// which numbers are the plan's own.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FILES = ['228_credits.sql', '229_subscriptions_server_owned.sql', '230_plans_and_seats.sql', '232_phone_numbers.sql'];

type Plan = { owner: string | null; tier: string; included: number; held: number; may_buy: boolean };

async function team(plan: 'starter' | 'basic' | 'advanced' | 'premium' | 'trial' | 'expired' = 'advanced'): Promise<PGlite> {
  const db = await openDb(...FILES);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([{ userId: OWNER, role: 'owner' }, { userId: SAM, role: 'member' }]),
  ]);
  await db.query(`insert into user_profiles (id, organization_id) values ($1, $3), ($2, $3)`, [OWNER, SAM, ORG]);
  if (plan === 'trial') await db.query(`insert into subscriptions (user_id, status, plan, trial_ends_at) values ($1, 'trial', 'advanced', now() + interval '5 days')`, [OWNER]);
  else if (plan === 'expired') await db.query(`insert into subscriptions (user_id, status, plan) values ($1, 'expired', 'advanced')`, [OWNER]);
  else if (plan !== 'starter') await db.query(`insert into subscriptions (user_id, status, plan, stripe_subscription_id, current_period_end) values ($1, 'active', $2, 'sub_1', now() + interval '20 days')`, [OWNER, plan]);
  return db;
}
const planOf = (db: PGlite, org = ORG) => asService(db, () => one<Plan>(db, `select phone_numbers_plan($1)`, [org]));
let n = 0;
const number = (db: PGlite, over: { org?: string; number?: string; country?: string; status?: string; at?: string } = {}) =>
  asService(db, () => one<string>(db,
    `insert into org_phone_numbers (organization_id, number, country, provider_sid, status, bought_at, paid_until)
     values ($1, $2, $3, 'PN0', $4, ${over.at ?? 'now()'}, now() + interval '1 month') returning id`,
    [over.org ?? ORG, over.number ?? `+1415555${String(1000 + n++)}`, over.country ?? 'US', over.status ?? 'active']));

describe('the numbers a plan includes', () => {
  it('are one on Advanced and three on Premium, and none on the others', async () => {
    for (const [plan, included, may] of [['starter', 0, false], ['basic', 0, false], ['advanced', 1, true], ['premium', 3, true], ['trial', 0, false], ['expired', 0, false]] as const) {
      expect(await planOf(await team(plan)), plan).toMatchObject({ included, may_buy: may, held: 0 });
    }
  });

  it('are counted for the owner, across every organisation of theirs, without the ones given up', async () => {
    const db = await team('premium');
    await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Second', '[]'::jsonb)`, [ORG2, OWNER]);
    await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Somebody else', '[]'::jsonb)`, [OTHER_ORG, SAM]);
    await number(db);
    await number(db, { org: ORG2, country: 'GB', number: '+442079460958' });
    await number(db, { status: 'unpaid' });
    await number(db, { status: 'released' });
    await number(db, { org: OTHER_ORG });
    expect(await planOf(db)).toMatchObject({ owner: OWNER, tier: 'premium', held: 3 });
    expect(await planOf(db, ORG2)).toMatchObject({ held: 3 });
    expect(await planOf(db, OTHER_ORG)).toMatchObject({ owner: SAM, tier: 'starter', held: 1, may_buy: false });
  });

  it('is nothing to buy with for an organisation that is not there', async () => {
    const db = await team();
    expect(await planOf(db, OTHER_ORG)).toMatchObject({ owner: null, included: 0, may_buy: false });
  });

  it('are the first ones bought: the second on Advanced is paid for with credits', async () => {
    const db = await team('advanced');
    const first = await number(db, { at: `now() - interval '2 days'` });
    const second = await number(db, { at: `now() - interval '1 day'` });
    const included = (id: string) => asService(db, () => one<boolean>(db, `select phone_number_included($1)`, [id]));
    expect(await included(first)).toBe(true);
    expect(await included(second)).toBe(false);
    // The first is given up: the second takes its place in the plan.
    await db.query(`update org_phone_numbers set status = 'released' where id = $1`, [first]);
    expect(await included(second)).toBe(true);
    // The plan ends: nothing is included any more.
    await db.exec(`update subscriptions set status = 'expired'`);
    expect(await included(second)).toBe(false);
  });
});

describe('whether the wallet holds the cost of a number', () => {
  const canPay = (db: PGlite, country: string) => asService(db, () => one<boolean>(db, `select phone_number_can_pay($1, $2)`, [ORG, country]));

  it('is asked of what is really there, also while nothing is refused for credits yet', async () => {
    const db = await team('advanced'); // 5,000 plan credits
    expect(await one(db, `select enforce from credit_settings`)).toBe(false);
    expect(await canPay(db, 'US')).toBe(true);
    await db.query(`update credit_wallets set plan_credits = 350, topup_credits = 0 where owner_id = $1`, [OWNER]);
    expect(await canPay(db, 'US')).toBe(true); // 300
    expect(await canPay(db, 'GB')).toBe(false); // 500
    await db.query(`update credit_wallets set topup_credits = 150 where owner_id = $1`, [OWNER]);
    expect(await canPay(db, 'GB')).toBe(true);
    expect(await canPay(db, 'FR')).toBe(false);
  });

  it('is always yes for an account with lifetime access', async () => {
    const db = await team('premium');
    await db.exec(`update subscriptions set stripe_subscription_id = null, current_period_end = '2099-12-31T00:00:00Z'`);
    await db.query(`select credits_refresh($1)`, [OWNER]);
    await db.query(`update credit_wallets set plan_credits = 0, topup_credits = 0 where owner_id = $1`, [OWNER]);
    expect(await canPay(db, 'GB')).toBe(true);
  });
});

describe('the tables', () => {
  it('hold one live row for a number: a second is refused, one that was given up does not stand in the way', async () => {
    const db = await team();
    await number(db, { number: '+14155550132' });
    await expect(number(db, { number: '+14155550132', org: ORG2 })).rejects.toThrow();
    await db.exec(`update org_phone_numbers set status = 'released'`);
    await number(db, { number: '+14155550132', org: ORG2 });
  });

  it('take only a US or UK number in a state that exists', async () => {
    const db = await team();
    await expect(number(db, { country: 'FR' })).rejects.toThrow();
    await expect(number(db, { status: 'lost' })).rejects.toThrow();
  });

  it('are closed to the browser, and so are the functions', async () => {
    const db = await team();
    await number(db);
    for (const sql of [
      `select * from org_phone_numbers`, `update org_phone_numbers set status = 'active'`, `select * from org_phone_addresses`,
      `insert into org_phone_addresses (organization_id, business_name) values ('${ORG}', 'x')`,
      `select phone_numbers_plan('${ORG}')`, `select phone_number_can_pay('${ORG}', 'US')`, `select phone_number_included(gen_random_uuid())`,
    ]) {
      await expect(asUser(db, OWNER, () => db.query(sql)), sql).rejects.toThrow(/permission denied/);
    }
  });

  it('keep a number of included numbers that was changed by hand when the file is run again', async () => {
    const db = await team();
    await db.exec(`update plan_limits set numbers = 2 where tier = 'advanced'`);
    await runFile(db, '232_phone_numbers.sql');
    expect(await one(db, `select numbers from plan_limits where tier = 'advanced'`)).toBe(2);
    expect(await one(db, `select numbers from plan_limits where tier = 'premium'`)).toBe(3);
  });

  it('are not made, and nothing fails, when plans (230) are not there yet', async () => {
    const db = await openDb('232_phone_numbers.sql');
    expect(await one(db, `select to_regclass('public.org_phone_numbers') is null`)).toBe(true);
  });
});
