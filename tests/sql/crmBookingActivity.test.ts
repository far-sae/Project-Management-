// @vitest-environment node
// 284: Booking as a page of its own. The log of what happened (who created
// the page, who changed it, who booked), the reminders written down so each
// goes once, and who has the Booking page after it stopped being a part of
// the CRM.
import { describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { asService, asUser, one, openDb, runFile } from './harness';

vi.setConfig({ testTimeout: 120_000 });

const FILE = '284_booking_page_activity_reminders.sql';
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
const OWNER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc00';
const SAM = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01'; // sells in the Sales workspace
const DANA = 'cccccccc-cccc-4ccc-8ccc-cccccccccc02'; // sells there too
const VIEWER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc03';
const TOM = 'cccccccc-cccc-4ccc-8ccc-cccccccccc04'; // an admin
const MIA = 'cccccccc-cccc-4ccc-8ccc-cccccccccc05'; // a member nobody chose anything for
const STRANGER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc09'; // of another organisation

/** The parts of the CRM and its access rules that the booking files lean on, cut down. */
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

/** The booking tables as they were before this file, with the people of one team. */
async function before(): Promise<PGlite> {
  const db = await openDb();
  await db.exec(CRM);
  await runFile(db, '214_member_page_access.sql');
  await runFile(db, '277_crm_booking.sql');
  await runFile(db, '281_crm_booking_form_dates_video.sql');
  await db.query(`insert into auth.users (id) values ($1), ($2), ($3), ($4), ($5), ($6), ($7)`, [OWNER, SAM, DANA, VIEWER, TOM, MIA, STRANGER]);
  await db.query(`insert into organizations (organization_id, owner_id, members) values ($1, $2, $3::jsonb)`, [
    ORG, OWNER, JSON.stringify([
      { userId: OWNER, role: 'owner' }, { userId: SAM, role: 'member' }, { userId: DANA, role: 'member' }, { userId: VIEWER, role: 'viewer' },
      { userId: TOM, role: 'admin' }, { userId: MIA, role: 'member' },
    ]),
  ]);
  await db.query(`insert into workspaces (workspace_id, organization_id, name) values ($1, $2, 'Sales')`, [WS, ORG]);
  await db.query(`insert into workspace_access values ($1, $6), ($2, $6), ($3, $6), ($4, $6), ($5, $6)`, [OWNER, SAM, DANA, VIEWER, TOM, WS]);
  return db;
}

async function setUp(): Promise<PGlite> {
  const db = await before();
  await runFile(db, FILE);
  await runFile(db, FILE);
  return db;
}

const addPage = (db: PGlite, user: string, slug: string) =>
  db.query(`insert into crm_booking_pages (organization_id, workspace_id, user_id, slug) values ($1, $2, $3, $4) returning id`, [ORG, WS, user, slug]);

let tokens = 0;
const addBooking = async (db: PGlite, user: string, start: string, end: string, extra: Record<string, string> = {}): Promise<string> => {
  const keys = Object.keys(extra);
  const got = await db.query<{ id: string }>(
    `insert into crm_bookings (organization_id, workspace_id, user_id, title, starts_at, ends_at, name, email, location_kind, token_hash${keys.map((k) => `, ${k}`).join('')})
     values ($1, $2, $3, 'Intro call', $4, $5, 'Elena Rossi', 'elena@harbourdental.example', 'phone', $6${keys.map((_, i) => `, $${i + 7}`).join('')}) returning id`,
    [ORG, WS, user, start, end, (++tokens).toString(16).padStart(64, '0'), ...keys.map((k) => extra[k])],
  );
  return got.rows[0].id;
};

const events = async (db: PGlite): Promise<Array<{ kind: string; actor_kind: string; actor_id: string | null; user_id: string; detail: Record<string, unknown> }>> =>
  (await db.query<{ kind: string; actor_kind: string; actor_id: string | null; user_id: string; detail: Record<string, unknown> }>(
    `select kind, actor_kind, actor_id, user_id, detail from crm_booking_events order by created_at, kind`,
  )).rows;

describe('284: it only adds', () => {
  it('changes nothing, and does not fail, when the booking pages are not there yet', async () => {
    const db = await openDb();
    await runFile(db, FILE);
    expect(await one(db, `select to_regclass('public.crm_booking_events') is null`)).toBe(true);
  });

  it('switches reminders on for every page, also one made before, until its person switches them off', async () => {
    const db = await before();
    await addPage(db, SAM, 'sam-harbour');
    await runFile(db, FILE);
    expect(await one(db, `select send_reminders from crm_booking_pages`)).toBe(true);
    await asUser(db, SAM, () => db.query(`update crm_booking_pages set send_reminders = false`));
    await runFile(db, FILE);
    expect(await one(db, `select send_reminders from crm_booking_pages`)).toBe(false);
  });

  it('keeps the second private link of a booking as a fingerprint only, one booking each', async () => {
    const db = await setUp();
    const a = await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
    const b = await addBooking(db, SAM, '2026-12-16 11:00+00', '2026-12-16 11:30+00');
    await expect(db.query(`update crm_bookings set remind_token_hash = 'the-link-itself' where id = $1`, [a])).rejects.toThrow(/check constraint/);
    await db.query(`update crm_bookings set remind_token_hash = $2 where id = $1`, [a, 'a'.repeat(64)]);
    await expect(db.query(`update crm_bookings set remind_token_hash = $2 where id = $1`, [b, 'a'.repeat(64)])).rejects.toThrow(/duplicate key|unique/);
  });
});

describe('284: a saved page writes down who did what', () => {
  it('writes who created the page: the signed-in account, as the database knows it', async () => {
    const db = await setUp();
    await asUser(db, SAM, () => addPage(db, SAM, 'sam-harbour'));
    expect(await events(db)).toEqual([{ kind: 'page_created', actor_kind: 'member', actor_id: SAM, user_id: SAM, detail: { slug: 'sam-harbour', enabled: false } }]);
  });

  it('writes switching on and off, a new link name with the old one, and which settings changed', async () => {
    const db = await setUp();
    await asUser(db, SAM, async () => {
      await addPage(db, SAM, 'sam-harbour');
      await db.query(`update crm_booking_pages set enabled = true`);
      await db.query(`update crm_booking_pages set slug = 'sam-carter'`);
      await db.query(`update crm_booking_pages set title = 'Intro call', notice_minutes = 60, updated_at = now()`);
      await db.query(`update crm_booking_pages set enabled = false, send_reminders = false`);
    });
    const got = (await events(db)).filter((e) => e.kind !== 'page_created');
    expect(got.map((e) => [e.kind, e.detail])).toEqual(expect.arrayContaining([
      ['page_on', {}],
      ['link_changed', { from: 'sam-harbour', to: 'sam-carter' }],
      ['settings_changed', { changed: ['notice_minutes', 'title'] }],
      ['page_off', {}],
      ['settings_changed', { changed: ['send_reminders'] }],
    ]));
    expect(got).toHaveLength(5);
    expect(got.every((e) => e.actor_kind === 'member' && e.actor_id === SAM)).toBe(true);
  });

  it('writes nothing for a save that changed nothing', async () => {
    const db = await setUp();
    await asUser(db, SAM, async () => {
      await addPage(db, SAM, 'sam-harbour');
      await db.query(`update crm_booking_pages set title = title, updated_at = now() + interval '1 minute'`);
    });
    expect((await events(db)).map((e) => e.kind)).toEqual(['page_created']);
  });

  it('lets nobody write, change or delete a line from a browser, whoever they are', async () => {
    const db = await setUp();
    await asUser(db, SAM, () => addPage(db, SAM, 'sam-harbour'));
    for (const who of [SAM, OWNER]) {
      await asUser(db, who, async () => {
        await expect(db.query(
          `insert into crm_booking_events (organization_id, workspace_id, user_id, kind, actor_kind, actor_id) values ($1, $2, $3, 'page_off', 'member', $4)`, [ORG, WS, SAM, DANA],
        )).rejects.toThrow(/permission denied/);
        await expect(db.query(`update crm_booking_events set actor_id = $1`, [DANA])).rejects.toThrow(/permission denied/);
        await expect(db.query(`delete from crm_booking_events`)).rejects.toThrow(/permission denied/);
      });
    }
    expect(await one(db, `select count(*)::int from crm_booking_events`)).toBe(1);
  });

  it('takes only the kinds of line it knows', async () => {
    const db = await setUp();
    await expect(db.query(`insert into crm_booking_events (organization_id, workspace_id, user_id, kind) values ($1, $2, $3, 'hacked')`, [ORG, WS, SAM])).rejects.toThrow(/check constraint/);
    await expect(db.query(`insert into crm_booking_events (organization_id, workspace_id, user_id, kind, actor_kind) values ($1, $2, $3, 'booked', 'owner')`, [ORG, WS, SAM])).rejects.toThrow(/check constraint/);
  });
});

describe('284: who reads the log', () => {
  it('shows a person their own lines, the owner the workspace\'s, and nobody else anything', async () => {
    const db = await setUp();
    await asUser(db, SAM, () => addPage(db, SAM, 'sam-harbour'));
    await asUser(db, DANA, () => addPage(db, DANA, 'dana-harbour'));
    const count = () => one(db, `select count(*)::int from crm_booking_events`);
    expect(await asUser(db, SAM, count)).toBe(1);
    expect(await asUser(db, DANA, count)).toBe(1);
    expect(await asUser(db, OWNER, count)).toBe(2);
    expect(await asUser(db, MIA, count)).toBe(0);
    expect(await asUser(db, VIEWER, count)).toBe(0);
    expect(await asUser(db, STRANGER, count)).toBe(0);
    await db.exec(`set role anon`);
    try {
      await expect(db.query(`select * from crm_booking_events`)).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec(`reset role`);
    }
  });

  it('lets the server write what happened to a booking, and takes the lines away with the booking', async () => {
    const db = await setUp();
    const id = await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
    await asService(db, () => db.query(
      `insert into crm_booking_events (organization_id, workspace_id, user_id, booking_id, kind, actor_kind, actor_id, detail) values ($1, $2, $3, $4, 'cancelled', 'member', $5, '{"by":"host"}')`,
      [ORG, WS, SAM, id, OWNER],
    ));
    expect(await asUser(db, SAM, () => one(db, `select count(*)::int from crm_booking_events where kind = 'cancelled'`))).toBe(1);
    await db.query(`delete from crm_bookings where id = $1`, [id]);
    expect(await one(db, `select count(*)::int from crm_booking_events`)).toBe(0);
  });
});

describe('284: what happened before it', () => {
  it('writes each page as created by its person, and each booking as booked and cancelled, at their own times', async () => {
    const db = await before();
    await db.query(`insert into crm_booking_pages (organization_id, workspace_id, user_id, slug, created_at) values ($1, $2, $3, 'sam-harbour', '2026-11-02 09:00+00')`, [ORG, WS, SAM]);
    const kept = await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00', { created_at: '2026-12-01 12:00+00' });
    const gone = await addBooking(db, SAM, '2026-12-17 10:00+00', '2026-12-17 10:30+00', { created_at: '2026-12-02 12:00+00', status: 'cancelled', cancelled_by: 'booker', cancelled_at: '2026-12-03 08:00+00' });
    const byHost = await addBooking(db, SAM, '2026-12-18 10:00+00', '2026-12-18 10:30+00', { created_at: '2026-12-02 13:00+00', status: 'cancelled', cancelled_by: 'host', cancelled_at: '2026-12-04 08:00+00' });
    await runFile(db, FILE);
    const rows = (await db.query<{ kind: string; actor_kind: string; actor_id: string | null; booking_id: string | null; at: string }>(
      `select kind, actor_kind, actor_id, booking_id, to_char(created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as at from crm_booking_events order by created_at`,
    )).rows;
    expect(rows).toEqual([
      { kind: 'page_created', actor_kind: 'member', actor_id: SAM, booking_id: null, at: '2026-11-02 09:00' },
      { kind: 'booked', actor_kind: 'booker', actor_id: null, booking_id: kept, at: '2026-12-01 12:00' },
      { kind: 'booked', actor_kind: 'booker', actor_id: null, booking_id: gone, at: '2026-12-02 12:00' },
      { kind: 'booked', actor_kind: 'booker', actor_id: null, booking_id: byHost, at: '2026-12-02 13:00' },
      { kind: 'cancelled', actor_kind: 'booker', actor_id: null, booking_id: gone, at: '2026-12-03 08:00' },
      { kind: 'cancelled', actor_kind: 'system', actor_id: null, booking_id: byHost, at: '2026-12-04 08:00' },
    ]);
    expect(await one(db, `select detail->>'by' from crm_booking_events where booking_id = $1 and kind = 'cancelled'`, [byHost])).toBe('host');
    // A second run adds nothing.
    await runFile(db, FILE);
    expect(await one(db, `select count(*)::int from crm_booking_events`)).toBe(6);
  });
});

describe('284: a reminder is written down once', () => {
  const claim = (db: PGlite, booking: string, kind: string, to: string, start: string) =>
    db.query(`insert into crm_booking_reminders (booking_id, kind, recipient, starts_at) values ($1, $2, $3, $4)`, [booking, kind, to, start]);

  it('lets one row exist for a meeting, its time, the reminder and the reader: a second run cannot take it', async () => {
    const db = await setUp();
    const id = await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
    await asService(db, async () => {
      await claim(db, id, 'day', 'booker', '2026-12-16 10:00+00');
      await expect(claim(db, id, 'day', 'booker', '2026-12-16 10:00+00')).rejects.toThrow(/duplicate key|unique/);
      // The other reminder, the other readers, and the same meeting at a new time are each their own.
      await claim(db, id, 'hour', 'booker', '2026-12-16 10:00+00');
      await claim(db, id, 'day', 'host', '2026-12-16 10:00+00');
      await claim(db, id, 'day', 'host_email', '2026-12-16 10:00+00');
      await claim(db, id, 'day', 'booker', '2026-12-18 10:00+00');
    });
    expect(await one(db, `select count(*)::int from crm_booking_reminders`)).toBe(5);
    expect(await one(db, `select status from crm_booking_reminders limit 1`)).toBe('claimed');
  });

  it('knows only its two reminders and its three readers', async () => {
    const db = await setUp();
    const id = await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
    await expect(claim(db, id, 'week', 'booker', '2026-12-16 10:00+00')).rejects.toThrow(/check constraint/);
    await expect(claim(db, id, 'day', 'everybody', '2026-12-16 10:00+00')).rejects.toThrow(/check constraint/);
  });

  it('is for the server only, and goes with the booking', async () => {
    const db = await setUp();
    const id = await addBooking(db, SAM, '2026-12-16 10:00+00', '2026-12-16 10:30+00');
    await claim(db, id, 'day', 'booker', '2026-12-16 10:00+00');
    for (const who of [SAM, OWNER]) {
      await asUser(db, who, async () => {
        await expect(db.query(`select * from crm_booking_reminders`)).rejects.toThrow(/permission denied/);
        await expect(claim(db, id, 'hour', 'booker', '2026-12-16 10:00+00')).rejects.toThrow(/permission denied/);
      });
    }
    await db.query(`delete from crm_bookings where id = $1`, [id]);
    expect(await one(db, `select count(*)::int from crm_booking_reminders`)).toBe(0);
  });
});

describe('284: who has the Booking page', () => {
  const give = (db: PGlite, user: string, area: string, level: string) =>
    db.query(`insert into org_member_access (organization_id, user_id, area, level, granted_by) values ($1, $2, $3, $4, $5)
              on conflict (organization_id, user_id, area) do update set level = excluded.level`, [ORG, user, area, level, OWNER]);
  const levelOf = (db: PGlite, user: string, area = 'booking') =>
    one(db, `select (select level from org_member_access where organization_id = $1 and user_id = $2 and area = $3)`, [ORG, user, area]);

  it('copies each person\'s choice for the CRM: open stays open, closed stays closed, and nobody else gets it', async () => {
    const db = await before();
    await give(db, SAM, 'crm', 'use');
    await give(db, DANA, 'crm', 'manage');
    await give(db, TOM, 'crm', 'off'); // the admin the owner closed the CRM for
    await runFile(db, FILE);
    expect(await levelOf(db, SAM)).toBe('use');
    expect(await levelOf(db, DANA)).toBe('use');
    expect(await levelOf(db, TOM)).toBe('off');
    // Nobody chose anything for Mia: no row, so nothing changes for her.
    expect(await levelOf(db, MIA)).toBeNull();
    // The CRM itself is as it was.
    expect(await levelOf(db, SAM, 'crm')).toBe('use');
    expect(await levelOf(db, TOM, 'crm')).toBe('off');
  });

  it('keeps Booking closed for somebody whose "Booking page" part was closed, with or without a choice for the CRM', async () => {
    const db = await before();
    await give(db, SAM, 'crm', 'use');
    await give(db, SAM, 'crm_booking', 'off');
    await give(db, TOM, 'crm_booking', 'off'); // an admin: no row for the CRM, the part closed
    await give(db, DANA, 'crm', 'use');
    await give(db, DANA, 'crm_booking', 'use'); // opened again: says nothing
    await runFile(db, FILE);
    expect(await levelOf(db, SAM)).toBe('off');
    expect(await levelOf(db, TOM)).toBe('off');
    expect(await levelOf(db, DANA)).toBe('use');
    // The old part's rows are gone.
    expect(await one(db, `select count(*)::int from org_member_access where area = 'crm_booking'`)).toBe(0);
  });

  it('never changes what the owner chose for Booking itself, however often it is run', async () => {
    const db = await before();
    await give(db, SAM, 'crm', 'use');
    await runFile(db, FILE);
    // The owner then closes Booking for Sam, and closes the CRM for Tom but leaves him Booking.
    await give(db, SAM, 'booking', 'off');
    await give(db, TOM, 'crm', 'off');
    await give(db, TOM, 'booking', 'manage');
    await runFile(db, FILE);
    await runFile(db, FILE);
    expect(await levelOf(db, SAM)).toBe('off');
    expect(await levelOf(db, TOM)).toBe('manage');
  });
});
