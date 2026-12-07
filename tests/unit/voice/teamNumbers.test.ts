// @vitest-environment node
// A team's own phone numbers, as the server carries it out: who may buy one,
// what is asked of the database and of the phone company and in which order,
// what happens when buying fails half way or its answer never arrives, and
// the daily run that settles each number's month.
//
// What a number costs, who holds how many and the month itself are decided in
// the database, one owner at a time (232): tests/sql/phoneNumbers.test.ts.
import { describe, expect, it } from 'vitest';
import {
  ADDRESS_NEEDED_MESSAGE, ADDRESS_REFUSED_MESSAGE, CANNOT_BUY_MESSAGE, MANAGE_ONLY_MESSAGE, NUMBERS_MAX, NUMBER_GONE_MESSAGE, ORG_NOT_ALLOWED_MESSAGE, OWNER_RELEASE_MESSAGE,
  PLAN_NEEDED_MESSAGE, TOO_MANY_NUMBERS_MESSAGE, UNCONFIRMED_MESSAGE, UNPAID_DAYS, numbersRoute, settleNumbers,
  type NumberRow, type NumbersDeps, type NumbersStore, type Reserved, type SettledState,
} from '../../../api/_voice/numbers';
import { ProviderRefusal, type Offered } from '../../../api/_voice/numbersProvider';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { AppError } from '../../../api/_signroom/errors';
import type { NumbersOverview } from '../../../api/_voice/shared/types';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const OWNER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const MEMBER = '33333333-3333-4333-8333-333333333333';
const OUTSIDER = '77777777-7777-4777-8777-777777777777';
const NOW = new Date('2026-12-04T10:00:00.000Z');
const US = '+14155550132';
const UK = '+442079460958';
const SID = 'PN' + 'b'.repeat(32);

function world(opts: { tier?: string; included?: number } = {}) {
  const rows: NumberRow[] = [];
  const notices: Array<{ to: string[]; title: string; message: string }> = [];
  const log: string[] = [];
  const provider = {
    offered: [US, UK] as string[], sid: SID as string | null,
    fail: { search: null as ProviderRefusal | null, buy: null as ProviderRefusal | null, find: null as ProviderRefusal | null, release: false, address: null as ProviderRefusal | null },
    /** What the site really has at the phone company, by number. */
    has: new Map<string, string>(),
    bought: [] as Array<Record<string, unknown>>, released: [] as string[], addresses: [] as Array<Record<string, unknown>>, searched: [] as unknown[],
  };
  const state = {
    tier: opts.tier ?? 'advanced', included: opts.included ?? 1, planReadable: true, ready: true,
    reserve: null as Reserved | Error | null, confirmFails: false, settle: {} as Record<string, SettledState | Error>,
    address: null as null | { businessName: string; street: string; city: string; region: string; postalCode: string; providerSid: string | null },
    limited: null as string | null,
  };
  let seq = 0;
  const id = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`;
  const shown = () => rows.filter((r) => r.status === 'active' || r.status === 'unpaid');
  const store: NumbersStore = {
    ready: async () => state.ready,
    workspaceOrg: async (w) => (w === WS ? ORG : null),
    orgRole: async (_org, user) => (user === OWNER ? 'owner' : user === ADMIN ? 'admin' : user === MEMBER ? 'member' : null),
    orgName: async () => 'Northwind Studio',
    plan: async () => {
      if (!state.planReadable) return null;
      return { owner: OWNER, tier: state.tier, included: state.included, held: rows.filter((r) => ['pending', 'active', 'unpaid'].includes(r.status)).length, mayBuy: ['advanced', 'premium'].includes(state.tier) };
    },
    included: async (rowId) => shown().findIndex((r) => r.id === rowId) < state.included && ['advanced', 'premium'].includes(state.tier),
    cost: async () => ({ US: 300, GB: 500 }),
    numbersOf: async (org) => shown().filter((r) => r.organizationId === org),
    numberById: async (rowId) => rows.find((r) => r.id === rowId) ?? null,
    reserve: async (org, user, number, country, max) => {
      log.push(`reserve ${number} max ${max}`);
      if (state.reserve instanceof Error) throw state.reserve;
      if (state.reserve) return state.reserve;
      const row: NumberRow = { id: id(), organizationId: org, number, country, providerSid: null, status: 'pending', boughtBy: user, boughtAt: NOW.toISOString(), paidUntil: '2027-01-04T10:00:00.000Z', unpaidSince: null };
      rows.push(row);
      return { ok: true, id: row.id, paid: rows.length > state.included };
    },
    confirm: async (rowId, sid) => {
      log.push(`confirm ${sid}`);
      if (state.confirmFails) throw new Error('down');
      const row = rows.find((r) => r.id === rowId && r.status === 'pending');
      if (!row) return false;
      Object.assign(row, { status: 'active', providerSid: sid });
      return true;
    },
    cancel: async (rowId) => {
      log.push('cancel');
      const at = rows.findIndex((r) => r.id === rowId && r.status === 'pending');
      if (at >= 0) rows.splice(at, 1);
    },
    settle: async (rowId, days) => {
      log.push(`settle ${days}`);
      const answer = state.settle[rowId] ?? { state: 'none' };
      if (answer instanceof Error) throw answer;
      const row = rows.find((r) => r.id === rowId)!;
      if (answer.state === 'unpaid') row.status = 'unpaid';
      if (answer.state === 'releasing') row.status = 'releasing';
      if (answer.state === 'charged' || answer.state === 'included') Object.assign(row, { status: 'active', paidUntil: '2027-01-04T10:00:00.000Z' });
      return answer;
    },
    setStatus: async (rowId, from, to, at) => {
      const row = rows.find((r) => r.id === rowId && r.status === from);
      if (!row) return false;
      Object.assign(row, { status: to, ...(to === 'released' ? { releasedAt: at ?? null } : {}) });
      return true;
    },
    due: async (nowIso) => shown().filter((r) => r.paidUntil <= nowIso),
    releasing: async () => rows.filter((r) => r.status === 'releasing'),
    stalePending: async (before) => rows.filter((r) => r.status === 'pending' && r.boughtAt < before),
    address: async () => state.address,
    saveAddress: async (_org, a, sid) => { state.address = { ...a, providerSid: sid }; },
    orgAdmins: async () => [OWNER, ADMIN],
    notify: async (to, title, message) => { notices.push({ to, title, message }); },
  };
  const d: NumbersDeps = {
    store,
    provider: {
      search: async (q) => {
        provider.searched.push(q);
        if (provider.fail.search) throw provider.fail.search;
        return provider.offered.filter((n) => !q.exact || n === q.exact).map((n) => ({ number: n, display: n, place: 'San Francisco, CA' })) as Offered[];
      },
      buy: async (n) => {
        log.push(`buy ${n.number}`);
        if (provider.fail.buy) throw provider.fail.buy;
        provider.bought.push(n);
        provider.has.set(n.number, SID);
        return { sid: SID, number: n.number };
      },
      find: async (number) => {
        log.push(`find ${number}`);
        if (provider.fail.find) throw provider.fail.find;
        return provider.has.get(number) ?? null;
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
    now: () => NOW,
    site: () => 'https://taskcalendar.example',
    ukBundleSid: null,
    allowedOrgs: [],
    limit: async (_user, what) => {
      log.push(`limit ${what}`);
      if (state.limited === what) throw new AppError('Too many tries. Wait a little, then try again.', 429);
    },
  };
  const call = (method: string, path: string[], user: string, body: Record<string, unknown> = {}, query: Record<string, string> = {}) =>
    numbersRoute(d, { method, path: ['numbers', ...path], body, query: { workspaceId: WS, ...query }, user: { id: user } });
  const buy = (user = OWNER, number = US, country = 'US') => call('POST', [], user, { workspaceId: WS, number, country });
  const have = (over: Partial<NumberRow> = {}): NumberRow => {
    const row: NumberRow = {
      id: id(), organizationId: ORG, number: `+1415555${1000 + seq}`, country: 'US', providerSid: 'PN' + String(seq % 10).repeat(32),
      status: 'active', boughtBy: OWNER, boughtAt: `2026-11-0${seq}T10:00:00.000Z`, paidUntil: '2026-12-20T10:00:00.000Z', unpaidSince: null, ...over,
    };
    rows.push(row);
    return row;
  };
  return { d, rows, state, provider, notices, log, call, buy, have };
}

describe('buying a number', () => {
  it('checks it is one that is sold here, holds it in the database, buys it, then writes it down as the team\'s', async () => {
    const w = world();
    const out = await w.buy();
    expect(out.status).toBe(200);
    expect(w.provider.searched).toEqual([{ country: 'US', exact: US }]);
    expect(w.log).toEqual(['limit buy', `reserve ${US} max ${NUMBERS_MAX}`, `buy ${US}`, `confirm ${SID}`]);
    expect(w.provider.bought).toEqual([{ number: US, voiceUrl: 'https://taskcalendar.example/api/voice?path=incoming', label: 'Northwind Studio' }]);
    expect(w.rows).toEqual([expect.objectContaining({ organizationId: ORG, number: US, status: 'active', providerSid: SID, boughtBy: OWNER })]);
    const overview = out.json as NumbersOverview;
    expect(overview.numbers).toEqual([expect.objectContaining({ number: US, display: '+1 (415) 555-0132', included: true, cost: 0, status: 'active' })]);
    expect(overview).toMatchObject({ included: 1, held: 1, mayBuy: true, canRelease: true, cost: { US: 300, GB: 500 }, max: NUMBERS_MAX });
  });

  it('says what the database answered when it would not hold the number', async () => {
    for (const [reason, status, error] of [
      ['plan', 403, PLAN_NEEDED_MESSAGE], ['max', 409, TOO_MANY_NUMBERS_MESSAGE], ['taken', 409, NUMBER_GONE_MESSAGE], ['credits', 402, OUT_OF_CREDITS_MESSAGE], ['number', 400, undefined],
    ] as const) {
      const w = world();
      w.state.reserve = { ok: false, reason };
      const out = await w.buy();
      expect(out.status, reason).toBe(status);
      if (error) expect(out.json, reason).toEqual({ error });
      expect(w.provider.bought, reason).toEqual([]);
    }
    // The database could not be asked: nothing is bought.
    const w = world();
    w.state.reserve = new Error('down');
    expect((await w.buy()).status).toBe(503);
    expect(w.provider.bought).toEqual([]);
  });

  it('lets the number go, with what it took, when the phone company says no', async () => {
    const w = world();
    w.provider.fail.buy = new ProviderRefusal(21422, 400);
    expect(await w.buy()).toMatchObject({ status: 409, json: { error: NUMBER_GONE_MESSAGE } });
    expect(w.log.slice(-2)).toEqual([`buy ${US}`, 'cancel']);
    expect(w.rows).toEqual([]);
    // Any other refusal is not "taken": the person is not sent round the list for ever.
    w.provider.fail.buy = new ProviderRefusal(21649, 400);
    expect(await w.buy()).toMatchObject({ status: 409, json: { error: CANNOT_BUY_MESSAGE } });
    expect(w.rows).toEqual([]);
  });

  it('does not buy a number that is not among those sold here, whatever was typed', async () => {
    const w = world();
    w.provider.offered = [];
    expect(await w.buy(OWNER, '+18005550100', 'US')).toMatchObject({ status: 409, json: { error: NUMBER_GONE_MESSAGE } });
    expect(w.log).toEqual(['limit buy']);
    expect(w.provider.bought).toEqual([]);
  });

  it('when the answer to buying never arrives, looks whether the site has the number: keeps it when it has', async () => {
    const w = world();
    w.provider.fail.buy = new ProviderRefusal(null, 0);
    w.provider.has.set(US, SID);
    const out = await w.buy();
    expect(out.status).toBe(200);
    expect(w.log.slice(-3)).toEqual([`buy ${US}`, `find ${US}`, `confirm ${SID}`]);
    expect(w.rows[0]).toMatchObject({ status: 'active', providerSid: SID });
  });

  it('lets it go when the site does not have it, and leaves it held when that cannot be told', async () => {
    const gone = world();
    gone.provider.fail.buy = new ProviderRefusal(null, 503);
    expect((await gone.buy()).status).toBe(502);
    expect(gone.log.slice(-2)).toEqual([`find ${US}`, 'cancel']);
    expect(gone.rows).toEqual([]);

    const unknown = world();
    unknown.provider.fail.buy = new ProviderRefusal(null, 0);
    unknown.provider.fail.find = new ProviderRefusal(null, 0);
    expect(await unknown.buy()).toMatchObject({ status: 502, json: { error: UNCONFIRMED_MESSAGE } });
    // Neither given back nor forgotten: the daily run finds out.
    expect(unknown.rows[0]).toMatchObject({ status: 'pending' });
    expect(unknown.log).not.toContain('cancel');
  });

  it('keeps a bought number held when it could not be written down, for the daily run to finish', async () => {
    const w = world();
    w.state.confirmFails = true;
    expect(await w.buy()).toMatchObject({ status: 502, json: { error: UNCONFIRMED_MESSAGE } });
    expect(w.rows[0]).toMatchObject({ status: 'pending' });
    expect(w.provider.released).toEqual([]);
  });

  it('is for the owner and admins; a member is told so and an outsider learns nothing', async () => {
    const w = world();
    expect(await w.buy(MEMBER)).toMatchObject({ status: 403, json: { error: MANAGE_ONLY_MESSAGE } });
    expect(await w.buy(OUTSIDER)).toMatchObject({ status: 403, json: { error: MANAGE_ONLY_MESSAGE } });
    expect(await w.call('GET', [], MEMBER)).toMatchObject({ status: 403 });
    expect(await w.call('GET', ['search'], MEMBER, {}, { country: 'US' })).toMatchObject({ status: 403 });
    expect(w.log).toEqual([]);
    expect(w.provider.searched).toEqual([]);
  });

  it('is not for an organisation that may not call, when the site lists the ones that may', async () => {
    const w = world();
    w.d.allowedOrgs = ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'];
    for (const out of [await w.buy(), await w.call('GET', ['search'], OWNER, {}, { country: 'US' }), await w.call('POST', ['address'], OWNER, { workspaceId: WS })]) {
      expect(out).toMatchObject({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
    }
    w.d.allowedOrgs = [ORG];
    expect((await w.buy()).status).toBe(200);
  });

  it('follows the calling rule when it is given: the same teams that may call may buy numbers', async () => {
    const w = world();
    const asked: string[] = [];
    let may = false;
    w.d.mayCall = async (org) => { asked.push(org); return may; };
    expect(await w.buy()).toMatchObject({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
    expect(asked).toEqual([ORG]);
    may = true;
    // The rule decides, not the list.
    w.d.allowedOrgs = ['cccccccc-cccc-4ccc-8ccc-cccccccccccc'];
    expect((await w.buy()).status).toBe(200);
  });

  it('is slowed down for one person: so many tries an hour, and no more', async () => {
    const w = world();
    w.state.limited = 'buy';
    expect((await w.buy()).status).toBe(429);
    expect(w.log).toEqual(['limit buy']);
    w.state.limited = 'search';
    expect((await w.call('GET', ['search'], OWNER, {}, { country: 'US' })).status).toBe(429);
    w.state.limited = 'address';
    expect((await w.call('POST', ['address'], OWNER, { workspaceId: WS, businessName: 'x', street: 'y', city: 'z', region: 'r', postalCode: 'E1 6AN' })).status).toBe(429);
    expect(w.provider.addresses).toEqual([]);
  });

  it('takes only a real number of the country that was said', async () => {
    const w = world();
    for (const [number, country] of [['+14155550132', 'GB'], ['4155550132', 'FR'], ['+18095550100', 'US'], ['', 'US']]) {
      expect((await w.buy(OWNER, number, country)).status, `${number} ${country}`).toBe(400);
    }
    expect(w.log).toEqual([]);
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

  it('takes an address only from a team whose plan sells numbers, and says in plain words when it is not accepted', async () => {
    const body = { workspaceId: WS, businessName: 'Northwind Studio Ltd', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'E1 6AN' };
    const free = world({ tier: 'starter', included: 0 });
    expect(await free.call('POST', ['address'], OWNER, body)).toMatchObject({ status: 403, json: { error: PLAN_NEEDED_MESSAGE } });
    expect(free.provider.addresses).toEqual([]);
    const w = world();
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
    expect(out.status).toBe(200);
    expect((out.json as { numbers: Offered[] }).numbers.map((n) => n.number)).toEqual([US, UK]);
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

  it('keeps the number, as it was, when the phone company could not take it back', async () => {
    const w = world();
    const row = w.have({ status: 'unpaid' });
    w.provider.fail.release = true;
    expect((await w.call('DELETE', [row.id], OWNER)).status).toBe(502);
    expect(w.rows[0].status).toBe('unpaid');
  });

  it('never touches a number of another team, or one that is not the team\'s yet', async () => {
    const w = world();
    const theirs = w.have({ organizationId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' });
    const pending = w.have({ status: 'pending' });
    expect((await w.call('DELETE', [theirs.id], OWNER)).status).toBe(404);
    expect((await w.call('DELETE', [pending.id], OWNER)).status).toBe(404);
    expect(w.provider.released).toEqual([]);
  });
});

describe('the daily run', () => {
  it('asks the database to settle each number that is due, and counts what it answered', async () => {
    const w = world();
    const a = w.have({ paidUntil: '2026-12-03T10:00:00.000Z' });
    const b = w.have({ paidUntil: '2026-12-04T09:00:00.000Z' });
    w.have(); // not due
    w.state.settle = { [a.id]: { state: 'included' }, [b.id]: { state: 'charged' } };
    expect(await settleNumbers(w.d)).toEqual({ charged: 1, unpaid: 0, released: 0 });
    expect(w.log).toEqual([`settle ${UNPAID_DAYS}`, `settle ${UNPAID_DAYS}`]);
    expect(w.notices).toEqual([]);
  });

  it('tells the owner and admins when a number is paused, and why', async () => {
    const w = world();
    const a = w.have({ paidUntil: '2026-12-03T10:00:00.000Z' });
    const b = w.have({ paidUntil: '2026-12-03T10:00:00.000Z' });
    w.state.settle = { [a.id]: { state: 'unpaid', planGone: false }, [b.id]: { state: 'unpaid', planGone: true } };
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 2, released: 0 });
    expect(w.notices.map((n) => n.to)).toEqual([[OWNER, ADMIN], [OWNER, ADMIN]]);
    expect(w.notices[0].message).toContain(`Top up within ${UNPAID_DAYS} days`);
    expect(w.notices[1].message).toMatch(/Advanced or Premium/);
    // Still paused the next day: nobody is told twice.
    w.state.settle = { [a.id]: { state: 'waiting' }, [b.id]: { state: 'waiting' } };
    await settleNumbers(w.d);
    expect(w.notices).toHaveLength(2);
  });

  it('gives back at the phone company a number the database marked for it, and tells the team', async () => {
    const w = world();
    const old = w.have({ status: 'unpaid', paidUntil: '2026-11-20T10:00:00.000Z' });
    w.state.settle = { [old.id]: { state: 'releasing' } };
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 1 });
    expect(w.provider.released).toEqual([old.providerSid]);
    expect(old).toMatchObject({ status: 'released', releasedAt: NOW.toISOString() });
    expect(w.notices).toHaveLength(1);
  });

  it('tries again the next day when the phone company could not take a number back', async () => {
    const w = world();
    const old = w.have({ status: 'unpaid', paidUntil: '2026-11-20T10:00:00.000Z' });
    w.state.settle = { [old.id]: { state: 'releasing' } };
    w.provider.fail.release = true;
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 0 });
    expect(old.status).toBe('releasing');
    w.provider.fail.release = false;
    w.state.settle = {};
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 1 });
    expect(old.status).toBe('released');
  });

  it('leaves a number exactly as it is when the database could not settle it: not knowing is never "cannot pay"', async () => {
    const w = world();
    const a = w.have({ paidUntil: '2026-12-03T10:00:00.000Z' });
    const b = w.have({ status: 'unpaid', paidUntil: '2026-11-01T10:00:00.000Z', unpaidSince: '2026-11-01T10:00:00.000Z' });
    w.state.settle = { [a.id]: new Error('timeout'), [b.id]: new Error('timeout') };
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 0 });
    expect(a.status).toBe('active');
    expect(b.status).toBe('unpaid');
    expect(w.provider.released).toEqual([]);
    expect(w.notices).toEqual([]);
  });

  it('finishes a purchase that was left half way: kept when the site has the number, let go when it has not', async () => {
    const w = world();
    const kept = w.have({ status: 'pending', providerSid: null, number: US, boughtAt: '2026-12-04T09:30:00.000Z' });
    const never = w.have({ status: 'pending', providerSid: null, number: UK, boughtAt: '2026-12-04T09:30:00.000Z' });
    const fresh = w.have({ status: 'pending', providerSid: null, number: '+14155550199', boughtAt: '2026-12-04T09:59:00.000Z' });
    w.provider.has.set(US, SID);
    await settleNumbers(w.d);
    expect(kept).toMatchObject({ status: 'active', providerSid: SID });
    expect(w.rows).not.toContain(never);
    // One that was asked for a minute ago is still being bought: it is left alone.
    expect(fresh.status).toBe('pending');
    expect(w.log.filter((l) => l.startsWith('find'))).toEqual([`find ${US}`, `find ${UK}`]);
  });

  it('is brought up to date when the list is opened, for that team', async () => {
    const w = world();
    const row = w.have({ paidUntil: '2026-12-03T10:00:00.000Z' });
    w.state.settle = { [row.id]: { state: 'included' } };
    const out = await w.call('GET', [], OWNER);
    expect((out.json as NumbersOverview).numbers[0]).toMatchObject({ paidUntil: '2027-01-04T10:00:00.000Z', included: true });
  });
});

describe('before the database part is there, or calling is set up', () => {
  it('nothing is bought and the answer says it is not ready', async () => {
    const w = world();
    w.state.ready = false;
    expect((await w.buy()).status).toBe(503);
    expect((await w.call('GET', [], OWNER)).status).toBe(503);
    expect(await settleNumbers(w.d)).toEqual({ charged: 0, unpaid: 0, released: 0 });
    const off = world();
    off.d.provider = null;
    expect((await off.buy()).status).toBe(503);
    expect(off.rows).toEqual([]);
  });
});
