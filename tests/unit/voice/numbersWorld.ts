// A team, its numbers, its requests and a pretend phone company, for the
// tests of api/_voice/numbers.ts. Nothing here reaches Twilio or a database.
import {
  numbersRoute, type NumberRow, type NumbersDeps, type NumbersStore, type RequestRow, type Reserved, type SettledState, type StoredDetails,
} from '../../../api/_voice/numbers';
import { ProviderRefusal, type Offered } from '../../../api/_voice/numbersProvider';
import { AppError } from '../../../api/_signroom/errors';
import type { CallCountry } from '../../../api/_voice/shared/numbers';
import type { NumberDetails } from '../../../api/_voice/shared/types';

export const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const WS = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const OWNER = '11111111-1111-4111-8111-111111111111';
export const ADMIN = '22222222-2222-4222-8222-222222222222';
export const MEMBER = '33333333-3333-4333-8333-333333333333';
export const OUTSIDER = '77777777-7777-4777-8777-777777777777';
/** The person who runs the site (made up). */
export const SITE_OWNER = '99999999-9999-4999-8999-999999999999';
export const NOW = new Date('2026-12-04T10:00:00.000Z');
export const US = '+14155550132';
export const UK = '+442079460958';
export const SID = 'PN' + 'b'.repeat(32);
export const ADDRESS_SID = 'AD' + 'd'.repeat(32);

export const US_DETAILS: NumberDetails = {
  businessName: 'Northwind Studio LLC', contactName: 'Dana Smith', email: 'dana@northwind.example', phone: '+1 415 555 0100', website: 'northwind.example',
  businessType: 'company', street: '1 Market Street', city: 'San Francisco', region: 'CA', postalCode: '94105', country: 'US', useCase: 'Calling our customers back',
};
export const UK_DETAILS: NumberDetails = {
  businessName: 'Northwind Studio Ltd', contactName: 'Priya Nair', email: 'priya@northwind.example', phone: '020 7946 0000', website: '',
  businessType: 'company', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'E1 6AN', country: 'GB', useCase: 'Sales calls to UK leads',
};

export function world(opts: { tier?: string; included?: number; noDetails?: boolean } = {}) {
  const rows: NumberRow[] = [];
  const requests: RequestRow[] = [];
  const notices: Array<{ to: string[]; title: string; message: string; link: string }> = [];
  const mails: Array<{ subject: string; text: string }> = [];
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
    // The United States details are there unless said otherwise: most tests are about buying.
    details: new Map<string, StoredDetails>(opts.noDetails ? [] : [[`${ORG}:US`, { ...US_DETAILS, providerSid: null }]]),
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
    details: async (org, country) => state.details.get(`${org}:${country}`) ?? null,
    saveDetails: async (org, country, details, sid) => { state.details.set(`${org}:${country}`, { ...details, providerSid: sid }); },
    createRequest: async (r) => {
      if (requests.some((q) => q.organizationId === r.organizationId && q.number === r.number && (q.status === 'waiting' || q.status === 'buying'))) return null;
      const row: RequestRow = {
        ...r, id: id(), status: 'waiting', reason: null, claimedAt: null, phoneNumberId: null, boughtNumber: null, decidedBy: null, decidedAt: null,
        createdAt: new Date(NOW.getTime() + seq * 1000).toISOString(),
      };
      requests.push(row);
      return row.id;
    },
    requestsOf: async (org) => requests.filter((q) => q.organizationId === org && q.status !== 'cancelled').slice().reverse(),
    requestById: async (rid) => requests.find((q) => q.id === rid) ?? null,
    reviewList: async () => requests.slice().reverse(),
    updateRequest: async (rid, from, patch) => {
      const row = requests.find((q) => q.id === rid && from.includes(q.status));
      if (!row) return false;
      Object.assign(row, patch);
      return true;
    },
    orgAdmins: async () => [OWNER, ADMIN],
    notify: async (to, title, message, link) => { notices.push({ to, title, message, link }); },
  };
  const d: NumbersDeps = {
    store,
    provider: {
      search: async (q) => {
        provider.searched.push(q);
        if (provider.fail.search) throw provider.fail.search;
        return provider.offered
          .filter((n) => (q.country === 'GB' ? n.startsWith('+44') : n.startsWith('+1')))
          .filter((n) => !q.exact || n === q.exact)
          .filter((n) => !q.digits || (q.country === 'US' ? n.slice(2, 5) === q.digits : n.startsWith('+44' + q.digits.replace(/^0/, ''))))
          .map((n) => ({ number: n, display: n, place: n.startsWith('+44') ? 'London' : 'San Francisco, CA' })) as Offered[];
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
        return ADDRESS_SID;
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
  /** Gives the team its business details for a country, as if saved before. */
  const given = (country: CallCountry, details: NumberDetails = country === 'GB' ? UK_DETAILS : US_DETAILS, sid: string | null = country === 'GB' ? ADDRESS_SID : null) => {
    state.details.set(`${ORG}:${country}`, { ...details, providerSid: sid });
  };
  /** Numbers are checked by the site owner before they are bought (as on the live site). */
  const withApproval = (house = false) => {
    d.approval = {
      appOwners: [SITE_OWNER],
      house: async () => house,
      mail: async (subject, text) => { mails.push({ subject, text }); },
    };
  };
  const call = (method: string, path: string[], user: string, body: Record<string, unknown> = {}, query: Record<string, string> = {}) =>
    numbersRoute(d, { method, path: ['numbers', ...path], body, query: { workspaceId: WS, ...query }, user: { id: user } });
  const review = (method: string, path: string[], user: string, body: Record<string, unknown> = {}) =>
    numbersRoute(d, { method, path: ['numbers', 'review', ...path], body, query: {}, user: { id: user } });
  const buy = (user = OWNER, number = US, country = 'US') => call('POST', [], user, { workspaceId: WS, number, country });
  const have = (over: Partial<NumberRow> = {}): NumberRow => {
    const row: NumberRow = {
      id: id(), organizationId: ORG, number: `+1415555${1000 + seq}`, country: 'US', providerSid: 'PN' + String(seq % 10).repeat(32),
      status: 'active', boughtBy: OWNER, boughtAt: `2026-11-0${seq}T10:00:00.000Z`, paidUntil: '2026-12-20T10:00:00.000Z', unpaidSince: null, ...over,
    };
    rows.push(row);
    return row;
  };
  return { d, rows, requests, state, provider, notices, mails, log, call, review, buy, have, given, withApproval };
}
