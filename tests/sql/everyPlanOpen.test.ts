// @vitest-environment node
// Every plan opens every feature (241): no plan has a mailbox limit, and a
// phone number may be bought on every plan. Seats, projects and the numbers a
// plan includes stay as they were.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, one, openDb, runFile } from './harness';

// Each plan is a database of its own: slow when many tests run at once.
vi.setConfig({ testTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FILES = ['228_credits.sql', '229_subscriptions_server_owned.sql', '230_plans_and_seats.sql', '232_phone_numbers.sql', '241_every_plan_opens_everything.sql'];

type Plan = { owner: string | null; tier: string; included: number; held: number; may_buy: boolean };

async function team(plan: 'starter' | 'basic' | 'advanced' | 'premium' | 'trial' | 'expired', files = FILES): Promise<PGlite> {
  const db = await openDb(...files);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([{ userId: OWNER, role: 'owner' }]),
  ]);
  await db.query(`insert into user_profiles (id, organization_id) values ($1, $2)`, [OWNER, ORG]);
  if (plan === 'trial') await db.query(`insert into subscriptions (user_id, status, plan, trial_ends_at) values ($1, 'trial', 'advanced', now() + interval '5 days')`, [OWNER]);
  else if (plan === 'expired') await db.query(`insert into subscriptions (user_id, status, plan) values ($1, 'expired', 'advanced')`, [OWNER]);
  else if (plan !== 'starter') await db.query(`insert into subscriptions (user_id, status, plan, stripe_subscription_id, current_period_end) values ($1, 'active', $2, 'sub_1', now() + interval '20 days')`, [OWNER, plan]);
  return db;
}
const planOf = (db: PGlite, org = ORG) => asService(db, () => one<Plan>(db, `select phone_numbers_plan($1)`, [org]));
const limits = (db: PGlite) => one<Array<{ tier: string; seats: number | null; projects: number | null; mailboxes: number | null; numbers: number }>>(db,
  `select jsonb_agg(jsonb_build_object('tier', tier, 'seats', seats, 'projects', projects, 'mailboxes', mailboxes, 'numbers', numbers) order by tier) from plan_limits`);
const reserve = (db: PGlite, num: string) =>
  asService(db, () => one<{ ok: boolean; paid?: boolean; reason?: string }>(db, `select phone_number_reserve($1, $2, $3, 'US', 10)`, [ORG, OWNER, num]));
const setWallet = async (db: PGlite, plan: number) => {
  await asService(db, () => db.query(`select credits_refresh($1)`, [OWNER]));
  await db.query(`update credit_wallets set plan_credits = $2, topup_credits = 0 where owner_id = $1`, [OWNER, plan]);
};

describe('every plan opens everything', () => {
  it('has no mailbox limit on any plan, and keeps the people, projects and numbers of each plan', async () => {
    const db = await team('starter');
    expect(await limits(db)).toEqual([
      { tier: 'advanced', seats: 10, projects: null, mailboxes: null, numbers: 1 },
      { tier: 'basic', seats: 3, projects: null, mailboxes: null, numbers: 0 },
      { tier: 'premium', seats: 25, projects: null, mailboxes: null, numbers: 3 },
      { tier: 'starter', seats: 2, projects: 3, mailboxes: null, numbers: 0 },
      { tier: 'trial', seats: 10, projects: null, mailboxes: null, numbers: 0 },
    ]);
    // The free plan can add mailboxes now.
    for (const label of ['Sales', 'Support', 'Billing']) {
      await db.query(`insert into email_accounts (organization_id, label) values ($1, $2)`, [ORG, label]);
    }
    expect(await one<number>(db, `select count(*)::int from email_accounts`)).toBe(3);
  });

  it('lets every plan buy phone numbers, and includes only what the plan includes', async () => {
    for (const [plan, included] of [['starter', 0], ['basic', 0], ['advanced', 1], ['premium', 3], ['trial', 0], ['expired', 0]] as const) {
      expect(await planOf(await team(plan)), plan).toMatchObject({ included, may_buy: true, held: 0 });
    }
    // An organisation that is not there has nobody to pay: still nothing to buy.
    expect(await planOf(await team('starter'), OTHER_ORG)).toMatchObject({ owner: null, may_buy: false });
  });

  it('charges the free plan a month of credits for its number, and refuses it without them', async () => {
    const db = await team('starter');
    await setWallet(db, 50);
    expect(await reserve(db, '+14155550132')).toEqual({ ok: false, reason: 'credits' });
    await setWallet(db, 1000);
    expect(await reserve(db, '+14155550132')).toMatchObject({ ok: true, paid: true });
  });

  it('is safe to run twice, and changes nothing before plans and numbers are there', async () => {
    const db = await team('basic');
    await runFile(db, '241_every_plan_opens_everything.sql');
    expect((await limits(db)).every((l) => l.mailboxes === null)).toBe(true);
    expect(await planOf(db)).toMatchObject({ may_buy: true });
    const bare = await openDb();
    await expect(runFile(bare, '241_every_plan_opens_everything.sql')).resolves.toBeDefined();
  });
});
