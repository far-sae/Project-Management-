// What the Booking page reads from and writes to the database: the reminder
// switch (only where the database has it), every booked meeting for the list,
// and the log of what happened.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Asked = { table: string; op: string; columns: string; row: Record<string, unknown> | null; filters: Array<[string, unknown]>; order: unknown[]; limit: number | null };
type Reply = { data: unknown; error: { code: string; message: string } | null };

const h = vi.hoisted(() => ({
  calls: [] as Asked[],
  answer: (() => ({ data: null, error: null })) as (call: Asked) => Reply,
}));

vi.mock('@/services/supabase/config', () => ({
  supabase: {
    from: (table: string) => {
      const call: Asked = { table, op: 'select', columns: '', row: null, filters: [], order: [], limit: null };
      const chain: Record<string, unknown> = new Proxy({}, {
        get: (_t, key: string) => {
          if (key === 'then') {
            h.calls.push(call);
            return (resolve: (v: unknown) => unknown) => Promise.resolve(h.answer(call)).then(resolve);
          }
          return (...args: unknown[]) => {
            if (key === 'select' && call.op === 'select') call.columns = String(args[0] ?? '');
            if (key === 'insert' || key === 'update') { call.op = key; call.row = { ...(args[0] as Record<string, unknown>) }; }
            if (key === 'eq') call.filters.push([String(args[0]), args[1]]);
            if (key === 'order') call.order = args;
            if (key === 'limit') call.limit = Number(args[0]);
            return chain;
          };
        },
      });
      return chain;
    },
  },
}));

import {
  ACTIVITY_LIST_MAX, BOOKINGS_LIST_MAX, getMyBookingPage, hasLiveBookingPage, listBookingActivity, listBookings, newBookingPage, saveBookingPage,
} from '@/services/supabase/crmHub/booking';

const SCOPE = { organizationId: 'org-1', workspaceId: 'ws-1', userId: 'u1' };
const PAGE_ROW = { id: 'page-1', slug: 'sam-carter', enabled: true, title: 'Intro call', duration_minutes: 30, time_zone: 'Europe/London', hours: [], form: {} };
const NO_COLUMN = { code: '42703', message: 'column crm_booking_pages.send_reminders does not exist' };

beforeEach(() => {
  h.calls = [];
  h.answer = () => ({ data: null, error: null });
});

describe('the reminder switch of a page', () => {
  it('is on for a new page, and on for a saved page until its person switched it off', async () => {
    expect(newBookingPage('sam-carter', 'Europe/London').sendReminders).toBe(true);
    h.answer = () => ({ data: { ...PAGE_ROW, send_reminders: true }, error: null });
    expect(await getMyBookingPage('ws-1', 'u1')).toMatchObject({ ready: true, reminders: true, page: { sendReminders: true } });
    h.answer = () => ({ data: { ...PAGE_ROW, send_reminders: false }, error: null });
    expect((await getMyBookingPage('ws-1', 'u1')).page?.sendReminders).toBe(false);
  });

  it('is known not to be in the database yet: from the page itself, or by asking when there is no page', async () => {
    h.answer = () => ({ data: PAGE_ROW, error: null });
    expect(await getMyBookingPage('ws-1', 'u1')).toMatchObject({ ready: true, extras: true, reminders: false });
    // No page: the two newer parts are asked for by name.
    h.answer = (call) => (call.columns === 'send_reminders' ? { data: null, error: NO_COLUMN } : { data: call.columns === '*' ? null : [], error: null });
    expect(await getMyBookingPage('ws-1', 'u1')).toEqual({ page: null, ready: true, extras: true, reminders: false });
    h.answer = (call) => ({ data: call.columns === '*' ? null : [], error: null });
    expect(await getMyBookingPage('ws-1', 'u1')).toEqual({ page: null, ready: true, extras: true, reminders: true });
  });

  it('is written only to a database that has it', async () => {
    h.answer = () => ({ data: PAGE_ROW, error: null });
    await saveBookingPage(SCOPE, 'page-1', { ...newBookingPage('sam-carter', 'Europe/London'), sendReminders: false });
    expect(h.calls[0].row).toMatchObject({ send_reminders: false });
    await saveBookingPage(SCOPE, 'page-1', newBookingPage('sam-carter', 'Europe/London'));
    expect(h.calls[1].row).toMatchObject({ send_reminders: true });
    await saveBookingPage(SCOPE, 'page-1', newBookingPage('sam-carter', 'Europe/London'), true, false);
    expect(h.calls[2].row).not.toHaveProperty('send_reminders');
    // The page is still saved as before.
    expect(h.calls[2].row).toMatchObject({ slug: 'sam-carter', confirm_email: false });
  });
});

describe('the booked meetings of a workspace', () => {
  it('are all read: to come, past and cancelled, the latest first, with when and by whom one was cancelled', async () => {
    h.answer = () => ({
      data: [
        { id: 'b2', user_id: 'u1', title: 'Intro call', starts_at: '2026-12-18T10:00:00Z', ends_at: '2026-12-18T10:30:00Z', name: 'Elena Rossi', email: 'elena@harbourdental.example', status: 'cancelled', cancelled_at: '2026-12-12T08:00:00Z', cancelled_by: 'booker', created_at: '2026-12-01T12:00:00Z' },
        { id: 'b1', user_id: 'u2', title: 'Intro call', starts_at: '2026-12-16T10:00:00Z', ends_at: '2026-12-16T10:30:00Z', name: 'Harbour Dental', email: 'office@harbourdental.example', status: 'booked', cancelled_by: 'somebody' },
      ],
      error: null,
    });
    const got = await listBookings('ws-1');
    expect(h.calls[0]).toMatchObject({ table: 'crm_bookings', filters: [['workspace_id', 'ws-1']], order: ['starts_at', { ascending: false }], limit: BOOKINGS_LIST_MAX });
    expect(got.map((b) => [b.id, b.status, b.cancelledBy, b.cancelledAt?.toISOString() ?? null])).toEqual([
      ['b2', 'cancelled', 'booker', '2026-12-12T08:00:00.000Z'], ['b1', 'booked', null, null],
    ]);
    expect(got[0].createdAt?.toISOString()).toBe('2026-12-01T12:00:00.000Z');
  });

  it('are none before the tables are there', async () => {
    h.answer = () => ({ data: null, error: { code: '42P01', message: 'relation "crm_bookings" does not exist' } });
    expect(await listBookings('ws-1')).toEqual([]);
  });
});

describe('the log of what happened', () => {
  const ROWS = [
    { id: 'e2', kind: 'cancelled', created_at: '2026-12-12T08:00:00Z', user_id: 'u1', actor_kind: 'member', actor_id: 'u2', detail: { by: 'host' }, booking: { name: 'Elena Rossi', title: 'Intro call', starts_at: '2026-12-18T10:00:00Z' } },
    { id: 'e1', kind: 'page_created', created_at: '2026-11-02T09:00:00Z', user_id: 'u1', actor_kind: 'member', actor_id: 'u1', detail: { slug: 'sam-carter' }, booking: null },
    { id: 'e0', kind: 'something_else', created_at: '2026-11-01T09:00:00Z', user_id: 'u1', actor_kind: 'owner', detail: 'not an object' },
  ];

  it('is read for the workspace, the latest first, with the meeting each line is about', async () => {
    h.answer = () => ({ data: ROWS, error: null });
    const got = await listBookingActivity('ws-1');
    expect(h.calls[0]).toMatchObject({ table: 'crm_booking_events', filters: [['workspace_id', 'ws-1']], order: ['created_at', { ascending: false }], limit: ACTIVITY_LIST_MAX });
    expect(h.calls[0].columns).toContain('booking:crm_bookings(name, title, starts_at)');
    expect(got.ready).toBe(true);
    // A kind the page does not know is left out.
    expect(got.events.map((e) => e.id)).toEqual(['e2', 'e1']);
    expect(got.events[0]).toMatchObject({ kind: 'cancelled', actorKind: 'member', actorId: 'u2', detail: { by: 'host' }, booking: { name: 'Elena Rossi', title: 'Intro call' } });
    expect(got.events[1]).toMatchObject({ kind: 'page_created', actorId: 'u1', booking: null });
  });

  it('says it is not there yet before the database has it, without failing', async () => {
    h.answer = () => ({ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.crm_booking_events' in the schema cache" } });
    expect(await listBookingActivity('ws-1')).toEqual({ ready: false, events: [] });
  });

  it('still gives the lines when the meetings cannot be read with them', async () => {
    h.answer = (call) => (call.columns.includes('booking:') ? { data: null, error: { code: 'PGRST200', message: "Could not find a relationship between 'crm_booking_events' and 'crm_bookings' in the schema cache" } } : { data: ROWS.map(({ booking: _b, ...r }) => r), error: null });
    const got = await listBookingActivity('ws-1');
    expect(got.ready).toBe(true);
    expect(got.events.map((e) => [e.id, e.booking])).toEqual([['e2', null], ['e1', null]]);
  });
});

describe('whether a person has a booking page that is on (asked before the owner closes Booking for them)', () => {
  it('asks for a page of that person that is switched on, in any workspace of the organisation', async () => {
    h.answer = () => ({ data: [{ id: 'page-1' }], error: null });
    expect(await hasLiveBookingPage('org-1', 'u1')).toBe(true);
    expect(h.calls[0]).toMatchObject({ table: 'crm_booking_pages', columns: 'id', filters: [['organization_id', 'org-1'], ['user_id', 'u1'], ['enabled', true]], limit: 1 });
    h.answer = () => ({ data: [], error: null });
    expect(await hasLiveBookingPage('org-1', 'u1')).toBe(false);
  });

  it('says no where booking pages are not there, and that it does not know when it could not be read', async () => {
    h.answer = () => ({ data: null, error: { code: '42P01', message: 'relation "crm_booking_pages" does not exist' } });
    expect(await hasLiveBookingPage('org-1', 'u1')).toBe(false);
    h.answer = () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } });
    expect(await hasLiveBookingPage('org-1', 'u1')).toBeNull();
    h.answer = () => { throw new Error('network down'); };
    expect(await hasLiveBookingPage('org-1', 'u1')).toBeNull();
  });
});
