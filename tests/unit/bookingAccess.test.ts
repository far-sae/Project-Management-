// Booking is a page of its own: the owner switches it on and off for one
// person on the Team page, like the CRM or Calls. It used to be a part of the
// CRM ("crm_booking"); whoever had it then still has it.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { table: string; op: string; values?: unknown; filters: Array<[string, unknown]> };

const h = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  calls: [] as Call[],
}));

vi.mock('@/services/supabase/config', () => {
  const builder = (table: string) => {
    const call: Call = { table, op: 'select', filters: [] };
    const self: Record<string, unknown> = {
      select: () => self,
      upsert: (values: unknown) => { call.op = 'upsert'; call.values = values; return self; },
      delete: () => { call.op = 'delete'; return self; },
      eq: (col: string, value: unknown) => { call.filters.push([col, value]); return self; },
      in: (col: string, value: unknown) => { call.filters.push([col, value]); return self; },
      then: (resolve: (v: unknown) => unknown) => {
        h.calls.push(call);
        return Promise.resolve({ data: call.op === 'select' ? h.rows : null, error: null }).then(resolve);
      },
    };
    return self;
  };
  return { supabase: { from: (table: string) => builder(table) } };
});

import {
  ACCESS_AREAS, ACCESS_PAGES, ACCESS_PARTS, OLD_BOOKING_PART, isAccessArea, isAccessKey, isPartKey, pagesFor, partForPath, partsOf, withBookingCarriedOver,
} from '@/lib/memberAccess';
import { PAGE_CATALOG, pageKeyForPath } from '@/lib/pageCatalog';
import { resolvePagePermissions } from '@/lib/pagePermissions';
import { loadMyAccess, loadOrgAccess, saveAdminPages, saveMemberPages } from '@/services/supabase/memberAccess';

const ORG = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  h.rows = [];
  h.calls = [];
});

describe('Booking among the pages', () => {
  it('is a page the owner can open or close for one person, right after the CRM, and needs a plan with the CRM', () => {
    expect(isAccessArea('booking')).toBe(true);
    expect(ACCESS_AREAS.indexOf('booking')).toBe(ACCESS_AREAS.indexOf('crm') + 1);
    const page = ACCESS_PAGES.find((p) => p.area === 'booking');
    expect(page).toMatchObject({ label: 'Booking', group: 'Sales and marketing', feature: 'crm' });
    // Not in a member's menu until the owner gives it, like the CRM.
    expect(page?.standard).toBeUndefined();
    expect(page?.manage).toBeUndefined();
  });

  it('is no longer a part of the CRM', () => {
    expect(partsOf('crm').map((p) => p.key)).not.toContain('crm_booking');
    expect(ACCESS_PARTS.some((p) => p.label === 'Booking page')).toBe(false);
    expect(isPartKey(OLD_BOOKING_PART)).toBe(false);
    expect(isAccessKey(OLD_BOOKING_PART)).toBe(false);
    expect(partForPath('/crm/booking')).toBeNull();
    expect(partForPath('/booking')).toBeNull();
    // Its page has no parts of its own.
    expect(partsOf('booking')).toEqual([]);
  });

  it('has its own address, and its own page key with the CRM\'s plan feature', () => {
    expect(pageKeyForPath('/booking')).toBe('booking');
    expect(pageKeyForPath('/booking/anything')).toBe('booking');
    // The public page a visitor books on is not a page of the app.
    expect(pageKeyForPath('/book/sam-harbour')).toBeNull();
    expect(pageKeyForPath('/booked/abc')).toBeNull();
    expect(PAGE_CATALOG.find((p) => p.key === 'booking')).toMatchObject({ routes: ['/booking'], feature: 'crm' });
  });
});

describe('who has Booking', () => {
  const of = (role: 'admin' | 'member' | 'viewer' | 'owner', access = {}) =>
    resolvePagePermissions({ isOwner: role === 'owner', builtinRole: role, customRole: null, access }).booking;

  it('the owner always; an admin until the owner closes it; a viewer never', () => {
    expect(of('owner', { booking: 'off' })).toBe('edit');
    expect(of('admin')).toBe('edit');
    expect(of('admin', { booking: 'off' })).toBe('none');
    expect(of('admin', { booking: 'manage', crm: 'off' })).toBe('edit');
    expect(of('viewer')).toBe('none');
    expect(of('viewer', { booking: 'use' })).toBe('none');
  });

  it('a member as with the CRM: open by its address until the owner closes it, in the menu once it is given', () => {
    expect(of('member')).toBe('edit');
    expect(of('member', { booking: 'use' })).toBe('edit');
    expect(of('member', { booking: 'off' })).toBe('none');
    // The window on the Team page shows it off for a member nothing was chosen for, like the CRM.
    expect(pagesFor(undefined).booking).toBe('off');
    expect(pagesFor({ booking: 'use' }).booking).toBe('use');
    expect(pagesFor(undefined, { admin: true }).booking).toBe('manage');
    expect(pagesFor({ booking: 'off' }, { admin: true }).booking).toBe('off');
  });

  it('is its own switch: closing Booking leaves the CRM open, and closing the CRM leaves Booking open', () => {
    const one = resolvePagePermissions({ isOwner: false, builtinRole: 'member', customRole: null, access: { crm: 'use', booking: 'off' } });
    expect([one.crm, one.booking]).toEqual(['edit', 'none']);
    const two = resolvePagePermissions({ isOwner: false, builtinRole: 'member', customRole: null, access: { crm: 'off', booking: 'use' } });
    expect([two.crm, two.booking]).toEqual(['none', 'edit']);
  });
});

describe('whoever had Booking while it was a part of the CRM still has it', () => {
  it('a person with the CRM has Booking; one whose CRM is closed, or whose "Booking page" part was closed, does not', () => {
    expect(withBookingCarriedOver({ crm: 'use' })).toEqual({ crm: 'use', booking: 'use' });
    expect(withBookingCarriedOver({ crm: 'manage' })).toEqual({ crm: 'manage', booking: 'use' });
    expect(withBookingCarriedOver({ crm: 'off' })).toEqual({ crm: 'off', booking: 'off' });
    expect(withBookingCarriedOver({ crm: 'use', crm_booking: 'off' })).toEqual({ crm: 'use', booking: 'off' });
    // An admin with no choice for the CRM whose part was closed.
    expect(withBookingCarriedOver({ crm_booking: 'off' })).toEqual({ booking: 'off' });
  });

  it('says nothing for somebody nothing was chosen for, and an old part that was opened again says nothing', () => {
    expect(withBookingCarriedOver({})).toEqual({});
    expect(withBookingCarriedOver({ social: 'use' })).toEqual({ social: 'use' });
    expect(withBookingCarriedOver({ crm: 'use', crm_booking: 'use' })).toEqual({ crm: 'use', booking: 'use' });
  });

  it('never changes what the owner chose for Booking itself', () => {
    expect(withBookingCarriedOver({ crm: 'off', booking: 'manage' })).toEqual({ crm: 'off', booking: 'manage' });
    expect(withBookingCarriedOver({ crm: 'use', booking: 'off' })).toEqual({ crm: 'use', booking: 'off' });
    expect(withBookingCarriedOver({ crm: 'use', crm_booking: 'off', booking: 'use' })).toEqual({ crm: 'use', booking: 'use' });
  });

  it('is what the app reads for a person, before the database copied it too', async () => {
    h.rows = [{ area: 'crm', level: 'use' }, { area: 'crm_booking', level: 'off' }];
    expect(await loadMyAccess(ORG, 'u-sam')).toEqual({ crm: 'use', booking: 'off' });
    h.rows = [{ area: 'crm', level: 'use' }];
    expect(await loadMyAccess(ORG, 'u-dana')).toEqual({ crm: 'use', booking: 'use' });
    h.rows = [
      { user_id: 'u-sam', area: 'crm', level: 'use' }, { user_id: 'u-sam', area: 'crm_booking', level: 'off' },
      { user_id: 'u-dana', area: 'crm', level: 'off' }, { user_id: 'u-dana', area: 'booking', level: 'manage' },
      { user_id: 'u-mia', area: 'social', level: 'use' },
    ];
    expect((await loadOrgAccess(ORG)).byUser).toEqual({
      'u-sam': { crm: 'use', booking: 'off' }, 'u-dana': { crm: 'off', booking: 'manage' }, 'u-mia': { social: 'use' },
    });
  });
});

describe('what the Team page writes for Booking', () => {
  it('keeps a row for Booking with every other page of a member', async () => {
    await saveMemberPages(ORG, 'u-sam', { ...pagesFor(undefined), crm: 'use', booking: 'use' }, 'u-owner');
    const rows = h.calls[0].values as Array<Record<string, unknown>>;
    expect(rows.find((r) => r.area === 'booking')).toMatchObject({ level: 'use', user_id: 'u-sam' });
    expect(rows.map((r) => r.area)).toEqual(ACCESS_AREAS);
  });

  it('closes Booking for an admin with a row, and gives it with a row when the CRM is closed for them', async () => {
    await saveAdminPages(ORG, 'u-tom', ['booking'], ['crm'], 'u-owner');
    expect((h.calls[0].values as Array<Record<string, unknown>>).map((r) => [r.area, r.level])).toEqual([['booking', 'off']]);
    h.calls = [];
    await saveAdminPages(ORG, 'u-tom', ['crm'], ['calls'], 'u-owner', { booking: 'manage' });
    expect((h.calls[0].values as Array<Record<string, unknown>>).map((r) => [r.area, r.level])).toEqual([['crm', 'off'], ['booking', 'manage']]);
  });

  it('takes the old part\'s row away when Booking is opened again for an admin, so it cannot close it again', async () => {
    await saveAdminPages(ORG, 'u-tom', [], ['crm', 'booking'], 'u-owner');
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]).toMatchObject({ op: 'delete', filters: [['organization_id', ORG], ['user_id', 'u-tom'], ['area', ['crm', 'booking', OLD_BOOKING_PART]]] });
  });
});
