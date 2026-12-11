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
