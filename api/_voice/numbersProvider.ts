import { dialable, formatNumber, type CallCountry } from "./shared/numbers.js";

/**
 * Speaking to the phone company about numbers: which can be bought, buying
 * one, giving one back, and writing down a business address.
 *
 * Plain HTTPS against its public API, with the network handed in. Nothing the
 * phone company writes in an answer is passed on: a refusal carries its code
 * and the HTTP status, and the caller says what it means in its own words.
 */

export type ProviderAccount = { fetch: typeof fetch; accountSid: string; authToken: string };
/** A number that can be bought. */
export type Offered = { number: string; display: string; place: string };

export class ProviderRefusal extends Error {
  constructor(
    /** The phone company's own code for what went wrong, when it gave one. */
    readonly code: number | null,
    /** The HTTP status; 0 when it could not be reached at all. */
    readonly status: number,
  ) {
    super("the phone company refused");
    this.name = "ProviderRefusal";
  }
}

const E164 = /^\+[1-9]\d{7,14}$/;
const sidOf = (prefix: string) => new RegExp(`^${prefix}[0-9a-fA-F]{32}$`);
const NUMBER_SID = sidOf("PN");
const ADDRESS_SID = sidOf("AD");
const BUNDLE_SID = sidOf("BU");
export const SEARCH_SIZE = 20;
/** How long the phone company gets to answer one request. */
export const ANSWER_MS = 15_000;
const LABEL_MAX = 64;

const root = (a: ProviderAccount): string => `https://api.twilio.com/2010-04-01/Accounts/${a.accountSid}`;
/** How every request to the phone company signs in: the site's account, by its SID and Auth Token. Also used by the phone number check (../_prospect/phoneLookup.ts). */
export const providerAuth = (a: Pick<ProviderAccount, "accountSid" | "authToken">): Record<string, string> => ({
  Authorization: "Basic " + Buffer.from(`${a.accountSid}:${a.authToken}`).toString("base64"),
  Accept: "application/json",
});

/** One request. Throws a refusal for anything but a 2xx answer; `fine` lists statuses that are also taken as done. */
async function ask(a: ProviderAccount, url: string, init: { method: string; form?: Record<string, string> }, fine: number[] = []): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await a.fetch(url, {
      // A request that hangs would hold the whole call until the server gives up, with nothing settled.
      signal: AbortSignal.timeout(ANSWER_MS),
      method: init.method,
      headers: init.form ? { ...providerAuth(a), "Content-Type": "application/x-www-form-urlencoded" } : providerAuth(a),
      ...(init.form ? { body: new URLSearchParams(init.form).toString() } : {}),
    });
  } catch {
    throw new ProviderRefusal(null, 0);
  }
  let json: Record<string, unknown> = {};
  try {
    const read = (await res.json()) as unknown;
    if (read && typeof read === "object") json = read as Record<string, unknown>;
  } catch {
    json = {};
  }
  if (res.ok || fine.includes(res.status)) return json;
  throw new ProviderRefusal(typeof json.code === "number" ? json.code : null, res.status);
}

/**
 * Numbers that can be bought now. `digits`: for the United States an area code
 * (three digits); for the United Kingdom the first digits of the number as it
 * is written there ("020", "0161"). Anything else is left out of the question.
 */
export async function searchNumbers(a: ProviderAccount, q: { country: CallCountry; digits?: string; exact?: string }): Promise<Offered[]> {
  const params = new URLSearchParams({ VoiceEnabled: "true", PageSize: String(SEARCH_SIZE) });
  const digits = (q.digits ?? "").trim();
  const exact = q.exact && E164.test(q.exact) ? q.exact : "";
  // A number that needs an address on file is left out: nothing is asked of the buyer for a US number.
  if (q.country === "US") params.set("ExcludeAllAddressRequired", "true");
  if (exact) {
    // One number, in full: is it one of the local numbers that can be bought here?
    params.set("Contains", exact);
  } else if (q.country === "US") {
    if (/^[2-9]\d{2}$/.test(digits)) params.set("AreaCode", digits);
  } else if (/^0?[1-9]\d{1,4}$/.test(digits)) {
    params.set("Contains", "+44" + digits.replace(/^0/, ""));
  }
  const json = await ask(a, `${root(a)}/AvailablePhoneNumbers/${q.country}/Local.json?${params.toString()}`, { method: "GET" });
  const list = Array.isArray(json.available_phone_numbers) ? (json.available_phone_numbers as Array<Record<string, unknown>>) : [];
  const out: Offered[] = [];
  for (const row of list) {
    const raw = typeof row.phone_number === "string" ? row.phone_number : "";
    const n = raw.startsWith("+") ? dialable(raw) : null;
    if (!n || !n.ok || n.country !== q.country) continue;
    if ((row.capabilities as { voice?: unknown } | undefined)?.voice !== true) continue;
    const place = [row.locality, row.region].filter((v): v is string => typeof v === "string" && v.trim() !== "").join(", ");
    out.push({ number: n.e164, display: formatNumber(n.e164), place });
  }
  return out;
}

/** Buys a number. Calls to it are sent to `voiceUrl`. */
export async function buyNumber(
  a: ProviderAccount,
  n: { number: string; voiceUrl: string; label: string; addressSid?: string; bundleSid?: string },
): Promise<{ sid: string; number: string }> {
  if (!E164.test(n.number)) throw new ProviderRefusal(null, 0);
  if (n.addressSid !== undefined && !ADDRESS_SID.test(n.addressSid)) throw new ProviderRefusal(null, 0);
  if (n.bundleSid !== undefined && !BUNDLE_SID.test(n.bundleSid)) throw new ProviderRefusal(null, 0);
  const form: Record<string, string> = {
    PhoneNumber: n.number,
    VoiceUrl: n.voiceUrl,
    VoiceMethod: "POST",
    FriendlyName: n.label.slice(0, LABEL_MAX),
  };
  if (n.addressSid) form.AddressSid = n.addressSid;
  if (n.bundleSid) form.BundleSid = n.bundleSid;
  const json = await ask(a, `${root(a)}/IncomingPhoneNumbers.json`, { method: "POST", form });
  const sid = typeof json.sid === "string" ? json.sid : "";
  if (!NUMBER_SID.test(sid)) throw new ProviderRefusal(null, 0);
  return { sid, number: n.number };
}

/**
 * Whether the site has this number: its id there, or null when it has not.
 * For a purchase whose answer never arrived. Throws when it cannot be told.
 */
export async function findNumber(a: ProviderAccount, number: string): Promise<string | null> {
  if (!E164.test(number)) throw new ProviderRefusal(null, 0);
  const json = await ask(a, `${root(a)}/IncomingPhoneNumbers.json?${new URLSearchParams({ PhoneNumber: number }).toString()}`, { method: "GET" });
  if (!Array.isArray(json.incoming_phone_numbers)) throw new ProviderRefusal(null, 0);
  const first = (json.incoming_phone_numbers as Array<Record<string, unknown>>)[0];
  if (!first) return null;
  const sid = typeof first.sid === "string" ? first.sid : "";
  if (!NUMBER_SID.test(sid)) throw new ProviderRefusal(null, 0);
  return sid;
}

/** Gives a number back. One that is gone already is fine. */
export async function releaseNumber(a: ProviderAccount, sid: string): Promise<void> {
  if (!NUMBER_SID.test(sid)) throw new ProviderRefusal(null, 0);
  await ask(a, `${root(a)}/IncomingPhoneNumbers/${sid}.json`, { method: "DELETE" }, [404]);
}

/** Writes a United Kingdom business address down, as the phone company asks for with a number there. Its id comes back. */
export async function saveAddress(a: ProviderAccount, x: { name: string; street: string; city: string; region: string; postalCode: string }): Promise<string> {
  const json = await ask(a, `${root(a)}/Addresses.json`, {
    method: "POST",
    form: { CustomerName: x.name, Street: x.street, City: x.city, Region: x.region, PostalCode: x.postalCode, IsoCountry: "GB", FriendlyName: x.name.slice(0, LABEL_MAX) },
  });
  const sid = typeof json.sid === "string" ? json.sid : "";
  if (!ADDRESS_SID.test(sid)) throw new ProviderRefusal(null, 0);
  return sid;
}
