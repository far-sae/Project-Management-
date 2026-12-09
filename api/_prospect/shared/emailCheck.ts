/**
 * Checking the email of a lead or a company: what the server and the page
 * both know. The check itself is on the server only (../ownCheck.ts, free;
 * ../verify.ts, the deep one). Nothing here holds a key.
 */
import type { CheckedEmail, EmailCheck } from "./types.js";

export const EMAIL_CHECKS: readonly EmailCheck[] = ["valid", "domain_ok", "catch_all", "unknown", "invalid", "disposable"];

/** What a lead or a company keeps of its last check (email_status, email_checked_at, email_checked_address: migration 264). */
export type StoredEmailCheck = {
  status: EmailCheck | null;
  checkedAt: string | null;
  /** The address that was checked, in small letters: a check of another address says nothing about this one. */
  address: string | null;
};

/** A check is used again for this many days. */
export const EMAIL_RECHECK_DAYS = 30;

/** True when the check said an email would bounce: the address does not exist, or is a throw-away one. */
export const emailFails = (status: EmailCheck | null | undefined): boolean => status === "invalid" || status === "disposable";

const addressOf = (email: string | null | undefined): string => String(email ?? "").trim().toLowerCase();

/** The stored check, when it was made for the address the lead or company has now; null otherwise. */
export function currentEmailCheck(email: string | null | undefined, stored: StoredEmailCheck | null | undefined): StoredEmailCheck | null {
  if (!stored || !stored.status || !stored.address) return null;
  const address = addressOf(email);
  return address && address === stored.address ? stored : null;
}

/** True when a check made at `checkedAt` is recent enough to use again. */
export function isFreshEmailCheck(checkedAt: string | Date | null | undefined, now: Date = new Date()): boolean {
  if (!checkedAt) return false;
  const at = new Date(checkedAt).getTime();
  return Number.isFinite(at) && now.getTime() - at < EMAIL_RECHECK_DAYS * 86_400_000;
}

export type EmailBadge = { text: string; tone: "success" | "warning" | "neutral" | "danger"; hint: string };

const NOT_CHECKED: EmailBadge = { text: "Not checked", tone: "neutral", hint: "This email address has not been checked yet." };

/** What a check found, as a short badge and a plain sentence. */
export function emailBadge(check: { status: EmailCheck | null } | null | undefined): EmailBadge {
  switch (check?.status) {
    case "valid":
      return { text: "Verified ✓", tone: "success", hint: "This mailbox exists and takes mail. Safe to write to." };
    case "domain_ok":
      return { text: "Looks right", tone: "neutral", hint: "The address is written the right way and its domain takes mail. The mailbox itself was not asked." };
    case "catch_all":
      return { text: "Cannot be confirmed", tone: "warning", hint: "This domain takes mail for any name, so nobody can tell if this mailbox exists." };
    case "unknown":
      return { text: "Unknown", tone: "neutral", hint: "The check could not tell if this address exists. Try again later." };
    case "invalid":
      return { text: "Invalid", tone: "danger", hint: "This address does not exist. An email to it would bounce." };
    case "disposable":
      return { text: "Throw-away", tone: "danger", hint: "A throw-away address, made to be used once. Nobody reads it for long." };
    default:
      return NOT_CHECKED;
  }
}

// ── kept on the lead or the company (migration 264) ────────────────────────

type Row = Record<string, unknown>;

/** The columns of 264: a request that names them is repeated without them while they are not there. */
export const EMAIL_CHECK_COLUMNS = ["email_status", "email_checked_at", "email_checked_address"] as const;

/** True when the database does not have the email check columns yet (264 not run). */
export const isEmailCheckColumnMissing = (error: { code?: string; message?: string } | null | undefined): boolean => {
  const msg = error?.message ?? "";
  return (error?.code === "PGRST204" || error?.code === "42703" || /column/i.test(msg)) && /email_(status|checked_at|checked_address)/.test(msg);
};

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** A row's stored check, or null when it has none. */
export function storedEmailCheckOf(row: Row): StoredEmailCheck | null {
  const status = (EMAIL_CHECKS as readonly unknown[]).includes(row.email_status) ? (row.email_status as EmailCheck) : null;
  if (!status) return null;
  return { status, checkedAt: str(row.email_checked_at), address: str(row.email_checked_address) };
}

/** A check as the columns of a lead or a company. */
export function emailCheckColumns(check: CheckedEmail, checkedAt: string): Row {
  return { email_status: check.status, email_checked_at: checkedAt, email_checked_address: addressOf(check.email) };
}
