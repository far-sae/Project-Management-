// @vitest-environment node
// HR is the owner's (254): an admin sees only their own hours, leave, pay,
// documents and expenses, like a member. Somebody the owner gave HR on
// Team -> Pages sees what that level gives, an admin too: "use" is the HR
// work without pay, "manage" is all of it. Finalising and paying a pay run is
// the owner's only. And "Has left": the owner keeps a row for somebody who
// left, before they are taken out of the team.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDbWith, STORAGE } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const TOM = '22222222-2222-4222-8222-222222222222'; // Tom Okafor: an admin, no HR given
const PRIYA = '33333333-3333-4333-8333-333333333333'; // Priya Nair: an admin with HR "use"
const DANA = '44444444-4444-4444-8444-444444444444'; // Dana: an admin with HR "manage"
const SAM = '55555555-5555-4555-8555-555555555555'; // Sam: a member
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RUN = 'f0000000-0000-4000-8000-000000000001';
const DRAFT = 'f0000000-0000-4000-8000-000000000002';

const FILES = [
  '036_time_tracking_and_expenses.sql',
  '037_hr_payroll.sql',
  '049_payroll_admin_edit_finalized.sql',
  '050_payroll_admin_paid_edits.sql',
  '179_hr_leave_and_documents.sql',
  '213_member_access.sql',
  '214_member_page_access.sql',
  '220_income.sql',
  '222_payroll_uk_figures.sql',
  '223_payroll_lines.sql',
  '224_hr_area_access.sql',
  '249_hr_clock_safe.sql',
  '251_hr_self_service.sql',
  '254_hr_leavers.sql',
];

async function team(): Promise<PGlite> {
  const db = await openDbWith(STORAGE, ...FILES);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      { userId: OWNER, role: 'owner', status: 'active', displayName: 'Olivia' },
      { userId: TOM, role: 'admin', status: 'active', displayName: 'Tom Okafor' },
      { userId: PRIYA, role: 'admin', status: 'active', displayName: 'Priya Nair' },
      { userId: DANA, role: 'admin', status: 'active', displayName: 'Dana' },
      { userId: SAM, role: 'member', status: 'active', displayName: 'Sam', email: 'Sam@Example.com' },
    ]),
  ]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Main')`, [WS, ORG]);
  await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'hr', 'use'), ($1, $3, 'hr', 'manage')`, [ORG, PRIYA, DANA]);

  // Sam's and Tom's hours, leave, documents, expenses; Sam's profile and payslip.
  await db.query(`insert into time_entries (organization_id, user_id, clocked_in_at, clocked_out_at)
    values ($1, $2, '2026-12-01 08:00+00', '2026-12-01 16:00+00'), ($1, $3, '2026-12-01 09:00+00', '2026-12-01 17:00+00')`, [ORG, SAM, TOM]);
  await db.query(`insert into leave_requests (organization_id, user_id, start_date, end_date, days, status, created_by)
    values ($1, $2, '2026-12-14', '2026-12-15', 2, 'pending', $2), ($1, $3, '2026-12-21', '2026-12-21', 1, 'pending', $3)`, [ORG, SAM, TOM]);
  await db.query(`insert into employee_documents (organization_id, user_id, title, file_name, file_path, uploaded_by)
    values ($1, $2, 'Contract', 'c.pdf', $3, $4)`, [ORG, SAM, `${ORG}/${SAM}/c.pdf`, OWNER]);
  await db.query(`insert into storage.objects (bucket_id, name) values ('hr-documents', $1), ('expense-receipts', $2)`, [`${ORG}/${SAM}/c.pdf`, `${ORG}/${SAM}/fuel.pdf`]);
  await db.query(`insert into expenses (organization_id, user_id, title, amount) values ($1, $2, 'Fuel', 40), ($1, $3, 'Train', 20)`, [ORG, SAM, TOM]);
  await db.query(`insert into employee_profiles (organization_id, user_id, display_name, job_title, pay_rate) values ($1, $2, 'Sam', 'Painter', 25)`, [ORG, SAM]);
  await db.query(`insert into payroll_runs (run_id, organization_id, period_start, period_end, status) values ($1, $3, '2026-11-01', '2026-11-30', 'finalized'), ($2, $3, '2026-12-01', '2026-12-31', 'draft')`, [RUN, DRAFT, ORG]);
  await db.query(`insert into payroll_items (run_id, organization_id, user_id, user_name, gross_pay, net_pay) values ($1, $2, $3, 'Sam', 3000, 2400)`, [RUN, ORG, SAM]);
  await db.query(`insert into income_entries (organization_id, workspace_id, title, amount, currency, received_on) values ($1, $2, 'Job', 500, 'GBP', '2026-12-01')`, [ORG, WS]);
  return db;
}

const users = (db: PGlite, who: string, sql: string, params: unknown[] = []) =>
  asUser(db, who, async () => (await db.query<{ user_id: string }>(sql, params)).rows.map((r) => r.user_id).sort());
const count = (db: PGlite, who: string, sql: string, params: unknown[] = []) =>
  asUser(db, who, async () => (await db.query(sql, params)).rows.length);

describe('HR is the owner\'s: an admin sees only their own', () => {
  let db: PGlite;
  beforeAll(async () => { db = await team(); });

  it('does not let an admin read a member\'s hours, leave, documents, expenses, profile or payslip', async () => {
    expect(await users(db, TOM, `select user_id from time_entries`)).toEqual([TOM]);
    expect(await users(db, TOM, `select user_id from leave_requests`)).toEqual([TOM]);
    expect(await users(db, TOM, `select user_id from expenses`)).toEqual([TOM]);
    expect(await count(db, TOM, `select 1 from employee_documents`)).toBe(0);
    expect(await count(db, TOM, `select 1 from employee_profiles`)).toBe(0);
    expect(await count(db, TOM, `select 1 from payroll_items`)).toBe(0);
    expect(await count(db, TOM, `select 1 from payroll_runs`)).toBe(0);
    expect(await count(db, TOM, `select 1 from income_entries`)).toBe(0);
    expect(await count(db, TOM, `select 1 from storage.objects`)).toBe(0);
  });

  it('does not let an admin change a member\'s leave or add a document for them', async () => {
    await asUser(db, TOM, () => db.query(`update leave_requests set status = 'approved' where user_id = $1`, [SAM]));
    expect(await one(db, `select status from leave_requests where user_id = $1`, [SAM])).toBe('pending');
    await expect(asUser(db, TOM, () => db.query(`insert into employee_documents (organization_id, user_id, title, file_name, file_path, uploaded_by) values ($1, $2, 'x', 'x.pdf', 'x', $3)`, [ORG, SAM, TOM]))).rejects.toThrow();
  });

  it('gives an admin with HR "use" the hours, leave and documents, and no pay', async () => {
    expect(await users(db, PRIYA, `select user_id from time_entries`)).toEqual([TOM, SAM].sort());
    expect(await users(db, PRIYA, `select user_id from leave_requests`)).toEqual([TOM, SAM].sort());
    expect(await count(db, PRIYA, `select 1 from employee_documents`)).toBe(1);
    expect(await count(db, PRIYA, `select 1 from storage.objects where bucket_id = 'hr-documents'`)).toBe(1);
    expect(await count(db, PRIYA, `select 1 from payroll_items`)).toBe(0);
    expect(await count(db, PRIYA, `select 1 from employee_profiles`)).toBe(0);
    expect(await count(db, PRIYA, `select 1 from expenses`)).toBe(0);
    expect(await count(db, PRIYA, `select 1 from income_entries`)).toBe(0);
  });

  it('gives an admin with HR "manage" the pay too', async () => {
    expect(await users(db, DANA, `select user_id from payroll_items`)).toEqual([SAM]);
    expect(await count(db, DANA, `select 1 from employee_profiles`)).toBe(1);
    expect(await users(db, DANA, `select user_id from expenses`)).toEqual([TOM, SAM].sort());
    expect(await count(db, DANA, `select 1 from income_entries`)).toBe(1);
    expect(await count(db, DANA, `select 1 from storage.objects where bucket_id = 'expense-receipts'`)).toBe(1);
  });

  it('leaves no HR policy that lets every admin in, also for the change history of hours', async () => {
    const left = await one<string[]>(db, `select coalesce(array_agg(tablename || '.' || policyname), '{}') from pg_policies
      where (tablename in ('time_entries', 'time_entry_changes', 'hr_time_fix_requests', 'leave_requests', 'leave_allowances', 'public_holidays',
        'employee_documents', 'employee_profiles', 'expenses', 'income_entries', 'payroll_runs', 'payroll_items', 'payroll_lines', 'payroll_uk_figures')
        or (schemaname = 'storage' and (coalesce(qual, '') || coalesce(with_check, '')) ~ '(hr-documents|expense-receipts)'))
        and (coalesce(qual, '') || coalesce(with_check, '')) like '%is_org_admin_or_owner%'`);
    expect(left).toEqual([]);
    expect(await one(db, `select count(*)::int from pg_policies where tablename = 'time_entry_changes'`)).toBeGreaterThan(0);
  });

  it('lets the owner read everybody\'s', async () => {
    expect(await users(db, OWNER, `select user_id from time_entries`)).toEqual([TOM, SAM].sort());
    expect(await users(db, OWNER, `select user_id from leave_requests`)).toEqual([TOM, SAM].sort());
    expect(await count(db, OWNER, `select 1 from employee_documents`)).toBe(1);
    expect(await count(db, OWNER, `select 1 from employee_profiles`)).toBe(1);
    expect(await users(db, OWNER, `select user_id from payroll_items`)).toEqual([SAM]);
    expect(await users(db, OWNER, `select user_id from expenses`)).toEqual([TOM, SAM].sort());
    expect(await count(db, OWNER, `select 1 from income_entries`)).toBe(1);
    expect(await count(db, OWNER, `select 1 from storage.objects`)).toBe(2);
  });

  it('lets somebody with HR approve another person\'s leave, never their own', async () => {
    await asUser(db, PRIYA, () => db.query(`update leave_requests set status = 'approved' where user_id = $1`, [SAM]));
    expect(await one(db, `select status from leave_requests where user_id = $1`, [SAM])).toBe('approved');
    const own = await one<string>(db, `insert into leave_requests (organization_id, user_id, start_date, end_date, days, created_by) values ($1, $2, '2027-01-04', '2027-01-04', 1, $2) returning id`, [ORG, PRIYA]);
    await expect(asUser(db, PRIYA, () => db.query(`update leave_requests set status = 'approved' where id = $1`, [own]))).rejects.toThrow(/own/i);
  });
});

describe('A pay run is finalised and paid by the owner only', () => {
  it('stops an admin with HR "manage" finalising or paying, and lets the owner', async () => {
    const db = await team();
    await expect(asUser(db, DANA, () => db.query(`update payroll_runs set status = 'finalized' where run_id = $1`, [DRAFT]))).rejects.toThrow();
    expect(await one(db, `select status from payroll_runs where run_id = $1`, [DRAFT])).toBe('draft');
    await asUser(db, DANA, () => db.query(`update payroll_runs set status = 'paid' where run_id = $1`, [RUN])).catch(() => undefined);
    expect(await one(db, `select status from payroll_runs where run_id = $1`, [RUN])).toBe('finalized');

    await asUser(db, OWNER, () => db.query(`update payroll_runs set status = 'finalized' where run_id = $1`, [DRAFT]));
    await asUser(db, OWNER, () => db.query(`update payroll_runs set status = 'paid' where run_id = $1`, [RUN]));
    expect(await one(db, `select string_agg(status, ',' order by period_start) from payroll_runs`)).toBe('paid,finalized');
  });
});

describe('Has left', () => {
  it('lets the owner keep a row for somebody who left, with their name, email and job title', async () => {
    const db = await team();
    const row = await asUser(db, OWNER, () => one<Record<string, unknown>>(db, `select record_hr_leaver($1, $2, '2026-12-04', '  Moved abroad  ')`, [ORG, SAM]));
    expect(row).toMatchObject({ user_id: SAM, display_name: 'Sam', email: 'sam@example.com', job_title: 'Painter', left_on: '2026-12-04', note: 'Moved abroad', recorded_by: OWNER });
    // No new pay run picks them up; nothing of theirs is deleted.
    expect(await one(db, `select row_to_json(p)::jsonb from (select status, termination_date from employee_profiles where user_id = $1) p`, [SAM]))
      .toEqual({ status: 'terminated', termination_date: '2026-12-04' });
    expect(await one(db, `select count(*)::int from payroll_items where user_id = $1`, [SAM])).toBe(1);
    expect(await one(db, `select count(*)::int from time_entries where user_id = $1`, [SAM])).toBe(1);

    // Said again: the same row, changed.
    await asUser(db, OWNER, () => db.query(`select record_hr_leaver($1, $2, '2026-12-05', null)`, [ORG, SAM]));
    expect(await one(db, `select count(*)::int from hr_leavers`)).toBe(1);
    expect(await one(db, `select left_on::text from hr_leavers`)).toBe('2026-12-05');
  });

  it('is the owner\'s only, and never for the owner or somebody outside the team', async () => {
    const db = await team();
    for (const who of [TOM, DANA, SAM]) {
      await expect(asUser(db, who, () => db.query(`select record_hr_leaver($1, $2, null, null)`, [ORG, who === SAM ? TOM : SAM]))).rejects.toThrow(/only the owner/i);
    }
    await expect(asUser(db, OWNER, () => db.query(`select record_hr_leaver($1, $2, null, null)`, [ORG, OWNER]))).rejects.toThrow(/owner/i);
    await expect(asUser(db, OWNER, () => db.query(`select record_hr_leaver($1, $2, null, null)`, [ORG, 'cccccccc-cccc-4ccc-8ccc-cccccccccccc']))).rejects.toThrow(/not in your team/i);
    // Nobody writes the table straight.
    await expect(asUser(db, OWNER, () => db.query(`insert into hr_leavers (organization_id, user_id) values ($1, $2)`, [ORG, SAM]))).rejects.toThrow(/permission denied/);
  });

  it('is read by the owner and the people with HR, not by an admin without it or a member', async () => {
    const db = await team();
    await asUser(db, OWNER, () => db.query(`select record_hr_leaver($1, $2, null, null)`, [ORG, SAM]));
    expect(await count(db, OWNER, `select 1 from hr_leavers`)).toBe(1);
    expect(await count(db, PRIYA, `select 1 from hr_leavers`)).toBe(1);
    expect(await count(db, TOM, `select 1 from hr_leavers`)).toBe(0);
    expect(await count(db, SAM, `select 1 from hr_leavers`)).toBe(0);
  });
});
