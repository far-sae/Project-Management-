// @vitest-environment node
// Payroll tax and filing in the database (278_payroll_tax.sql), run on a real
// Postgres: the employer's tax numbers, a person's India details and the India
// figures of a payslip are for the owner and for people the owner gave
// "Payroll tax and filing" only. An admin has it only when given. Every change
// of the numbers leaves an audit line without the numbers.
// People and numbers are made up.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111'; // Mara, the owner
const DANA = '22222222-2222-4222-8222-222222222222'; // Dana: an admin, given nothing
const RAJ = '33333333-3333-4333-8333-333333333333'; // Raj: an admin the owner gave HR and payroll tax
const TOM = '44444444-4444-4444-8444-444444444444'; // Tom Okafor: a member with all of HR, not payroll tax
const PRIYA = '55555555-5555-4555-8555-555555555555'; // Priya Nair: a member the owner gave HR and payroll tax
const VIC = '66666666-6666-4666-8666-666666666666'; // Vic: a client (viewer), with rows that should give nothing
const STRANGER = '77777777-7777-4777-8777-777777777777'; // not in the team
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ORG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const WS_GYM = 'c0000000-0000-4000-8000-00000000000a'; // Kestrel Gym
const WS_CAFE = 'c0000000-0000-4000-8000-00000000000b'; // Harbour Café
const WS_OTHER = 'c0000000-0000-4000-8000-00000000000c'; // a workspace of the other organisation
const RUN = 'd0000000-0000-4000-8000-000000000001';
const SLIP_PRIYA = 'e0000000-0000-4000-8000-000000000001';
const SLIP_TOM = 'e0000000-0000-4000-8000-000000000002';

// What 278 leans on and the harness does not have: payroll (037) and the audit log (095), as far as they are used.
const PRELUDE = `
  create table public.payroll_runs (run_id uuid primary key, organization_id uuid not null, status text not null default 'draft');
  create table public.payroll_items (
    item_id uuid primary key, run_id uuid not null references public.payroll_runs(run_id) on delete cascade,
    organization_id uuid not null, user_id uuid not null
  );
  create table public.security_audit_log (
    event_id uuid primary key default gen_random_uuid(), organization_id uuid not null, actor_user_id uuid, actor_name text,
    action text not null, target_type text, target_id text, target_label text, metadata jsonb not null default '{}'::jsonb,
    ip text, user_agent text, occurred_at timestamptz not null default now()
  );
  -- The people on a project, which an Org admin's reach (272) looks at.
  alter table public.projects add column members jsonb default '[]'::jsonb;
`;
const BEFORE = ['036_time_tracking_and_expenses.sql', '213_member_access.sql', '214_member_page_access.sql', '242_owner_controls_access.sql'];
const NEW = '278_payroll_tax.sql';
const member = (userId: string, role: string) => ({ userId, role, status: 'active' });

async function team(...extra: string[]): Promise<PGlite> {
  const db = await openDbWith(PRELUDE, ...BEFORE, ...extra, NEW);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Kestrel Gym', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([member(OWNER, 'owner'), member(DANA, 'admin'), member(RAJ, 'admin'), member(TOM, 'member'), member(PRIYA, 'member'), member(VIC, 'viewer')]),
  ]);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Side job', '[]'::jsonb)`, [OTHER_ORG, STRANGER]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $4, 'Kestrel Gym'), ($2, $4, 'Harbour Café'), ($3, $5, 'Elsewhere')`,
    [WS_GYM, WS_CAFE, WS_OTHER, ORG, OTHER_ORG]);
  const give = (user: string, area: string, level: string) =>
    db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, $3, $4)`, [ORG, user, area, level]);
  await give(RAJ, 'hr', 'manage');
  await give(RAJ, 'hr_payroll_tax', 'use');
  await give(TOM, 'hr', 'manage');
  await give(PRIYA, 'hr', 'manage');
  await give(PRIYA, 'hr_payroll_tax', 'manage');
  await give(VIC, 'hr', 'manage');
  await give(VIC, 'hr_payroll_tax', 'use');
  await db.query(`insert into payroll_runs (run_id, organization_id) values ($1, $2)`, [RUN, ORG]);
  await db.query(`insert into payroll_items (item_id, run_id, organization_id, user_id) values ($1, $3, $4, $5), ($2, $3, $4, $6)`, [SLIP_PRIYA, SLIP_TOM, RUN, ORG, PRIYA, TOM]);
  return db;
}

const UK = { paye_reference: '123/AB456', accounts_office_reference: '123PA00012345' };
const addEmployer = async (db: PGlite, who: string, workspace = WS_GYM, country = 'GB', org = ORG, numbers: Record<string, string> = UK): Promise<boolean> => {
  try {
    await asUser(db, who, () => db.query(
      `insert into payroll_tax_employers (organization_id, workspace_id, country, numbers, updated_by_name) values ($1, $2, $3, $4::jsonb, 'somebody')`,
      [org, workspace, country, JSON.stringify(numbers)],
    ));
    return true;
  } catch {
    return false;
  }
};
const seen = (db: PGlite, who: string, table = 'payroll_tax_employers') =>
  asUser(db, who, () => one<number>(db, `select count(*)::int from ${table}`));

describe('migration 278: payroll tax and filing', () => {
  let db: PGlite;
  beforeAll(async () => { db = await team(); });

  it('can be run again, and leaves three tables with row level security on', async () => {
    await runFile(db, NEW);
    expect(await one(db, `select count(*)::int from pg_tables where schemaname = 'public' and tablename in ('payroll_tax_employers', 'payroll_india_staff', 'payroll_india_figures') and rowsecurity`)).toBe(3);
    expect(await one(db, `select count(*)::int from pg_policies where tablename in ('payroll_tax_employers', 'payroll_india_staff', 'payroll_india_figures')`)).toBe(12);
  });

  it('the owner saves the employer’s numbers and reads them', async () => {
    expect(await addEmployer(db, OWNER)).toBe(true);
    expect(await seen(db, OWNER)).toBe(1);
    // Who and when is the database's word, whatever the browser sent.
    expect(await one(db, `select updated_by::text from payroll_tax_employers where workspace_id = $1`, [WS_GYM])).toBe(OWNER);
  });

  it('an admin and a member with all of HR see nothing and save nothing until the part is given', async () => {
    for (const who of [DANA, TOM]) {
      expect(await seen(db, who), who).toBe(0);
      expect(await addEmployer(db, who, WS_CAFE, 'IE', ORG, { employer_number: '1234567T' }), who).toBe(false);
    }
    await asUser(db, DANA, () => db.query(`update payroll_tax_employers set numbers = '{}'::jsonb`));
    await asUser(db, TOM, () => db.query(`delete from payroll_tax_employers`));
    expect(await one(db, `select numbers->>'paye_reference' from payroll_tax_employers where workspace_id = $1`, [WS_GYM])).toBe('123/AB456');
  });

  it('an admin and a member the owner gave the part to read and save', async () => {
    expect(await seen(db, RAJ)).toBe(1);
    expect(await seen(db, PRIYA)).toBe(1);
    expect(await addEmployer(db, RAJ, WS_CAFE, 'IE', ORG, { employer_number: '1234567T' })).toBe(true);
    expect(await one(db, `select updated_by::text from payroll_tax_employers where workspace_id = $1`, [WS_CAFE])).toBe(RAJ);
  });

  it('the part alone is not enough: it needs all of HR, and the Payroll tab open', async () => {
    // HR without pay: payroll is not theirs, so payroll tax is not either.
    await db.query(`update org_member_access set level = 'use' where user_id = $1 and area = 'hr'`, [PRIYA]);
    expect(await seen(db, PRIYA)).toBe(0);
    await db.query(`update org_member_access set level = 'manage' where user_id = $1 and area = 'hr'`, [PRIYA]);
    expect(await seen(db, PRIYA)).toBe(2);
    // The owner closes the Payroll tab for Raj.
    await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'hr_payroll', 'off')`, [ORG, RAJ]);
    expect(await seen(db, RAJ)).toBe(0);
    await db.query(`delete from org_member_access where user_id = $1 and area = 'hr_payroll'`, [RAJ]);
    expect(await seen(db, RAJ)).toBe(2);
    // The owner takes the part back.
    await db.query(`update org_member_access set level = 'off' where user_id = $1 and area = 'hr_payroll_tax'`, [RAJ]);
    expect(await seen(db, RAJ)).toBe(0);
    await db.query(`update org_member_access set level = 'use' where user_id = $1 and area = 'hr_payroll_tax'`, [RAJ]);
  });

  it('a client, somebody outside the team and somebody not signed in get nothing', async () => {
    expect(await seen(db, VIC)).toBe(0);
    expect(await seen(db, STRANGER)).toBe(0);
    expect(await addEmployer(db, VIC, WS_CAFE, 'DE')).toBe(false);
    await db.exec(`set role anon`);
    try {
      await expect(db.query(`select * from payroll_tax_employers`)).rejects.toThrow();
      await expect(db.query(`select public.has_payroll_tax_access('${ORG}')`)).rejects.toThrow();
    } finally {
      await db.exec(`reset role`);
    }
  });

  it('keeps one employer for a workspace and a country, in a workspace of the same organisation, in a country that is offered', async () => {
    expect(await addEmployer(db, OWNER)).toBe(false); // the UK is there already for this workspace
    expect(await addEmployer(db, OWNER, WS_GYM, 'IN', ORG, { tan: 'DELK12345B' })).toBe(true); // staff in a second country
    expect(await addEmployer(db, OWNER, WS_OTHER, 'FR')).toBe(false); // a workspace of another organisation
    expect(await addEmployer(db, OWNER, WS_GYM, 'BR')).toBe(false);
    // The owner of another organisation reads only their own.
    expect(await seen(db, STRANGER)).toBe(0);
  });

  it('writes an audit line for every change: who, which fields, never the numbers', async () => {
    const lines = () => db.query<{ actor_user_id: string; action: string; target_type: string; metadata: { what: string; changed: string[]; country: string } }>(
      `select actor_user_id::text, action, target_type, metadata from security_audit_log where organization_id = $1 order by occurred_at, event_id`, [ORG]);
    const before = (await lines()).rows.length;
    expect(before).toBeGreaterThanOrEqual(3); // the three that were added above
    await asUser(db, PRIYA, () => db.query(
      `update payroll_tax_employers set numbers = numbers || '{"accounts_office_reference":"123PX0012345X"}'::jsonb,
         checklist = '{"agent_authorised":{"done":true,"date":"2026-12-11"}}'::jsonb
       where workspace_id = $1 and country = 'GB'`, [WS_GYM]));
    const after = (await lines()).rows;
    expect(after).toHaveLength(before + 1);
    const last = after.find((l) => l.metadata.what === 'changed')!;
    expect(last.actor_user_id).toBe(PRIYA);
    expect(last.action).toBe('settings_changed');
    expect(last.target_type).toBe('payroll_tax');
    expect(last.metadata.changed).toEqual(['number:accounts_office_reference', 'step:agent_authorised']);
    expect(JSON.stringify(after)).not.toMatch(/123PX0012345X|123\/AB456|123PA00012345|DELK12345B/);
    // A save that changes nothing leaves no line; removing a country does.
    await asUser(db, OWNER, () => db.query(`update payroll_tax_employers set updated_by_name = 'Mara' where workspace_id = $1 and country = 'GB'`, [WS_GYM]));
    expect((await lines()).rows).toHaveLength(before + 1);
    await asUser(db, OWNER, () => db.query(`delete from payroll_tax_employers where workspace_id = $1 and country = 'IN'`, [WS_GYM]));
    expect((await lines()).rows.filter((l) => l.metadata.what === 'removed')).toHaveLength(1);
  });

  it('a person’s India details: checked numbers, and only for people with the part', async () => {
    const save = async (who: string, uan: string): Promise<boolean> => {
      try {
        await asUser(db, who, () => db.query(
          `insert into payroll_india_staff (organization_id, user_id, uan, esic_ip_number, esi_applicable) values ($1, $2, $3, '5112345678', true)
           on conflict (organization_id, user_id) do update set uan = excluded.uan`, [ORG, PRIYA, uan]));
        return true;
      } catch {
        return false;
      }
    };
    expect(await save(OWNER, '100234567890')).toBe(true);
    expect(await save(OWNER, '12345')).toBe(false); // a UAN is 12 digits
    expect(await save(TOM, '100234567891')).toBe(false);
    expect(await save(DANA, '100234567891')).toBe(false);
    expect(await seen(db, TOM, 'payroll_india_staff')).toBe(0);
    expect(await seen(db, RAJ, 'payroll_india_staff')).toBe(1);
    // Not even the person themself reads it without the part (Priya has it; Tom does not).
    expect(await one(db, `select uan from payroll_india_staff where user_id = $1`, [PRIYA])).toBe('100234567890');
  });

  it('India figures hang only on a payslip of the same organisation, run and person', async () => {
    const save = async (who: string, item: string, user: string, org = ORG): Promise<boolean> => {
      try {
        await asUser(db, who, () => db.query(
          `insert into payroll_india_figures (item_id, run_id, organization_id, user_id, gross_wages, epf_wages, eps_wages, edli_wages, epf_ee, eps_er, epf_er_diff)
           values ($1, $2, $3, $4, 28000, 25000, 25000, 25000, 3000, 2083, 917)`, [item, RUN, org, user]));
        return true;
      } catch {
        return false;
      }
    };
    expect(await save(OWNER, SLIP_PRIYA, TOM)).toBe(false); // somebody else's payslip
    expect(await save(OWNER, SLIP_PRIYA, PRIYA)).toBe(true);
    expect(await save(TOM, SLIP_TOM, TOM)).toBe(false); // no part: not even for his own payslip
    expect(await save(RAJ, SLIP_TOM, TOM)).toBe(true);
    expect(await seen(db, TOM, 'payroll_india_figures')).toBe(0);
    expect(await seen(db, DANA, 'payroll_india_figures')).toBe(0);
    expect(await seen(db, PRIYA, 'payroll_india_figures')).toBe(2);
    // The figures go when the payslip goes.
    await db.query(`delete from payroll_items where item_id = $1`, [SLIP_TOM]);
    expect(await one(db, `select count(*)::int from payroll_india_figures`)).toBe(1);
  });
});

describe('migration 278 with an Org admin’s workspaces (272)', () => {
  it('an Org admin with the part reaches only the employers of the workspaces they open', async () => {
    const db = await team('185_hr_person_workspace.sql', '267_org_admin_own_workspace.sql', '268_org_admin_own_people.sql', '272_org_admin_workspaces.sql');
    await asUser(db, OWNER, async () => {
      await db.query(`insert into payroll_tax_employers (organization_id, workspace_id, country, numbers) values ($1, $2, 'GB', $4::jsonb), ($1, $3, 'IE', '{"employer_number":"1234567T"}'::jsonb)`,
        [ORG, WS_GYM, WS_CAFE, JSON.stringify(UK)]);
      // The owner puts Raj, an Org admin, in Kestrel Gym.
      await db.query(`insert into hr_person_workspaces (organization_id, user_id, workspace_id) values ($1, $2, $3)`, [ORG, RAJ, WS_GYM]);
    });
    expect(await asUser(db, RAJ, () => db.query<{ country: string }>(`select country from payroll_tax_employers`)).then((r) => r.rows.map((x) => x.country))).toEqual(['GB']);
    expect(await addEmployer(db, RAJ, WS_CAFE, 'DE', ORG, { betriebsnummer: '12345678' })).toBe(false);
    expect(await addEmployer(db, RAJ, WS_GYM, 'DE', ORG, { betriebsnummer: '12345678' })).toBe(true);
    // The owner still sees every workspace's.
    expect(await seen(db, OWNER)).toBe(3);
  });
});
