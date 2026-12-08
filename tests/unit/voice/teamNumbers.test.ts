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
  ADDRESS_REFUSED_MESSAGE, CANNOT_BUY_MESSAGE, DETAILS_NEEDED_MESSAGE, MANAGE_ONLY_MESSAGE, NUMBERS_MAX, NUMBER_GONE_MESSAGE, ORG_NOT_ALLOWED_MESSAGE, OWNER_RELEASE_MESSAGE,
  PLAN_NEEDED_MESSAGE, TOO_MANY_NUMBERS_MESSAGE, UNCONFIRMED_MESSAGE, UNPAID_DAYS, settleNumbers,
} from '../../../api/_voice/numbers';
import { ProviderRefusal, type Offered } from '../../../api/_voice/numbersProvider';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import { ADMIN, MEMBER, NOW, ORG, OUTSIDER, OWNER, SID, UK, UK_DETAILS, US, US_DETAILS, WS, world } from './numbersWorld';
import type { NumbersOverview } from '../../../api/_voice/shared/types';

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
    expect((await w.call('POST', ['address'], OWNER, { workspaceId: WS, numberCountry: 'GB', ...UK_DETAILS })).status).toBe(429);
    expect(w.provider.addresses).toEqual([]);
  });

  it('takes only a real number of the country that was said', async () => {
    const w = world();
    for (const [number, country] of [['+14155550132', 'GB'], ['4155550132', 'FR'], ['+18095550100', 'US'], ['', 'US']]) {
      expect((await w.buy(OWNER, number, country)).status, `${number} ${country}`).toBe(400);
    }
    expect(w.log).toEqual([]);
  });

  it('a United Kingdom number needs the business details first, and is bought with the address', async () => {
    const w = world();
    expect(await w.buy(OWNER, UK, 'GB')).toMatchObject({ status: 409, json: { error: DETAILS_NEEDED_MESSAGE } });
    const saved = await w.call('POST', ['address'], OWNER, { workspaceId: WS, numberCountry: 'GB', ...UK_DETAILS, businessName: ' Northwind Studio Ltd ', postalCode: 'e1 6an' });
    expect(saved.status).toBe(200);
    expect(w.provider.addresses).toEqual([{ name: 'Northwind Studio Ltd', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'E1 6AN' }]);
    expect((saved.json as NumbersOverview).details.GB).toEqual(UK_DETAILS);
    expect((saved.json as NumbersOverview).detailsDone).toEqual({ US: true, GB: true });
    w.d.ukBundleSid = 'BU' + 'e'.repeat(32);
    expect((await w.buy(OWNER, UK, 'GB')).status).toBe(200);
    expect(w.provider.bought[0]).toMatchObject({ number: UK, addressSid: 'AD' + 'd'.repeat(32), bundleSid: 'BU' + 'e'.repeat(32) });
  });

  it('a United States number needs the business details too, and they are not sent to the phone company', async () => {
    const w = world({ noDetails: true });
    expect(await w.buy()).toMatchObject({ status: 409, json: { error: DETAILS_NEEDED_MESSAGE } });
    expect(w.log).toEqual([]);
    const saved = await w.call('POST', ['address'], OWNER, { workspaceId: WS, numberCountry: 'US', ...US_DETAILS, postalCode: '94105-1234' });
    expect(saved.status).toBe(200);
    expect(w.provider.addresses).toEqual([]);
    expect((saved.json as NumbersOverview).details.US).toMatchObject({ businessName: 'Northwind Studio LLC', postalCode: '94105-1234', country: 'US' });
    expect((await w.buy()).status).toBe(200);
    // A United States number is bought without an address at the phone company.
    expect(w.provider.bought[0]).not.toHaveProperty('addressSid');
  });

  it('details given before the new questions are asked again before a number can be bought', async () => {
    const w = world({ noDetails: true });
    w.given('GB', { ...UK_DETAILS, contactName: '', email: '', phone: '', businessType: '', useCase: '' });
    const out = await w.call('GET', [], OWNER);
    expect((out.json as NumbersOverview).detailsDone).toEqual({ US: false, GB: false });
    expect((out.json as NumbersOverview).details.GB).toMatchObject({ businessName: 'Northwind Studio Ltd', contactName: '' });
    expect(await w.buy(OWNER, UK, 'GB')).toMatchObject({ status: 409, json: { error: DETAILS_NEEDED_MESSAGE } });
  });

  it('checks each detail and says in plain words which one is wrong', async () => {
    const w = world({ noDetails: true });
    const save = (over: Record<string, unknown>, numberCountry = 'US') => w.call('POST', ['address'], OWNER, { workspaceId: WS, numberCountry, ...US_DETAILS, ...over });
    for (const [over, error] of [
      [{ businessName: ' ' }, 'Write the legal name of the business.'],
      [{ contactName: '' }, 'Write the name of the person we can contact.'],
      [{ email: 'dana@' }, 'Write a valid email address.'],
      [{ phone: '12' }, 'Write a valid phone number.'],
      [{ website: 'not a site' }, 'Write a valid website, or leave it empty.'],
      [{ businessType: 'shop' }, 'Choose the type of business.'],
      [{ street: '' }, 'Write the street.'],
      [{ city: '' }, 'Write the town or city.'],
      [{ region: '' }, 'Write the state, county or region.'],
      [{ postalCode: '9410' }, 'Write a valid ZIP code.'],
      [{ country: 'Narnia' }, 'Choose the country of the business.'],
      [{ useCase: 'x' }, 'Say in a few words what the number is for.'],
    ] as const) {
      expect(await save(over), JSON.stringify(over)).toMatchObject({ status: 400, json: { error } });
    }
    // A United Kingdom number: a business in the United Kingdom, with a postcode there.
    expect(await save({ ...UK_DETAILS, postalCode: '90210' }, 'GB')).toMatchObject({ status: 400, json: { error: 'Write a valid United Kingdom postcode.' } });
    expect(await save({ ...UK_DETAILS, country: 'US' }, 'GB')).toMatchObject({ status: 400, json: { error: 'A United Kingdom number needs a business address in the United Kingdom.' } });
    expect(w.state.details.size).toBe(0);
    expect(w.provider.addresses).toEqual([]);
  });

  it('takes details only from a team whose plan sells numbers, and says in plain words when the address is not accepted', async () => {
    const body = { workspaceId: WS, numberCountry: 'GB', ...UK_DETAILS };
    const free = world({ tier: 'starter', included: 0, noDetails: true });
    expect(await free.call('POST', ['address'], OWNER, body)).toMatchObject({ status: 403, json: { error: PLAN_NEEDED_MESSAGE } });
    expect(free.provider.addresses).toEqual([]);
    const w = world({ noDetails: true });
    w.provider.fail.address = new ProviderRefusal(21628, 400);
    expect(await w.call('POST', ['address'], OWNER, body)).toMatchObject({ status: 400, json: { error: ADDRESS_REFUSED_MESSAGE } });
    w.provider.fail.address = null;
    expect((await w.call('POST', ['address'], OWNER, { ...body, street: ' ' })).status).toBe(400);
    expect((await w.call('POST', ['address'], OWNER, { ...body, postalCode: '90210' })).status).toBe(400);
    expect((await w.call('POST', ['address'], MEMBER, body)).status).toBe(403);
    expect(w.state.details.size).toBe(0);
  });
});

describe('looking for a number', () => {
  it('asks the phone company for the country and digits given, for somebody who may buy', async () => {
    const w = world();
    const out = await w.call('GET', ['search'], ADMIN, {}, { country: 'US', digits: '415' });
    expect(out.status).toBe(200);
    expect((out.json as { numbers: Offered[] }).numbers.map((n) => n.number)).toEqual([US]);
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
