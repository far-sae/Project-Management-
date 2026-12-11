// @vitest-environment node
// 277: booking pages. A person manages their own page; the owner and admins
// may see the workspace's bookings; the browser of a visitor reads nothing;
// and the database itself never lets two meetings of one person overlap.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 120_000 });

const FILE = '277_crm_booking.sql';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const WS_OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
const OWNER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc00';
const SAM = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01'; // sells in the Sales workspace
const DANA = 'cccccccc-cccc-4ccc-8ccc-cccccccccc02'; // sells there too
const VIEWER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03';
const STRANGER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc09'; // of another organisation

/** The parts of the CRM and its access rules that 277 leans on, cut down. */
const CRM = `
  create table public.workspace_access (user_id uuid, workspace_id uuid);
  create function public.can_access_crm_scope(p_org uuid, p_workspace uuid) returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.workspace_access a where a.workspace_id = p_workspace and a.user_id = auth.uid());
  $$;
  create function public.is_org_admin_or_owner(p_org uuid) returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.organizations o where o.organization_id = p_org and o.owner_id = auth.uid());
  $$;
  create function public.is_org_viewer(p_org uuid) returns boolean language sql stable security definer set search_path = public as $$
    select exists (select 1 from public.organizations o, jsonb_array_elements(o.members) m
                   where o.organization_id = p_org and (m->>'userId')::uuid = auth.uid() and m->>'role' = 'viewer');
  $$;
  create table public.crm_contacts (id uuid primary key default gen_random_uuid(), organization_id uuid not null, workspace_id uuid, email text);
`;

async function setUp(): Promise<PGlite> {
  const db = await openDb();
  await db.exec(CRM);
  await runFile(db, FILE);
  await runFile(db, FILE);
  await db.query(`insert into auth.users (id) values ($1), ($2), ($3), ($4), ($5)`, [OWNER, SAM, DANA, VIEWER, STRANGER]);
  await db.query(`insert into organizations (organization_id, owner_id, members) values ($1, $2, $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([{ userId: OWNER, role: 'owner' }, { userId: SAM, role: 'member' }, { userId: DANA, role: 'member' }, { userId: VIEWER, role: 'viewer' }]),
  ]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $3, 'Sales'), ($2, $3, 'Other')`, [WS, WS_OTHER, ORG]);
  await db.query(`insert into workspace_access values ($1, $5), ($2, $5), ($3, $5), ($4, $5)`, [OWNER, SAM, DANA, VIEWER, WS]);
  return db;
}

const addPage = (db: PGlite, user: string, slug: string, workspace = WS, extra = '') =>
  db.query(`insert into crm_booking_pages (organization_id, workspace_id, user_id, slug ${extra ? ', ' + extra.split('=')[0] : ''}) values ($1, $2, $3, $4 ${extra ? ', ' + extra.split('=')[1] : ''})`, [ORG, workspace, user, slug]);

let tokens = 0;
const addBooking = (db: PGlite, user: string, start: string, end: string, status = 'booked') =>
  db.query(
    `insert into crm_bookings (organization_id, workspace_id, user_id, title, starts_at, ends_at, name, email, location_kind, token_hash, status)
     values ($1, $2, $3, 'Intro call', $4, $5, 'Elena Rossi', 'elena@harbourdental.example', 'phone', $6, $7) returning id`,
    [ORG, WS, user, start, end, (++tokens).toString(16).padStart(64, '0'), status],
  );

describe('277_crm_booking.sql: a person and their own page', () => {
  it('lets a person make, read, change and delete their own page', async () => {
    const db = await setUp();
    await asUser(db, SAM, async () => {
      await addPage(db, SAM, 'sam-harbour');
      expect(await one(db, `select slug from crm_booking_pages`)).toBe('sam-harbour');
      await db.query(`update crm_booking_pages set enabled = true, title = 'Intro call'`);
      expect(await one(db, `select enabled from crm_booking_pages`)).toBe(true);
      await db.query(`delete from crm_booking_pages`);
      expect(await one(db, `select count(*)::int from crm_booking_pages`)).toBe(0);
    });
  });

  it('starts switched off, with no confirmation email', async () => {
    const db = await setUp();
    await asUser(db, SAM, () => addPage(db, SAM, 'sam-harbour'));
    expect(await one(db, `select enabled from crm_booking_pages`)).toBe(false);
    expect(await one(db, `select confirm_email from crm_booking_pages`)).toBe(false);
  });

  it('never lets one person make or change a page of another', async () => {
    const db = await setUp();
    await asUser(db, SAM, () => addPage(db, SAM, 'sam-harbour'));
    await expect(asUser(db, DANA, () => addPage(db, SAM, 'sam-two'))).rejects.toThrow(/row-level security/);
    await asUser(db, DANA, async () => {
      // A colleague does not see it, and so changes and deletes nothing.
      expect(await one(db, `select count(*)::int from crm_booking_pages`)).toBe(0);
      await db.query(`update crm_booking_pages set title = 'Mine now'`);
      await db.query(`delete from crm_booking_pages`);
    });
    expect(await one(db, `select title from crm_booking_pages`)).toBe('Meeting');
  });

  it('shows the pages of the workspace to the owner, who still cannot change them', async () => {
    const db = await setUp();
    await asUser(db, SAM, () => addPage(db, SAM, 'sam-harbour'));
    await asUser(db, OWNER, async () => {
      expect(await one(db, `select count(*)::int from crm_booking_pages`)).toBe(1);
      await db.query(`update crm_booking_pages set title = 'Changed by the owner'`);
    });
    expect(await one(db, `select title from crm_booking_pages`)).toBe('Meeting');
  });

  it('needs the workspace to be one the person can open, and a viewer makes none', async () => {
    const db = await setUp();
    await expect(asUser(db, SAM, () => addPage(db, SAM, 'sam-other', WS_OTHER))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, VIEWER, () => addPage(db, VIEWER, 'viewer-page'))).rejects.toThrow(/row-level security/);
    await expect(asUser(db, STRANGER, () => addPage(db, STRANGER, 'stranger-page'))).rejects.toThrow(/row-level security/);
  });

  it('gives each link name to one page only, and each person one page in a workspace', async () => {
    const db = await setUp();
    await asUser(db, SAM, () => addPage(db, SAM, 'harbour-dental'));
    await expect(asUser(db, DANA, () => addPage(db, DANA, 'harbour-dental'))).rejects.toThrow(/duplicate key|unique/);
    await expect(asUser(db, SAM, () => addPage(db, SAM, 'sam-second'))).rejects.toThrow(/duplicate key|unique/);
  });

  it('takes only safe link names, known lengths and https meeting links', async () => {
    const db = await setUp();
    for (const bad of ['ab', 'Sam', 'sam harbour', '-sam', 'sam-', 'sam/../x', 'a'.repeat(41)]) {
      await expect(addPage(db, SAM, bad), bad).rejects.toThrow(/check constraint/);
    }
    await expect(addPage(db, SAM, 'sam-harbour', WS, 'duration_minutes=20')).rejects.toThrow(/check constraint/);
    await expect(addPage(db, SAM, 'sam-harbour', WS, `location_kind='video'`)).rejects.toThrow(/check constraint/);
    await addPage(db, SAM, 'sam-harbour');
    await expect(db.query(`update crm_booking_pages set location_kind = 'link', location_detail = 'javascript:alert(1)'`)).rejects.toThrow(/check constraint/);
    await expect(db.query(`update crm_booking_pages set location_kind = 'link', location_detail = 'http://meet.example/x'`)).rejects.toThrow(/check constraint/);
    await db.query(`update crm_booking_pages set location_kind = 'link', location_detail = 'https://meet.example/sam'`);
    await expect(db.query(`update crm_booking_pages set questions = '["a","b","c","d"]'::jsonb`)).rejects.toThrow(/check constraint/);
  });

  it('gives a visitor who is not signed in nothing at all', async () => {
    const db = await setUp();
    await addPage(db, SAM, 'sam-harbour');
    await db.exec(`set role anon`);
    try {
      await expect(db.query(`select * from crm_booking_pages`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`select * from crm_bookings`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec(`reset role`);
    }
  });
});

describe('277_crm_booking.sql: bookings', () => {
  it('are written by the server only: a signed-in browser reads, and never adds, changes or deletes', async () => {
    const db = await setUp();
    await asService(db, () => addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00'));
    await asUser(db, SAM, async () => {
      expect(await one(db, `select count(*)::int from crm_bookings`)).toBe(1);
      await expect(addBooking(db, SAM, '2026-12-17 10:00+00', '2026-12-17 10:30+00')).rejects.toThrow(/permission denied/);
      await expect(db.query(`update crm_bookings set status = 'cancelled'`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`delete from crm_bookings`)).rejects.toThrow(/permission denied/);
    });
  });

  it('are seen by the person they are with and by the owner, not by a colleague or a stranger', async () => {
    const db = await setUp();
    await asService(db, () => addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00'));
    const count = (user: string) => asUser(db, user, () => one<number>(db, `select count(*)::int from crm_bookings`));
    expect(await count(SAM)).toBe(1);
    expect(await count(OWNER)).toBe(1);
    expect(await count(DANA)).toBe(0);
    expect(await count(STRANGER)).toBe(0);
  });

  it('never lets two people take the same time with one person', async () => {
    const db = await setUp();
    await asService(db, async () => {
      await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
      await expect(addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00')).rejects.toThrow(/crm_bookings_one_start|booking_slot_taken/);
      // Another person at the same time is fine.
      await addBooking(db, DANA, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
    });
  });

  it('never lets two meetings of one person overlap, also when they start at different times', async () => {
    const db = await setUp();
    await asService(db, async () => {
      await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:45+00');
      await expect(addBooking(db, SAM, '2026-12-16 10:30+00', '2026-12-16 11:15+00')).rejects.toThrow(/booking_slot_taken/);
      await expect(addBooking(db, SAM, '2026-12-16 09:30+00', '2026-12-16 10:15+00')).rejects.toThrow(/booking_slot_taken/);
      // The one straight after is fine.
      await addBooking(db, SAM, '2026-12-16 10:45+00', '2026-12-16 11:30+00');
    });
  });

  it('gives a cancelled time back, and a moved meeting cannot land on another', async () => {
    const db = await setUp();
    await asService(db, async () => {
      const first = await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
      await db.query(`update crm_bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = 'booker' where id = $1`, [(first.rows[0] as { id: string }).id]);
      const second = await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
      await addBooking(db, SAM, '2026-12-16 11:00+00', '2026-12-16 11:30+00');
      const id = (second.rows[0] as { id: string }).id;
      await expect(db.query(`update crm_bookings set starts_at = '2026-12-16 11:15+00', ends_at = '2026-12-16 11:45+00' where id = $1`, [id])).rejects.toThrow(/booking_slot_taken/);
      // Moving a meeting a little, over its own old time, is fine.
      await db.query(`update crm_bookings set starts_at = '2026-12-16 10:15+00', ends_at = '2026-12-16 10:45+00' where id = $1`, [id]);
      // A cancelled meeting cannot come back on top of another.
      await expect(db.query(`update crm_bookings set status = 'booked' where id = $1`, [(first.rows[0] as { id: string }).id])).rejects.toThrow(/crm_bookings_one_start|booking_slot_taken/);
    });
  });

  it('keeps the booking when the page or the lead is deleted', async () => {
    const db = await setUp();
    await addPage(db, SAM, 'sam-harbour');
    const lead = await one<string>(db, `insert into crm_contacts (organization_id, workspace_id, email) values ($1, $2, 'elena@harbourdental.example') returning id`, [ORG, WS]);
    await asService(db, () => addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00'));
    await db.query(`update crm_bookings set page_id = (select id from crm_booking_pages), contact_id = $1`, [lead]);
    await db.query(`delete from crm_booking_pages`);
    await db.query(`delete from crm_contacts`);
    expect(await one(db, `select count(*)::int from crm_bookings where page_id is null and contact_id is null`)).toBe(1);
  });

  it('can be run again without changing or losing anything', async () => {
    const db = await setUp();
    await addPage(db, SAM, 'sam-harbour');
    await asService(db, () => addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00'));
    await runFile(db, FILE);
    expect(await one(db, `select count(*)::int from crm_booking_pages`)).toBe(1);
    expect(await one(db, `select count(*)::int from crm_bookings`)).toBe(1);
    await expect(asUser(db, SAM, () => db.query(`delete from crm_bookings`))).rejects.toThrow(/permission denied/);
  });
});

// 281: the form a booker fills in, dates off and extra dates, the step of the
// start times, the most bookings in a day, and video calls in TaskCalendar.
describe('281_crm_booking_form_dates_video.sql', () => {
  const NEXT = '281_crm_booking_form_dates_video.sql';
  const FORM = JSON.stringify({
    phone: 'required', company: 'optional', about: 'hidden',
    questions: [{ id: 'q1', label: 'Your budget?', kind: 'choice', required: true, options: ['Small', 'Large'] }],
  });
  const ROOM = `crm:${WS}:dddddddd-dddd-4ddd-8ddd-dddddddddddd`;

  async function setUpBoth(): Promise<PGlite> {
    const db = await setUp();
    await runFile(db, NEXT);
    await runFile(db, NEXT);
    return db;
  }

  it('does nothing, and does not fail, before booking pages are there', async () => {
    const db = await openDb();
    await runFile(db, NEXT);
    expect(await one(db, `select to_regclass('public.crm_booking_pages') is null`)).toBe(true);
  });

  it('leaves the pages and bookings that are there as they were, and can be run again', async () => {
    const db = await setUp();
    await addPage(db, SAM, 'sam-harbour');
    await db.query(`update crm_booking_pages set questions = '["What would you like to talk about?"]'::jsonb, enabled = true`);
    await asService(db, () => addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00'));
    await runFile(db, NEXT);
    await runFile(db, NEXT);
    // An old page keeps its plain questions; it has no form yet, no dates, no step and no limit.
    const page = (await db.query(`select enabled, questions, form, days_off, extra_days, slot_step, daily_max, location_kind from crm_booking_pages`)).rows[0];
    expect(page).toEqual({
      enabled: true, questions: ['What would you like to talk about?'], form: {}, days_off: [], extra_days: [], slot_step: null, daily_max: null, location_kind: 'phone',
    });
    const booking = (await db.query(`select status, location_kind, meeting_id, room_name, join_url from crm_bookings`)).rows[0];
    expect(booking).toEqual({ status: 'booked', location_kind: 'phone', meeting_id: null, room_name: null, join_url: null });
  });

  it('lets a person save the form, the dates, the step, the limit and a video call on their own page', async () => {
    const db = await setUpBoth();
    await asUser(db, SAM, async () => {
      await addPage(db, SAM, 'sam-harbour');
      await db.query(
        `update crm_booking_pages set form = $1::jsonb, days_off = $2::jsonb, extra_days = $3::jsonb, slot_step = 60, daily_max = 4, location_kind = 'video', location_detail = ''`,
        [FORM, JSON.stringify([{ from: '2026-12-24', to: '2027-01-02' }]), JSON.stringify([{ date: '2026-12-19', ranges: [{ from: '10:00', to: '12:00' }] }])],
      );
      const page = (await db.query(`select form, slot_step, daily_max, location_kind from crm_booking_pages`)).rows[0] as Record<string, unknown>;
      expect(page).toMatchObject({ slot_step: 60, daily_max: 4, location_kind: 'video' });
      expect((page.form as { questions: unknown[] }).questions).toHaveLength(1);
    });
    // Nobody else can change it, as before.
    await asUser(db, DANA, async () => {
      await db.query(`update crm_booking_pages set daily_max = 1`);
    });
    expect(await one(db, `select daily_max from crm_booking_pages`)).toBe(4);
  });

  it('takes only a step, a limit, dates and a form of the right shape', async () => {
    const db = await setUpBoth();
    await addPage(db, SAM, 'sam-harbour');
    const bad = (set: string) => expect(db.query(`update crm_booking_pages set ${set}`), set).rejects.toThrow(/check constraint/);
    await bad(`slot_step = 20`);
    await bad(`daily_max = 0`);
    await bad(`daily_max = 51`);
    await bad(`form = '[]'::jsonb`);
    await bad(`days_off = '{}'::jsonb`);
    await bad(`extra_days = '"soon"'::jsonb`);
    await bad(`days_off = (select jsonb_agg(jsonb_build_object('from', '2027-01-01', 'to', '2027-01-01')) from generate_series(1, 31))`);
    await bad(`extra_days = (select jsonb_agg(jsonb_build_object('date', '2027-01-01', 'ranges', '[]'::jsonb)) from generate_series(1, 31))`);
    await bad(`form = jsonb_build_object('questions', (select jsonb_agg(md5(n::text) || repeat(md5(n::text), 30)) from generate_series(1, 40) n))`);
    await bad(`location_kind = 'in person'`);
    // The person's own meeting link must still be https.
    await bad(`location_kind = 'link', location_detail = 'http://meet.example/x'`);
    for (const step of [15, 30, 60]) await db.query(`update crm_booking_pages set slot_step = $1`, [step]);
    await db.query(`update crm_booking_pages set slot_step = null, daily_max = null`);
  });

  it('keeps a video booking with its room and its join link, written by the server only', async () => {
    const db = await setUpBoth();
    const id = await asService(db, async () => {
      const made = await db.query(
        `insert into crm_bookings (organization_id, workspace_id, user_id, title, starts_at, ends_at, name, email, location_kind, token_hash, meeting_id, room_name, join_url)
         values ($1, $2, $3, 'Intro call', '2026-12-16 10:00+00', '2026-12-16 10:30+00', 'Elena Rossi', 'elena@harbourdental.example', 'video', $4, gen_random_uuid(), $5, 'https://taskcalendar.co.uk/m/abc-defg-hij') returning id`,
        [ORG, WS, SAM, 'f'.repeat(64), ROOM],
      );
      return (made.rows[0] as { id: string }).id;
    });
    const bad = (set: string) => asService(db, () => expect(db.query(`update crm_bookings set ${set} where id = $1`, [id]), set).rejects.toThrow(/check constraint/));
    await bad(`room_name = 'project:123'`);
    await bad(`room_name = 'crm:only-one-part'`);
    await bad(`join_url = 'javascript:alert(1)'`);
    await bad(`join_url = 'http://taskcalendar.co.uk/join/x'`);
    await bad(`join_url = 'https://taskcalendar.co.uk/join/' || repeat('x', 5000)`);
    await bad(`location_kind = 'in person'`);
    // A long signed link fits.
    await asService(db, () => db.query(`update crm_bookings set join_url = 'https://taskcalendar.co.uk/join/' || repeat('x', 900) where id = $1`, [id]));
    // The person it is with reads it; their browser still changes nothing.
    await asUser(db, SAM, async () => {
      expect(await one(db, `select room_name from crm_bookings`)).toBe(ROOM);
      await expect(db.query(`update crm_bookings set join_url = null`)).rejects.toThrow(/permission denied/);
    });
    expect(await asUser(db, DANA, () => one<number>(db, `select count(*)::int from crm_bookings`))).toBe(0);
  });

  it('has room for the answers to a longer form, and still a limit', async () => {
    const db = await setUpBoth();
    await asService(db, async () => {
      const made = await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
      const id = (made.rows[0] as { id: string }).id;
      // Eight answers of random letters (they do not shrink when stored): more than the 6,000 bytes of before fit, far more do not.
      const answers = (letters: number) => `(select jsonb_agg(jsonb_build_object('question', 'Question ' || n, 'answer', (select string_agg(md5((n * 1000 + i)::text), '') from generate_series(1, ${letters} / 32) i))) from generate_series(1, 8) n)`;
      await db.query(`update crm_bookings set answers = ${answers(1500)} where id = $1`, [id]);
      await expect(db.query(`update crm_bookings set answers = ${answers(4000)} where id = $1`, [id])).rejects.toThrow(/check constraint/);
    });
  });

  it('still never lets two meetings of one person overlap, whatever kind they are', async () => {
    const db = await setUpBoth();
    await asService(db, async () => {
      await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:45+00');
      const video = (start: string, end: string) => db.query(
        `insert into crm_bookings (organization_id, workspace_id, user_id, title, starts_at, ends_at, name, email, location_kind, token_hash, room_name)
         values ($1, $2, $3, 'Intro call', $4, $5, 'Dana', 'dana@harbourdental.example', 'video', $6, $7)`,
        [ORG, WS, SAM, start, end, (++tokens).toString(16).padStart(64, '0'), ROOM],
      );
      await expect(video('2026-12-16 10:30+00', '2026-12-16 11:00+00')).rejects.toThrow(/booking_slot_taken/);
      await expect(video('2026-12-16 10:00+00', '2026-12-16 10:30+00')).rejects.toThrow(/crm_bookings_one_start|booking_slot_taken/);
      await video('2026-12-16 10:45+00', '2026-12-16 11:15+00');
    });
  });
});
