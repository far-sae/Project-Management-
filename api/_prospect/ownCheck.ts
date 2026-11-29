import { promises as nodeDns } from "node:dns";
import type { CheckedEmail } from "./shared/types.js";

/**
 * Our own email check: free, and always on.
 *
 *  1. The address is written right.
 *  2. Its domain takes mail: an MX record, or an A record when there is no MX
 *     (RFC 5321 5.1). A "null MX" (RFC 7505) means the domain takes no mail.
 *  3. It is not a throw-away address.
 *  4. A shared address (info@, sales@) and a free mailbox (gmail) are marked.
 *
 * It does not ask the mail server whether the mailbox itself exists: servers
 * blocklist the addresses that knock like that, and those would be the ones
 * this app sends from. MillionVerifier does that part when it is set up
 * (verify.ts). A lookup that fails says "unknown", never "invalid".
 */

export type MxResolver = {
  mx(domain: string): Promise<Array<{ exchange: string; priority: number }>>;
  a(domain: string): Promise<string[]>;
};

export const systemResolver: MxResolver = {
  mx: (domain) => nodeDns.resolveMx(domain),
  a: (domain) => nodeDns.resolve4(domain),
};

const EMAIL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Throw-away mail services. */
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "sharklasers.com", "grr.la", "10minutemail.com", "10minutemail.net",
  "tempmail.com", "temp-mail.org", "tempmail.net", "yopmail.com", "yopmail.net", "trashmail.com", "trashmail.de", "getnada.com",
  "dispostable.com", "maildrop.cc", "throwawaymail.com", "fakeinbox.com", "mintemail.com", "mohmal.com", "emailondeck.com",
  "mailnesia.com", "spamgourmet.com", "tempinbox.com", "discard.email", "mailcatch.com", "moakt.com", "tempr.email", "burnermail.io",
]);

/** The start of a shared address that no one person reads. */
const ROLE = new Set([
  "info", "sales", "admin", "administrator", "support", "contact", "hello", "office", "enquiries", "enquiry", "help", "team",
  "noreply", "no-reply", "billing", "accounts", "hr", "jobs", "careers", "marketing", "reception", "mail", "webmaster", "service",
]);

/** Free mailboxes: a person, not a company. */
const FREE = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "hotmail.com", "hotmail.co.uk", "outlook.com", "live.com", "live.co.uk",
  "msn.com", "icloud.com", "me.com", "aol.com", "protonmail.com", "proton.me", "gmx.com", "mail.com", "yandex.com", "zoho.com",
]);

type DomainAnswer = "takes_mail" | "no_mail" | "unknown";

const NO_RECORD = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);
const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "");

async function domainTakesMail(domain: string, dns: MxResolver): Promise<DomainAnswer> {
  try {
    const records = await dns.mx(domain);
    if (records.length === 0) return "no_mail";
    // A "null MX" (one record with no host, or "."): the domain says it takes no mail.
    if (records.every((r) => r.exchange === "" || r.exchange === ".")) return "no_mail";
    return "takes_mail";
  } catch (e) {
    if (!NO_RECORD.has(codeOf(e))) return "unknown";
  }
  try {
    return (await dns.a(domain)).length > 0 ? "takes_mail" : "no_mail";
  } catch (e) {
    return NO_RECORD.has(codeOf(e)) ? "no_mail" : "unknown";
  }
}

function shape(raw: string): { email: string; local: string; domain: string } | null {
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) return null;
  const at = email.lastIndexOf("@");
  const local = email.slice(0, at);
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
  return { email, local, domain: email.slice(at + 1) };
}

export async function ownCheck(raw: string, dns: MxResolver = systemResolver, cache = new Map<string, Promise<DomainAnswer>>()): Promise<CheckedEmail> {
  const parts = shape(raw);
  if (!parts) return { email: raw.trim(), status: "invalid", role: false, free: false };
  const { email, local, domain } = parts;
  const role = ROLE.has(local.split("+")[0]!);
  const free = FREE.has(domain);
  if (DISPOSABLE.has(domain)) return { email, status: "disposable", role, free };
  let answer = cache.get(domain);
  if (!answer) {
    answer = domainTakesMail(domain, dns);
    cache.set(domain, answer);
  }
  const takes = await answer;
  return { email, status: takes === "takes_mail" ? "domain_ok" : takes === "no_mail" ? "invalid" : "unknown", role, free };
}

/** Each address once (whatever the capitals), in the order given; each domain looked up once. */
export async function ownChecks(emails: string[], dns: MxResolver = systemResolver): Promise<CheckedEmail[]> {
  const seen = new Set<string>();
  const list = emails.filter((e) => {
    const k = e.trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const cache = new Map<string, Promise<DomainAnswer>>();
  return Promise.all(list.map((e) => ownCheck(e, dns, cache)));
}
