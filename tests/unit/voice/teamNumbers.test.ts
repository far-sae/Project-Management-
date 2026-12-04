// @vitest-environment node
// A team's own phone numbers: who may buy one, what it costs, what happens
// when buying fails half way, the month that is charged once, and the number
// that is paused and then given back when it is not paid for.
import { describe, expect, it } from 'vitest';
import {
  ADDRESS_NEEDED_MESSAGE, ADDRESS_REFUSED_MESSAGE, MANAGE_ONLY_MESSAGE, NOT_BOUGHT_MESSAGE, NUMBERS_MAX, NUMBER_GONE_MESSAGE, OWNER_RELEASE_MESSAGE,
  PLAN_NEEDED_MESSAGE, TOO_MANY_NUMBERS_MESSAGE, UNPAID_DAYS, monthAfter, numbersRoute, settleNumbers,
  type NumberRow, type NumbersDeps, type NumbersStore,
} from '../../../api/_voice/numbers';
import { ProviderRefusal, type Offered } from '../../../api/_voice/numbersProvider';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import type { NumbersOverview } from '../../../api/_voice/shared/types';
import { fakeCredits } from '../credits/fakeCredits';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const OWNER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const MEMBER = '33333333-3333-4333-8333-333333333333';
const OUTSIDER = '77777777-7777-4777-8777-777777777777';
const NOW = new Date('2026-12-04T10:00:00.000Z');
const US = '+14155550132';
const UK = '+442079460958';

function world(opts: { tier?: string; included?: number; canPay?: boolean; empty?: boolean } = {}) {
  const rows: NumberRow[] = [];
  const notices: Array<{ to: string[]; title: string; message: string }> = [];
  const provider = { bought: [] as Array<Record<string, unknown>>, released: [] as string[], addresses: [] as Array<Record<string, unknown>>, searched: [] as unknown[], fail: { buy: null as ProviderRefusal | null, release: false, address: null as ProviderRefusal | null } };
  const state = {
    tier: opts.tier ?? 'advanced', included: opts.included ?? 1, canPay: opts.canPay ?? true, planReadable: true, ready: true, insertFails: false,
    address: null as null | { businessName: string; street: string; city: string; region: string; postalCode: string; providerSid: string | null },
  };
  const wallet = fakeCredits({ empty: opts.empty });
  let seq = 0;
  const live = () => rows.filter((r) => r.status !== 'released');
  const store: NumbersStore = {
    ready: async () => state.ready,
    workspaceOrg: async (id) => (id === WS ? ORG : null),
    orgRole: async (_org, user) => (user === OWNER ? 'owner' : user === ADMIN ? 'admin' : user === MEMBER ? 'member' : null),
    orgName: async () => 'Northwind Studio',
    plan: async () => (state.planReadable ? { owner: OWNER, tier: state.tier, included: state.included, held: live().length, mayBuy: ['advanced', 'premium'].includes(state.tier) } : null),
    canPay: async () => state.canPay,
    included: async (id) => {
      const place = [...live()].sort((a, b) => a.boughtAt.localeCompare(b.boughtAt)).findIndex((r) => r.id === id);
      return ['advanced', 'premium'].includes(state.tier) && place >= 0 && place < state.included;
    },
    cost: async () => ({ US: 300, GB: 500 }),
    numbersOf: async (org) => live().filter((r) => r.organizationId === org),
    numberById: async (id) => rows.find((r) => r.id === id) ?? null,
    insertNumber: async (n) => {
      if (state.insertFails) throw new Error('down');
      const row: NumberRow = { id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, status: 'active', unpaidSince: null, ...n };
      rows.push(row);
      return row;
    },
    patchNumber: async (id, patch) => { Object.assign(rows.find((r) => r.id === id)!, patch); },
    due: async (nowIso) => live().filter((r) => r.paidUntil <= nowIso || r.status === 'unpaid'),
    address: async () => state.address,
    saveAddress: async (_org, a, sid) => { state.address = { ...a, providerSid: sid }; },
    orgAdmins: async () => [OWNER, ADMIN],
    notify: async (to, title, message) => { notices.push({ to, title, message }); },
  };
  const d: NumbersDeps = {
    store,
    provider: {
      search: async (q) => { provider.searched.push(q); return [{ number: US, display: '+1 (415) 555-0132', place: 'San Francisco, CA' }] as Offered[]; },
      buy: async (n) => {
        if (provider.fail.buy) throw provider.fail.buy;
        provider.bought.push(n);
        return { sid: 'PN' + String(provider.bought.length).repeat(32).slice(0, 32), number: n.number };
      },
      release: async (sid) => {
        if (provider.fail.release) throw new ProviderRefusal(null, 500);
        provider.released.push(sid);
      },
      saveAddress: async (x) => {
        if (provider.fail.address) throw provider.fail.address;
        provider.addresses.push(x);
        return 'AD' + 'd'.repeat(32);
      },
    },
    credits: wallet.credits,
    now: () => NOW,
    site: () => 'https://taskcalendar.example',
    ukBundleSid: null,
  };
  const call = (method: string, path: string[], user: string, body: Record<string, unknown> = {}, query: Record<string, string> = {}) =>
    numbersRoute(d, { method, path: ['numbers', ...path], body, query: { workspaceId: WS, ...query }, user: { id: user } });
  const buy = (user = OWNER, number = US, country = 'US') => call('POST', [], user, { workspaceId: WS, number, country });
  const have = (over: Partial<NumberRow> = {}): NumberRow => {
    const row: NumberRow = {
      id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`, organizationId: ORG, number: `+1415555${1000 + seq}`, country: 'US', providerSid: 'PN' + 'a'.repeat(32),
      status: 'active', boughtBy: OWNER, boughtAt: `2026-11-0${seq}T10:00:00.000Z`, paidUntil: '2026-12-20T10:00:00.000Z', unpaidSince: null, ...over,
    };
    rows.push(row);
    return row;
  };
  return { d, rows, state, provider, wallet, notices, call, buy, have };
}

describe('buying a number', () => {
  it('the first on Advanced is the plan\'s own: bought, written down for a month, and nothing is charged', async () => {
    const w = world();
    const out = await w.buy();
    expect(out.status).toBe(200);
    expect(w.provider.bought).toEqual([{ number: US, voiceUrl: 'https://taskcalendar.example/api/voice?path=incoming', label: 'Northwind Studio' }]);
    expect(w.rows).toHaveLength(1);
    expect(w.rows[0]).toMatchObject({ organizationId: ORG, number: US, country: 'US', status: 'active', boughtBy: OWNER, paidUntil: '2027-01-04T10:00:00.000Z' });
    expect(w.wallet.entries).toEqual([]);
    const overview = out.json as NumbersOverview;
    expect(overview.numbers).toEqual([expect.objectContaining({ number: US, display: '+1 (415) 555-0132', included: true, cost: 0, status: 'active' })]);
    expect(overview).toMatchObject({ included: 1, held: 1, mayBuy: true, canRelease: true, cost: { US: 300, GB: 500 }, max: NUMBERS_MAX });
  });

  it('the next one costs a month of credits, taken before it is bought and named so it counts once', async () => {
    const w = world();
    w.have();
    const out = await w.buy(ADMIN);
    expect(out.status).toBe(200);
    expect(w.wallet.of('charge')).toEqual([expect.objectContaining({ action: 'phone_number_month_us', units: 1, ref: `number:${US}:2026-12-04`, organizationId: ORG, userId: ADMIN })]);
    expect((out.json as NumbersOverview).numbers.find((n) => n.number === US)).toMatchObject({ included: false, cost: 300 });
  });

  it('is refused when the wallet does not really hold the cost, also while nothing is refused for credits yet', async () => {
    const w = world({ canPay: false });
    w.have();
    const out = await w.buy();
    expect(out).toMatchObject({ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } });
    expect(w.provider.bought).toEqual([]);
    expect(w.wallet.entries).toEqual([]);
  });

  it('gives the credits back and leaves no row when the phone company says no', async () => {
    const w = world();
    w.have();
    w.provider.fail.buy = new ProviderRefusal(21422, 400);
    const out = await w.buy();
    expect(out).toMatchObject({ status: 409, json: { error: NUMBER_GONE_MESSAGE } });
    expect(w.wallet.of('refund')).toEqual([{ verb: 'refund', ref: `number:${US}:2026-12-04` }]);
    expect(w.rows).toHaveLength(1);
  });

  it('gives the number and the credits back when it was bought but could not be written down', async () => {
    const w = world();
    w.have();
    w.state.insertFails = true;
    const out = await w.buy();
    expect(out).toMatchObject({ status: 500, json: { error: NOT_BOUGHT_MESSAGE } });
    expect(w.provider.released).toHaveLength(1);
    expect(w.wallet.of('refund')).toHaveLength(1);
  });

  it('needs a running Advanced or Premium plan, and a plan that can be read', async () => {
    for (const tier of ['starter', 'basic', 'trial']) {
      const w = world({ tier, included: 0 });
      expect(await w.buy(), tier).toMatchObject({ status: 403, json: { error: PLAN_NEEDED_MESSAGE } });
      expect(w.provider.bought).toEqual([]);
    }
    const w = world();
    w.state.planReadable = false;
    expect((await w.buy()).status).toBe(503);
    expect(w.provider.bought).toEqual([]);
  });

  it('is for the owner and admins; a member is told so and an outsider learns nothing', async () => {
    const w = world();
    expect(await w.buy(MEMBER)).toMatchObject({ status: 403, json: { error: MANAGE_ONLY_MESSAGE } });
    expect(await w.buy(OUTSIDER)).toMatchObject({ status: 403, json: { error: MANAGE_ONLY_MESSAGE } });
    expect(await w.call('GET', [], MEMBER)).toMatchObject({ status: 403 });
    expect(await w.call('GET', ['search'], MEMBER, {}, { country: 'US' })).toMatchObject({ status: 403 });
    expect(w.provider.bought).toEqual([]);
    expect(w.provider.searched).toEqual([]);
  });

  it('stops at ten numbers for one owner', async () => {
    const w = world({ tier: 'premium', included: 3 });
    for (let i = 0; i < NUMBERS_MAX; i++) w.have();
    expect(await w.buy()).toMatchObject({ status: 409, json: { error: TOO_MANY_NUMBERS_MESSAGE } });
  });

  it('takes only a real number of the country that was said', async () => {
    const w = world();
    for (const [number, country] of [['+14155550132', 'GB'], ['4155550132', 'FR'], ['+18095550100', 'US'], ['', 'US']]) {
      expect((await w.buy(OWNER, number, country)).status, `${number} ${country}`).toBe(400);
    }
    expect(w.provider.bought).toEqual([]);
  });

  it('a United Kingdom number needs the business address first, and is bought with it', async () => {
    const w = world();
    expect(await w.buy(OWNER, UK, 'GB')).toMatchObject({ status: 409, json: { error: ADDRESS_NEEDED_MESSAGE } });
    const saved = await w.call('POST', ['address'], OWNER, { workspaceId: WS, businessName: ' Northwind Studio Ltd ', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'e1 6an' });
    expect(saved.status).toBe(200);
    expect(w.provider.addresses).toEqual([{ name: 'Northwind Studio Ltd', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'E1 6AN' }]);
    expect((saved.json as NumbersOverview).address).toEqual({ businessName: 'Northwind Studio Ltd', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'E1 6AN' });
    w.d.ukBundleSid = 'BU' + 'e'.repeat(32);
    expect((await w.buy(OWNER, UK, 'GB')).status).toBe(200);
    expect(w.provider.bought[0]).toMatchObject({ number: UK, addressSid: 'AD' + 'd'.repeat(32), bundleSid: 'BU' + 'e'.repeat(32) });
  });

  it('says so in plain words when the address is not accepted, or is not filled in', async () => {
    const w = world();
    const body = { workspaceId: WS, businessName: 'Northwind Studio Ltd', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'E1 6AN' };
    w.provider.fail.address = new ProviderRefusal(21628, 400);
    expect(await w.call('POST', ['address'], OWNER, body)).toMatchObject({ status: 400, json: { error: ADDRESS_REFUSED_MESSAGE } });
    w.provider.fail.address = null;
    expect((await w.call('POST', ['address'], OWNER, { ...body, street: ' ' })).status).toBe(400);
    expect((await w.call('POST', ['address'], OWNER, { ...body, postalCode: '90210' })).status).toBe(400);
    expect((await w.call('POST', ['address'], MEMBER, body)).status).toBe(403);
    expect(w.state.address).toBeNull();
  });
});

describe('looking for a number', () => {
  it('asks the phone company for the country and digits given, for somebody who may buy', async () => {
    const w = world();
    const out = await w.call('GET', ['search'], ADMIN, {}, { country: 'US', digits: '415' });
    expect(out).toMatchObject({ status: 200, json: { numbers: [{ number: US, display: '+1 (415) 555-0132', place: 'San Francisco, CA' }] } });
    expect(w.provider.searched).toEqual([{ country: 'US', digits: '415' }]);
    expect((await w.call('GET', ['search'], OWNER, {}, { country: 'FR' })).status).toBe(400);
    const free = world({ tier: 'starter', included: 0 });
    expect(await free.call('GET', ['search'], OWNER, {}, { country: 'US' })).toMatchObject({ status: 403, json: { error: PLAN_NEEDED_MESSAGE } });
    expect(free.provider.searched).toEqual([]);
  });
});

describe('giving a number back', () => {
  it('is the owner\'s to do: it is given back at the phone company and no longer the team\'s', async () => {
    const w = world();
    const row = w.have();
    expect(await w.call('DELETE', [row.id], ADMIN)).toMatchObject({ status: 403, json: { error: OWNER_RELEASE_MESSAGE } });
    const out = await w.call('DELETE', [row.id], OWNER);
    expect(out.status).toBe(200);
    expect(w.provider.released).toEqual([row.providerSid]);
    expect(w.rows[0]).toMatchObject({ status: 'released', releasedAt: NOW.toISOString() });
    expect((out.json as NumbersOverview).numbers).toEqual([]);
  });

  it('keeps the number when the phone company could not take it back', async () => {
    const w = world();
    const row = w.have();
    w.provider.fail.release = true;
    expect((await w.call('DELETE', [row.id], OWNER)).status).toBe(502);
    expect(w.rows[0].status).toBe('active');
  });

  it('never touches a number of another team', async () => {
    const w = world();
    const theirs = w.have({ organizationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' });
    expect((await w.call('DELETE', [theirs.id], OWNER)).status).toBe(404);
    expect(w.provider.released).toEqual([]);
  });
});

describe('each month', () => {
  it('a number of the plan goes on for nothing; one beyond it is charged once, however often the day is settled', async () => {
    const w = world();
    const first = w.have({ paidUntil: '2026-12-03T10:00:00.000Z' });
    const second = w.have({ paidUntil: '2026-12-04T09:00:00.000Z', country: 'GB', number: UK });
    expect(await settleNumbers(w.d)).toEqual({ charged: 1, unpaid: 0, released: 0 });
    expect(first.paidUntil).toBe('2027-01-03T10:00:00.000Z');
    expect(second.paidUntil).toBe('2027-01-04T09:00:00.000Z');
    expect(w.wallet.of('charge')).toEqual([expect.objectContaining({ action: 'phone_number_month_uk', ref: `number:${second.id}:2026-12-04`, organizationId: ORG })]);
    // Settled again the same day: nothing is due any more.
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 0 });
    expect(w.wallet.of('charge')).toHaveLength(1);
  });

  it('a number that is not due is left alone', async () => {
    const w = world();
    w.have();
    w.have();
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 0 });
    expect(w.wallet.entries).toEqual([]);
  });

  it('a number the team cannot pay for is paused and the owner and admins are told; it comes back when it is paid', async () => {
    const w = world({ canPay: false });
    w.have();
    const second = w.have({ paidUntil: '2026-12-04T09:00:00.000Z' });
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 1, released: 0 });
    expect(second).toMatchObject({ status: 'unpaid', unpaidSince: NOW.toISOString(), paidUntil: '2026-12-04T09:00:00.000Z' });
    expect(w.notices).toHaveLength(1);
    expect(w.notices[0].to).toEqual([OWNER, ADMIN]);
    expect(w.notices[0].message).toContain(`${UNPAID_DAYS} days`);
    // The next day, still unpaid: nobody is told twice.
    await settleNumbers(w.d);
    expect(w.notices).toHaveLength(1);
    // Topped up: the month starts today.
    w.state.canPay = true;
    expect(await settleNumbers(w.d)).toEqual({ charged: 1, unpaid: 0, released: 0 });
    expect(second).toMatchObject({ status: 'active', unpaidSince: null, paidUntil: '2027-01-04T10:00:00.000Z' });
  });

  it('a number that stayed unpaid for seven days is given back, and the team is told', async () => {
    const w = world({ canPay: false });
    w.have();
    const old = w.have({ status: 'unpaid', paidUntil: '2026-11-20T10:00:00.000Z', unpaidSince: '2026-11-27T09:59:00.000Z' });
    const recent = w.have({ status: 'unpaid', paidUntil: '2026-11-25T10:00:00.000Z', unpaidSince: '2026-11-28T10:00:00.000Z' });
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 1 });
    expect(old).toMatchObject({ status: 'released', releasedAt: NOW.toISOString() });
    expect(recent.status).toBe('unpaid');
    expect(w.provider.released).toEqual([old.providerSid]);
    expect(w.notices).toHaveLength(1);
  });

  it('is kept when it could not be given back, to be tried again', async () => {
    const w = world({ canPay: false });
    w.have();
    const old = w.have({ status: 'unpaid', paidUntil: '2026-11-20T10:00:00.000Z', unpaidSince: '2026-11-20T10:00:00.000Z' });
    w.provider.fail.release = true;
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 0 });
    expect(old.status).toBe('unpaid');
  });

  it('when the plan no longer holds numbers, every number becomes unpaid, the plan\'s own too', async () => {
    const w = world({ tier: 'starter', included: 0 });
    const only = w.have({ paidUntil: '2026-12-01T10:00:00.000Z' });
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 1, released: 0 });
    expect(only.status).toBe('unpaid');
    expect(w.notices[0].message).toMatch(/Advanced or Premium/);
    expect(w.wallet.entries).toEqual([]);
  });

  it('changes nothing for a team whose plan cannot be read', async () => {
    const w = world();
    const row = w.have({ paidUntil: '2026-12-01T10:00:00.000Z' });
    w.state.planReadable = false;
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 0 });
    expect(row).toMatchObject({ status: 'active', paidUntil: '2026-12-01T10:00:00.000Z' });
  });

  it('is brought up to date when the list is opened, for that team', async () => {
    const w = world();
    w.have({ paidUntil: '2026-12-03T10:00:00.000Z' });
    const out = await w.call('GET', [], OWNER);
    expect((out.json as NumbersOverview).numbers[0]).toMatchObject({ paidUntil: '2027-01-03T10:00:00.000Z', included: true });
  });
});

describe('a month later', () => {
  it('is the same day of the next month, or its last day when that month is shorter', () => {
    expect(monthAfter('2026-12-04T10:00:00.000Z')).toBe('2027-01-04T10:00:00.000Z');
    expect(monthAfter('2027-01-31T08:30:00.000Z')).toBe('2027-02-28T08:30:00.000Z');
    expect(monthAfter('2028-01-31T08:30:00.000Z')).toBe('2028-02-29T08:30:00.000Z');
  });
});

describe('before the database part is there, or calling is set up', () => {
  it('nothing is bought and the answer says it is not ready', async () => {
    const w = world();
    w.state.ready = false;
    expect((await w.buy()).status).toBe(503);
    expect((await w.call('GET', [], OWNER)).status).toBe(503);
    const off = world();
    off.d.provider = null;
    expect((await off.buy()).status).toBe(503);
    expect(off.rows).toEqual([]);
  });
});
