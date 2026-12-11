// @vitest-environment node
// Automatic reminders for agreements and invoices (282_document_reminders.sql):
// the yes for one document, each reminder once only, and nothing for the browser.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const NEW = '282_document_reminders.sql';
const USER = '11111111-1111-4111-8111-111111111111';
const WS = 'b0000000-0000-4000-8000-00000000000a';
const AGREEMENT = 'c0000000-0000-4000-8000-00000000000a';
const INVOICE = 'd0000000-0000-4000-8000-00000000000a';

/** The three Signroom tables the file leans on, as far as it looks at them (184_signroom.sql). */
const SIGNROOM = `
  create table public.sr_workspaces (id uuid primary key, name text not null default '');
  create table public.sr_agreements (id uuid primary key, workspace_id uuid not null references public.sr_workspaces (id) on delete cascade, deadline date);
  create table public.sr_invoices (id uuid primary key, workspace_id uuid not null references public.sr_workspaces (id) on delete cascade, due_date date);
`;

async function fresh(): Promise<PGlite> {
  const db = await openDbWith(SIGNROOM, NEW);
  await db.query(`insert into sr_workspaces (id, name) values ($1, 'Northwind Studio')`, [WS]);
  await db.query(`insert into sr_agreements (id, workspace_id, deadline) values ($1, $2, '2026-12-14')`, [AGREEMENT, WS]);
  await db.query(`insert into sr_invoices (id, workspace_id, due_date) values ($1, $2, '2026-12-14')`, [INVOICE, WS]);
  return db;
}

const plan = (db: PGlite, column: 'agreement_id' | 'invoice_id', id: string) =>
  one<string>(db, `insert into sr_reminder_plans (workspace_id, ${column}, due_date) values ($1, $2, '2026-12-14') returning id`, [WS, id]);
const remind = (db: PGlite, planId: string, kind: string, key: string, status = 'sending') =>
  db.query(`insert into sr_reminders (plan_id, workspace_id, kind, recipient_key, recipient, status) values ($1, $2, $3, $4, $4, $5)`, [planId, WS, kind, key, status]);

describe('282: automatic reminders', () => {
  it('does nothing where Signroom is not there, and runs twice without harm', async () => {
    const bare = await openDb(NEW);
    expect(await one(bare, `select to_regclass('public.sr_reminder_plans')`)).toBeNull();
    const db = await fresh();
    await runFile(db, NEW);
    expect(await one(db, `select to_regclass('public.sr_reminders')::text`)).toBe('sr_reminders');
  });

  it('new documents start with reminders ticked, for workspaces already there too', async () => {
    const db = await fresh();
    expect(await one(db, `select auto_reminders from sr_workspaces where id = $1`, [WS])).toBe(true);
  });

  it('keeps one plan for a document, for an agreement or an invoice and never both', async () => {
    const db = await fresh();
    await plan(db, 'agreement_id', AGREEMENT);
    await plan(db, 'invoice_id', INVOICE);
    await expect(plan(db, 'agreement_id', AGREEMENT)).rejects.toThrow(/duplicate key/);
    await expect(plan(db, 'invoice_id', INVOICE)).rejects.toThrow(/duplicate key/);
    await expect(db.query(`insert into sr_reminder_plans (workspace_id) values ($1)`, [WS])).rejects.toThrow(/sr_reminder_plans_one_document/);
    await expect(
      db.query(`insert into sr_reminder_plans (workspace_id, agreement_id, invoice_id) values ($1, $2, $3)`, [WS, AGREEMENT, INVOICE]),
    ).rejects.toThrow();
    // Switching on again is a change of the one row (what the server's upsert does).
    await db.query(
      `insert into sr_reminder_plans (workspace_id, agreement_id, active, due_date) values ($1, $2, false, null)
       on conflict (agreement_id) do update set active = excluded.active, due_date = excluded.due_date`,
      [WS, AGREEMENT],
    );
    expect(await one(db, `select active from sr_reminder_plans where agreement_id = $1`, [AGREEMENT])).toBe(false);
    expect(await one(db, `select count(*)::int from sr_reminder_plans`)).toBe(2);
  });

  it('lets a reminder be claimed once only for a person and a kind', async () => {
    const db = await fresh();
    const id = await plan(db, 'agreement_id', AGREEMENT);
    await remind(db, id, 'before', 'signer-1');
    await expect(remind(db, id, 'before', 'signer-1')).rejects.toThrow(/sr_reminders_once/);
    // Another kind, and another person, are reminders of their own.
    await remind(db, id, 'due', 'signer-1');
    await remind(db, id, 'before', 'signer-2');
    await expect(remind(db, id, 'weekly', 'signer-1')).rejects.toThrow(/check/);
    await expect(remind(db, id, 'due', 'signer-3', 'done')).rejects.toThrow(/check/);
    expect(await one(db, `select attempts from sr_reminders where recipient_key = 'signer-2'`)).toBe(1);
  });

  it('goes with its document: deleting an agreement or an invoice removes its plan and its reminders', async () => {
    const db = await fresh();
    const a = await plan(db, 'agreement_id', AGREEMENT);
    const i = await plan(db, 'invoice_id', INVOICE);
    await remind(db, a, 'before', 'signer-1', 'sent');
    await remind(db, i, 'before', 'elena.rossi@harbourdental.example', 'sent');
    await db.query(`delete from sr_agreements where id = $1`, [AGREEMENT]);
    expect(await one(db, `select count(*)::int from sr_reminders`)).toBe(1);
    await db.query(`delete from sr_invoices where id = $1`, [INVOICE]);
    expect(await one(db, `select count(*)::int from sr_reminder_plans`)).toBe(0);
    expect(await one(db, `select count(*)::int from sr_reminders`)).toBe(0);
  });

  it('is closed to the browser and open to the server', async () => {
    const db = await fresh();
    const id = await plan(db, 'agreement_id', AGREEMENT);
    await remind(db, id, 'before', 'signer-1', 'sent');
    for (const table of ['sr_reminder_plans', 'sr_reminders']) {
      await expect(asUser(db, USER, () => db.query(`select * from ${table}`))).rejects.toThrow(/permission denied/);
      await expect(asUser(db, USER, () => db.query(`delete from ${table}`))).rejects.toThrow(/permission denied/);
      expect(await one(db, `select relrowsecurity from pg_class where relname = $1`, [table])).toBe(true);
      expect(await asService(db, () => one(db, `select count(*)::int from ${table}`))).toBe(1);
    }
  });
});
