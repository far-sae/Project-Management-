import { ownChecks, type MxResolver } from "./ownCheck.js";
import type { CheckedEmail, EmailCheck } from "./shared/types.js";

/**
 * Checking an email is real before anybody writes to it: MillionVerifier's
 * single check (developer.millionverifier.com, API v3). The key goes to
 * MillionVerifier only and is never written to a log or sent to a browser.
 *
 * An answer it does not know, a failure to reach it, or a slow server is
 * "unknown": never "valid". Only "valid" is safe to write to.
 */

export const MV_URL = "https://api.millionverifier.com/api/v3/";
/** Seconds MillionVerifier may take for one address (it allows 2 to 60). */
const TIMEOUT = 10;
/** How many addresses are checked at the same time. */
const AT_ONCE = 5;

/** The check cannot go on: the key was refused, or the credits are used up. */
export class VerifyError extends Error {
  constructor(readonly kind: "key" | "credits") {
    super(`email check failed: ${kind}`);
    this.name = "VerifyError";
  }
}

const RESULT: Record<string, EmailCheck> = { ok: "valid", catch_all: "catch_all", unknown: "unknown", invalid: "invalid", disposable: "disposable" };
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function verifyEmail(fetchFn: typeof fetch, key: string, raw: string): Promise<CheckedEmail> {
  const email = raw.trim().toLowerCase();
  if (!LOOKS_LIKE_EMAIL.test(email) || email.length > 254) return { email: raw, status: "invalid", role: false, free: false };
  const q = new URLSearchParams({ api: key, email, timeout: String(TIMEOUT) });
  let response: Response;
  try {
    response = await fetchFn(`${MV_URL}?${q.toString()}`, { method: "GET", headers: { Accept: "application/json" } });
  } catch {
    return { email, status: "unknown", role: false, free: false };
  }
  if (response.status === 401 || response.status === 403) throw new VerifyError("key");
  let json: Record<string, unknown> = {};
  try {
    const parsed = (await response.json()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) json = parsed as Record<string, unknown>;
  } catch {
    json = {};
  }
  const error = typeof json.error === "string" ? json.error.trim() : "";
  if (error) {
    if (/credit/i.test(error)) throw new VerifyError("credits");
    if (/api\s*key|apikey/i.test(error)) throw new VerifyError("key");
    return { email, status: "unknown", role: false, free: false };
  }
  const result = typeof json.result === "string" ? json.result.trim().toLowerCase() : "";
  return { email, status: response.ok ? RESULT[result] ?? "unknown" : "unknown", role: json.role === true, free: json.free === true };
}

/** Each address once (whatever the capitals), in the order given, a few at a time. Stops at a refused key or no credits. */
export async function verifyEmails(fetchFn: typeof fetch, key: string, emails: string[]): Promise<CheckedEmail[]> {
  const seen = new Set<string>();
  const list: string[] = [];
  for (const e of emails) {
    const k = e.trim().toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    list.push(e);
  }
  const out: CheckedEmail[] = [];
  for (let i = 0; i < list.length; i += AT_ONCE) {
    out.push(...(await Promise.all(list.slice(i, i + AT_ONCE).map((e) => verifyEmail(fetchFn, key, e)))));
  }
  return out;
}

/**
 * Our own check on every address (free), then MillionVerifier on the ones it
 * passed, when its key is set. Without MillionVerifier an address that passed
 * our check is "domain_ok": the domain takes mail, the mailbox is not known.
 */
export async function checkEmails(
  fetchFn: typeof fetch, dns: MxResolver, verifyKey: string | null, emails: string[],
  /** Called with how many addresses are about to go to MillionVerifier, before the first is sent. Throwing sends none. */
  pay?: (addresses: number) => Promise<void>,
): Promise<CheckedEmail[]> {
  const own = await ownChecks(emails, dns);
  if (!verifyKey) return own;
  const passed = own.filter((c) => c.status === "domain_ok").map((c) => c.email);
  // Each different address is sent once, so each is paid for once.
  const different = new Set(passed.map((e) => e.trim().toLowerCase())).size;
  if (pay && different > 0) await pay(different);
  const deep = new Map((passed.length ? await verifyEmails(fetchFn, verifyKey, passed) : []).map((c) => [c.email.toLowerCase(), c]));
  return own.map((c) => {
    const d = deep.get(c.email.toLowerCase());
    return d ? { email: c.email, status: d.status, role: c.role || d.role, free: c.free || d.free } : c;
  });
}
