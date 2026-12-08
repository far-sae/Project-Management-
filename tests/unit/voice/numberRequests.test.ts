// @vitest-environment node
// Every number is checked by the people who run the site before a team gets
// it. A team sends a request (nothing is bought, no credits are taken); the
// site owner approves it (then the usual purchase runs) or refuses it with a
// reason. The site owner's own teams buy at once.
//
// The table and who may read it: tests/sql/numberRequests.test.ts.
import { describe, expect, it } from 'vitest';
import {
  ALREADY_ANSWERED_MESSAGE, ALREADY_ASKED_MESSAGE, NO_SIMILAR_MESSAGE, NUMBERS_MAX, REASON_NEEDED_MESSAGE, REQUESTS_OPEN_MAX, REQUEST_GONE_MESSAGE,
  REVIEW_ONLY_MESSAGE, STALE_PENDING_MS, TOO_MANY_REQUESTS_MESSAGE, UNCONFIRMED_MESSAGE, settleNumbers,
} from '../../../api/_voice/numbers';
import { ProviderRefusal } from '../../../api/_voice/numbersProvider';
import { OUT_OF_CREDITS_MESSAGE } from '../../../api/_credits/shared/actions';
import type { NumberBuyAnswer, NumberReviewList } from '../../../api/_voice/shared/types';
import { ADMIN, MEMBER, NOW, ORG, OWNER, SID, SITE_OWNER, UK, US, US_DETAILS, world } from './numbersWorld';

const OTHER_SF = '+14155550177';

/** A team asks for a number; the site owner's approval is on. */
async function asked(opts: { included?: number } = {}) {
  const w = world(opts);
  w.withApproval();
  const out = await w.buy();
  expect(out.status).toBe(200);
  return { w, id: w.requests[0].id };
}

describe('a team asking for a number', () => {
  it('saves a request: nothing is bought, nothing is held and no credits are taken', async () => {
    const w = world();
    w.withApproval();
    const out = await w.buy(ADMIN);
    expect(out.status).toBe(200);
    const answer = out.json as NumberBuyAnswer;
    expect(answer.outcome).toBe('requested');
    expect(answer.needsApproval).toBe(true);
    // Only checked that it is one that is sold here, and where it is.
    expect(w.provider.searched).toEqual([{ country: 'US', exact: US }]);
    expect(w.log).toEqual(['limit buy']);
    expect(w.rows).toEqual([]);
    expect(w.provider.bought).toEqual([]);
    expect(w.requests).toEqual([expect.objectContaining({
      organizationId: ORG, requestedBy: ADMIN, number: US, country: 'US', area: '415', place: 'San Francisco, CA', status: 'waiting', details: US_DETAILS,
    })]);
    expect(answer.requests).toEqual([expect.objectContaining({ number: US, display: '+1 (415) 555-0132', status: 'waiting', reason: null, place: 'San Francisco, CA' })]);
    expect(answer.numbers).toEqual([]);
  });

  it('tells the site owner with a bell notice and an email, and nobody else', async () => {
    const { w } = await asked();
    expect(w.notices).toEqual([{ to: [SITE_OWNER], title: 'A phone number is waiting for approval', message: 'Northwind Studio asks for +1 (415) 555-0132 (United States).', link: '/admin?tab=numbers' }]);
    expect(w.mails).toHaveLength(1);
    expect(w.mails[0].subject).toBe('Phone number request: Northwind Studio');
    expect(w.mails[0].text).toContain('+1 (415) 555-0132');
    expect(w.mails[0].text).toContain('https://taskcalendar.example/admin?tab=numbers');
  });

  it('still saves the request when the notice or the email cannot be sent', async () => {
    const w = world();
    w.withApproval();
    w.d.approval!.mail = async () => { throw new Error('down'); };
    w.d.store.notify = async () => { throw new Error('down'); };
    expect((await w.buy()).status).toBe(200);
    expect(w.requests).toHaveLength(1);
  });

  it('is refused for a number already asked for, and when too many are waiting', async () => {
    const { w } = await asked();
    expect(await w.buy()).toMatchObject({ status: 409, json: { error: ALREADY_ASKED_MESSAGE } });
    w.provider.offered = [US, '+14155550150', '+14155550151', '+14155550152'];
    for (const n of ['+14155550150', '+14155550151'].slice(0, REQUESTS_OPEN_MAX - 1)) expect((await w.buy(OWNER, n)).status).toBe(200);
    expect(await w.buy(OWNER, '+14155550152')).toMatchObject({ status: 409, json: { error: TOO_MANY_REQUESTS_MESSAGE } });
    expect(w.requests).toHaveLength(REQUESTS_OPEN_MAX);
  });

  it('counts waiting requests with the numbers held: never more than the most a team can have', async () => {
    const w = world();
    w.withApproval();
    for (let i = 0; i < NUMBERS_MAX; i++) w.have();
    expect((await w.buy()).status).toBe(409);
    expect(w.requests).toEqual([]);
  });

  it('is refused when the number is no longer sold, and for a member', async () => {
    const w = world();
    w.withApproval();
    w.provider.offered = [];
    expect((await w.buy()).status).toBe(409);
    expect((await w.buy(MEMBER)).status).toBe(403);
    expect(w.requests).toEqual([]);
  });

  it('is not needed by the site owner\'s own teams, or by the site owner: they buy at once', async () => {
    const house = world();
    house.withApproval(true);
    const out = await house.buy();
    expect((out.json as NumberBuyAnswer).outcome).toBe('bought');
    expect(house.log).toContain(`buy ${US}`);
    expect(house.requests).toEqual([]);

    const self = world();
    self.withApproval(false);
    self.d.store.orgRole = async () => 'owner';
    expect(((await self.buy(SITE_OWNER)).json as NumberBuyAnswer).outcome).toBe('bought');
    expect(self.requests).toEqual([]);
  });

  it('asks for approval when it cannot be told whether the team is the site owner\'s', async () => {
    const w = world();
    w.withApproval();
    w.d.approval!.house = async () => { throw new Error('down'); };
    expect(((await w.buy()).json as NumberBuyAnswer).outcome).toBe('requested');
    expect(w.provider.bought).toEqual([]);
  });
});

describe('the site owner\'s answer', () => {
  it('is for the site owner only: a team\'s owner cannot list, approve or refuse', async () => {
    const { w, id } = await asked();
    for (const user of [OWNER, ADMIN, MEMBER]) {
      expect(await w.review('GET', [], user)).toMatchObject({ status: 403, json: { error: REVIEW_ONLY_MESSAGE } });
      expect(await w.review('POST', [id, 'approve'], user)).toMatchObject({ status: 403 });
      expect(await w.review('POST', [id, 'refuse'], user, { reason: 'No' })).toMatchObject({ status: 403 });
    }
    expect(w.requests[0].status).toBe('waiting');
    expect(w.provider.bought).toEqual([]);
    // Without the approval set up at all, nobody can answer.
    w.d.approval = undefined;
    expect((await w.review('GET', [], SITE_OWNER)).status).toBe(403);
  });

  it('lists the requests with the team and its details', async () => {
    const { w } = await asked();
    const out = await w.review('GET', [], SITE_OWNER);
    expect(out.status).toBe(200);
    expect((out.json as NumberReviewList).requests).toEqual([expect.objectContaining({
      number: US, display: '+1 (415) 555-0132', status: 'waiting', organizationName: 'Northwind Studio', details: US_DETAILS, place: 'San Francisco, CA',
    })]);
  });

  it('approve: the usual purchase runs for the team, then the team is told', async () => {
    const { w, id } = await asked();
    w.notices.length = 0;
    const out = await w.review('POST', [id, 'approve'], SITE_OWNER);
    expect(out.status).toBe(200);
    // Held in the database for the team (its plan and credits), bought, written down.
    expect(w.log.slice(1)).toEqual([`reserve ${US} max ${NUMBERS_MAX}`, `buy ${US}`, `confirm ${SID}`]);
    expect(w.rows).toEqual([expect.objectContaining({ organizationId: ORG, number: US, status: 'active', boughtBy: OWNER })]);
    expect(w.requests[0]).toMatchObject({ status: 'approved', phoneNumberId: w.rows[0].id, boughtNumber: US, decidedBy: SITE_OWNER, decidedAt: NOW.toISOString() });
    expect(w.notices).toEqual([{ to: [OWNER, ADMIN], title: 'Your phone number is ready', message: '+1 (415) 555-0132 is now your team\'s number.', link: '/calls' }]);
    const team = (await w.call('GET', [], OWNER)).json as NumberBuyAnswer;
    expect(team.requests[0]).toMatchObject({ status: 'approved', boughtDisplay: null });
    expect(team.numbers.map((n) => n.number)).toEqual([US]);
  });

  it('is given once: a second approve, or a refuse after it, is refused', async () => {
    const { w, id } = await asked();
    expect((await w.review('POST', [id, 'approve'], SITE_OWNER)).status).toBe(200);
    expect(await w.review('POST', [id, 'approve'], SITE_OWNER)).toMatchObject({ status: 409, json: { error: ALREADY_ANSWERED_MESSAGE } });
    expect(await w.review('POST', [id, 'refuse'], SITE_OWNER, { reason: 'Too late' })).toMatchObject({ status: 409, json: { error: ALREADY_ANSWERED_MESSAGE } });
    expect(w.provider.bought).toHaveLength(1);
    expect((await w.review('POST', ['00000000-0000-4000-8000-999999999999', 'approve'], SITE_OWNER)).status).toBe(404);
  });

  it('when the exact number was taken meanwhile: says so, and the request waits for the next answer', async () => {
    const { w, id } = await asked();
    w.provider.offered = [OTHER_SF, UK];
    const out = await w.review('POST', [id, 'approve'], SITE_OWNER);
    expect(out).toMatchObject({ status: 409, json: { error: REQUEST_GONE_MESSAGE, gone: true } });
    expect(w.requests[0]).toMatchObject({ status: 'waiting', phoneNumberId: null });
    expect(w.rows).toEqual([]);

    // "Buy a similar number in the same area": looked for again by the area, the first one is bought.
    w.provider.searched.length = 0;
    const similar = await w.review('POST', [id, 'approve'], SITE_OWNER, { similar: true });
    expect(similar.status).toBe(200);
    expect(w.provider.searched[0]).toEqual({ country: 'US', digits: '415' });
    expect(w.provider.bought).toEqual([expect.objectContaining({ number: OTHER_SF })]);
    expect(w.requests[0]).toMatchObject({ status: 'approved', boughtNumber: OTHER_SF });
    expect(w.notices.at(-1)!.message).toBe('+1 (415) 555-0177 is now your team\'s number.');
    const team = (await w.call('GET', [], OWNER)).json as NumberBuyAnswer;
    expect(team.requests[0]).toMatchObject({ status: 'approved', boughtDisplay: '+1 (415) 555-0177' });
  });

  it('says so when no similar number is free in the area', async () => {
    const { w, id } = await asked();
    w.provider.offered = [UK];
    expect(await w.review('POST', [id, 'approve'], SITE_OWNER, { similar: true })).toMatchObject({ status: 409, json: { error: NO_SIMILAR_MESSAGE } });
    expect(w.requests[0].status).toBe('waiting');
    expect(w.provider.bought).toEqual([]);
  });

  it('when the team cannot pay: nothing is bought and the request still waits', async () => {
    const { w, id } = await asked();
    w.state.reserve = { ok: false, reason: 'credits' };
    expect(await w.review('POST', [id, 'approve'], SITE_OWNER)).toMatchObject({ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } });
    expect(w.requests[0].status).toBe('waiting');
    expect(w.provider.bought).toEqual([]);
  });

  it('when the purchase cannot be confirmed: the request is finished once the number is known', async () => {
    const { w, id } = await asked();
    w.provider.fail.buy = new ProviderRefusal(null, 0);
    w.provider.fail.find = new ProviderRefusal(null, 0);
    expect(await w.review('POST', [id, 'approve'], SITE_OWNER)).toMatchObject({ status: 502, json: { error: UNCONFIRMED_MESSAGE } });
    expect(w.requests[0]).toMatchObject({ status: 'buying', phoneNumberId: w.rows[0].id });
    // The daily run finds the number at the phone company; the request is approved with it.
    w.provider.fail.find = null;
    w.provider.has.set(US, SID);
    w.rows[0].boughtAt = new Date(NOW.getTime() - STALE_PENDING_MS - 1000).toISOString();
    await settleNumbers(w.d);
    expect(w.rows[0].status).toBe('active');
    expect(w.requests[0]).toMatchObject({ status: 'approved', boughtNumber: US });
  });

  it('a request left being bought with nothing held goes back to waiting', async () => {
    const { w, id } = await asked();
    Object.assign(w.requests[0], { status: 'buying', claimedAt: new Date(NOW.getTime() - STALE_PENDING_MS - 1000).toISOString() });
    const out = await w.review('GET', [], SITE_OWNER);
    expect((out.json as NumberReviewList).requests[0]).toMatchObject({ id, status: 'waiting' });
  });

  it('refuse: needs a short reason, which the team sees; the team may ask again', async () => {
    const { w, id } = await asked();
    w.notices.length = 0;
    expect(await w.review('POST', [id, 'refuse'], SITE_OWNER, { reason: ' ' })).toMatchObject({ status: 400, json: { error: REASON_NEEDED_MESSAGE } });
    const out = await w.review('POST', [id, 'refuse'], SITE_OWNER, { reason: 'Please give the full legal name of the business.' });
    expect(out.status).toBe(200);
    expect(w.requests[0]).toMatchObject({ status: 'refused', reason: 'Please give the full legal name of the business.' });
    expect(w.provider.bought).toEqual([]);
    expect(w.notices).toEqual([{
      to: [OWNER, ADMIN], title: 'Your phone number request was refused',
      message: '+1 (415) 555-0132: Please give the full legal name of the business.', link: '/calls',
    }]);
    const team = (await w.call('GET', [], OWNER)).json as NumberBuyAnswer;
    expect(team.requests[0]).toMatchObject({ status: 'refused', reason: 'Please give the full legal name of the business.' });
    // Ask again: a new request for the same number.
    expect((await w.buy()).status).toBe(200);
    expect(w.requests.map((r) => r.status)).toEqual(['refused', 'waiting']);
  });

  it('never shows a team who answered, or anything about the site owner', async () => {
    const { w, id } = await asked();
    await w.review('POST', [id, 'refuse'], SITE_OWNER, { reason: 'Not now' });
    const team = JSON.stringify((await w.call('GET', [], OWNER)).json);
    expect(team).not.toContain(SITE_OWNER);
    expect(team).not.toContain('decidedBy');
  });
});
