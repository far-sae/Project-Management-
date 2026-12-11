// @vitest-environment node
// Reminders (migration 285): the exactly-once log, which notices are emailed
// and under which switch, what the email function is handed, and how the
// scheduled run finds the people whose morning has come.
import { describe, expect, it, vi } from 'vitest';
import { REMINDER_TYPES } from '../../api/_reminders/shared/types';
import { dueDay } from '../../api/_reminders/times';
import { asService, asUser, one, openDbWith, runFile } from './harness';

vi.setConfig({ testTimeout: 60_000 });

const FILE = '285_reminders.sql';
const SAM = '22222222-2222-4222-8222-222222222222';
const DANA = '33333333-3333-4333-8333-333333333333';
const TOM = '44444444-4444-4444-8444-444444444444';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STUDIO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const PROJECT = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
const TASK = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc2';
const FOLLOW_UP = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc4';
const FOLLOW_UP_DAY = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc5';

// The hosted database as far as this file leans on it: the bell's table as
// 001 made it, the email queue and its trigger as 174 made them, and the
// columns of people, projects and tasks that the email function reads.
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
    if new.type in ('task_assigned', 'task_updated', 'task_completed', 'task_reminder', 'task_overdue', 'comment_mention', 'comment_added')
       and (new.actor_user_id is null or new.actor_user_id <> new.user_id) then
      insert into public.notification_email_outbox (notification_id) values (new.notification_id) on conflict do nothing;
    end if;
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
`;

type Db = Awaited<ReturnType<typeof openDbWith>>;

async function seed(d: Db) {
  await d.query(`insert into auth.users (id, email) values ($1, 'sam@northwind.example'), ($2, 'dana@northwind.example'), ($3, 'tom@northwind.example')`, [SAM, DANA, TOM]);
  await d.query(`insert into organizations (organization_id, owner_id, name) values ($1, $2, 'Northwind Studio')`, [ORG, SAM]);
  await d.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Studio')`, [STUDIO, ORG]);
  await d.query(`insert into user_profiles (id, email, display_name, timezone, notification_preferences) values
    ($1, 'sam@northwind.example', 'Sam', 'Europe/London', '{"email": true, "crmReminders": false}'),
    ($2, 'dana@northwind.example', 'Dana', 'America/New_York', null),
    ($3, null, null, null, null)`, [SAM, DANA, TOM]);
  await d.query(`insert into projects (project_id, organization_id, workspace_id, name, owner_id) values ($1, $2, $3, 'Harbour Dental website', $4)`, [PROJECT, ORG, STUDIO, SAM]);
  await d.query(`insert into tasks (task_id, project_id, title, status) values ($1, $2, 'Send the quote', 'todo')`, [TASK, PROJECT]);
}

async function db(): Promise<Db> {
  const d = await openDbWith(PRELUDE, FILE);
  await seed(d);
  return d;
}

const claim = (d: Db, kind: string, subject: string, user: string, slot: string) =>
  one<boolean>(d, 'select public.claim_reminder($1, $2, $3, $4)', [kind, subject, user, slot]);

const notice = (d: Db, type: string, over: { user?: string; link?: string | null; details?: unknown; actor?: string | null; workspace?: string | null; task?: string | null } = {}) =>
  one<string>(
    d,
    `insert into notifications (user_id, type, title, message, link, details, actor_user_id, workspace_id, task_id, project_id)
     values ($1, $2, 'Follow-up due today: Call Elena Rossi', 'Due today at 15:00.', $3, $4, $5, $6, $7, $8) returning notification_id`,
    [over.user ?? DANA, type, over.link ?? null, over.details ? JSON.stringify(over.details) : null, over.actor ?? null, over.workspace ?? null, over.task ?? null, over.task ? PROJECT : null],
  );

const queued = (d: Db, id: string) => one<string | undefined>(d, 'select status from notification_email_outbox where notification_id = $1', [id]);

describe('the exactly-once log', () => {
  it('gives the chance to the first call only', async () => {
    const d = await db();
    await asService(d, async () => {
      expect(await claim(d, 'crm_follow_up_due', FOLLOW_UP, SAM, 'due:2026-12-11')).toBe(true);
      expect(await claim(d, 'crm_follow_up_due', FOLLOW_UP, SAM, 'due:2026-12-11')).toBe(false);
      // Another slot, another person, another thing, another kind: each its own chance.
      expect(await claim(d, 'crm_follow_up_due', FOLLOW_UP, SAM, 'due:2026-12-12')).toBe(true);
      expect(await claim(d, 'crm_follow_up_due', FOLLOW_UP, DANA, 'due:2026-12-11')).toBe(true);
      expect(await claim(d, 'crm_follow_up_due', FOLLOW_UP_DAY, SAM, 'due:2026-12-11')).toBe(true);
      expect(await claim(d, 'crm_follow_up_soon', FOLLOW_UP, SAM, 'due:2026-12-11')).toBe(true);
    });
    expect(await one<number>(d, 'select count(*)::int from reminder_log')).toBe(5);
  });

  it('claims nothing without a kind, a thing, a person or a slot', async () => {
    const d = await db();
    expect(await claim(d, '', FOLLOW_UP, SAM, 'once')).toBe(false);
    expect(await claim(d, 'k', ' ', SAM, 'once')).toBe(false);
    expect(await one<boolean>(d, `select public.claim_reminder('k', 's', null, 'once')`)).toBe(false);
    expect(await claim(d, 'k', FOLLOW_UP, SAM, '')).toBe(false);
    expect(await one<number>(d, 'select count(*)::int from reminder_log')).toBe(0);
  });

  it('is the server\'s alone: no browser reads it, writes it or claims', async () => {
    const d = await db();
    await claim(d, 'morning', SAM, SAM, '2026-12-11');
    await asUser(d, SAM, async () => {
      await expect(d.query('select * from reminder_log')).rejects.toThrow(/permission denied/);
      await expect(d.query(`insert into reminder_log (kind, subject_id, user_id, slot) values ('morning', 'x', $1, 'y')`, [SAM])).rejects.toThrow(/permission denied/);
      await expect(claim(d, 'morning', SAM, SAM, '2026-12-12')).rejects.toThrow(/permission denied/);
      await expect(d.query('select * from notification_email_types')).rejects.toThrow(/permission denied/);
      await expect(d.query('select public.reminder_time_zones()')).rejects.toThrow(/permission denied/);
      await expect(d.query(`select * from public.reminder_people_to_serve('morning', '[]'::jsonb, 10)`)).rejects.toThrow(/permission denied/);
      await expect(d.query('select * from public.claim_notification_emails(10)')).rejects.toThrow(/permission denied/);
    });
    expect(await one<boolean>(d, `select relrowsecurity from pg_class where relname = 'reminder_log'`)).toBe(true);
    expect(await one<number>(d, `select count(*)::int from pg_policies where tablename in ('reminder_log', 'notification_email_types')`)).toBe(0);
  });
});

describe('which notices are emailed', () => {
  it('lists every reminder type with its switch, exactly as the server knows them', async () => {
    const d = await db();
    const rows = (await d.query<{ type: string; pref_key: string }>('select type, pref_key from notification_email_types order by type')).rows;
    // This file lists the first eight; the social media alerts come with 287 (tests/sql/moreReminders.test.ts).
    const { social_alert: _later, ...first } = REMINDER_TYPES;
    expect(Object.fromEntries(rows.map((r) => [r.type, r.pref_key]))).toEqual(first);
  });

  it('queues the email of a reminder, and of a task notice as before', async () => {
    const d = await db();
    expect(await queued(d, await notice(d, 'crm_follow_up'))).toBe('pending');
    expect(await queued(d, await notice(d, 'daily_summary'))).toBe('pending');
    expect(await queued(d, await notice(d, 'task_assigned', { task: TASK }))).toBe('pending');
    expect(await queued(d, await notice(d, 'task_reminder', { task: TASK }))).toBe('pending');
  });

  it('leaves in the bell only what is not listed, and never emails a person about their own action', async () => {
    const d = await db();
    for (const type of ['crm_lead', 'crm_call', 'credits', 'project_chat_message', 'automation']) {
      expect(await queued(d, await notice(d, type)), type).toBeUndefined();
    }
    expect(await queued(d, await notice(d, 'crm_follow_up', { actor: DANA }))).toBeUndefined();
    expect(await queued(d, await notice(d, 'crm_follow_up', { actor: SAM }))).toBe('pending');
  });

  it('a type added later is emailed with no other change to the database', async () => {
    const d = await db();
    expect(await queued(d, await notice(d, 'something_new'))).toBeUndefined();
    await d.query(`insert into notification_email_types (type, pref_key) values ('something_new', 'projectUpdates')`);
    expect(await queued(d, await notice(d, 'something_new'))).toBe('pending');
  });
});

describe('what the email function is handed', () => {
  it('gives a reminder its page, its lists and its switch', async () => {
    const d = await db();
    const details = { groups: [{ title: 'Deals that need attention', items: [{ text: 'Website for Harbour Dental', link: '/crm/deals/abc', note: 'No activity for 16 days' }] }] };
    const id = await notice(d, 'crm_deals_cold', { link: '/crm/deals', details, workspace: STUDIO });
    const { rows } = await asService(d, () => d.query<Record<string, unknown>>('select * from public.claim_notification_emails(10)'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      notification_id: id, type: 'crm_deals_cold', title: 'Follow-up due today: Call Elena Rossi', message: 'Due today at 15:00.',
      link: '/crm/deals', details, pref_key: 'crmReminders',
      recipient_email: 'dana@northwind.example', recipient_name: 'Dana', timezone: 'America/New_York', prefs: {},
      task_id: null, task_title: null,
    });
    // Claimed once: the next call has nothing.
    expect((await d.query('select * from public.claim_notification_emails(10)')).rows).toEqual([]);
    expect(await queued(d, id)).toBe('sending');
  });

  it('gives a task notice what it gave before, with no switch of its own', async () => {
    const d = await db();
    await notice(d, 'task_assigned', { user: SAM, task: TASK });
    const { rows } = await d.query<Record<string, unknown>>('select * from public.claim_notification_emails(10)');
    expect(rows[0]).toMatchObject({
      type: 'task_assigned', task_id: TASK, project_id: PROJECT, task_title: 'Send the quote', project_name: 'Harbour Dental website', task_status_label: 'To-do',
      recipient_email: 'sam@northwind.example', prefs: { email: true, crmReminders: false }, timezone: 'Europe/London',
      link: null, details: null, pref_key: null,
    });
  });

  it('still holds "Task updated" for 90 seconds', async () => {
    const d = await db();
    await notice(d, 'task_updated', { task: TASK });
    expect((await d.query('select * from public.claim_notification_emails(10)')).rows).toEqual([]);
    await d.query(`update notification_email_outbox set created_at = now() - interval '2 minutes'`);
    expect((await d.query('select * from public.claim_notification_emails(10)')).rows).toHaveLength(1);
  });
});

describe('the people whose time has come', () => {
  it('gives every stored time zone, with one empty entry for the people who chose none', async () => {
    const d = await db();
    await d.query(`insert into user_profiles (id, timezone) values (gen_random_uuid(), ' Europe/London '), (gen_random_uuid(), '')`);
    const { rows } = await asService(d, () => d.query<{ zone: string }>('select public.reminder_time_zones() as zone'));
    expect(rows.map((r) => r.zone).sort()).toEqual(['', 'America/New_York', 'Europe/London']);
  });

  it('gives the people of the named zones who were not looked at in that slot', async () => {
    const d = await db();
    const serve = (zones: unknown, limit = 10) =>
      asService(d, async () => (await d.query<{ user_id: string; time_zone: string }>('select * from public.reminder_people_to_serve($1, $2::jsonb, $3)', ['morning', JSON.stringify(zones), limit])).rows);

    const london = [{ zone: 'Europe/London', slot: '2026-12-11' }];
    expect(await serve(london)).toEqual([{ user_id: SAM, time_zone: 'Europe/London' }]);
    // Somebody with no zone is found under the empty one.
    expect(await serve([{ zone: '', slot: '2026-12-11' }])).toEqual([{ user_id: TOM, time_zone: '' }]);
    expect((await serve([...london, { zone: 'America/New_York', slot: '2026-12-10' }])).map((p) => p.user_id).sort()).toEqual([SAM, DANA].sort());

    // Looked at today: not again today, again tomorrow. Another kind is another matter.
    await claim(d, 'morning', SAM, SAM, '2026-12-11');
    expect(await serve(london)).toEqual([]);
    expect(await serve([{ zone: 'Europe/London', slot: '2026-12-12' }])).toHaveLength(1);
    await claim(d, 'crm_deals_cold', DANA, DANA, '2026-12-10');
    expect(await serve([{ zone: 'America/New_York', slot: '2026-12-10' }])).toHaveLength(1);

    expect(await serve([...london, { zone: 'America/New_York', slot: '2026-12-10' }, { zone: '', slot: '2026-12-11' }], 1)).toHaveLength(1);
    expect(await serve([])).toEqual([]);
    expect(await serve({ not: 'a list' })).toEqual([]);
  });
});

describe('a person\'s switches', () => {
  it('somebody with no saved choices has the four new ones on; saved choices are given as they are', async () => {
    const d = await db();
    const nobody = await asUser(d, SAM, () => one<Record<string, boolean>>(d, 'select public.get_notification_preferences($1)', ['99999999-9999-4999-8999-999999999999']));
    expect(nobody).toMatchObject({ email: true, projectUpdates: true, crmReminders: true, hrReminders: true, moneyAlerts: true, dailySummary: true });
    expect(await one(d, 'select public.get_notification_preferences($1)', [SAM])).toEqual({ email: true, crmReminders: false });
  });
});

describe('running the file where follow-ups were already announced', () => {
  it('writes the ones of the last days into the log, under the day the server works out', async () => {
    const d = await openDbWith(PRELUDE);
    await seed(d);
    const timed = '2026-12-12T01:30:00.000Z'; // Friday evening in New York, Saturday in London
    const dayOnly = '2026-12-12T00:00:00.000Z';
    await d.query(`insert into crm_tasks (id, organization_id, workspace_id, due_date) values ($1, $3, $4, $5), ($2, $3, $4, $6)`, [FOLLOW_UP, FOLLOW_UP_DAY, ORG, STUDIO, timed, dayOnly]);
    const old = (user: string, followUp: string, age = '1 hour') =>
      d.query(`insert into notifications (user_id, type, title, message, link, created_at) values ($1, 'task_reminder', 'Follow-up due', 'm', $2, now() - $3::interval)`, [user, `/crm/tasks?follow-up=${followUp}`, age]);
    await old(DANA, FOLLOW_UP);
    await old(SAM, FOLLOW_UP);
    await old(DANA, FOLLOW_UP_DAY);
    await old(TOM, FOLLOW_UP, '10 days');
    // A task reminder that is not about a follow-up.
    await d.query(`insert into notifications (user_id, type, title, message, link) values ($1, 'task_reminder', 'Due today', 'm', null)`, [SAM]);

    await runFile(d, FILE);
    await runFile(d, FILE);
    const rows = (await d.query<{ subject_id: string; user_id: string; slot: string; kind: string }>('select kind, subject_id, user_id, slot from reminder_log order by subject_id, user_id')).rows;
    expect(rows).toEqual(
      [
        { kind: 'crm_follow_up_due', subject_id: FOLLOW_UP, user_id: SAM, slot: `due:${dueDay(timed, 'Europe/London')}` },
        { kind: 'crm_follow_up_due', subject_id: FOLLOW_UP, user_id: DANA, slot: `due:${dueDay(timed, 'America/New_York')}` },
        { kind: 'crm_follow_up_due', subject_id: FOLLOW_UP_DAY, user_id: DANA, slot: `due:${dueDay(dayOnly, 'America/New_York')}` },
      ].sort((a, b) => (a.subject_id + a.user_id).localeCompare(b.subject_id + b.user_id)),
    );
    expect(rows.map((r) => r.slot).sort()).toEqual(['due:2026-12-11', 'due:2026-12-12', 'due:2026-12-12']);
  });

  it('a second run changes nothing', async () => {
    const d = await db();
    await claim(d, 'morning', SAM, SAM, '2026-12-11');
    await d.query(`insert into notification_email_types (type, pref_key) values ('something_new', 'projectUpdates')`);
    const id = await notice(d, 'crm_follow_up', { link: '/crm/tasks', details: { groups: [] } });
    await runFile(d, FILE);
    expect(await one<number>(d, 'select count(*)::int from reminder_log')).toBe(1);
    expect(await one<number>(d, 'select count(*)::int from notification_email_types')).toBe(8 + 1);
    expect(await one(d, 'select details from notifications where notification_id = $1', [id])).toEqual({ groups: [] });
    expect(await queued(d, id)).toBe('pending');
  });
});
