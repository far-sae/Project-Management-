// @vitest-environment node
// 263: an agreement can be sent to read, with no signature asked for. A new
// column on agreements, true for every agreement there already is, and the
// deal's timeline says "sent to read" instead of "signed by everyone" for one.
// Safe to run again (the harness runs every file twice).
import { describe, expect, it, vi } from 'vitest';
import { one, openDb, openDbWith } from './harness';

vi.setConfig({ testTimeout: 240_000 });

const FILE = '263_agreement_no_signature.sql';
const DEAL = '0d000000-0000-4000-8000-000000000001';
const ORG = '0d000000-0000-4000-8000-000000000002';
const WS = '0d000000-0000-4000-8000-000000000003';

/** The agreements table as far as 263 and the deal timeline (191) lean on it, with one agreement already there. */
const AGREEMENTS = `
  create table public.sr_agreements (
    id uuid primary key default gen_random_uuid(), title text not null default '', status text not null default 'Draft',
    sender_first boolean not null default false, crm_deal_id uuid
  );
  insert into public.sr_agreements (title) values ('Northwind Studio NDA');
  create table public.crm_deals (id uuid primary key, organization_id uuid, workspace_id uuid, contact_id uuid, company_id uuid);
  create table public.crm_activities (
    id uuid primary key default gen_random_uuid(), organization_id uuid, workspace_id uuid, user_id uuid, type text,
    description text, deal_id uuid, contact_id uuid, company_id uuid, metadata jsonb
  );
  insert into public.crm_deals (id, organization_id, workspace_id) values ('${DEAL}', '${ORG}', '${WS}');
`;

describe('263_agreement_no_signature.sql', () => {
  it('adds needs_signature, true for the agreements already there and for new ones, and it cannot be empty', async () => {
    const d = await openDbWith(AGREEMENTS, FILE);
    expect(await one<boolean>(d, `select needs_signature from public.sr_agreements where title = 'Northwind Studio NDA'`)).toBe(true);
    await d.query(`insert into public.sr_agreements (title) values ('Welcome pack')`);
    expect(await one<boolean>(d, `select needs_signature from public.sr_agreements where title = 'Welcome pack'`)).toBe(true);
    await d.query(`update public.sr_agreements set needs_signature = false where title = 'Welcome pack'`);
    expect(await one<boolean>(d, `select needs_signature from public.sr_agreements where title = 'Welcome pack'`)).toBe(false);
    await expect(d.query(`update public.sr_agreements set needs_signature = null`)).rejects.toThrow();
  });

  it('does nothing, and fails nothing, where there is no agreements table yet', async () => {
    const d = await openDb(FILE);
    expect(await one<string | null>(d, `select to_regclass('public.sr_agreements')::text`)).toBeNull();
  });

  it("the deal's timeline says a document sent to read was sent, not signed", async () => {
    const d = await openDbWith(AGREEMENTS, '191_documents_on_deal_timeline.sql', FILE);
    await d.query(`insert into public.sr_agreements (title, crm_deal_id, needs_signature) values ('Welcome pack', '${DEAL}', false)`);
    await d.query(`insert into public.sr_agreements (title, crm_deal_id) values ('Northwind Studio NDA 2', '${DEAL}')`);
    await d.query(`update public.sr_agreements set status = 'Completed' where crm_deal_id is not null`);
    const lines = (await d.query<{ description: string }>(`select description from public.crm_activities order by description`)).rows.map((r) => r.description);
    expect(lines).toEqual([
      'Agreement “Northwind Studio NDA 2” was signed by everyone',
      'Agreement “Welcome pack” was sent to read (no signature asked for)',
    ]);
  });
});
