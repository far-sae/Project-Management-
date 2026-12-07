// @vitest-environment node
// My HR (251): every person sees their own hours, leave, payslips, documents and
// expenses, and nobody else's; nobody approves their own leave or expenses
// (the owner's own are allowed and marked as recorded by the owner); new
// expense receipts are kept in a private place.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDbWith, runFile, STORAGE } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const SAM = '33333333-3333-4333-8333-333333333333';
const DANA = '44444444-4444-4444-8444-444444444444';
const PRIYA = '55555555-5555-4555-8555-555555555555'; // a member with HR "manage"
const TOM = '66666666-6666-4666-8666-666666666666'; // a member with HR "use"
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RUN_FINAL = 'f0000000-0000-4000-8000-000000000001';
const RUN_DRAFT = 'f0000000-0000-4000-8000-000000000002';
const ITEM_SAM = 'e0000000-0000-4000-8000-000000000001';
const ITEM_DANA = 'e0000000-0000-4000-8000-000000000002';
const ITEM_SAM_DRAFT = 'e0000000-0000-4000-8000-000000000003';

const FILES = [
  '036_time_tracking_and_expenses.sql',
  '037_hr_payroll.sql',
  '049_payroll_admin_edit_finalized.sql',
  '050_payroll_admin_paid_edits.sql',
  '179_hr_leave_and_documents.sql',
  '213_member_access.sql',
  '214_member_page_access.sql',
  '222_payroll_uk_figures.sql',
  '223_payroll_lines.sql',
  '224_hr_area_access.sql',
  '251_hr_self_service.sql',
];

async function team(): Promise<PGlite> {
  const db = await openDbWith(STORAGE, ...FILES);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      { userId: OWNER, role: 'owner', status: 'active' },
      { userId: ADMIN, role: 'admin', status: 'active' },
      { userId: SAM, role: 'member', status: 'active' },
      { userId: DANA, role: 'member', status: 'active' },
      { userId: PRIYA, role: 'member', status: 'active' },
      { userId: TOM, role: 'member', status: 'active' },
    ]),
  ]);
  await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'hr', 'manage'), ($1, $3, 'hr', 'use')`, [ORG, PRIYA, TOM]);

  // Pay: a finalised run with Sam's and Dana's payslips, and a draft run with Sam's next one.
  await db.query(`insert into payroll_runs (run_id, organization_id, period_start, period_end, pay_date, status, notes, total_gross, total_net)
    values ($1, $3, '2026-11-01', '2026-11-30', '2026-11-30', 'finalized', 'Bonus for Dana agreed', 9000, 7000),
           ($2, $3, '2026-12-01', '2026-12-31', null, 'draft', null, 0, 0)`, [RUN_FINAL, RUN_DRAFT, ORG]);
  await db.query(`insert into payroll_items (item_id, run_id, organization_id, user_id, user_name, gross_pay, net_pay)
    values ($1, $4, $6, $7, 'Sam', 3000, 2400), ($2, $4, $6, $8, 'Dana', 6000, 4600), ($3, $5, $6, $7, 'Sam', 3100, 2500)`,
  [ITEM_SAM, ITEM_DANA, ITEM_SAM_DRAFT, RUN_FINAL, RUN_DRAFT, ORG, SAM, DANA]);
  await db.query(`insert into payroll_lines (item_id, run_id, organization_id, user_id, label, kind, amount)
    values ($1, $3, $4, $5, 'Pension', 'deduction', 120), ($2, $3, $4, $6, 'Pension', 'deduction', 240)`,
  [ITEM_SAM, ITEM_DANA, RUN_FINAL, ORG, SAM, DANA]);
  await db.query(`insert into employee_profiles (organization_id, user_id, display_name, department, bank_last4, pay_rate)
    values ($1, $2, 'Sam', 'Field', '4321', 25), ($1, $3, 'Dana', 'Office', '9876', 40)`, [ORG, SAM, DANA]);

  // Leave and documents of Sam and Dana.
  await db.query(`insert into leave_requests (organization_id, user_id, start_date, end_date, days, status, created_by)
    values ($1, $2, '2026-12-14', '2026-12-15', 2, 'pending', $2), ($1, $3, '2026-12-21', '2026-12-22', 2, 'pending', $3)`, [ORG, SAM, DANA]);
  await db.query(`insert into employee_documents (organization_id, user_id, title, file_name, file_path, uploaded_by)
    values ($1, $2, 'Contract', 'c.pdf', $4, $5), ($1, $3, 'Contract', 'd.pdf', $6, $5)`,
  [ORG, SAM, DANA, `${ORG}/${SAM}/x-c.pdf`, OWNER, `${ORG}/${DANA}/y-d.pdf`]);
  await db.query(`insert into storage.objects (bucket_id, name) values ('hr-documents', $1), ('hr-documents', $2)`, [`${ORG}/${SAM}/x-c.pdf`, `${ORG}/${DANA}/y-d.pdf`]);
  return db;
}

type Slips = { slips: Array<{ item: { user_id: string; item_id: string; net_pay: number }; run: Record<string, unknown>; lines: Array<{ label: string; amount: number }> }>; profile: Record<string, unknown> | null };
const mySlips = (db: PGlite, who: string) => asUser(db, who, () => one<Slips>(db, `select my_payslips($1)`, [ORG]));
const rows = (db: PGlite, who: string, sql: string, params: unknown[] = []) => asUser(db, who, async () => (await db.query(sql, params)).rows);

describe('My HR: each person sees only their own', () => {
  let db: PGlite;
  beforeAll(async () => { db = await team(); });

  it('gives a member their own finalised payslips, never a draft and never somebody else\'s', async () => {
    const sam = await mySlips(db, SAM);
    expect(sam.slips).toHaveLength(1);
    expect(sam.slips[0].item.item_id).toBe(ITEM_SAM);
    expect(sam.slips[0].lines.map((l) => l.label)).toEqual(['Pension']);
    expect(sam.slips[0].run).toMatchObject({ run_id: RUN_FINAL, status: 'finalized', period_start: '2026-11-01' });
    // The run's notes and the totals of everybody's pay are not the member's to see.
    expect(sam.slips[0].run).not.toHaveProperty('notes');
    expect(sam.slips[0].run).not.toHaveProperty('total_gross');
    expect(sam.profile).toMatchObject({ department: 'Field', bank_last4: '4321' });
    expect(sam.profile).not.toHaveProperty('pay_rate');

    const dana = await mySlips(db, DANA);
    expect(dana.slips.map((s) => s.item.item_id)).toEqual([ITEM_DANA]);
  });

  it('gives nothing for another organisation, and nothing to somebody signed out', async () => {
    const other = await asUser(db, SAM, () => one<Slips>(db, `select my_payslips($1)`, ['cccccccc-cccc-4ccc-8ccc-cccccccccccc']));
    expect(other.slips).toEqual([]);
    await expect(db.exec(`set role anon; select my_payslips('${ORG}')`)).rejects.toThrow(/permission denied/);
    await db.exec('reset role');
  });

  it('does not let a member read another member\'s payslip, pay lines or pay details from the tables', async () => {
    expect(await rows(db, SAM, `select item_id from payroll_items where user_id = $1`, [DANA])).toEqual([]);
    expect(await rows(db, SAM, `select line_id from payroll_lines where user_id = $1`, [DANA])).toEqual([]);
    expect(await rows(db, SAM, `select user_id from employee_profiles where user_id = $1`, [DANA])).toEqual([]);
    expect(await rows(db, SAM, `select run_id from payroll_runs`)).toEqual([]);
  });

  it('does not let a member read another member\'s leave or documents', async () => {
    const leave = await rows(db, SAM, `select user_id from leave_requests`);
    expect(leave).toEqual([{ user_id: SAM }]);
    const docs = await rows(db, SAM, `select user_id from employee_documents`);
    expect(docs).toEqual([{ user_id: SAM }]);
    const files = await rows(db, SAM, `select name from storage.objects where bucket_id = 'hr-documents'`);
    expect(files).toEqual([{ name: `${ORG}/${SAM}/x-c.pdf` }]);
  });

  it('lets a member cancel their own pending leave, and nobody else\'s', async () => {
    const id = await one<string>(db, `select id from leave_requests where user_id = $1`, [SAM]);
    const danaId = await one<string>(db, `select id from leave_requests where user_id = $1`, [DANA]);
    expect(await asUser(db, SAM, () => one<boolean>(db, `select cancel_my_leave_request($1)`, [danaId]))).toBe(false);
    expect(await one(db, `select status from leave_requests where id = $1`, [danaId])).toBe('pending');
    expect(await asUser(db, SAM, () => one<boolean>(db, `select cancel_my_leave_request($1)`, [id]))).toBe(true);
    expect(await one(db, `select status from leave_requests where id = $1`, [id])).toBe('cancelled');
    // Once decided it is not the member's to cancel.
    expect(await asUser(db, SAM, () => one<boolean>(db, `select cancel_my_leave_request($1)`, [id]))).toBe(false);
  });
});

describe('Ask to fix a time', () => {
  it('keeps a note for the owner and HR, tells them, and shows it to nobody else', async () => {
    const db = await team();
    const entry = await one<string>(db, `insert into time_entries (organization_id, user_id, clocked_in_at, clocked_out_at) values ($1, $2, '2026-12-01 08:00+00', '2026-12-01 12:00+00') returning entry_id`, [ORG, SAM]);
    const danaEntry = await one<string>(db, `insert into time_entries (organization_id, user_id, clocked_in_at) values ($1, $2, '2026-12-01 08:00+00') returning entry_id`, [ORG, DANA]);

    await asUser(db, SAM, () => db.query(`insert into hr_time_fix_requests (organization_id, user_id, entry_id, work_date, note) values ($1, $2, $3, '2026-12-01', 'I left at 17:00, not 12:00')`, [ORG, SAM, entry]));
    // Not about somebody else's time, and not in somebody else's name.
    await expect(asUser(db, SAM, () => db.query(`insert into hr_time_fix_requests (organization_id, user_id, entry_id, work_date, note) values ($1, $2, $3, '2026-12-01', 'x')`, [ORG, SAM, danaEntry]))).rejects.toThrow();
    await expect(asUser(db, SAM, () => db.query(`insert into hr_time_fix_requests (organization_id, user_id, work_date, note) values ($1, $2, '2026-12-01', 'x')`, [ORG, DANA]))).rejects.toThrow();

    expect(await rows(db, DANA, `select id from hr_time_fix_requests`)).toEqual([]);
    expect(await rows(db, SAM, `select note from hr_time_fix_requests`)).toEqual([{ note: 'I left at 17:00, not 12:00' }]);
    expect((await rows(db, OWNER, `select note from hr_time_fix_requests`)).length).toBe(1);
    expect((await rows(db, TOM, `select note from hr_time_fix_requests`)).length).toBe(1);

    // The owner and the people with HR are told; nobody else.
    const told = await one<string[]>(db, `select coalesce(array_agg(user_id::text order by user_id), '{}') from notifications where type = 'hr_time_fix'`);
    expect(told).toEqual([OWNER, PRIYA, TOM].sort());

    // Sam cannot mark it done; the owner can.
    await asUser(db, SAM, () => db.query(`update hr_time_fix_requests set status = 'done'`));
    expect(await one(db, `select status from hr_time_fix_requests`)).toBe('open');
    await asUser(db, OWNER, () => db.query(`update hr_time_fix_requests set status = 'done'`));
    expect(await one(db, `select status from hr_time_fix_requests`)).toBe('done');
  });
});

describe('Nobody approves their own leave', () => {
  it('stops a member with HR, and an admin, from approving their own leave', async () => {
    const db = await team();
    const tomLeave = await asUser(db, TOM, () => one<string>(db, `insert into leave_requests (organization_id, user_id, created_by, start_date, end_date, days, status) values ($1, $2, $2, '2026-12-28', '2026-12-29', 2, 'pending') returning id`, [ORG, TOM]));
    await expect(asUser(db, TOM, () => db.query(`update leave_requests set status = 'approved' where id = $1`, [tomLeave]))).rejects.toThrow(/own/i);
    // Not by adding it approved either.
    await expect(asUser(db, TOM, () => db.query(`insert into leave_requests (organization_id, user_id, created_by, start_date, end_date, days, status) values ($1, $2, $2, '2027-01-04', '2027-01-04', 1, 'approved')`, [ORG, TOM]))).rejects.toThrow(/own/i);

    const adminLeave = await one<string>(db, `insert into leave_requests (organization_id, user_id, created_by, start_date, end_date, days) values ($1, $2, $2, '2026-12-28', '2026-12-28', 1) returning id`, [ORG, ADMIN]);
    await expect(asUser(db, ADMIN, () => db.query(`update leave_requests set status = 'approved' where id = $1`, [adminLeave]))).rejects.toThrow(/own/i);

    // Somebody else may: Tom (HR) approves the admin's, the admin approves Tom's.
    await asUser(db, TOM, () => db.query(`update leave_requests set status = 'approved', decided_by = $2 where id = $1`, [adminLeave, OWNER]));
    expect(await one(db, `select row_to_json(l)::jsonb - 'id' from (select status, decided_by, self_recorded from leave_requests where id = $1) l`, [adminLeave]))
      .toEqual({ status: 'approved', decided_by: TOM, self_recorded: false });
    await asUser(db, ADMIN, () => db.query(`update leave_requests set status = 'approved' where id = $1`, [tomLeave]));
    expect(await one(db, `select status from leave_requests where id = $1`, [tomLeave])).toBe('approved');
  });

  it('stops a person changing the dates of their own approved leave', async () => {
    const db = await team();
    const id = await one<string>(db, `insert into leave_requests (organization_id, user_id, created_by, start_date, end_date, days, status) values ($1, $2, $2, '2026-12-28', '2026-12-28', 1, 'approved') returning id`, [ORG, TOM]);
    await expect(asUser(db, TOM, () => db.query(`update leave_requests set end_date = '2027-01-30', days = 25 where id = $1`, [id]))).rejects.toThrow(/own/i);
  });

  it('lets the owner record their own leave, marked as recorded by the owner', async () => {
    const db = await team();
    const id = await asUser(db, OWNER, () => one<string>(db, `insert into leave_requests (organization_id, user_id, created_by, start_date, end_date, days, status) values ($1, $2, $2, '2026-12-28', '2026-12-28', 1, 'approved') returning id`, [ORG, OWNER]));
    expect(await one(db, `select self_recorded from leave_requests where id = $1`, [id])).toBe(true);
    // A request of the owner that somebody else approves is not marked.
    const other = await one<string>(db, `insert into leave_requests (organization_id, user_id, created_by, start_date, end_date, days) values ($1, $2, $2, '2027-01-05', '2027-01-05', 1) returning id`, [ORG, OWNER]);
    await asUser(db, ADMIN, () => db.query(`update leave_requests set status = 'approved' where id = $1`, [other]));
    expect(await one(db, `select self_recorded from leave_requests where id = $1`, [other])).toBe(false);
    // Nobody can set the mark themselves.
    await asUser(db, ADMIN, () => db.query(`update leave_requests set self_recorded = true where id = $1`, [other]));
    expect(await one(db, `select self_recorded from leave_requests where id = $1`, [other])).toBe(false);
  });

  it('leaves the server alone', async () => {
    const db = await team();
    await asService(db, () => db.query(`insert into leave_requests (organization_id, user_id, created_by, start_date, end_date, days, status) values ($1, $2, $2, '2026-12-28', '2026-12-28', 1, 'approved')`, [ORG, SAM]));
    expect(await one<number>(db, `select count(*)::int from leave_requests where status = 'approved'`)).toBe(1);
  });
});

describe('Nobody approves their own expenses', () => {
  const addExpense = (db: PGlite, who: string, status = 'pending') =>
    asUser(db, who, () => one<string>(db, `insert into expenses (organization_id, user_id, title, amount, status) values ($1, $2, 'Screws', 12.5, $3) returning expense_id`, [ORG, who, status]));

  it('stops a member approving their own expense, by adding it approved or by changing it', async () => {
    const db = await team();
    await expect(addExpense(db, SAM, 'approved')).rejects.toThrow(/own/i);
    const id = await addExpense(db, SAM);
    await expect(asUser(db, SAM, () => db.query(`update expenses set status = 'approved' where expense_id = $1`, [id]))).rejects.toThrow(/own/i);
    expect(await one(db, `select status from expenses where expense_id = $1`, [id])).toBe('pending');
  });

  it('stops an admin and a member with HR "manage" approving their own, and lets them approve others\'', async () => {
    const db = await team();
    const adminOwn = await addExpense(db, ADMIN);
    const priyaOwn = await addExpense(db, PRIYA);
    await expect(asUser(db, ADMIN, () => db.query(`update expenses set status = 'approved' where expense_id = $1`, [adminOwn]))).rejects.toThrow(/own/i);
    await expect(asUser(db, PRIYA, () => db.query(`update expenses set status = 'rejected' where expense_id = $1`, [priyaOwn]))).rejects.toThrow(/own/i);
    await asUser(db, PRIYA, () => db.query(`update expenses set status = 'approved' where expense_id = $1`, [adminOwn]));
    expect(await one(db, `select row_to_json(e)::jsonb from (select status, status_changed_by, self_recorded from expenses where expense_id = $1) e`, [adminOwn]))
      .toEqual({ status: 'approved', status_changed_by: PRIYA, self_recorded: false });
  });

  it('stops a person changing the amount of their own approved expense', async () => {
    const db = await team();
    const id = await one<string>(db, `insert into expenses (organization_id, user_id, title, amount, status) values ($1, $2, 'Fuel', 40, 'approved') returning expense_id`, [ORG, ADMIN]);
    await expect(asUser(db, ADMIN, () => db.query(`update expenses set amount = 400 where expense_id = $1`, [id]))).rejects.toThrow(/own/i);
    // Notes on it are fine.
    await asUser(db, ADMIN, () => db.query(`update expenses set description = 'Van' where expense_id = $1`, [id]));
  });

  it('lets the owner approve their own expense, marked as recorded by the owner', async () => {
    const db = await team();
    const id = await addExpense(db, OWNER);
    await asUser(db, OWNER, () => db.query(`update expenses set status = 'approved' where expense_id = $1`, [id]));
    expect(await one(db, `select self_recorded from expenses where expense_id = $1`, [id])).toBe(true);
  });
});

describe('Expense receipts', () => {
  it('are kept in a private place that only the person, the owner, admins and HR "manage" can open', async () => {
    const db = await team();
    expect(await one(db, `select public from storage.buckets where id = 'expense-receipts'`)).toBe(false);
    const samPath = `${ORG}/${SAM}/r1-receipt.pdf`;
    await asUser(db, SAM, () => db.query(`insert into storage.objects (bucket_id, name) values ('expense-receipts', $1)`, [samPath]));
    // Not in somebody else's folder, and not in an organisation one is not in.
    await expect(asUser(db, SAM, () => db.query(`insert into storage.objects (bucket_id, name) values ('expense-receipts', $1)`, [`${ORG}/${DANA}/r2.pdf`]))).rejects.toThrow();
    await expect(asUser(db, SAM, () => db.query(`insert into storage.objects (bucket_id, name) values ('expense-receipts', $1)`, [`cccccccc-cccc-4ccc-8ccc-cccccccccccc/${SAM}/r3.pdf`]))).rejects.toThrow();

    const sees = async (who: string) => (await rows(db, who, `select name from storage.objects where bucket_id = 'expense-receipts'`)).length;
    expect(await sees(SAM)).toBe(1);
    expect(await sees(DANA)).toBe(0);
    expect(await sees(TOM)).toBe(0); // HR without pay
    expect(await sees(PRIYA)).toBe(1);
    expect(await sees(ADMIN)).toBe(1);
    expect(await sees(OWNER)).toBe(1);

    // A receipt an admin put on Sam's expense, in the admin's folder: Sam can open it, Dana cannot.
    const adminPath = `${ORG}/${ADMIN}/r4-receipt.pdf`;
    await asUser(db, ADMIN, () => db.query(`insert into storage.objects (bucket_id, name) values ('expense-receipts', $1)`, [adminPath]));
    await db.query(`insert into expenses (organization_id, user_id, title, amount, invoice_path) values ($1, $2, 'Paint', 30, $3)`, [ORG, SAM, adminPath]);
    expect(await rows(db, SAM, `select name from storage.objects where bucket_id = 'expense-receipts' order by name`)).toEqual([{ name: samPath }, { name: adminPath }].sort((a, b) => a.name.localeCompare(b.name)));
    expect(await sees(DANA)).toBe(0);
  });
});

describe('251 again', () => {
  it('is safe to run more than once, and keeps the marks', async () => {
    const db = await team();
    const id = await asUser(db, OWNER, () => one<string>(db, `insert into leave_requests (organization_id, user_id, created_by, start_date, end_date, days, status) values ($1, $2, $2, '2026-12-28', '2026-12-28', 1, 'approved') returning id`, [ORG, OWNER]));
    await runFile(db, '251_hr_self_service.sql');
    expect(await one(db, `select self_recorded from leave_requests where id = $1`, [id])).toBe(true);
  });
});
