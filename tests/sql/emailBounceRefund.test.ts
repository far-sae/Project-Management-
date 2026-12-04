// @vitest-environment node
// An email that was charged and then came back: the tenth of a credit it cost
// is given back, once (233). Bounced, failed and never-sent emails are free.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MSG = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const OTHER = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

async function mail(): Promise<PGlite> {
  const db = await openDb('228_credits.sql');
  // The part of the outbox (152, 157) this file leans on.
  await db.exec(`create table public.email_messages (id uuid primary key, organization_id uuid not null, status text not null default 'sent', bounced_at timestamptz, replied_at timestamptz)`);
  for (let round = 0; round < 2; round++) await runFile(db, '233_email_bounce_refund.sql');
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', '[]'::jsonb)`, [ORG, OWNER]);
  await db.query(`insert into email_messages (id, organization_id) values ($1, $3), ($2, $3)`, [MSG, OTHER, ORG]);
  return db;
}
const balance = (db: PGlite) => one<number>(db, `select (plan_credits + topup_credits)::float8 from credit_wallets where owner_id = $1`, [OWNER]);
const charge = (db: PGlite, id: string) =>
  asService(db, () => db.query(`select credits_spend($1, null, null, 'email_sent', 1, $2, null, 'settle')`, [ORG, `email:${id}`]));

describe('an email that comes back', () => {
  it('gives back what it cost, once, however often the bounce is written', async () => {
    const db = await mail();
    await charge(db, MSG);
    await charge(db, OTHER);
    expect(await balance(db)).toBe(49.8);
    await db.query(`update email_messages set bounced_at = now() where id = $1`, [MSG]);
    expect(await balance(db)).toBe(49.9);
    await db.query(`update email_messages set bounced_at = now() + interval '1 hour' where id = $1`, [MSG]);
    await db.query(`update email_messages set bounced_at = null where id = $1`, [MSG]);
    await db.query(`update email_messages set bounced_at = now() where id = $1`, [MSG]);
    expect(await balance(db)).toBe(49.9);
    expect(await one(db, `select count(*)::int from credit_ledger where kind = 'refund'`)).toBe(1);
  });

  it('gives nothing back for a reply, or for an email that was never charged', async () => {
    const db = await mail();
    await charge(db, MSG);
    await db.query(`update email_messages set replied_at = now() where id = $1`, [MSG]);
    await db.query(`update email_messages set bounced_at = now() where id = $1`, [OTHER]);
    expect(await balance(db)).toBe(49.9);
  });

  it('is still written down when the credits cannot be reached', async () => {
    const db = await mail();
    await charge(db, MSG);
    await db.exec(`alter table credit_ledger rename to credit_ledger_gone`);
    await db.query(`update email_messages set bounced_at = now() where id = $1`, [MSG]);
    expect(await one(db, `select bounced_at is not null from email_messages where id = $1`, [MSG])).toBe(true);
  });

  it('cannot be called from the browser, and changes nothing where there is no outbox yet', async () => {
    const db = await mail();
    await expect(asUser(db, OWNER, () => db.query(`select email_bounce_refund()`))).rejects.toThrow();
    const bare = await openDb('228_credits.sql', '233_email_bounce_refund.sql');
    expect(await one(bare, `select count(*)::int from pg_trigger where tgname = 'email_bounce_refund'`)).toBe(0);
  });
});
