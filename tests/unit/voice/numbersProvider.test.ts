// @vitest-environment node
// Speaking to the phone company about numbers: which can be bought, buying
// one, giving one back, and writing down a business address. Checked against
// the exact addresses and fields of its public API, with a stand-in for the
// network: no number is ever bought in a test.
import { describe, expect, it } from 'vitest';
import { ProviderRefusal, buyNumber, findNumber, releaseNumber, saveAddress, searchNumbers, type ProviderAccount } from '../../../api/_voice/numbersProvider';

const SID = 'AC' + 'a'.repeat(32);
const ROOT = `https://api.twilio.com/2010-04-01/Accounts/${SID}`;
type Sent = { url: string; method: string; headers: Record<string, string>; body: Record<string, string>; signal: unknown };

function account(answers: Array<{ status?: number; json?: unknown } | Error>): { a: ProviderAccount; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetchStub = (async (url: string | URL, init: RequestInit = {}) => {
    sent.push({
      url: String(url), method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>,
      body: Object.fromEntries(new URLSearchParams(typeof init.body === 'string' ? init.body : '')),
      signal: init.signal,
    });
    const answer = answers.shift() ?? { status: 500, json: {} };
    if (answer instanceof Error) throw answer;
    const status = answer.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => answer.json ?? {} } as Response;
  }) as typeof fetch;
  return { a: { fetch: fetchStub, accountSid: SID, authToken: 'secret-token-of-16+' }, sent };
}
const offered = (phone_number: string, over: Record<string, unknown> = {}) => ({ phone_number, friendly_name: phone_number, locality: 'San Francisco', region: 'CA', capabilities: { voice: true }, address_requirements: 'none', ...over });

describe('searching for a number to buy', () => {
  it('asks for United States numbers that can take calls and need no address, in an area code', async () => {
    const { a, sent } = account([{ json: { available_phone_numbers: [offered('+14155550132'), offered('+14155550133', { locality: '', region: 'CA' })] } }]);
    const found = await searchNumbers(a, { country: 'US', digits: '415' });
    const url = new URL(sent[0].url);
    expect(url.origin + url.pathname).toBe(`${ROOT}/AvailablePhoneNumbers/US/Local.json`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ VoiceEnabled: 'true', PageSize: '20', ExcludeAllAddressRequired: 'true', AreaCode: '415' });
    expect(sent[0].method).toBe('GET');
    expect(sent[0].headers.Authorization).toBe('Basic ' + Buffer.from(`${SID}:secret-token-of-16+`).toString('base64'));
    expect(found).toEqual([
      { number: '+14155550132', display: '+1 (415) 555-0132', place: 'San Francisco, CA' },
      { number: '+14155550133', display: '+1 (415) 555-0133', place: 'CA' },
    ]);
  });

  it('asks for United Kingdom numbers that start with the digits given', async () => {
    const { a, sent } = account([{ json: { available_phone_numbers: [offered('+442079460958', { locality: 'London', region: '', address_requirements: 'local' })] } }]);
    const found = await searchNumbers(a, { country: 'GB', digits: '020' });
    const url = new URL(sent[0].url);
    expect(url.pathname).toBe(`/2010-04-01/Accounts/${SID}/AvailablePhoneNumbers/GB/Local.json`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ VoiceEnabled: 'true', PageSize: '20', Contains: '+4420' });
    expect(found).toEqual([{ number: '+442079460958', display: '+44 20 7946 0958', place: 'London' }]);
  });

  it('asks without an area when none, or something that is not one, was given', async () => {
    const { a, sent } = account([{ json: { available_phone_numbers: [] } }, { json: {} }]);
    expect(await searchNumbers(a, { country: 'US', digits: '41' })).toEqual([]);
    expect(new URL(sent[0].url).searchParams.has('AreaCode')).toBe(false);
    expect(await searchNumbers(a, { country: 'GB', digits: 'drop table' })).toEqual([]);
    expect(new URL(sent[1].url).searchParams.has('Contains')).toBe(false);
  });

  it('offers only numbers we could call from: of that country, not premium, able to take calls', async () => {
    const { a } = account([{ json: { available_phone_numbers: [
      offered('+18095550100'), // not the United States
      offered('+442079460958'), // another country
      offered('+14155550134', { capabilities: { voice: false } }),
      offered('not a number'),
      offered('+14155550135'),
    ] } }]);
    expect((await searchNumbers(a, { country: 'US' })).map((n) => n.number)).toEqual(['+14155550135']);
  });

  it('asks for one exact number, to know whether it is one of those that can be bought here', async () => {
    const { a, sent } = account([{ json: { available_phone_numbers: [offered('+14155550132')] } }, { json: { available_phone_numbers: [] } }]);
    expect((await searchNumbers(a, { country: 'US', exact: '+14155550132' })).map((n) => n.number)).toEqual(['+14155550132']);
    expect(Object.fromEntries(new URL(sent[0].url).searchParams)).toEqual({ VoiceEnabled: 'true', PageSize: '20', ExcludeAllAddressRequired: 'true', Contains: '+14155550132' });
    expect(await searchNumbers(a, { country: 'GB', exact: '+442079460958' })).toEqual([]);
    expect(new URL(sent[1].url).searchParams.get('Contains')).toBe('+442079460958');
  });

  it('gives up on a phone company that does not answer, instead of waiting for ever', async () => {
    const { a, sent } = account([{ json: { available_phone_numbers: [] } }]);
    await searchNumbers(a, { country: 'US' });
    expect(sent[0].signal).toBeInstanceOf(AbortSignal);
  });

  it('says it was refused, with the code and nothing of what the phone company wrote', async () => {
    const { a } = account([{ status: 401, json: { code: 20003, message: 'Authenticate: secret detail' } }]);
    const refusal = await searchNumbers(a, { country: 'US' }).catch((e) => e);
    expect(refusal).toBeInstanceOf(ProviderRefusal);
    expect(refusal).toMatchObject({ code: 20003, status: 401 });
    expect(String(refusal.message)).not.toMatch(/secret detail|Authenticate/);
  });
});

describe('buying a number', () => {
  it('buys it with the address calls to it are sent to, and gives its id back', async () => {
    const { a, sent } = account([{ status: 201, json: { sid: 'PN' + 'b'.repeat(32), phone_number: '+14155550132' } }]);
    const bought = await buyNumber(a, { number: '+14155550132', voiceUrl: 'https://taskcalendar.example/api/voice?path=incoming', label: 'Northwind Studio' });
    expect(bought).toEqual({ sid: 'PN' + 'b'.repeat(32), number: '+14155550132' });
    expect(sent[0]).toMatchObject({ url: `${ROOT}/IncomingPhoneNumbers.json`, method: 'POST' });
    expect(sent[0].headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(sent[0].body).toEqual({ PhoneNumber: '+14155550132', VoiceUrl: 'https://taskcalendar.example/api/voice?path=incoming', VoiceMethod: 'POST', FriendlyName: 'Northwind Studio' });
  });

  it('passes the address and the bundle when a country asks for them, and cuts a long label', async () => {
    const { a, sent } = account([{ status: 201, json: { sid: 'PN' + 'c'.repeat(32), phone_number: '+442079460958' } }]);
    await buyNumber(a, { number: '+442079460958', voiceUrl: 'https://x.example/in', label: 'N'.repeat(90), addressSid: 'AD' + 'd'.repeat(32), bundleSid: 'BU' + 'e'.repeat(32) });
    expect(sent[0].body).toMatchObject({ AddressSid: 'AD' + 'd'.repeat(32), BundleSid: 'BU' + 'e'.repeat(32) });
    expect(sent[0].body.FriendlyName).toHaveLength(64);
  });

  it('is refused with the code when the phone company says no, or answers with something that is not a number', async () => {
    const no = account([{ status: 400, json: { code: 21615, message: 'Phone Number Requires a Local Address' } }]);
    await expect(buyNumber(no.a, { number: '+442079460958', voiceUrl: 'https://x.example/in', label: 'x' })).rejects.toMatchObject({ code: 21615, status: 400 });
    const odd = account([{ status: 201, json: { sid: 'nope', phone_number: '+14155550132' } }]);
    await expect(buyNumber(odd.a, { number: '+14155550132', voiceUrl: 'https://x.example/in', label: 'x' })).rejects.toBeInstanceOf(ProviderRefusal);
    const down = account([new Error('socket hang up')]);
    await expect(buyNumber(down.a, { number: '+14155550132', voiceUrl: 'https://x.example/in', label: 'x' })).rejects.toMatchObject({ code: null, status: 0 });
  });

  it('never asks for a number or an id of the wrong shape', async () => {
    const { a, sent } = account([]);
    await expect(buyNumber(a, { number: '4155550132', voiceUrl: 'https://x.example/in', label: 'x' })).rejects.toBeInstanceOf(ProviderRefusal);
    await expect(buyNumber(a, { number: '+14155550132', voiceUrl: 'https://x.example/in', label: 'x', addressSid: 'AD1; drop' })).rejects.toBeInstanceOf(ProviderRefusal);
    await expect(releaseNumber(a, '../Accounts')).rejects.toBeInstanceOf(ProviderRefusal);
    expect(sent).toEqual([]);
  });
});

describe('a number that may or may not have been bought', () => {
  it('is looked up among the numbers the site has: its id when it is there, nothing when it is not', async () => {
    const { a, sent } = account([{ json: { incoming_phone_numbers: [{ sid: 'PN' + 'b'.repeat(32), phone_number: '+14155550132' }] } }, { json: { incoming_phone_numbers: [] } }]);
    expect(await findNumber(a, '+14155550132')).toBe('PN' + 'b'.repeat(32));
    const url = new URL(sent[0].url);
    expect(url.origin + url.pathname).toBe(`${ROOT}/IncomingPhoneNumbers.json`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ PhoneNumber: '+14155550132' });
    expect(await findNumber(a, '+14155550133')).toBeNull();
  });

  it('says so when it could not be looked up: not knowing is not the same as not there', async () => {
    const down = account([new Error('socket hang up')]);
    await expect(findNumber(down.a, '+14155550132')).rejects.toBeInstanceOf(ProviderRefusal);
    const odd = account([{ json: { incoming_phone_numbers: [{ sid: 'nope' }] } }]);
    await expect(findNumber(odd.a, '+14155550132')).rejects.toBeInstanceOf(ProviderRefusal);
  });
});

describe('giving a number back', () => {
  it('deletes it, and is fine with one that is gone already', async () => {
    const { a, sent } = account([{ status: 204 }, { status: 404, json: { code: 20404 } }]);
    await releaseNumber(a, 'PN' + 'b'.repeat(32));
    await releaseNumber(a, 'PN' + 'b'.repeat(32));
    expect(sent[0]).toMatchObject({ url: `${ROOT}/IncomingPhoneNumbers/PN${'b'.repeat(32)}.json`, method: 'DELETE' });
  });

  it('says so when it could not be given back', async () => {
    const { a } = account([{ status: 500, json: {} }]);
    await expect(releaseNumber(a, 'PN' + 'b'.repeat(32))).rejects.toMatchObject({ status: 500 });
  });
});

describe('a business address', () => {
  it('is written down at the phone company as a United Kingdom address, and its id comes back', async () => {
    const { a, sent } = account([{ status: 201, json: { sid: 'AD' + 'd'.repeat(32) } }]);
    const id = await saveAddress(a, { name: 'Northwind Studio Ltd', street: '1 Harbour Road', city: 'London', region: 'Greater London', postalCode: 'E1 6AN' });
    expect(id).toBe('AD' + 'd'.repeat(32));
    expect(sent[0]).toMatchObject({ url: `${ROOT}/Addresses.json`, method: 'POST' });
    expect(sent[0].body).toEqual({ CustomerName: 'Northwind Studio Ltd', Street: '1 Harbour Road', City: 'London', Region: 'Greater London', PostalCode: 'E1 6AN', IsoCountry: 'GB', FriendlyName: 'Northwind Studio Ltd' });
  });

  it('is refused with the code when it could not be checked', async () => {
    const { a } = account([{ status: 400, json: { code: 21628 } }]);
    await expect(saveAddress(a, { name: 'x', street: 'y', city: 'z', region: 'r', postalCode: 'p' })).rejects.toMatchObject({ code: 21628 });
  });
});
