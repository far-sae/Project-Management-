import type { SpendResult } from "../_signroom/host/rateLimit.js";

/**
 * "Contact us" in Settings. A signed-in person writes a subject and a
 * message; it is emailed to the site's support address:
 *
 *   SUPPORT_EMAIL when it is set (a server setting), else the email address of
 *   the site owner account(s) (APP_OWNER_USER_IDS, or VITE_APP_OWNER_USER_IDS
 *   as the page has it), looked up with the service key.
 *
 * It goes out from the platform's own address (as the documents server's
 * mail does, through Resend) with Reply-To set to the person's own address,
 * so answering the email answers them. Five messages an hour for one person.
 */

export type SupportMail = { to: string[]; replyTo: string; subject: string; text: string };

export type SupportDeps = {
  /** SUPPORT_EMAIL. */
  supportEmail: string | undefined;
  /** The site owner accounts. */
  ownerIds: string[];
  emailOf: (userId: string) => Promise<string | null>;
  /** One more message for this person this hour, or how long to wait. */
  spend: (userId: string) => Promise<SpendResult>;
  /** True when the mail was handed over. */
  send: (m: SupportMail) => Promise<boolean>;
};

export type SupportPerson = { userId: string; email: string; name: string };
export type Reply = { status: number; json: unknown };

export const SUPPORT_LIMIT_PER_HOUR = 5;
export const SUBJECT_MAX = 150;
export const MESSAGE_MAX = 5000;
export const SUPPORT_SENT_MESSAGE = "Thank you. We will reply by email.";
export const SUPPORT_UNAVAILABLE_MESSAGE = "Messages cannot be sent from here right now. Please try again later.";
export const SUPPORT_FAILED_MESSAGE = "Your message could not be sent. Please try again in a few minutes.";
export const SUPPORT_BUSY_MESSAGE = "Messages cannot be sent right now. Please try again in a minute.";
export const tooManyMessage = (minutes: number): string => `You have sent ${SUPPORT_LIMIT_PER_HOUR} messages in the last hour. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`;

const ADDRESS = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;
export const isAddress = (v: string): boolean => v.length <= 254 && ADDRESS.test(v);

/** One line: no line breaks or control characters (a subject must not grow headers). */
// eslint-disable-next-line no-control-regex
const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "");
// eslint-disable-next-line no-control-regex
const block = (v: unknown): string => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim() : "");

/** Where support mail goes: SUPPORT_EMAIL, else the site owners' own addresses. Empty when there is nowhere. */
export async function supportTo(d: Pick<SupportDeps, "supportEmail" | "ownerIds" | "emailOf">): Promise<string[]> {
  const set = (d.supportEmail ?? "").trim().toLowerCase();
  if (set && isAddress(set)) return [set];
  const out: string[] = [];
  for (const id of d.ownerIds) {
    try {
      const email = ((await d.emailOf(id)) ?? "").trim().toLowerCase();
      if (email && isAddress(email) && !out.includes(email)) out.push(email);
    } catch {
      /* an owner that cannot be read is skipped */
    }
  }
  return out;
}

/** What the page shows: the support address, only when one is set on purpose. */
export function supportInfo(d: Pick<SupportDeps, "supportEmail">): { email: string | null } {
  const set = (d.supportEmail ?? "").trim().toLowerCase();
  return { email: set && isAddress(set) ? set : null };
}

export async function sendSupport(d: SupportDeps, who: SupportPerson, raw: unknown): Promise<Reply> {
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const subject = oneLine(body.subject, SUBJECT_MAX);
  const message = block(body.message);
  if (!subject) return { status: 400, json: { error: "Write a subject." } };
  if (!message) return { status: 400, json: { error: "Write your message." } };
  if (message.length > MESSAGE_MAX) return { status: 400, json: { error: `The message is too long. Keep it under ${MESSAGE_MAX.toLocaleString("en-GB")} characters.` } };
  const page = oneLine(body.page, 200);
  const organisation = oneLine(body.organization, 120);
  const name = oneLine(who.name, 100) || who.email;

  const to = await supportTo(d);
  if (to.length === 0) return { status: 503, json: { error: SUPPORT_UNAVAILABLE_MESSAGE } };

  const turn = await d.spend(who.userId);
  if (!turn.ok) return turn.unavailable ? { status: 503, json: { error: SUPPORT_BUSY_MESSAGE } } : { status: 429, json: { error: tooManyMessage(turn.minutesLeft) } };

  const text = [
    `From: ${name} <${who.email}>`,
    ...(organisation ? [`Organisation: ${organisation}`] : []),
    ...(page ? [`Page: ${page}`] : []),
    `Account id: ${who.userId}`,
    "",
    message,
    "",
    "Reply to this email to answer them.",
  ].join("\n");
  let sent = false;
  try {
    sent = await d.send({ to, replyTo: who.email, subject: `[Support] ${subject}`, text });
  } catch {
    sent = false;
  }
  if (!sent) return { status: 502, json: { error: SUPPORT_FAILED_MESSAGE } };
  return { status: 200, json: { ok: true, message: SUPPORT_SENT_MESSAGE } };
}
