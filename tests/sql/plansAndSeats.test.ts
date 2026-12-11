// @vitest-environment node
// What a plan lets a team have, held by the database: seats, projects,
// mailboxes. Nobody already in a team is ever removed; only adding is refused.
// Also: extra seats, an event that is only acted on once, top-ups, the notices
// to the owner, and the switch that starts refusing for credits.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, runFile } from './harness';

// Each test starts a database of its own; a few start several.
vi.setConfig({ testTimeout: 60_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';
const DANA = '33333333-3333-4333-8333-333333333333';
const GONE = '44444444-4444-4444-8444-444444444444';
const ASKED = '55555555-5555-4555-8555-555555555555';
const NEW = '66666666-6666-4666-8666-666666666666';
const OUTSIDER = '77777777-7777-4777-8777-777777777777';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

type Usage = {
  tier: string; unlimited: boolean;
  seats: { limit: number | null; extra: number; used: number; pending: number; left: number | null };
  projects: { limit: number | null; used: number };
  mailboxes: { limit: number | null; used: number };
};
const member = (userId: string, status = 'active', role = 'member') => ({ userId, status, role });
const FILES = ['228_credits.sql', '229_subscriptions_server_owned.sql', '230_plans_and_seats.sql', '246_basic_ten_projects.sql'];

/** Northwind Studio: the owner, Sam and Dana in it. On the plan given. */
async function team(plan: 'starter' | 'basic' | 'advanced' | 'premium' | 'lifetime' = 'advanced'): Promise<PGlite> {
  const db = await openDb(...FILES);
  // The team is made while its plan has room, and the plan is set afterwards: that is how a team
  // comes to be over its limit (it was there before plans had limits, or the plan was made smaller).
  await db.query(`insert into subscriptions (user_id, status, plan, stripe_subscription_id, current_period_end) values ($1, 'active', 'premium', 'sub_1', now() + interval '20 days')`, [OWNER]);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([member(OWNER, 'active', 'owner'), member(SAM), member(DANA)]),
  ]);
  await db.query(`insert into user_profiles (id, organization_id) values ($1, $4), ($2, $4), ($3, $4)`, [OWNER, SAM, DANA, ORG]);
  if (plan === 'lifetime') await db.exec(`update subscriptions set stripe_subscription_id = null, current_period_end = '2099-12-31T00:00:00Z'`);
  else if (plan === 'starter') await db.exec(`delete from subscriptions`);
  else await db.query(`update subscriptions set plan = $1`, [plan]);
  return db;
}
const usage = (db: PGlite, owner = OWNER) => asService(db, () => one<Usage>(db, `select plan_usage($1)`, [owner]));
const members = async (db: PGlite): Promise<Array<{ userId: string; status: string; role: string }>> => one(db, `select members from organizations where organization_id = $1`, [ORG]);
const setMembers = (db: PGlite, list: unknown[]) => db.query(`update organizations set members = $1::jsonb where organization_id = $2`, [JSON.stringify(list), ORG]);
const invite = (db: PGlite, email: string, over: { status?: string; expires?: string } = {}) =>
  db.query(`insert into invitations (organization_id, email, status, expires_at) values ($1, $2, $3, ${over.expires ?? `now() + interval '7 days'`})`, [ORG, email, over.status ?? 'pending']);

describe('what a plan lets a team have', () => {
  it('counts the people in a team: the owner and the members, each once', async () => {
    const db = await team('advanced');
    await invite(db, 'elena@northwind.example');
    await invite(db, 'ELENA@northwind.example'); // the same person, asked twice
    await invite(db, 'old@northwind.example', { expires: `now() - interval '1 day'` });
    await invite(db, 'in@northwind.example', { status: 'accepted' });
    expect(await usage(db)).toMatchObject({ tier: 'advanced', unlimited: false, seats: { limit: 10, extra: 0, used: 3, pending: 1, left: 6 } });
  });

  it('has the seats of each plan: 2, 3, 10, 25, and 10 on trial', async () => {
    for (const [plan, seats] of [['starter', 2], ['basic', 3], ['advanced', 10], ['premium', 25]] as const) {
      expect((await usage(await team(plan))).seats.limit, plan).toBe(seats);
    }
    const db = await team('starter');
    await db.query(`insert into subscriptions (user_id, status, plan, trial_ends_at) values ($1, 'trial', 'advanced', now() + interval '5 days')`, [OWNER]);
    expect(await usage(db)).toMatchObject({ tier: 'trial', seats: { limit: 10 } });
  });

  it('refuses one person more than the plan has seats, and leaves the team as it was', async () => {
    const db = await team('basic'); // three seats, three people
    const before = await members(db);
    await expect(setMembers(db, [...before, member(NEW)])).rejects.toThrow(/seat_limit/);
    expect(await members(db)).toEqual(before);
  });

  it('takes an entry in the member list as a seat whatever its status says: the entry is what lets a person in', async () => {
    const db = await team('basic'); // three seats, three people
    const before = await members(db);
    const six = Array.from({ length: 6 }, (_, i) => member(`88888888-8888-4888-8888-${String(i).padStart(12, '0')}`, 'invited'));
    await expect(setMembers(db, [...before, ...six])).rejects.toThrow(/seat_limit/);
    await expect(setMembers(db, [...before, member(GONE, 'removed')])).rejects.toThrow(/seat_limit/);
    await expect(setMembers(db, [...before, member(ASKED, 'anything')])).rejects.toThrow(/seat_limit/);
    expect((await usage(db)).seats.used).toBe(3);
  });

  it('holds one seat for a person however often they are asked, and none for somebody already in the team', async () => {
    const db = await team('basic'); // three seats, three people: full
    await setMembers(db, (await members(db)).map((m) => (m.userId === SAM ? { ...m, email: 'Sam@northwind.example' } : m)));
    // Sam is in the team already: asking him into another project is no new person.
    await invite(db, 'sam@northwind.example');
    expect((await usage(db)).seats).toMatchObject({ used: 3, pending: 0, left: 0 });
    await expect(invite(db, 'new@northwind.example')).rejects.toThrow(/seat_limit/);
    // One bought seat: Elena is asked, and asked again for a second project.
    await asService(db, () => db.query(`select subscription_add_seats($1, 1)`, [OWNER]));
    await invite(db, 'elena@northwind.example');
    await invite(db, ' Elena@Northwind.example ');
    expect((await usage(db)).seats).toMatchObject({ used: 3, pending: 1, left: 0 });
    await expect(invite(db, 'new@northwind.example')).rejects.toThrow(/seat_limit/);
    // For the page, before it asks: how many of these people would be new.
    const fresh = (who: string, emails: string[]) => asUser(db, who, () => one<number>(db, `select my_plan_new_people($1::text[])`, [emails]));
    expect(await fresh(OWNER, ['SAM@northwind.example', 'elena@northwind.example', 'new@northwind.example', 'New@northwind.example ', 'other@northwind.example'])).toBe(2);
    expect(await fresh(SAM, ['sam@northwind.example'])).toBe(0);
  });

  it('never removes anybody: a team over its limit can still lose a member and change a role, only not grow', async () => {
    const db = await team('starter'); // two seats, three people already
    expect(await usage(db)).toMatchObject({ seats: { limit: 2, used: 3, left: 0 } });
    const before = await members(db);
    await setMembers(db, before.map((m) => (m.userId === SAM ? { ...m, role: 'admin' } : m)));
    await db.query(`update organizations set name = 'Northwind' where organization_id = $1`, [ORG]);
    await setMembers(db, (await members(db)).filter((m) => m.userId !== DANA));
    expect((await usage(db)).seats.used).toBe(2);
    // One out, another in, is not growing.
    await setMembers(db, (await members(db)).map((m) => (m.userId === SAM ? member(NEW) : m)));
    await expect(setMembers(db, [...(await members(db)), member(DANA)])).rejects.toThrow(/seat_limit/);
  });

  it('holds a seat for each invitation that is waiting', async () => {
    const db = await team('advanced'); // ten seats, three people
    for (let i = 0; i < 7; i++) await invite(db, `p${i}@northwind.example`);
    expect((await usage(db)).seats).toMatchObject({ used: 3, pending: 7, left: 0 });
    await expect(invite(db, 'one-too-many@northwind.example')).rejects.toThrow(/seat_limit/);
    // An invitation that was taken up is a member's seat now, not a second one.
    await db.exec(`update invitations set status = 'accepted' where email = 'p0@northwind.example'`);
    await setMembers(db, [...(await members(db)), member(NEW)]);
    expect((await usage(db)).seats).toMatchObject({ used: 4, pending: 6, left: 0 });
  });

  it('counts a person once across all the organisations of one owner', async () => {
    const db = await team('basic');
    await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Second', $3::jsonb)`, [ORG2, OWNER, JSON.stringify([member(OWNER, 'active', 'owner'), member(SAM)])]);
    expect((await usage(db)).seats.used).toBe(3);
    // A new person in the second organisation is a fourth seat of the same plan.
    await expect(db.query(`update organizations set members = members || $1::jsonb where organization_id = $2`, [JSON.stringify([member(NEW)]), ORG2])).rejects.toThrow(/seat_limit/);
  });

  it('adds bought seats to the plan, takes them away again, and never goes below none', async () => {
    const db = await team('basic');
    expect(await asService(db, () => one(db, `select subscription_add_seats($1, 2)`, [OWNER]))).toBe(2);
    expect((await usage(db)).seats).toMatchObject({ limit: 5, extra: 2, left: 2 });
    await setMembers(db, [...(await members(db)), member(NEW)]);
    expect(await asService(db, () => one(db, `select subscription_remove_seats($1, 5)`, [OWNER]))).toBe(0);
    // The person who came in on a bought seat stays.
    expect((await usage(db)).seats).toMatchObject({ limit: 3, used: 4, left: 0 });
    for (const bad of [0, -3]) await expect(asService(db, () => db.query(`select subscription_add_seats($1, $2)`, [OWNER, bad]))).rejects.toThrow();
  });

  it('adds the seats of one payment once, and takes those of one ended subscription away once, however often it is told', async () => {
    const db = await team('advanced');
    const add = (ref: string) => asService(db, () => one<number>(db, `select subscription_add_seats($1, 2, $2)`, [OWNER, ref]));
    expect(await add('seat:cs_1')).toBe(2);
    expect(await add('seat:cs_1')).toBe(2);
    expect(await add('seat:cs_2')).toBe(4);
    const end = (ref: string) => asService(db, () => one<number>(db, `select subscription_remove_seats($1, 2, $2)`, [OWNER, ref]));
    expect(await end('seat-end:sub_9')).toBe(2);
    expect(await end('seat-end:sub_9')).toBe(2);
    // Seats for somebody who has no plan to add them to are not written off as given.
    await expect(asService(db, () => db.query(`select subscription_add_seats($1, 1, 'seat:cs_3')`, [OUTSIDER]))).rejects.toThrow();
    expect(await asService(db, () => one<number>(db, `select count(*)::int from seat_grants where ref = 'seat:cs_3'`))).toBe(0);
  });

  it('has no limits for an account with lifetime access', async () => {
    const db = await team('lifetime');
    expect(await usage(db)).toMatchObject({ unlimited: true, seats: { limit: null, left: null }, projects: { limit: null }, mailboxes: { limit: null } });
    const many = Array.from({ length: 40 }, (_, i) => member(`99999999-9999-4999-8999-${String(i).padStart(12, '0')}`));
    await setMembers(db, [...(await members(db)), ...many]);
    expect((await usage(db)).seats.used).toBe(43);
  });

  it('lets the free plan have three projects, Basic ten, and the bigger plans as many as they like', async () => {
    const free = await team('starter');
    const add = (db: PGlite, name: string) => db.query(`insert into projects (organization_id, name, owner_id) values ($1, $2, $3)`, [ORG, name, OWNER]);
    for (const name of ['One', 'Two', 'Three']) await add(free, name);
    await expect(add(free, 'Four')).rejects.toThrow(/project_limit/);
    expect((await usage(free)).projects).toEqual({ limit: 3, used: 3 });
    const basic = await team('basic');
    for (let i = 0; i < 10; i++) await add(basic, `P${i}`);
    await expect(add(basic, 'P10')).rejects.toThrow(/project_limit/);
    expect((await usage(basic)).projects).toEqual({ limit: 10, used: 10 });
    for (const plan of ['advanced', 'premium'] as const) {
      const big = await team(plan);
      for (let i = 0; i < 12; i++) await add(big, `P${i}`);
      expect((await usage(big)).projects, plan).toEqual({ limit: null, used: 12 });
    }
  });

  it('keeps every project of a Basic team that already has more than ten, and only refuses adding', async () => {
    // The team made its projects on a bigger plan, then moved to Basic.
    const db = await team('premium');
    const add = (name: string) => db.query(`insert into projects (organization_id, name, owner_id) values ($1, $2, $3)`, [ORG, name, OWNER]);
    for (let i = 0; i < 12; i++) await add(`P${i}`);
    await db.exec(`update subscriptions set plan = 'basic'`);
    expect((await usage(db)).projects).toEqual({ limit: 10, used: 12 });
    await expect(add('P12')).rejects.toThrow(/project_limit/);
    await db.exec(`update projects set name = 'Renamed' where name = 'P0'`);
    expect(await one(db, `select count(*)::int from projects where organization_id = $1`, [ORG])).toBe(12);
  });

  it('sets Basic to ten projects safely, twice over, and does nothing before the plans table is made', async () => {
    const db = await team('basic');
    await runFile(db, '246_basic_ten_projects.sql');
    expect(await one(db, `select projects from plan_limits where tier = 'basic'`)).toBe(10);
    expect(await one(db, `select projects from plan_limits where tier = 'advanced'`)).toBeNull();
    const bare = await openDb('228_credits.sql');
    await runFile(bare, '246_basic_ten_projects.sql');
    expect(await one(bare, `select to_regclass('public.plan_limits')::text`)).toBeNull();
  });

  it('gives each plan its mailboxes: none, 1, 5, 20', async () => {
    const add = (db: PGlite, label: string) => db.query(`insert into email_accounts (organization_id, label) values ($1, $2)`, [ORG, label]);
    await expect(add(await team('starter'), 'Sales')).rejects.toThrow(/mailbox_limit/);
    const basic = await team('basic');
    await add(basic, 'Sales');
    await expect(add(basic, 'Support')).rejects.toThrow(/mailbox_limit/);
    const adv = await team('advanced');
    for (let i = 0; i < 5; i++) await add(adv, `M${i}`);
    await expect(add(adv, 'M5')).rejects.toThrow(/mailbox_limit/);
    expect((await usage(adv)).mailboxes).toEqual({ limit: 5, used: 5 });
  });

  it('does nothing in the way of an organisation with no owner', async () => {
    const db = await team('starter');
    await db.query(`insert into organizations (organization_id, owner_id, name) values ($1, null, 'Nobody')`, [ORG2]);
    await db.query(`update organizations set members = $1::jsonb where organization_id = $2`, [JSON.stringify([member(NEW), member(OUTSIDER), member(SAM)]), ORG2]);
    await db.query(`insert into projects (organization_id, name) values ($1, 'A'), ($1, 'B'), ($1, 'C'), ($1, 'D')`, [ORG2]);
  });
});

describe('what the page may ask about the plan', () => {
  it("tells a member their own team's plan and use", async () => {
    const db = await team('advanced');
    expect(await asUser(db, SAM, () => one<Usage>(db, `select my_plan()`))).toMatchObject({ tier: 'advanced', seats: { limit: 10, used: 3 } });
    // Somebody outside it is told about themselves only.
    expect(await asUser(db, OUTSIDER, () => one<Usage>(db, `select my_plan()`))).toMatchObject({ tier: 'starter', seats: { limit: 2, used: 1 } });
  });

  it('says whether a team is full, and nothing more, to somebody who was invited to it', async () => {
    const full = await team('basic');
    expect(await asUser(full, OUTSIDER, () => one(full, `select team_is_full($1)`, [ORG]))).toBe(true);
    const room = await team('advanced');
    expect(await asUser(room, OUTSIDER, () => one(room, `select team_is_full($1)`, [ORG]))).toBe(false);
    expect(await asUser(room, OUTSIDER, () => one(room, `select team_is_full($1)`, [ORG2]))).toBe(false);
    expect(await asUser(await team('lifetime'), OUTSIDER, () => one(room, `select team_is_full($1)`, [ORG]))).toBe(false);
  });

  it('lets the browser call nothing else', async () => {
    const db = await team('advanced');
    for (const sql of [
      `select plan_usage('${OWNER}')`, `select subscription_add_seats('${SAM}', 50)`, `select subscription_remove_seats('${OWNER}', 1)`,
      `select billing_event_once('evt_1', 'x')`, `select credits_topup_for_user('${SAM}', 99999, 'gift')`,
      `select * from plan_limits`, `update plan_limits set seats = 999`, `select * from billing_events`, `select * from seat_grants`,
      `select plan_has_email('${OWNER}', 'sam@northwind.example')`,
    ]) {
      await expect(asUser(db, SAM, () => db.query(sql)), sql).rejects.toThrow(/permission denied/);
    }
  });
});

describe('what the payment provider tells us, acted on once', () => {
  it('knows an event it has seen', async () => {
    const db = await team();
    const once = (id: string) => asService(db, () => one<boolean>(db, `select billing_event_once($1, 'checkout.session.completed')`, [id]));
    expect(await once('evt_1')).toBe(true);
    expect(await once('evt_1')).toBe(false);
    expect(await once('evt_2')).toBe(true);
  });

  it("puts bought credits in the owner's wallet whoever in the team bought them, once", async () => {
    const db = await team();
    const top = () => asService(db, () => one(db, `select credits_topup_for_user($1, 5000, 'topup:cs_1')`, [SAM]));
    await top();
    await top();
    expect(await one(db, `select topup_credits::float8 from credit_wallets where owner_id = $1`, [OWNER])).toBe(5000);
    expect(await one(db, `select count(*)::int from credit_wallets`)).toBe(1);
  });
});

describe('telling the owner about their credits', () => {
  const spend = (db: PGlite, units: number) =>
    asService(db, () => db.query(`select credits_spend($1, null, null, 'ai_short', $2, $3, null, 'settle')`, [ORG, units, `t:${Math.random()}`]));
  const notices = async (db: PGlite) => (await db.query<{ user_id: string; type: string; title: string; message: string; link: string }>(`select user_id, type, title, message, link from notifications order by created_at, id`)).rows;

  it('says once when 80% of the month is used, and once when everything is gone', async () => {
    const db = await team('basic'); // 1,000 credits
    await spend(db, 190); // 760
    expect(await notices(db)).toEqual([]);
    await spend(db, 10); // 800
    await spend(db, 10); // 840
    expect(await notices(db)).toEqual([{
      user_id: OWNER, type: 'credits', title: "80% of this month's credits are used",
      message: 'Your team has used most of this month\'s plan credits. Top up to keep everything running.', link: '/settings?tab=subscription',
    }]);
    await spend(db, 100); // more than is left: all gone
    await spend(db, 1);
    const all = await notices(db);
    expect(all.map((n) => n.title)).toEqual(["80% of this month's credits are used", 'Your team is out of credits']);
    expect(all[1]).toMatchObject({ user_id: OWNER, message: 'Top up to continue.', link: '/settings?tab=subscription' });
  });

  it('does not say "out of credits" while top-up credits are left, and says both again next month', async () => {
    const db = await team('basic');
    await asService(db, () => db.query(`select credits_topup_for_user($1, 100, 'topup:1')`, [OWNER]));
    await spend(db, 250); // the plan's 1,000 are gone, the top-up is not
    expect((await notices(db)).map((n) => n.title)).toEqual(["80% of this month's credits are used"]);
    await db.exec(`update credit_wallets set period_end = now() - interval '1 day'`);
    await spend(db, 225); // a new month: 900 of 1,000
    expect((await notices(db)).map((n) => n.title)).toEqual(["80% of this month's credits are used", "80% of this month's credits are used"]);
  });

  it('says nothing to an account that never runs out', async () => {
    const db = await team('lifetime');
    await spend(db, 9000);
    expect(await notices(db)).toEqual([]);
  });
});

describe('switching refusing on', () => {
  it('gives every team a full month first, then refuses what cannot be paid; and can be run again', async () => {
    const db = await team('basic');
    await asService(db, () => db.query(`select credits_spend($1, null, null, 'ai_big', 40, 'x', null, 'settle')`, [ORG])); // 1,200: everything gone, 200 owed
    expect(await one(db, `select plan_credits::float8 from credit_wallets`)).toBe(0);
    const file = readFileSync(join(process.cwd(), 'supabase', 'deploy', 'credits_switch_on.sql'), 'utf8');
    await db.exec(file);
    await db.exec(file);
    expect(await one(db, `select enforce from credit_settings`)).toBe(true);
    const first = await asService(db, () => one<{ ok: boolean; balance: number }>(db, `select credits_spend($1, null, null, 'ai_short', 1, 'y', null, 'charge')`, [ORG]));
    expect(first).toMatchObject({ ok: true, balance: 996 });
    const tooMuch = await asService(db, () => one<{ ok: boolean }>(db, `select credits_spend($1, null, null, 'ai_big', 40, 'z', null, 'charge')`, [ORG]));
    expect(tooMuch.ok).toBe(false);
  });
});

describe('the file itself', () => {
  it('keeps a limit that was changed by hand when it is run again', async () => {
    const db = await team();
    await db.exec(`update plan_limits set seats = 4 where tier = 'basic'`);
    await runFile(db, '230_plans_and_seats.sql');
    expect(await one(db, `select seats from plan_limits where tier = 'basic'`)).toBe(4);
  });
});

describe('the free plan is for one person (283)', () => {
  it('has one seat after the change, the other plans as before, and running it twice changes nothing', async () => {
    const db = await team('starter');
    await runFile(db, '283_free_plan_one_person.sql');
    await runFile(db, '283_free_plan_one_person.sql');
    expect((await usage(db)).seats.limit).toBe(1);
    for (const [plan, seats] of [['basic', 3], ['advanced', 10], ['premium', 25]] as const) {
      const other = await team(plan);
      await runFile(other, '283_free_plan_one_person.sql');
      expect((await usage(other)).seats.limit, plan).toBe(seats);
    }
  });

  it('removes nobody who is in a free team already', async () => {
    const db = await team('starter');
    await runFile(db, '283_free_plan_one_person.sql');
    expect((await members(db)).map((m) => m.userId).sort()).toEqual([OWNER, SAM, DANA].sort());
    expect((await usage(db)).seats).toMatchObject({ limit: 1, used: 3 });
  });
});

