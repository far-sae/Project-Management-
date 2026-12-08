// @vitest-environment node
// Requests for a phone number, checked by the people who run the site (257),
// and the business details a number of either country needs. Both are
// personal data: a team's owner and admins may read their own requests, and
// nobody but the server writes them or decides on them.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';
const DANA = '33333333-3333-4333-8333-333333333333';
const PRIYA = '44444444-4444-4444-8444-444444444444';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FILES = ['228_credits.sql', '229_subscriptions_server_owned.sql', '230_plans_and_seats.sql', '232_phone_numbers.sql', '257_number_requests.sql'];
const DETAILS = JSON.stringify({ businessName: 'Northwind Studio LLC', contactName: 'Dana Smith', email: 'dana@northwind.example' });

async function setUp(): Promise<PGlite> {
  const db = await openDb(...FILES);
  // On a plan with room for three people.
  await db.query(`insert into subscriptions (user_id, status, plan, stripe_subscription_id, current_period_end) values ($1, 'active', 'premium', 'sub_1', now() + interval '20 days')`, [OWNER]);
  // Northwind Studio: the owner, Sam an admin, Dana a member. Priya owns another team.
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([{ userId: OWNER, role: 'owner' }, { userId: SAM, role: 'admin' }, { userId: DANA, role: 'member' }]),
  ]);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Other team', $3::jsonb)`, [
    OTHER_ORG, PRIYA, JSON.stringify([{ userId: PRIYA, role: 'owner' }]),
  ]);
  return db;
}

const request = (db: PGlite, org = ORG, number = '+14155550132', status = 'waiting') =>
  asService(db, () => one<string>(db,
    `insert into org_number_requests (organization_id, requested_by, number, country, area, place, details, status)
     values ($1, $2, $3, 'US', '415', 'San Francisco, CA', $4::jsonb, $5) returning id::text`, [org, org === ORG ? OWNER : PRIYA, number, DETAILS, status]));

const seen = (db: PGlite, user: string) => asUser(db, user, async () => (await db.query<{ number: string }>(`select number from org_number_requests order by number`)).rows.map((r) => r.number));

describe('257 can be run again', () => {
  it('keeps the requests and the details, and a United Kingdom address given before stays one', async () => {
    const db = await openDb(...FILES.slice(0, 4));
    // An address from before (232 only): one per organisation.
    await db.query(`insert into org_phone_addresses (organization_id, business_name, street, city, region, postal_code, provider_sid) values ($1, 'Northwind Studio Ltd', '1 Harbour Road', 'London', 'Greater London', 'E1 6AN', 'AD0')`, [ORG]);
    await runFile(db, '257_number_requests.sql');
    await runFile(db, '257_number_requests.sql');
    expect(await one(db, `select jsonb_build_object('nc', number_country, 'c', country, 'n', business_name) from org_phone_addresses where organization_id = $1`, [ORG]))
      .toEqual({ nc: 'GB', c: 'GB', n: 'Northwind Studio Ltd' });
    // Now one per organisation and country: United States details can sit next to it.
    await db.query(`insert into org_phone_addresses (organization_id, number_country, business_name, contact_name, email, phone, website, business_type, street, city, region, postal_code, country, use_case)
      values ($1, 'US', 'Northwind Studio LLC', 'Dana Smith', 'dana@northwind.example', '+1 415 555 0100', '', 'company', '1 Market Street', 'San Francisco', 'CA', '94105', 'US', 'Calls')`, [ORG]);
    await expect(db.query(`insert into org_phone_addresses (organization_id, number_country, business_name) values ($1, 'US', 'Twice')`, [ORG])).rejects.toThrow();
    await runFile(db, '257_number_requests.sql');
    expect(await one(db, `select count(*)::int from org_phone_addresses`)).toBe(2);
  });

  it('runs twice on a fresh database and keeps a request', async () => {
    const db = await setUp();
    await request(db);
    await runFile(db, '257_number_requests.sql');
    expect(await one(db, `select count(*)::int from org_number_requests`)).toBe(1);
  });

  it('takes only the states, countries and business types it knows', async () => {
    const db = await setUp();
    await expect(request(db, ORG, '+14155550132', 'maybe')).rejects.toThrow();
    await expect(asService(db, () => db.query(`insert into org_number_requests (organization_id, number, country) values ($1, '+14155550132', 'FR')`, [ORG]))).rejects.toThrow();
    await expect(db.query(`insert into org_phone_addresses (organization_id, number_country, business_name, business_type) values ($1, 'US', 'x', 'shop')`, [ORG])).rejects.toThrow();
    for (const status of ['waiting', 'buying', 'approved', 'refused', 'cancelled']) await request(db, ORG, `+1415555${String(100 + ['waiting', 'buying', 'approved', 'refused', 'cancelled'].indexOf(status)).padStart(4, '0')}`, status);
  });

  it('holds one open request for a number in a team; a refused one may be asked again', async () => {
    const db = await setUp();
    const first = await request(db);
    await expect(request(db)).rejects.toThrow();
    await db.query(`update org_number_requests set status = 'refused' where id = $1`, [first]);
    await request(db);
    expect(await one(db, `select count(*)::int from org_number_requests`)).toBe(2);
  });
});

describe('who may read and write requests', () => {
  it('a team\'s owner and admins read their own; a member, another team and a visitor read nothing', async () => {
    const db = await setUp();
    await request(db, ORG, '+14155550132');
    await request(db, OTHER_ORG, '+14155550199');
    expect(await seen(db, OWNER)).toEqual(['+14155550132']);
    expect(await seen(db, SAM)).toEqual(['+14155550132']);
    expect(await seen(db, DANA)).toEqual([]);
    expect(await seen(db, PRIYA)).toEqual(['+14155550199']);
    await db.exec(`set role anon`);
    await expect(db.query(`select * from org_number_requests`)).rejects.toThrow(/permission denied/);
    await db.exec(`reset role`);
  });

  it('a customer cannot ask, approve, refuse or remove from the browser: only the server writes', async () => {
    const db = await setUp();
    const id = await request(db);
    await asUser(db, OWNER, async () => {
      await expect(db.query(`insert into org_number_requests (organization_id, number, country) values ($1, '+14155550140', 'US')`, [ORG])).rejects.toThrow(/permission denied/);
      await expect(db.query(`update org_number_requests set status = 'approved' where id = $1`, [id])).rejects.toThrow(/permission denied/);
      await expect(db.query(`delete from org_number_requests where id = $1`, [id])).rejects.toThrow(/permission denied/);
    });
    await asUser(db, PRIYA, async () => {
      await expect(db.query(`update org_number_requests set status = 'approved' where id = $1`, [id])).rejects.toThrow(/permission denied/);
    });
    expect(await one(db, `select status from org_number_requests where id = $1`, [id])).toBe('waiting');
    // The server can.
    await asService(db, () => db.query(`update org_number_requests set status = 'approved' where id = $1`, [id]));
    expect(await one(db, `select status from org_number_requests where id = $1`, [id])).toBe('approved');
  });

  it('the business details are the server\'s only: no customer reads or writes them from the browser', async () => {
    const db = await setUp();
    await asService(db, () => db.query(`insert into org_phone_addresses (organization_id, number_country, business_name) values ($1, 'US', 'Northwind Studio LLC')`, [ORG]));
    for (const user of [OWNER, PRIYA]) {
      await asUser(db, user, async () => {
        await expect(db.query(`select * from org_phone_addresses`)).rejects.toThrow(/permission denied/);
        await expect(db.query(`update org_phone_addresses set business_name = 'x'`)).rejects.toThrow(/permission denied/);
      });
    }
  });

  it('the helper the read rule uses says nothing about other teams, and is not for visitors', async () => {
    const db = await setUp();
    expect(await asUser(db, OWNER, () => one(db, `select number_requests_readable($1)`, [ORG]))).toBe(true);
    expect(await asUser(db, OWNER, () => one(db, `select number_requests_readable($1)`, [OTHER_ORG]))).toBe(false);
    expect(await asUser(db, DANA, () => one(db, `select number_requests_readable($1)`, [ORG]))).toBe(false);
    await db.exec(`set role anon`);
    await expect(db.query(`select number_requests_readable($1)`, [ORG])).rejects.toThrow(/permission denied/);
    await db.exec(`reset role`);
  });
});
