/**
 * Checking a lead's phone number: what the server and the page both know.
 * The check itself (the phone company's look-up of the line type) is on the
 * server only (../phoneLookup.ts). Nothing here holds a key.
 */

/** "valid": a real number. "invalid": not a real number. "unknown": it could not be told. */
export type PhoneStatus = "valid" | "invalid" | "unknown";
export type PhoneLineType = "mobile" | "landline" | "voip" | "toll-free" | "unknown";

export const PHONE_STATUSES: readonly PhoneStatus[] = ["valid", "invalid", "unknown"];
export const PHONE_LINE_TYPES: readonly PhoneLineType[] = ["mobile", "landline", "voip", "toll-free", "unknown"];

/** What a check of one number found. */
export type CheckedPhone = {
  /** The number as it was given. */
  number: string;
  /** The number in international form (+447700900123), or null when it could not be read. */
  e164: string | null;
  status: PhoneStatus;
  lineType: PhoneLineType;
  /** The phone company the number belongs to, when it is known. */
  carrier: string | null;
  /** The country of the number, as two letters ("GB"), when it is known. */
  country: string | null;
  /** When it was checked (ISO). Null: it was not checked (it could not be read, or the check could not be made just now). */
  checkedAt: string | null;
};

/** What a lead keeps of its last check (crm_contacts.phone_*, migration 256). */
export type StoredPhoneCheck = {
  status: PhoneStatus | null;
  lineType: PhoneLineType | null;
  carrier: string | null;
  checkedAt: string | null;
  /** The number that was checked, in international form: a check of another number says nothing about this one. */
  e164: string | null;
};

/** A check is used again for this many days, so the same number is not paid for twice. */
export const PHONE_RECHECK_DAYS = 30;
/** The most numbers one request may check. */
export const PHONE_CHECK_MAX = 100;
/** The column of the CSV of Find leads. */
export const PHONE_CHECK_COLUMN = "Phone check";

/** True when a check made at `checkedAt` is recent enough to use again. */
export function isFreshCheck(checkedAt: string | Date | null | undefined, now: Date = new Date()): boolean {
  if (!checkedAt) return false;
  const at = new Date(checkedAt).getTime();
  return Number.isFinite(at) && now.getTime() - at < PHONE_RECHECK_DAYS * 86_400_000;
}

/**
 * The number in international form, for the look-up, or null when it cannot
 * be read. A number with + or 00 keeps its own country; one written the local
 * way is read as a United Kingdom number (starts with 0) or a United States
 * one (ten digits); any other is not guessed.
 */
export function phoneLookupTarget(raw: string | null | undefined): string | null {
  let s = String(raw ?? "").trim();
  if (!s) return null;
  s = s.replace(/\s*(?:ext\.?|extension|x|#)\s*\d+\s*$/i, "");
  const plus = s.startsWith("+");
  s = s.replace(/\(0\)/g, "");
  let digits = s.replace(/\D/g, "");
  let international = plus;
  if (!plus && digits.startsWith("00")) {
    digits = digits.slice(2);
    international = true;
  }
  if (international) {
    if (digits.startsWith("44")) digits = "44" + digits.slice(2).replace(/^0/, "");
    return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  }
  if (digits.startsWith("0") && (digits.length === 10 || digits.length === 11)) return `+44${digits.slice(1)}`;
  if (digits.length === 10 && /^[2-9]/.test(digits)) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

/** The lead's stored check, when it was made for the number the lead has now; null otherwise. */
export function currentPhoneCheck(phone: string | null | undefined, stored: StoredPhoneCheck | null | undefined): StoredPhoneCheck | null {
  if (!stored || !stored.status || !stored.e164) return null;
  const target = phoneLookupTarget(phone);
  return target && target === stored.e164 ? stored : null;
}

export type PhoneBadge = { text: string; tone: "success" | "warning" | "neutral" | "danger"; hint: string };

const NOT_CHECKED: PhoneBadge = { text: "Not checked", tone: "neutral", hint: "This number has not been checked yet." };

/** What a check found, as a short badge and a plain sentence. */
export function phoneBadge(check: { status: PhoneStatus | null; lineType?: PhoneLineType | null; checkedAt?: string | null; e164?: string | null } | null | undefined): PhoneBadge {
  if (!check || !check.status) return NOT_CHECKED;
  if (check.status === "invalid") return { text: "Invalid", tone: "danger", hint: "This is not a real phone number. A call will not reach anybody." };
  if (check.status === "unknown") {
    if (check.e164 === null) return { text: "Unknown", tone: "neutral", hint: "This number could not be read. Write it with its country code, like +44 20 7946 0958." };
    if (check.checkedAt === null) return { text: "Unknown", tone: "neutral", hint: "The number could not be checked just now. Please try again later." };
    return { text: "Unknown", tone: "neutral", hint: "The check could not tell if this number is real." };
  }
  switch (check.lineType) {
    case "mobile":
      return { text: "Mobile ✓", tone: "success", hint: "A real mobile number. Good for calls and texts." };
    case "landline":
      return { text: "Landline", tone: "neutral", hint: "A real fixed line, often an office. Texts will not reach it." };
    case "voip":
      return { text: "Internet number (VoIP)", tone: "warning", hint: "A real number that works over the internet. It may be a shared or short-term number." };
    case "toll-free":
      return { text: "Toll-free", tone: "neutral", hint: "A free-to-call business line, not a person's own phone." };
    default:
      return { text: "Unknown", tone: "neutral", hint: "The number is real, but the check could not tell what kind of line it is." };
  }
}

// ── kept on the lead (crm_contacts, migration 256) ─────────────────────────

type Row = Record<string, unknown>;

/** The columns of 256: a request that names them is repeated without them while they are not there. */
export const PHONE_CHECK_COLUMNS = ["phone_status", "phone_line_type", "phone_carrier", "phone_checked_at", "phone_checked_e164"] as const;

/** True when the database does not have the phone check columns yet (256 not run). */
export const isPhoneCheckColumnMissing = (error: { code?: string; message?: string } | null | undefined): boolean => {
  const msg = error?.message ?? "";
  return (error?.code === "PGRST204" || error?.code === "42703" || /column/i.test(msg)) && /phone_(status|line_type|carrier|checked_at|checked_e164)/.test(msg);
};

const statusOf = (v: unknown): PhoneStatus | null => (PHONE_STATUSES as readonly unknown[]).includes(v) ? (v as PhoneStatus) : null;
const lineOf = (v: unknown): PhoneLineType | null => (PHONE_LINE_TYPES as readonly unknown[]).includes(v) ? (v as PhoneLineType) : null;
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** A row's stored check, or null when it has none. */
export function storedCheckOf(row: Row): StoredPhoneCheck | null {
  const status = statusOf(row.phone_status);
  if (!status) return null;
  return { status, lineType: lineOf(row.phone_line_type), carrier: str(row.phone_carrier), checkedAt: str(row.phone_checked_at), e164: str(row.phone_checked_e164) };
}

/** A check as the columns of a lead. */
export function phoneCheckColumns(check: CheckedPhone): Row {
  return {
    phone_status: check.status, phone_line_type: check.lineType, phone_carrier: check.carrier,
    phone_checked_at: check.checkedAt, phone_checked_e164: check.e164,
  };
}
