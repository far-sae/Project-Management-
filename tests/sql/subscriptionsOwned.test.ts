// @vitest-environment node
// The subscription row belongs to the server: a person can no longer write
// their own plan from the browser. The free plan for a new owner, the end of a
// trial that still runs, "choose Starter" and the auto-renew switch go through
// functions that decide for themselves. There is no free trial any more (245):
// a new team starts on Starter; a team already in a trial keeps it until it ends.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, runFile } from './harness';

// Each test starts a database of its own; a few start several.
vi.setConfig({ testTimeout: 60_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

type Row = { user_id: string; status: string; plan: string; trial_ends_at: string | null; cancel_at_period_end: boolean; stripe_subscription_id: string | null } | null;

async function team(): Promise<PGlite> {
  const db = await openDb('228_credits.sql', '229_subscriptions_server_owned.sql', '245_no_free_trial.sql');
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([{ userId: MEMBER, status: 'active', role: 'member' }]),
  ]);
  await db.query(`insert into user_profiles (id, organization_id) values ($1, $2), ($3, $2)`, [OWNER, ORG, MEMBER]);
  return db;
}
const sync = (db: PGlite, who: string) => asUser(db, who, () => one<Row>(db, `select subscription_sync()`));
const rows = async (db: PGlite) => (await db.query<NonNullable<Row>>(`select * from subscriptions order by created_at`)).rows;
const days = (iso: string | null) => (new Date(String(iso)).getTime() - Date.now()) / 86_400_000;

describe('the subscription row', () => {
  it('no longer lets a person write their own plan', async () => {
    const db = await team();
    await sync(db, OWNER);
    for (const sql of [
      `insert into subscriptions (user_id, status, plan) values ('${MEMBER}', 'active', 'premium')`,
      `update subscriptions set plan = 'premium', status = 'active', extra_seats = 99 where user_id = '${OWNER}'`,
      `delete from subscriptions where user_id = '${OWNER}'`,
    ]) {
      await expect(asUser(db, OWNER, () => db.query(sql)), sql).rejects.toThrow(/permission denied/);
    }
    expect((await rows(db))[0]).toMatchObject({ status: 'starter', plan: 'starter', extra_seats: 0 });
    // Reading stays: the owner their own row, a member their owner's.
    expect(await asUser(db, MEMBER, () => one(db, `select plan from subscriptions`))).toBe('starter');
  });

  it('puts a new owner on the free Starter plan, with no trial, once', async () => {
    const db = await team();
    const first = await sync(db, OWNER);
    expect(first).toMatchObject({ user_id: OWNER, status: 'starter', plan: 'starter', trial_ends_at: null, cancel_at_period_end: false });
    expect(await sync(db, OWNER)).toMatchObject({ status: 'starter', plan: 'starter', trial_ends_at: null });
    expect(await rows(db)).toHaveLength(1);
  });

  it('turns a left-over default row into Starter, not a trial', async () => {
    const db = await team();
    await db.query(`insert into subscriptions (user_id, status, plan) values ($1, 'active', 'trial')`, [OWNER]);
    expect(await sync(db, OWNER)).toMatchObject({ status: 'starter', plan: 'starter', trial_ends_at: null });
    await db.exec(`update subscriptions set status = 'active', plan = null`);
    expect(await sync(db, OWNER)).toMatchObject({ status: 'starter', plan: 'starter', trial_ends_at: null });
  });

  it('makes a row the database fills in by itself a Starter row', async () => {
    const db = await team();
    await asService(db, () => db.query(`insert into subscriptions (user_id) values ($1)`, [OWNER]));
    expect((await rows(db))[0]).toMatchObject({ status: 'starter', plan: 'starter', trial_ends_at: null });
  });

  it('lets a team that is in a trial today keep it, with its days, until it ends', async () => {
    const db = await team();
    await db.query(`insert into subscriptions (user_id, status, plan, trial_starts_at, trial_ends_at) values ($1, 'trial', 'advanced', now() - interval '4 days', now() + interval '10 days')`, [OWNER]);
    await runFile(db, '245_no_free_trial.sql'); // running the file again cuts nobody off
    const got = await sync(db, OWNER);
    expect(got).toMatchObject({ status: 'trial', plan: 'advanced' });
    expect(days(got!.trial_ends_at)).toBeGreaterThan(9.9);
    expect(days(got!.trial_ends_at)).toBeLessThan(10.1);
    expect(await sync(db, MEMBER)).toMatchObject({ user_id: OWNER, status: 'trial', plan: 'advanced' });
  });

  it('moves an ended trial to Starter', async () => {
    const db = await team();
    await db.query(`insert into subscriptions (user_id, status, plan, trial_ends_at) values ($1, 'trial', 'advanced', now() - interval '1 hour')`, [OWNER]);
    expect(await sync(db, OWNER)).toMatchObject({ status: 'starter', plan: 'starter' });
    // A trial that still runs is left alone.
    await db.exec(`update subscriptions set status = 'trial', plan = 'advanced', trial_ends_at = now() + interval '3 days'`);
    expect(await sync(db, OWNER)).toMatchObject({ status: 'trial', plan: 'advanced' });
  });

  it("gives a member their owner's row and makes nothing for them", async () => {
    const db = await team();
    await sync(db, OWNER);
    expect(await sync(db, MEMBER)).toMatchObject({ user_id: OWNER, status: 'starter' });
    expect(await rows(db)).toHaveLength(1);
    // Also when the owner has no row yet: nothing is made for the member.
    await db.exec(`delete from subscriptions`);
    expect(await sync(db, MEMBER)).toBeNull();
    expect(await rows(db)).toHaveLength(0);
    // And a member cannot end their owner's trial early or late.
    await db.query(`insert into subscriptions (user_id, status, plan, trial_ends_at) values ($1, 'trial', 'advanced', now() - interval '1 hour')`, [OWNER]);
    await sync(db, MEMBER);
    expect((await rows(db))[0]).toMatchObject({ status: 'trial' });
  });

  it("does not hand an owner's row to somebody who only says they are in the team", async () => {
    const db = await team();
    await db.query(`insert into subscriptions (user_id, status, plan, stripe_customer_id, stripe_subscription_id) values ($1, 'active', 'premium', 'cus_1', 'sub_1')`, [OWNER]);
    const OUTSIDER = '44444444-4444-4444-8444-444444444444';
    await db.query(`insert into user_profiles (id, organization_id) values ($1, $2)`, [OUTSIDER, ORG]);
    // Their own row, on Starter: nothing of the owner's.
    const got = await sync(db, OUTSIDER);
    expect(got).toMatchObject({ user_id: OUTSIDER, status: 'starter', plan: 'starter', stripe_subscription_id: null });
    expect(JSON.stringify(got)).not.toContain('cus_1');
    // A member who was removed is in the same place.
    await db.query(`update organizations set members = $1::jsonb`, [JSON.stringify([{ userId: MEMBER, status: 'removed' }])]);
    expect(await sync(db, MEMBER)).toMatchObject({ user_id: MEMBER, status: 'starter' });
  });

  it('never touches a paid or lifetime row', async () => {
    const db = await team();
    await db.query(`insert into subscriptions (user_id, status, plan, current_period_end) values ($1, 'active', 'premium', '2099-12-31T23:59:59Z')`, [OWNER]);
    expect(await sync(db, OWNER)).toMatchObject({ status: 'active', plan: 'premium' });
    await db.exec(`update subscriptions set plan = 'basic', stripe_subscription_id = 'sub_1', trial_ends_at = now() - interval '9 days'`);
    expect(await sync(db, OWNER)).toMatchObject({ status: 'active', plan: 'basic', stripe_subscription_id: 'sub_1' });
  });

  it('lets a person choose Starter, but not over a running paid plan', async () => {
    const db = await team();
    await sync(db, OWNER);
    expect(await asUser(db, OWNER, () => one<Row>(db, `select subscription_choose_starter()`))).toMatchObject({ status: 'starter', plan: 'starter' });
    await db.exec(`update subscriptions set status = 'active', plan = 'advanced', stripe_subscription_id = 'sub_1'`);
    await expect(asUser(db, OWNER, () => db.query(`select subscription_choose_starter()`))).rejects.toThrow(/active_subscription/);
    expect((await rows(db))[0]).toMatchObject({ status: 'active', plan: 'advanced', stripe_subscription_id: 'sub_1' });
    // A person with no row yet gets one, on Starter.
    await db.exec(`delete from subscriptions`);
    expect(await asUser(db, OWNER, () => one<Row>(db, `select subscription_choose_starter()`))).toMatchObject({ user_id: OWNER, status: 'starter' });
  });

  it('sets and clears cancel at period end on the own row only', async () => {
    const db = await team();
    await db.query(`insert into subscriptions (user_id, status, plan, stripe_subscription_id) values ($1, 'active', 'basic', 'sub_1')`, [OWNER]);
    await asUser(db, MEMBER, () => db.query(`select subscription_set_cancel(true)`));
    expect((await rows(db))[0].cancel_at_period_end).toBe(false);
    await asUser(db, OWNER, () => db.query(`select subscription_set_cancel(true)`));
    expect((await rows(db))[0]).toMatchObject({ cancel_at_period_end: true, plan: 'basic', status: 'active' });
    await asUser(db, OWNER, () => db.query(`select subscription_set_cancel(false)`));
    expect((await rows(db))[0].cancel_at_period_end).toBe(false);
  });

  it('is of no use to somebody who is not signed in', async () => {
    const db = await team();
    await db.exec(`set role anon`);
    try {
      await expect(db.query(`select subscription_sync()`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`select subscription_choose_starter()`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec(`reset role`);
    }
  });
});
