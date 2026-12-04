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

type Reserved = { ok: boolean; id?: string; paid?: boolean; reason?: string };
type Settled = { state: string; plan_gone?: boolean; sid?: string | null };
const wallet = (db: PGlite) => one<{ plan: number; topup: number }>(db, `select jsonb_build_object('plan', plan_credits::float8, 'topup', topup_credits::float8) from credit_wallets where owner_id = $1`, [OWNER]);
const setWallet = async (db: PGlite, plan: number, topup = 0) => {
  await asService(db, () => db.query(`select credits_refresh($1)`, [OWNER]));
  await db.query(`update credit_wallets set plan_credits = $2, topup_credits = $3 where owner_id = $1`, [OWNER, plan, topup]);
};
const reserve = (db: PGlite, num: string, over: { org?: string; user?: string; country?: string; max?: number } = {}) =>
  asService(db, () => one<Reserved>(db, `select phone_number_reserve($1, $2, $3, $4, $5)`, [over.org ?? ORG, over.user ?? OWNER, num, over.country ?? 'US', over.max ?? 10]));
const confirm = (db: PGlite, id: string, sid = 'PN' + 'a'.repeat(32)) => asService(db, () => one<boolean>(db, `select phone_number_confirm($1, $2)`, [id, sid]));
const cancel = (db: PGlite, id: string) => asService(db, () => one<boolean>(db, `select phone_number_cancel($1)`, [id]));
const settle = (db: PGlite, id: string) => asService(db, () => one<Settled>(db, `select phone_number_settle($1, 7)`, [id]));
const row = (db: PGlite, id: string) => one<{ status: string; due: boolean; unpaid: boolean; sid: string | null }>(db,
  `select jsonb_build_object('status', status, 'due', paid_until <= now(), 'unpaid', unpaid_since is not null, 'sid', provider_sid) from org_phone_numbers where id = $1`, [id]);
const spends = (db: PGlite) => one<number>(db, `select count(*)::int from credit_ledger where kind = 'spend' and action like 'phone_number%'`);

describe('holding a number before it is bought', () => {
  it('the plan\'s own number is held for nothing; the next one takes a month of credits at once', async () => {
    const db = await team('advanced');
    await setWallet(db, 1000);
    const first = await reserve(db, '+14155550132');
    expect(first).toMatchObject({ ok: true, paid: false });
    expect(await wallet(db)).toEqual({ plan: 1000, topup: 0 });
    // Not bought yet, and already counted: a second one asked for at the same moment is not the plan's own too.
    const second = await reserve(db, '+442079460958', { country: 'GB' });
    expect(second).toMatchObject({ ok: true, paid: true });
    expect(await wallet(db)).toEqual({ plan: 500, topup: 0 });
    expect(await row(db, first.id!)).toMatchObject({ status: 'pending', sid: null });
    expect(await planOf(db)).toMatchObject({ held: 2 });
    expect(await confirm(db, first.id!, 'PN' + 'b'.repeat(32))).toBe(true);
    expect(await row(db, first.id!)).toMatchObject({ status: 'active', sid: 'PN' + 'b'.repeat(32) });
    // Confirmed once: a second word about it changes nothing.
    expect(await confirm(db, first.id!, 'PN' + 'c'.repeat(32))).toBe(false);
  });

  it('is refused when the wallet does not really hold the cost, also while nothing is refused for credits yet', async () => {
    const db = await team('advanced');
    expect(await one(db, `select enforce from credit_settings`)).toBe(false);
    await setWallet(db, 350);
    await reserve(db, '+14155550132');
    expect(await reserve(db, '+442079460958', { country: 'GB' })).toEqual({ ok: false, reason: 'credits' });
    expect(await wallet(db)).toEqual({ plan: 350, topup: 0 });
    expect(await spends(db)).toBe(0);
    // One US number fits (300); a second does not: the first took the credits.
    expect(await reserve(db, '+14155550133')).toMatchObject({ ok: true, paid: true });
    expect(await reserve(db, '+14155550134')).toEqual({ ok: false, reason: 'credits' });
    expect(await wallet(db)).toEqual({ plan: 50, topup: 0 });
    expect(await planOf(db)).toMatchObject({ held: 2 });
  });

  it('gives back exactly what this number took when it could not be bought, and nothing for any other', async () => {
    const db = await team('advanced');
    await setWallet(db, 1000);
    await reserve(db, '+14155550132'); // the plan's own
    const kept = await reserve(db, '+14155550133');
    const failed = await reserve(db, '+14155550134');
    expect(await wallet(db)).toEqual({ plan: 400, topup: 0 });
    expect(await cancel(db, failed.id!)).toBe(true);
    expect(await wallet(db)).toEqual({ plan: 700, topup: 0 });
    // Told again, or told about a number that was bought: nothing more comes back.
    expect(await cancel(db, failed.id!)).toBe(false);
    await confirm(db, kept.id!);
    expect(await cancel(db, kept.id!)).toBe(false);
    expect(await wallet(db)).toEqual({ plan: 700, topup: 0 });
    expect(await row(db, kept.id!)).toMatchObject({ status: 'active' });
    // The same number asked for again the same day is charged again: each try has its own name.
    const again = await reserve(db, '+14155550134');
    expect(again).toMatchObject({ ok: true, paid: true });
    expect(await wallet(db)).toEqual({ plan: 400, topup: 0 });
  });

  it('stops at the most an owner can hold, refuses a number somebody holds, and a plan that sells none', async () => {
    const db = await team('premium');
    await setWallet(db, 15000);
    for (let i = 0; i < 3; i++) expect((await reserve(db, `+1415555020${i}`, { max: 3 })).ok).toBe(true);
    expect(await reserve(db, '+14155550209', { max: 3 })).toEqual({ ok: false, reason: 'max' });
    expect(await reserve(db, '+14155550200')).toEqual({ ok: false, reason: 'taken' });
    for (const plan of ['starter', 'basic', 'trial', 'expired'] as const) {
      expect(await reserve(await team(plan), '+14155550132'), plan).toEqual({ ok: false, reason: 'plan' });
    }
    expect(await reserve(db, '+33123456789', { country: 'FR' })).toEqual({ ok: false, reason: 'number' });
  });

  it('counts the plan\'s own numbers for the owner, across their organisations', async () => {
    const db = await team('advanced');
    await setWallet(db, 0);
    await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Second', '[]'::jsonb)`, [ORG2, OWNER]);
    expect(await reserve(db, '+14155550132')).toMatchObject({ ok: true, paid: false });
    expect(await reserve(db, '+14155550133', { org: ORG2 })).toEqual({ ok: false, reason: 'credits' });
  });
});

describe('the month of a number', () => {
  const bought = async (db: PGlite, num: string, due: boolean) => {
    const r = await reserve(db, num);
    await confirm(db, r.id!);
    if (due) await db.query(`update org_phone_numbers set paid_until = now() - interval '1 hour' where id = $1`, [r.id]);
    return r.id!;
  };

  it('goes on for nothing for a number of the plan, and is charged once for one beyond it, however often it is settled', async () => {
    const db = await team('advanced');
    await setWallet(db, 2000);
    const own = await bought(db, '+14155550132', true);
    const extra = await bought(db, '+14155550133', true); // 300 taken when it was bought
    expect(await settle(db, own)).toMatchObject({ state: 'included' });
    expect(await settle(db, extra)).toMatchObject({ state: 'charged' });
    expect(await wallet(db)).toEqual({ plan: 1400, topup: 0 });
    expect(await row(db, extra)).toMatchObject({ status: 'active', due: false });
    for (const id of [own, extra]) expect(await settle(db, id)).toMatchObject({ state: 'none' });
    expect(await wallet(db)).toEqual({ plan: 1400, topup: 0 });
  });

  it('counts a month that was charged but not written down as paid, and takes nothing twice', async () => {
    const db = await team('advanced');
    await setWallet(db, 2000);
    await bought(db, '+14155550132', false);
    const extra = await bought(db, '+14155550133', true);
    const due = await one<string>(db, `select to_char(paid_until at time zone 'UTC', 'YYYY-MM-DD') from org_phone_numbers where id = $1`, [extra]);
    await asService(db, () => db.query(`select credits_spend($1, null, null, 'phone_number_month_us', 1, $2, null, 'charge')`, [ORG, `number:${extra}:${due}`]));
    await setWallet(db, 0);
    expect(await settle(db, extra)).toMatchObject({ state: 'charged' });
    expect(await row(db, extra)).toMatchObject({ status: 'active', due: false });
    expect(await wallet(db)).toEqual({ plan: 0, topup: 0 });
  });

  it('pauses a number the team cannot pay for, waits seven days, then marks it to be given back', async () => {
    const db = await team('advanced');
    await setWallet(db, 300);
    await bought(db, '+14155550132', false);
    const extra = await bought(db, '+14155550133', true); // the 300 went on buying it
    expect(await settle(db, extra)).toMatchObject({ state: 'unpaid', plan_gone: false });
    expect(await row(db, extra)).toMatchObject({ status: 'unpaid', unpaid: true, due: true });
    expect(await settle(db, extra)).toMatchObject({ state: 'waiting' });
    await db.query(`update org_phone_numbers set unpaid_since = now() - interval '6 days 23 hours' where id = $1`, [extra]);
    expect(await settle(db, extra)).toMatchObject({ state: 'waiting' });
    await db.query(`update org_phone_numbers set unpaid_since = now() - interval '7 days 1 minute' where id = $1`, [extra]);
    expect(await settle(db, extra)).toMatchObject({ state: 'releasing', sid: 'PN' + 'a'.repeat(32) });
    expect(await row(db, extra)).toMatchObject({ status: 'releasing' });
    // Being given back: it is no longer held, and nothing more is asked of it.
    expect(await planOf(db)).toMatchObject({ held: 1 });
    expect(await settle(db, extra)).toMatchObject({ state: 'none' });
  });

  it('brings a paused number back when the team can pay, also on the day it would have been given back', async () => {
    const db = await team('advanced');
    await setWallet(db, 300);
    await bought(db, '+14155550132', false);
    const extra = await bought(db, '+14155550133', true);
    await settle(db, extra);
    await db.query(`update org_phone_numbers set unpaid_since = now() - interval '30 days' where id = $1`, [extra]);
    await setWallet(db, 0, 300);
    expect(await settle(db, extra)).toMatchObject({ state: 'charged' });
    expect(await row(db, extra)).toMatchObject({ status: 'active', unpaid: false, due: false });
    expect(await wallet(db)).toEqual({ plan: 0, topup: 0 });
  });

  it('pauses every number, the plan\'s own too, when the plan no longer holds numbers', async () => {
    const db = await team('advanced');
    const own = await bought(db, '+14155550132', true);
    await db.exec(`update subscriptions set status = 'expired'`);
    expect(await settle(db, own)).toMatchObject({ state: 'unpaid', plan_gone: true });
    expect(await spends(db)).toBe(0);
  });

  it('makes the second number the plan\'s own when the first is given back', async () => {
    const db = await team('advanced');
    await setWallet(db, 300);
    const own = await bought(db, '+14155550132', false);
    const extra = await bought(db, '+14155550133', true);
    await db.query(`update org_phone_numbers set status = 'released' where id = $1`, [own]);
    expect(await settle(db, extra)).toMatchObject({ state: 'included' });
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
      `select phone_numbers_plan('${ORG}')`, `select phone_number_included(gen_random_uuid())`,
      `select phone_number_reserve('${ORG}', '${OWNER}', '+14155550199', 'US', 10)`, `select phone_number_confirm(gen_random_uuid(), 'PN1')`,
      `select phone_number_cancel(gen_random_uuid())`, `select phone_number_settle(gen_random_uuid(), 7)`,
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
