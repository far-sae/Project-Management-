// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { asService, asUser, one, openDbWith, runFile } from './harness';

/**
 * Migration 287 against a real Postgres: the notices the database itself
 * writes (leave asked for and decided, "Your payslip is ready", the credit
 * warnings), each to the right people, each once, each under its switch, and
 * each emailed through the queue of 285.
 */

const ORG = '0b000000-0000-4000-8000-000000000001';
const ORG_OTHER = '0b000000-0000-4000-8000-000000000009';
/** The owner of Northwind Studio. */
const SAM = '0c000000-0000-4000-8000-000000000001';
/** A member. */
const DANA = '0c000000-0000-4000-8000-000000000002';
/** An admin who was given HR ("HR without pay"). */
const PRIYA = '0c000000-0000-4000-8000-000000000003';
/** An admin with no HR. */
const TOM = '0c000000-0000-4000-8000-000000000004';
/** Was given HR, then left the team. */
const ELENA = '0c000000-0000-4000-8000-000000000005';
/** The owner of another team. */
const OLGA = '0c000000-0000-4000-8000-000000000009';
const RUN = '0d000000-0000-4000-8000-000000000001';

const PRELUDE = `
  drop table public.notifications;
  create table public.notifications (
    notification_id uuid primary key default gen_random_uuid(),
    user_id uuid not null, type text not null, title text not null, message text not null,
    task_id uuid, project_id uuid, actor_user_id uuid, actor_display_name text,
    read boolean not null default false, link text, created_at timestamptz not null default now()
  );
  create table public.notification_email_outbox (
    notification_id uuid primary key references public.notifications(notification_id) on delete cascade,
    status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'skipped', 'failed')),
    attempts integer not null default 0, last_error text, claimed_at timestamptz, sent_at timestamptz,
    created_at timestamptz not null default now()
  );
  create function public.notifications_enqueue_email() returns trigger language plpgsql security definer set search_path = public as $$
  begin
    return new;
  end; $$;
  create trigger notifications_enqueue_email_trg after insert on public.notifications
    for each row execute function public.notifications_enqueue_email();

  alter table public.user_profiles
    add column email text, add column display_name text, add column timezone text,
    add column notification_preferences jsonb;
  alter table public.projects add column columns jsonb;
  create table public.tasks (
    task_id uuid primary key, project_id uuid, title text, due_date timestamptz, priority text, urgent boolean,
    status text, meeting_starts_at timestamptz, meeting_duration_minutes integer
  );
  create table public.crm_tasks (id uuid primary key, organization_id uuid, workspace_id uuid, due_date timestamptz);

  create table public.org_member_access (
    organization_id uuid not null, user_id uuid not null, area text not null, level text not null,
    primary key (organization_id, user_id, area)
  );
  create table public.crm_meetings (id uuid primary key default gen_random_uuid(), title text not null);
  create table public.leave_requests (
    id uuid primary key default gen_random_uuid(), organization_id uuid not null, user_id uuid not null,
    start_date date not null, end_date date not null, status text not null default 'pending',
    decided_by uuid, decided_at timestamptz, decision_note text, created_by uuid default auth.uid()
  );
  create table public.payroll_runs (
    run_id uuid primary key, organization_id uuid not null, period_start date not null, period_end date not null,
    pay_date date, status text not null default 'draft'
  );
  create table public.payroll_items (
    item_id uuid primary key default gen_random_uuid(), run_id uuid not null references public.payroll_runs(run_id),
    organization_id uuid not null, user_id uuid not null, unique (run_id, user_id)
  );
  create table public.credit_wallets (
    owner_id uuid primary key, plan_credits numeric not null default 0, topup_credits numeric not null default 0,
    plan_grant numeric not null default 0, period_start timestamptz, period_end timestamptz, unlimited boolean not null default false,
    warned_80 boolean not null default false, warned_100 boolean not null default false
  );
`;

type Db = Awaited<ReturnType<typeof openDbWith>>;

async function db(): Promise<Db> {
  const d = await openDbWith(PRELUDE, '285_reminders.sql', '287_more_reminders.sql');
  // As 230 does once the wallet table is there.
  await d.exec(`create trigger credit_wallet_notices before update on public.credit_wallets for each row execute function public.credit_wallet_notices()`);
  await d.query(`insert into auth.users (id, email) select id::uuid, 'person@northwind.example' from unnest($1::text[]) id`, [[SAM, DANA, PRIYA, TOM, ELENA, OLGA]]);
  await d.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3)`, [ORG, SAM, JSON.stringify([
    { userId: SAM, role: 'owner', displayName: 'Sam' },
    { userId: DANA, role: 'member', displayName: 'Dana', status: 'active' },
    { userId: PRIYA, role: 'admin', displayName: 'Priya Nair' },
    { userId: TOM, role: 'admin', displayName: 'Tom Okafor' },
    { userId: ELENA, role: 'member', displayName: 'Elena Rossi', status: 'removed' },
  ])]);
  await d.query(`insert into organizations (organization_id, owner_id, name) values ($1, $2, 'Harbour Dental')`, [ORG_OTHER, OLGA]);
  await d.query(`insert into user_profiles (id, email) select id::uuid, 'person@northwind.example' from unnest($1::text[]) id`, [[SAM, DANA, PRIYA, TOM, ELENA, OLGA]]);
  await d.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'hr', 'use'), ($1, $3, 'hr', 'manage'), ($1, $4, 'crm', 'manage')`, [ORG, PRIYA, ELENA, TOM]);
  return d;
}

type Notice = { user_id: string; type: string; title: string; message: string; link: string | null };
const notices = async (d: Db): Promise<Notice[]> => (await d.query<Notice>('select user_id, type, title, message, link from notifications order by created_at, user_id')).rows;
const noticesOf = async (d: Db, user: string): Promise<Notice[]> => (await notices(d)).filter((n) => n.user_id === user);
const queuedCount = (d: Db) => one<number>(d, 'select count(*)::int from notification_email_outbox');

describe('the file itself', () => {
  it('runs twice, adds the switch to meetings (off), and lists the two new kinds of notice', async () => {
    const d = await db();
    await runFile(d, '287_more_reminders.sql');
    await d.query(`insert into crm_meetings (title) values ('Website review')`);
    expect(await one<boolean>(d, 'select remind_lead from crm_meetings')).toBe(false);
    const types = (await d.query<{ type: string; pref_key: string }>(`select type, pref_key from notification_email_types where type in ('social_alert', 'credits_out') order by type`)).rows;
    expect(types).toEqual([{ type: 'credits_out', pref_key: 'always' }, { type: 'social_alert', pref_key: 'socialAlerts' }]);
    const nobody = await one<Record<string, boolean>>(d, 'select public.get_notification_preferences($1)', ['0c000000-0000-4000-8000-0000000000ff']);
    expect(nobody).toMatchObject({ email: true, crmReminders: true, hrReminders: true, moneyAlerts: true, socialAlerts: true, dailySummary: true });
  });

  it('keeps its helpers for the server only', async () => {
    const d = await db();
    await expect(asUser(d, DANA, () => d.query(`select public.reminder_notify($1, 'hr_reminder', 'x', 'y', '/hr', null)`, [SAM]))).rejects.toThrow(/permission denied/);
    await expect(asUser(d, DANA, () => d.query(`select * from public.hr_deciders($1, 'use')`, [ORG]))).rejects.toThrow(/permission denied/);
    await expect(asUser(d, DANA, () => d.query(`select * from public.credit_wallet_people($1)`, [SAM]))).rejects.toThrow(/permission denied/);
  });
});

describe('who decides in HR', () => {
  it('the owner, and the active members and admins who were given HR; never somebody who left', async () => {
    const d = await db();
    const use = (await d.query<{ d: string }>(`select d from public.hr_deciders($1, 'use') d order by 1`, [ORG])).rows.map((r) => r.d);
    expect(use).toEqual([SAM, PRIYA]);
    // Expenses and pay need all of HR.
    const manage = (await d.query<{ d: string }>(`select d from public.hr_deciders($1, 'manage') d order by 1`, [ORG])).rows.map((r) => r.d);
    expect(manage).toEqual([SAM]);
  });
});

describe('a leave request', () => {
  const ask = (d: Db) => asUser(d, DANA, () => one<string>(d, `insert into leave_requests (organization_id, user_id, start_date, end_date) values ($1, $2, '2026-12-14', '2026-12-18') returning id`, [ORG, DANA]));

  it('tells the people who decide, not the person, not an admin without HR, and it is emailed', async () => {
    const d = await db();
    await ask(d);
    expect(await notices(d)).toEqual([
      { user_id: SAM, type: 'hr_reminder', title: 'Leave request to decide', message: 'Dana asks for leave: 14 Dec 2026 to 18 Dec 2026.', link: '/hr?tab=leave' },
      { user_id: PRIYA, type: 'hr_reminder', title: 'Leave request to decide', message: 'Dana asks for leave: 14 Dec 2026 to 18 Dec 2026.', link: '/hr?tab=leave' },
    ]);
    expect(await queuedCount(d)).toBe(2);
  });

  it('is not announced to a decider who switched HR reminders off', async () => {
    const d = await db();
    await d.query(`update user_profiles set notification_preferences = '{"hrReminders": false}' where id = $1`, [PRIYA]);
    await ask(d);
    expect((await notices(d)).map((n) => n.user_id)).toEqual([SAM]);
  });

  it('tells the person when it is decided, with the note, and only once', async () => {
    const d = await db();
    const id = await ask(d);
    await d.query('delete from notifications');
    await asUser(d, SAM, () => d.query(`update leave_requests set status = 'rejected', decided_by = $2, decision_note = 'We launch that week.' where id = $1`, [id, SAM]));
    expect(await notices(d)).toEqual([
      { user_id: DANA, type: 'hr_reminder', title: 'Leave not approved', message: 'Your leave (14 Dec 2026 to 18 Dec 2026) was not approved. Note: We launch that week.', link: '/hr?tab=me&me=leave' },
    ]);
    // A later change of something else says nothing more.
    await asUser(d, SAM, () => d.query(`update leave_requests set decision_note = 'Changed.' where id = $1`, [id]));
    expect(await notices(d)).toHaveLength(1);
  });

  it('says "approved" for a yes, names one day as one day, and a cancelled request tells nobody', async () => {
    const d = await db();
    const id = await asUser(d, DANA, () => one<string>(d, `insert into leave_requests (organization_id, user_id, start_date, end_date) values ($1, $2, '2026-12-14', '2026-12-14') returning id`, [ORG, DANA]));
    expect((await noticesOf(d, SAM))[0].message).toBe('Dana asks for leave: 14 Dec 2026.');
    await d.query('delete from notifications');
    await asUser(d, PRIYA, () => d.query(`update leave_requests set status = 'approved' where id = $1`, [id]));
    expect(await notices(d)).toEqual([{ user_id: DANA, type: 'hr_reminder', title: 'Leave approved', message: 'Your leave (14 Dec 2026) was approved.', link: '/hr?tab=me&me=leave' }]);

    const other = await ask(d);
    await d.query('delete from notifications');
    await asUser(d, DANA, () => d.query(`update leave_requests set status = 'cancelled' where id = $1`, [other]));
    expect(await notices(d)).toEqual([]);
  });

  it('the decision is told to the person even with HR reminders off in the bell (it is their own leave)', async () => {
    const d = await db();
    await d.query(`update user_profiles set notification_preferences = '{"hrReminders": false}' where id = $1`, [DANA]);
    const id = await ask(d);
    await asUser(d, SAM, () => d.query(`update leave_requests set status = 'approved' where id = $1`, [id]));
    expect((await noticesOf(d, DANA)).map((n) => n.title)).toEqual(['Leave approved']);
  });

  it('the owner\'s own leave tells nobody twice: the owner is not asked to decide it, the others are', async () => {
    const d = await db();
    const id = await asUser(d, SAM, () => one<string>(d, `insert into leave_requests (organization_id, user_id, start_date, end_date) values ($1, $2, '2026-12-21', '2026-12-22') returning id`, [ORG, SAM]));
    expect((await notices(d)).map((n) => n.user_id)).toEqual([PRIYA]);
    await d.query('delete from notifications');
    // The owner says yes to their own: no notice to themself.
    await asUser(d, SAM, () => d.query(`update leave_requests set status = 'approved' where id = $1`, [id]));
    expect(await notices(d)).toEqual([]);
  });

  it('leave the owner writes down for somebody, already approved, is told to that person', async () => {
    const d = await db();
    await asUser(d, SAM, () => d.query(`insert into leave_requests (organization_id, user_id, start_date, end_date, status) values ($1, $2, '2026-12-28', '2026-12-29', 'approved')`, [ORG, DANA]));
    expect(await notices(d)).toEqual([{ user_id: DANA, type: 'hr_reminder', title: 'Leave recorded for you', message: 'Leave was recorded for you: 28 Dec 2026 to 29 Dec 2026.', link: '/hr?tab=me&me=leave' }]);
  });
});

describe('"Your payslip is ready"', () => {
  async function run(d: Db) {
    await d.query(`insert into payroll_runs (run_id, organization_id, period_start, period_end, pay_date) values ($1, $2, '2026-12-01', '2026-12-31', '2026-12-31')`, [RUN, ORG]);
    await d.query(`insert into payroll_items (run_id, organization_id, user_id) values ($1, $2, $3), ($1, $2, $4), ($1, $2, $5)`, [RUN, ORG, SAM, DANA, PRIYA]);
  }

  it('goes to everybody on the run when it is finalised, once, with the page of their payslips', async () => {
    const d = await db();
    await run(d);
    expect(await notices(d)).toEqual([]);
    await asUser(d, SAM, () => d.query(`update payroll_runs set status = 'finalized' where run_id = $1`, [RUN]));
    // The owner pressed the button: they are not told about their own.
    expect(await notices(d)).toEqual([
      { user_id: DANA, type: 'hr_reminder', title: 'Your payslip is ready', message: 'Your payslip for 1 Dec to 31 Dec 2026 is ready.', link: '/hr?tab=me&me=payslips' },
      { user_id: PRIYA, type: 'hr_reminder', title: 'Your payslip is ready', message: 'Your payslip for 1 Dec to 31 Dec 2026 is ready.', link: '/hr?tab=me&me=payslips' },
    ]);
    expect(await queuedCount(d)).toBe(2);

    // Marked paid later, or finalised again after a correction: nobody is told twice.
    await asUser(d, SAM, () => d.query(`update payroll_runs set status = 'paid' where run_id = $1`, [RUN]));
    await d.query(`update payroll_runs set status = 'draft' where run_id = $1`, [RUN]);
    await asUser(d, SAM, () => d.query(`update payroll_runs set status = 'finalized' where run_id = $1`, [RUN]));
    expect(await notices(d)).toHaveLength(2);
    // Also when the notice was deleted in the app.
    await d.query('delete from notifications');
    await asUser(d, SAM, () => d.query(`update payroll_runs set status = 'paid' where run_id = $1`, [RUN]));
    expect(await notices(d)).toEqual([]);
  });

  it('is sent for a run that goes straight to paid, and never for a draft', async () => {
    const d = await db();
    await run(d);
    await d.query(`update payroll_runs set pay_date = '2027-01-02' where run_id = $1`, [RUN]);
    expect(await notices(d)).toEqual([]);
    await asService(d, () => d.query(`update payroll_runs set status = 'paid' where run_id = $1`, [RUN]));
    expect((await notices(d)).map((n) => n.user_id).sort()).toEqual([SAM, DANA, PRIYA].sort());
  });

  it('is told whatever the person\'s HR switch says: it is their own pay', async () => {
    const d = await db();
    await run(d);
    await d.query(`update user_profiles set notification_preferences = '{"hrReminders": false}' where id = $1`, [DANA]);
    await asUser(d, SAM, () => d.query(`update payroll_runs set status = 'finalized' where run_id = $1`, [RUN]));
    expect((await noticesOf(d, DANA)).map((n) => n.title)).toEqual(['Your payslip is ready']);
  });
});

describe('the credit notices', () => {
  const wallet = (d: Db, plan: number, topup = 0) =>
    d.query(`insert into credit_wallets (owner_id, plan_credits, topup_credits, plan_grant, period_start) values ($1, $2, $3, 1000, '2026-12-01')`, [SAM, plan, topup]);

  it('80% used: once, to the owner and the admins, as a money alert that is emailed', async () => {
    const d = await db();
    await wallet(d, 300);
    await d.query(`update credit_wallets set plan_credits = 190 where owner_id = $1`, [SAM]);
    const got = await notices(d);
    expect(got.map((n) => [n.user_id, n.type, n.title, n.link])).toEqual([
      [SAM, 'money_alert', "80% of this month's credits are used", '/settings?tab=subscription'],
      [PRIYA, 'money_alert', "80% of this month's credits are used", '/settings?tab=credits-used'],
      [TOM, 'money_alert', "80% of this month's credits are used", '/settings?tab=credits-used'],
    ]);
    // Only the owner can top up: an admin is told to ask them.
    expect(got[0].message).toBe("Your team has used most of this month's plan credits. Top up to keep everything running.");
    expect(got[1].message).toBe("Your team has used most of this month's plan credits. The owner can top up to keep everything running.");
    expect(await queuedCount(d)).toBe(3);
    // Spending more says nothing more this month.
    await d.query(`update credit_wallets set plan_credits = 100 where owner_id = $1`, [SAM]);
    expect(await notices(d)).toHaveLength(3);
  });

  it('80% used is not told to somebody who switched money alerts off; a member is never told', async () => {
    const d = await db();
    await d.query(`update user_profiles set notification_preferences = '{"moneyAlerts": false}' where id = $1`, [SAM]);
    await wallet(d, 300);
    await d.query(`update credit_wallets set plan_credits = 190 where owner_id = $1`, [SAM]);
    expect((await notices(d)).map((n) => n.user_id)).toEqual([PRIYA, TOM]);
  });

  it('out of credits: always told, whatever the switch, with its own type, once', async () => {
    const d = await db();
    await d.query(`update user_profiles set notification_preferences = '{"moneyAlerts": false, "email": false}' where id = $1`, [SAM]);
    await wallet(d, 5);
    await d.query(`update credit_wallets set warned_80 = true where owner_id = $1`, [SAM]);
    await d.query(`update credit_wallets set plan_credits = 0 where owner_id = $1`, [SAM]);
    const got = await notices(d);
    expect(got.map((n) => [n.user_id, n.type, n.title, n.message, n.link])).toEqual([
      [SAM, 'credits_out', 'Your team is out of credits', 'Top up to continue.', '/settings?tab=subscription'],
      [PRIYA, 'credits_out', 'Your team is out of credits', 'The owner can top up to continue.', '/settings?tab=credits-used'],
      [TOM, 'credits_out', 'Your team is out of credits', 'The owner can top up to continue.', '/settings?tab=credits-used'],
    ]);
    // It is queued for email, and the queue names the switch 'always'.
    expect(await queuedCount(d)).toBe(3);
    expect(await one<string>(d, `select pref_key from notification_email_types where type = 'credits_out'`)).toBe('always');
    await d.query(`update credit_wallets set topup_credits = 0 where owner_id = $1`, [SAM]);
    expect(await notices(d)).toHaveLength(3);
  });

  it('a new month starts both warnings again, and a team with no limit is never warned', async () => {
    const d = await db();
    await wallet(d, 5);
    await d.query(`update credit_wallets set plan_credits = 0 where owner_id = $1`, [SAM]);
    await d.query('delete from notifications');
    await d.query(`update credit_wallets set plan_credits = 1000, period_start = '2027-01-01' where owner_id = $1`, [SAM]);
    await d.query(`update credit_wallets set plan_credits = 0 where owner_id = $1`, [SAM]);
    expect((await noticesOf(d, SAM)).map((n) => n.type).sort()).toEqual(['credits_out', 'money_alert']);

    await d.query('delete from notifications');
    await d.query(`insert into credit_wallets (owner_id, plan_credits, plan_grant, unlimited) values ($1, 10, 1000, true)`, [OLGA]);
    await d.query(`update credit_wallets set plan_credits = 0 where owner_id = $1`, [OLGA]);
    expect(await notices(d)).toEqual([]);
  });
});
