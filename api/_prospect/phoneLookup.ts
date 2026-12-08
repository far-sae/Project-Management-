import { providerAuth, type ProviderAccount } from "../_voice/numbersProvider.js";
import { phoneLookupTarget, type CheckedPhone, type PhoneLineType } from "./shared/phone.js";

/**
 * Checking a phone number with the phone company's own look-up (Twilio
 * Lookup v2, line type intelligence): is it a real number, and is it a mobile,
 * a landline or an internet (VoIP) number. Official API only, on the site's
 * phone account, the same sign-in as buying numbers. Nothing the phone
 * company writes in an answer is passed on but the facts read from it.
 */

export const LOOKUP_URL = "https://lookups.twilio.com/v2/PhoneNumbers/";
/** How long the phone company gets for one number. */
const ANSWER_MS = 10_000;
/** How many numbers are looked up at the same time. */
const AT_ONCE = 5;

/** The phone company refused the account: no number can be checked until the settings are right. */
export class LookupRefused extends Error {
  constructor(readonly status: number) {
    super("the phone number check was refused");
    this.name = "LookupRefused";
  }
}

/** The phone company's names for a line, as ours. Anything else is "unknown". */
const LINE: Record<string, PhoneLineType> = {
  mobile: "mobile",
  landline: "landline",
  fixedVoip: "voip",
  nonFixedVoip: "voip",
  tollFree: "toll-free",
};

const notChecked = (number: string, e164: string | null): CheckedPhone => ({
  number, e164, status: "unknown", lineType: "unknown", carrier: null, country: null, checkedAt: null,
});

const text = (v: unknown, max = 120): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

/**
 * One number, already in international form. A refused account throws
 * LookupRefused; a phone company that is busy or down leaves the number
 * unchecked (`checkedAt` null), so it is not paid for.
 */
export async function lookupPhone(a: ProviderAccount, e164: string, now: Date, number: string = e164): Promise<CheckedPhone> {
  let res: Response;
  try {
    res = await a.fetch(`${LOOKUP_URL}${encodeURIComponent(e164)}?Fields=line_type_intelligence`, {
      method: "GET",
      headers: providerAuth(a),
      signal: AbortSignal.timeout(ANSWER_MS),
    });
  } catch {
    return notChecked(number, e164);
  }
  if (res.status === 401 || res.status === 403) throw new LookupRefused(res.status);
  const at = now.toISOString();
  // A number the phone company cannot find or read is not a real number.
  if (res.status === 404 || res.status === 400) return { number, e164, status: "invalid", lineType: "unknown", carrier: null, country: null, checkedAt: at };
  if (!res.ok) return notChecked(number, e164);
  let json: Record<string, unknown> = {};
  try {
    const read = (await res.json()) as unknown;
    if (read && typeof read === "object" && !Array.isArray(read)) json = read as Record<string, unknown>;
  } catch {
    return notChecked(number, e164);
  }
  const country = text(json.country_code, 2);
  if (json.valid !== true) return { number, e164, status: json.valid === false ? "invalid" : "unknown", lineType: "unknown", carrier: null, country, checkedAt: at };
  const line = json.line_type_intelligence && typeof json.line_type_intelligence === "object" ? (json.line_type_intelligence as Record<string, unknown>) : {};
  const type = typeof line.type === "string" ? LINE[line.type] ?? "unknown" : "unknown";
  return { number, e164, status: "valid", lineType: type, carrier: text(line.carrier_name), country, checkedAt: at };
}

export type PhoneCheckRun = {
  /** One result for each number given, in the same order. */
  results: CheckedPhone[];
  /** How many different numbers were sent to the phone company (each was paid for first). */
  asked: number;
  /** How many of those it answered. */
  answered: number;
};

/**
 * Several numbers. Each different number is looked up once; one already known
 * (`known`, by international form: a check from the last 30 days) is used
 * again and not sent. `pay` is called with how many numbers are about to be
 * sent, before the first one is; throwing there sends none.
 */
export async function checkPhones(
  a: ProviderAccount,
  numbers: string[],
  opts: { now: Date; known?: (e164s: string[]) => Promise<Map<string, CheckedPhone>>; pay?: (count: number) => Promise<void> },
): Promise<PhoneCheckRun> {
  const targets = numbers.map((n) => phoneLookupTarget(n));
  const different = [...new Set(targets.filter((t): t is string => t !== null))];
  const known = different.length && opts.known ? await opts.known(different) : new Map<string, CheckedPhone>();
  const todo = different.filter((t) => !known.has(t));
  if (todo.length && opts.pay) await opts.pay(todo.length);
  const found = new Map<string, CheckedPhone>(known);
  for (let i = 0; i < todo.length; i += AT_ONCE) {
    const part = await Promise.all(todo.slice(i, i + AT_ONCE).map((t) => lookupPhone(a, t, opts.now)));
    for (const r of part) if (r.e164) found.set(r.e164, r);
  }
  const answered = todo.filter((t) => found.get(t)?.checkedAt).length;
  const results = numbers.map((number, i) => {
    const t = targets[i];
    const r = t ? found.get(t) : undefined;
    return r ? { ...r, number } : notChecked(number, t ?? null);
  });
  return { results, asked: todo.length, answered };
}
