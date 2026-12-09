// @vitest-environment node
// Forgot to clock out (265): the person says when they stopped and why, the
// shift ends at that time and waits for the owner or HR to approve it. Nobody
// approves their own (the owner's own is allowed). Nothing here ends a shift
// by itself, and no row is written straight from the app.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asUser, one, openDbWith, runFile, STORAGE } from './harness';

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const OWNER = '11111111-1111-4111-8111-111111111111';
const TOM = '22222222-2222-4222-8222-222222222222'; // Tom Okafor: an admin, no HR given
const PRIYA = '33333333-3333-4333-8333-333333333333'; // Priya Nair: HR "use"
const DANA = '44444444-4444-4444-8444-444444444444'; // Dana: HR "manage"
const SAM = '55555555-5555-4555-8555-555555555555'; // Sam: a member
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_ORG = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ELENA = '66666666-6666-4666-8666-666666666666'; // Elena Rossi: the owner of another team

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
  '265_clock_out_requests.sql',
];

const REASON = 'I left for the bus and did not press the button.';

let db: PGlite;

/** An open shift of one person that started `hoursAgo` hours ago (written by the server, as Clock in does). */
async function openShift(userId: string, hoursAgo: number, org: string = ORG): Promise<string> {
  await db.query(`delete from time_entries where organization_id = $1 and user_id = $2 and clocked_out_at is null`, [org, userId]);
  return one<string>(db, `insert into time_entries (organization_id, user_id, user_name, clocked_in_at)
    values ($1, $2, 'Somebody', now() - make_interval(hours => $3)) returning entry_id`, [org, userId, hoursAgo]);
}

/** The person sends "I stopped `hoursAfterStart` hours after I started". */
const send = (who: string, entry: string, hoursAfterStart: number, reason: string = REASON) =>
  asUser(db, who, () => one<Record<string, unknown>>(db,
    `select public.hr_request_clock_out($1, (select clocked_in_at from time_entries where entry_id = $1) + make_interval(hours => $2), $3)`,
    [entry, hoursAfterStart, reason]));

const decide = (who: string, request: string, decision: string, finalHoursAfterStart: number | null = null, note: string | null = null) =>
  asUser(db, who, () => one<Record<string, unknown>>(db,
    `select public.hr_decide_clock_out($1, $2,
       case when $3::numeric is null then null else (select clocked_in_at from hr_clock_out_requests where id = $1) + make_interval(mins => ($3::numeric * 60)::int) end, $4)`,
    [request, decision, finalHoursAfterStart, note]));

const requestOf = async (entry: string) =>
  (await db.query<Record<string, unknown>>(`select * from hr_clock_out_requests where entry_id = $1`, [entry])).rows[0];
const entryOf = async (entry: string) =>
  (await db.query<Record<string, unknown>>(`select *, extract(epoch from (clocked_out_at - clocked_in_at)) / 3600 as hours from time_entries where entry_id = $1`, [entry])).rows[0];

beforeAll(async () => {
  // The hosted user_profiles has a name and an email (the delete record of 249 reads them).
  db = await openDbWith(`${STORAGE}
    alter table public.user_profiles add column if not exists display_name text, add column if not exists email text;`, ...FILES);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Northwind Studio', $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      { userId: OWNER, role: 'owner', status: 'active', displayName: 'Olivia' },
      { userId: TOM, role: 'admin', status: 'active', displayName: 'Tom Okafor' },
      { userId: PRIYA, role: 'member', status: 'active', displayName: 'Priya Nair' },
      { userId: DANA, role: 'admin', status: 'active', displayName: 'Dana' },
      { userId: SAM, role: 'member', status: 'active', displayName: 'Sam' },
    ]),
  ]);
  await db.query(`insert into organizations (organization_id, owner_id, name, members) values ($1, $2, 'Kestrel Gym', $3::jsonb)`, [
    OTHER_ORG, ELENA, JSON.stringify([{ userId: ELENA, role: 'owner', status: 'active', displayName: 'Elena Rossi' }]),
  ]);
  await db.query(`insert into org_member_access (organization_id, user_id, area, level) values ($1, $2, 'hr', 'use'), ($1, $3, 'hr', 'manage')`, [ORG, PRIYA, DANA]);
});

describe('265: forgot to clock out', () => {
  it('ends the shift at the time the person gave and keeps the request waiting', async () => {
    const entry = await openShift(SAM, 20);
    await db.query(`delete from notifications`);
    const answer = await send(SAM, entry, 8);

    expect((answer.request as Record<string, unknown>).status).toBe('pending');
    const shift = await entryOf(entry);
    expect(Number(shift.hours)).toBeCloseTo(8, 5);
    const request = await requestOf(entry);
    expect(request).toMatchObject({ status: 'pending', user_id: SAM, organization_id: ORG, reason: REASON, user_name: 'Sam', decided_by: null });

    // The change is kept, with the reason.
    const change = (await db.query<Record<string, unknown>>(`select * from time_entry_changes where entry_id = $1`, [entry])).rows[0];
    expect(change.old_clocked_out_at).toBeNull();
    expect(change.new_clocked_out_at).not.toBeNull();
    expect(String(change.reason)).toContain('did not press the button');
    expect(change.changed_by).toBe(SAM);
  });

  it('tells the owner and the people with HR, and nobody else', async () => {
    const told = (await db.query<{ user_id: string; title: string; link: string; message: string }>(
      `select user_id, title, link, message from notifications where type = 'hr_clock_out' order by user_id`)).rows;
    expect(told.map((n) => n.user_id).sort()).toEqual([OWNER, PRIYA, DANA].sort());
    expect(told[0].title).toBe('Clock-out to approve');
    expect(told[0].link).toBe('/hr?tab=attendance');
    expect(told[0].message).toContain('Sam');
    expect(told[0].message).toContain('did not press the button');
  });

  it('refuses a time before the start, in the future, or more than 24 hours after the start', async () => {
    const entry = await openShift(SAM, 30);
    await expect(send(SAM, entry, -1)).rejects.toThrow('A shift must end after it starts.');
    await expect(send(SAM, entry, 0)).rejects.toThrow('A shift must end after it starts.');
    await expect(send(SAM, entry, 40)).rejects.toThrow('A shift cannot end in the future.');
    await expect(send(SAM, entry, 25)).rejects.toThrow('A shift can be 24 hours at most.');
    expect((await entryOf(entry)).clocked_out_at).toBeNull();
  });

  it('needs a reason in real words', async () => {
    const entry = await openShift(SAM, 20);
    await expect(send(SAM, entry, 8, '   ')).rejects.toThrow('Please say why you did not clock out.');
    await expect(send(SAM, entry, 8, 'forgot')).rejects.toThrow('Please say why you did not clock out.');
    await expect(send(SAM, entry, 8, 'x'.repeat(501))).rejects.toThrow('Please keep the reason under 500 letters.');
    expect((await entryOf(entry)).clocked_out_at).toBeNull();
  });

  it('is only for a shift that was left open: a shift of today ends with Clock out', async () => {
    const entry = await openShift(SAM, 3);
    await expect(send(SAM, entry, 2)).rejects.toThrow('Use Clock out to end this shift.');
  });

  it('is for the person\'s own open shift only', async () => {
    const entry = await openShift(SAM, 20);
    await expect(send(TOM, entry, 8)).rejects.toThrow('This shift is not open any more.');
    await expect(send(OWNER, entry, 8)).rejects.toThrow('This shift is not open any more.');
    await send(SAM, entry, 8);
    // Sent once: the shift is ended, a second send has nothing to end.
    await expect(send(SAM, entry, 9)).rejects.toThrow('This shift is not open any more.');
  });

  it('cannot be written straight from the app', async () => {
    const entry = await openShift(SAM, 20);
    await expect(asUser(db, SAM, () => db.query(
      `insert into hr_clock_out_requests (organization_id, user_id, entry_id, clocked_in_at, stated_out_at, reason, status)
       values ($1, $2, $3, now() - interval '20 hours', now() - interval '12 hours', $4, 'approved')`, [ORG, SAM, entry, REASON],
    ))).rejects.toThrow(/permission denied/);
    await send(SAM, entry, 8);
    await expect(asUser(db, SAM, () => db.query(`update hr_clock_out_requests set status = 'approved' where entry_id = $1`, [entry]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, OWNER, () => db.query(`delete from hr_clock_out_requests where entry_id = $1`, [entry]))).rejects.toThrow(/permission denied/);
  });

  it('is read by the person, the owner and the people with HR; not by an admin without HR, not by another team', async () => {
    const entry = await openShift(SAM, 20);
    await send(SAM, entry, 8);
    const sees = (who: string) => asUser(db, who, async () => (await db.query(`select id from hr_clock_out_requests where entry_id = $1`, [entry])).rows.length);
    expect(await sees(SAM)).toBe(1);
    expect(await sees(OWNER)).toBe(1);
    expect(await sees(PRIYA)).toBe(1);
    expect(await sees(DANA)).toBe(1);
    expect(await sees(TOM)).toBe(0);
    expect(await sees(ELENA)).toBe(0);
  });

  it('is approved by HR: the hours stand, and the person is told', async () => {
    const entry = await openShift(SAM, 20);
    await send(SAM, entry, 8);
    const request = await requestOf(entry);
    await db.query(`delete from notifications`);

    await decide(PRIYA, String(request.id), 'approved');
    const after = await requestOf(entry);
    expect(after).toMatchObject({ status: 'approved', decided_by: PRIYA, decided_by_name: 'Priya Nair' });
    expect(after.decided_at).not.toBeNull();
    expect(after.final_out_at).toEqual((await entryOf(entry)).clocked_out_at);
    expect(Number((await entryOf(entry)).hours)).toBeCloseTo(8, 5);

    const told = (await db.query<{ user_id: string; title: string; link: string }>(`select user_id, title, link from notifications`)).rows;
    expect(told).toEqual([{ user_id: SAM, title: 'Clock-out approved', link: '/hr?tab=me' }]);
  });

  it('nobody decides their own, an admin without HR decides nothing, another team decides nothing', async () => {
    const samEntry = await openShift(SAM, 20);
    await send(SAM, samEntry, 8);
    const sam = String((await requestOf(samEntry)).id);
    await expect(decide(SAM, sam, 'approved')).rejects.toThrow('Only the owner and HR can decide this.');
    await expect(decide(TOM, sam, 'approved')).rejects.toThrow('Only the owner and HR can decide this.');
    await expect(decide(ELENA, sam, 'approved')).rejects.toThrow('Only the owner and HR can decide this.');

    const danaEntry = await openShift(DANA, 20);
    await send(DANA, danaEntry, 8);
    const dana = String((await requestOf(danaEntry)).id);
    await expect(decide(DANA, dana, 'approved')).rejects.toThrow('Somebody else must decide your own request.');
    expect((await requestOf(danaEntry)).status).toBe('pending');
    await decide(PRIYA, dana, 'approved');
    expect((await requestOf(danaEntry)).status).toBe('approved');
  });

  it('the owner also sends a request, and may approve their own', async () => {
    const entry = await openShift(OWNER, 20);
    await send(OWNER, entry, 8);
    const request = await requestOf(entry);
    expect(request.status).toBe('pending');
    await decide(OWNER, String(request.id), 'approved');
    expect((await requestOf(entry)).status).toBe('approved');
  });

  it('"Change the time" is for the owner and somebody with all of HR: the shift takes the new end, and the change is kept', async () => {
    const entry = await openShift(SAM, 30);
    await send(SAM, entry, 8);
    const id = String((await requestOf(entry)).id);
    await expect(decide(PRIYA, id, 'approved', 6)).rejects.toThrow('Only the owner can change the time.');
    await expect(decide(DANA, id, 'approved', 25)).rejects.toThrow('A shift can be 24 hours at most.');
    await expect(decide(DANA, id, 'approved', 0)).rejects.toThrow('A shift must end after it starts.');
    await expect(decide(DANA, id, 'approved', 40)).rejects.toThrow('A shift cannot end in the future.');

    await decide(DANA, id, 'approved', 6.5, 'The door log says 15:30.');
    expect(Number((await entryOf(entry)).hours)).toBeCloseTo(6.5, 5);
    const after = await requestOf(entry);
    expect(after).toMatchObject({ status: 'approved', decided_by: DANA, decision_note: 'The door log says 15:30.' });
    expect(after.final_out_at).toEqual((await entryOf(entry)).clocked_out_at);
    const changes = (await db.query<{ changed_by: string }>(`select changed_by from time_entry_changes where entry_id = $1 order by changed_at`, [entry])).rows;
    expect(changes.map((c) => c.changed_by)).toEqual([SAM, DANA]);
  });

  it('declining needs a note; a declined request can still be approved; an approved one is final', async () => {
    const entry = await openShift(SAM, 20);
    await send(SAM, entry, 8);
    const id = String((await requestOf(entry)).id);
    await expect(decide(PRIYA, id, 'declined')).rejects.toThrow('Please say why you are declining.');
    await expect(decide(PRIYA, id, 'maybe')).rejects.toThrow('Choose Approve or Decline.');

    await db.query(`delete from notifications`);
    await decide(PRIYA, id, 'declined', null, 'You were not in that day.');
    expect(await requestOf(entry)).toMatchObject({ status: 'declined', decision_note: 'You were not in that day.', decided_by: PRIYA });
    // The shift keeps the end the person gave: nothing is made up for them.
    expect(Number((await entryOf(entry)).hours)).toBeCloseTo(8, 5);
    expect((await db.query<{ title: string }>(`select title from notifications where user_id = $1`, [SAM])).rows).toEqual([{ title: 'Clock-out declined' }]);

    await decide(OWNER, id, 'approved');
    expect((await requestOf(entry)).status).toBe('approved');
    await expect(decide(OWNER, id, 'declined', null, 'No.')).rejects.toThrow('This request is already approved.');
  });

  it('a shift keeps one request, and a deleted shift takes its request with it', async () => {
    const entry = await openShift(SAM, 20);
    await send(SAM, entry, 8);
    expect(Number(await one(db, `select count(*) from hr_clock_out_requests where entry_id = $1`, [entry]))).toBe(1);
    await db.query(`delete from time_entries where entry_id = $1`, [entry]);
    expect(Number(await one(db, `select count(*) from hr_clock_out_requests where entry_id = $1`, [entry]))).toBe(0);
  });

  it('nobody but a signed-in person can call the two functions', async () => {
    const can = (role: string, fn: string) => one<boolean>(db, `select has_function_privilege($1, $2, 'execute')`, [role, fn]);
    for (const fn of ['public.hr_request_clock_out(uuid, timestamptz, text)', 'public.hr_decide_clock_out(uuid, text, timestamptz, text)']) {
      expect(await can('anon', fn)).toBe(false);
      expect(await can('authenticated', fn)).toBe(true);
    }
  });

  it('can be run again without changing anything', async () => {
    const before = Number(await one(db, `select count(*) from hr_clock_out_requests`));
    await runFile(db, '265_clock_out_requests.sql');
    expect(Number(await one(db, `select count(*) from hr_clock_out_requests`))).toBe(before);
  });
});
