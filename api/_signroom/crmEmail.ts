import { AppError, StoreError } from "./errors.js";
import type { MailDeps } from "./mail.js";
import type { CrmEmailSettings } from "./crmEmailStore.js";
import { setupSentence } from "./setupMessages.js";

export type { CrmEmailSettings };

/**
 * The CRM's email rules (CRM Settings -> Email): the company's sending hours
 * and time zone, and the daily limit of emails to leads. Pure, apart from
 * sendPlan, which reads the settings and today's count.
 *
 * They apply only to emails to LEADS: written on a lead's page, sent by an AI
 * agent, and meeting invites. Invoices, receipts, agreements and codes always
 * go at once and are never held by the limit.
 *
 * Over the limit an email is not refused: it waits for the next day, as an
 * email outside the hours waits for the next opening, and the person is told
 * when it goes. One rule for both, so a busy day never loses an email and the
 * person who writes one always knows when it leaves.
 */

/** The purposes (sr_deliveries.purpose) of emails to leads: the ones the hours and the limit apply to. */
export const LEAD_PURPOSES = ["lead-email", "meeting-invite", "automation"] as const;

export const DEFAULT_CRM_EMAIL_SETTINGS: CrmEmailSettings = {
  defaultMailbox: null,
  signature: "",
  dailyLimit: 200,
  hoursOn: false,
  timeZone: "Europe/London",
  days: [1, 2, 3, 4, 5],
  startHour: 9,
  endHour: 17,
};

export const SIGNATURE_MAX = 2000;
export const DAILY_LIMIT_MAX = 2000;

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A zone this runtime knows. */
export function knownZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone.length < 1 || zone.length > 64) return false;
  if (formatters.has(zone)) return true;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** A zone that cannot be read counts as UTC: an email can be late, never lost. */
const safeZone = (zone: string) => (knownZone(zone) ? zone : "UTC");

/** One formatter per zone: making one is far slower than using it, and the search below uses it hundreds of times. */
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterOf(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", hour: "2-digit", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(zone, f);
  }
  return f;
}

function local(zone: string, at: Date): { weekday: number; hour: number; day: string } {
  const parts = formatterOf(safeZone(zone)).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { weekday: WEEKDAYS.indexOf(part("weekday")) + 1, hour: Number(part("hour")) % 24, day: `${part("year")}-${part("month")}-${part("day")}` };
}

/** Emails to leads may go out now. Always true while the hours are switched off. */
export function hoursOpen(s: CrmEmailSettings, at: Date): boolean {
  if (!s.hoursOn) return true;
  const { weekday, hour } = local(s.timeZone, at);
  return s.days.includes(weekday) && hour >= s.startHour && hour < s.endHour;
}

const QUARTER_MS = 15 * 60_000;
const LOOK_AHEAD = 8 * 96;

/** The first moment at or after `at` when emails to leads may go: quarter-hour steps (every zone's offset is a multiple), up to eight days. */
export function nextAllowed(s: CrmEmailSettings, at: Date): Date {
  if (hoursOpen(s, at)) return at;
  let t = Math.ceil(at.getTime() / QUARTER_MS) * QUARTER_MS;
  for (let i = 0; i < LOOK_AHEAD; i++, t += QUARTER_MS) if (hoursOpen(s, new Date(t))) return new Date(t);
  return new Date(t);
}

/** The first moment of the company's next day (local midnight), after `at`. */
export function nextDayStart(zone: string, at: Date): Date {
  const today = local(zone, at).day;
  let t = Math.ceil((at.getTime() + 1) / QUARTER_MS) * QUARTER_MS;
  for (let i = 0; i < 2 * 96 && local(zone, new Date(t)).day === today; i++) t += QUARTER_MS;
  return new Date(t);
}

/** The first moment of the company's current day (local midnight), at or before `at`. */
export function dayStart(zone: string, at: Date): Date {
  const today = local(zone, at).day;
  let t = Math.floor(at.getTime() / QUARTER_MS) * QUARTER_MS;
  while (local(zone, new Date(t - QUARTER_MS)).day === today) t -= QUARTER_MS;
  return new Date(t);
}

/** "Monday at 09:00 (Europe/London)"; with the date when it is six days or more away. */
export function goesWords(at: Date, zone: string, now: Date = new Date()): string {
  const z = safeZone(zone);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: z, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const far = at.getTime() - now.getTime() >= 6 * 86_400_000;
  return `${part("weekday")}${far ? ` ${part("day")} ${part("month")}` : ""} at ${part("hour")}:${part("minute")} (${z})`;
}

export type SendPlan = { now: true } | { now: false; at: string; why: "hours" | "limit"; words: string };

/** What the confirm step says. */
export function planSentence(plan: SendPlan): string {
  if (plan.now) return "It goes now.";
  const when = `It goes on ${plan.words}.`;
  return plan.why === "limit" ? `Today's limit of emails to leads is reached. ${when}` : when;
}

/** The workspace's settings, or the defaults. Before migration 244 (no table) the defaults apply; any other failure is thrown. */
export async function crmEmailSettings(d: Pick<MailDeps, "store">, workspaceId: string): Promise<CrmEmailSettings> {
  try {
    return (await d.store.getCrmEmailSettings(workspaceId)) ?? { ...DEFAULT_CRM_EMAIL_SETTINGS };
  } catch (e) {
    if (e instanceof StoreError && setupSentence(e.message)) return { ...DEFAULT_CRM_EMAIL_SETTINGS };
    throw e;
  }
}

/**
 * When an email to a lead of this workspace may go: now, or at `at` (outside
 * the sending hours; or today's limit is reached, and then the next day's
 * first allowed time). Emails to leads already sent today (in the company's
 * time zone) count, whichever way they went.
 */
export async function sendPlan(d: Pick<MailDeps, "store" | "now">, workspaceId: string, now: Date = d.now ? d.now() : new Date()): Promise<SendPlan> {
  const s = await crmEmailSettings(d, workspaceId);
  const sent = await d.store.countCrmSends(workspaceId, LEAD_PURPOSES, dayStart(s.timeZone, now).toISOString());
  if (sent >= s.dailyLimit) {
    const at = nextAllowed(s, nextDayStart(s.timeZone, now));
    return { now: false, why: "limit", at: at.toISOString(), words: goesWords(at, s.timeZone, now) };
  }
  if (!hoursOpen(s, now)) {
    const at = nextAllowed(s, now);
    return { now: false, why: "hours", at: at.toISOString(), words: goesWords(at, s.timeZone, now) };
  }
  return { now: true };
}

const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : null);

/**
 * A save of the settings, on top of `current`: only the fields given change.
 * Throws AppError(400) with a plain sentence for anything it cannot keep. The
 * default mailbox is not set here (crmMailboxes.ts checks it exists).
 */
export function parseCrmEmailSettings(body: Record<string, unknown>, current: CrmEmailSettings): CrmEmailSettings {
  const next: CrmEmailSettings = { ...current, days: [...current.days] };
  if (body.signature !== undefined) {
    const signature = typeof body.signature === "string" ? body.signature.replace(/\r\n?/g, "\n").replace(/[^\S\n]+$/gm, "").trim() : "";
    if (signature.length > SIGNATURE_MAX) throw new AppError(`Keep the signature to ${SIGNATURE_MAX.toLocaleString("en-GB")} characters.`);
    next.signature = signature;
  }
  if (body.dailyLimit !== undefined) {
    const n = int(body.dailyLimit);
    if (n === null || n < 1 || n > DAILY_LIMIT_MAX) throw new AppError(`The daily limit must be between 1 and ${DAILY_LIMIT_MAX.toLocaleString("en-GB")}.`);
    next.dailyLimit = n;
  }
  if (body.hoursOn !== undefined) next.hoursOn = body.hoursOn === true;
  if (body.timeZone !== undefined) {
    if (!knownZone(body.timeZone)) throw new AppError("Choose a time zone from the list.");
    next.timeZone = body.timeZone;
  }
  if (body.days !== undefined) {
    const days = Array.isArray(body.days) ? [...new Set(body.days.map(int).filter((n): n is number => n !== null && n >= 1 && n <= 7))].sort() : [];
    if (!days.length) throw new AppError("Choose at least one day.");
    next.days = days;
  }
  for (const key of ["startHour", "endHour"] as const) {
    if (body[key] === undefined) continue;
    const n = int(body[key]);
    if (n === null || n < 0 || n > 24) throw new AppError("Choose the sending hours from the lists.");
    next[key] = n;
  }
  if (next.startHour > 23 || next.endHour < 1 || next.endHour <= next.startHour) throw new AppError("The sending hours must end after they start.");
  return next;
}

/**
 * The purposes that never carry the signature: codes and tests, which are the
 * app's, not the company's, and the note a person gets about their own
 * booking (booking-note: it goes to a colleague, not to a customer).
 */
export const UNSIGNED_PURPOSES = ["otp", "billing-otp", "test", "booking-note"];

/** The signature as it goes under the words of an email's page version. */
export function signatureHtml(signature: string): string {
  const esc = signature.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<p style="margin:16px 0 0;white-space:pre-line;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#374151">${esc.replace(/\n/g, "<br>")}</p>`;
}

/** The page version with the signature added at the end of its body. */
export function signHtml(html: string, signature: string): string {
  const block = signatureHtml(signature);
  const at = html.toLowerCase().lastIndexOf("</body>");
  return at === -1 ? html + block : html.slice(0, at) + block + html.slice(at);
}
