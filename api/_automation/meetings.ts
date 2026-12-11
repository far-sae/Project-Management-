import { AppError, StoreError } from "../_signroom/errors.js";
import { sendMail } from "../_signroom/mail.js";
import { isUuid } from "../_signroom/validate.js";
import { leadAddress } from "./actions.js";
import { notEmailedSentence } from "./suppression.js";
import { currentWorkspace, type SignedInUser } from "./context.js";
import { nowOf, type AutoDeps } from "./deps.js";
import { planSentence, sendPlan } from "../_signroom/crmEmail.js";
import { chosenMailbox, sendFailure, type SendingContext } from "./leadEmail.js";
import type { Lead } from "./store.js";

/**
 * Emailing the link of a meeting to the lead it is with.
 *
 * A meeting with a lead (crm_meetings, migration 221) is made in the browser:
 * its room and its link come from the call server. This route only sends the
 * email. What it sends is read from the database, never from the request: the
 * meeting of this workspace, and the lead's own address from the CRM. So it
 * cannot be used to write to anybody else, or to send any other link.
 *
 * The person may write the subject and the words themselves (`subject`,
 * `body`). Their words open the email in place of the usual greeting; the
 * meeting, its time and the Join link are always added under them by this
 * server, so whatever is written, the only link the email carries as a link
 * is the meeting's own.
 *
 * It goes out through the documents server's sendMail: the workspace's own
 * mailbox when one is connected, else the app's sender, with the same limits
 * and the same delivery log as every other email of the workspace.
 */

export const MEETING_INVITE_PURPOSE = "meeting-invite";
export const MEETING_NOT_FOUND_MESSAGE = "This meeting was not found.";
export const NO_ADDRESS_MESSAGE = "This lead has no email address. Add one on the lead, or copy the link and send it yourself.";
export const INVITE_NOT_SENT_MESSAGE = "The invite could not be emailed from here. Copy the link and send it yourself.";
const NO_LEAD_MESSAGE = "This meeting is not with a lead, so there is nobody to email. Copy the link and send it yourself.";
const BAD_LINK_MESSAGE = "This meeting has no link that can be sent. Make the meeting again.";

/** The only links this route ever sends: the join page of this app. */
const JOIN_LINK = /^https:\/\/taskcalendar\.co\.uk\/join\/[A-Za-z0-9_.-]{20,4096}$/;
/** True for a link this server may email: the join page of this app and nothing else. */
export const isJoinLink = (url: string): boolean => JOIN_LINK.test(url);

/**
 * "Wednesday 2 December 2026, 15:00 (Europe/London)": the start in the
 * organiser's own time zone, with the zone named, because the person invited
 * may be in another one. A zone that is not one gives the time in UTC.
 */
export function whenWords(startsAt: string, timeZone: unknown): string {
  const at = new Date(startsAt);
  const words = (zone: string): string => {
    const part = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(at);
    const get = (type: string): string => part.find((p) => p.type === type)?.value ?? "";
    return `${get("weekday")} ${get("day")} ${get("month")} ${get("year")}, ${get("hour")}:${get("minute")} (${zone})`;
  };
  if (typeof timeZone === "string" && timeZone.length <= 64) {
    try {
      return words(timeZone);
    } catch {
      // Not a time zone: fall through to UTC.
    }
  }
  return words("UTC");
}

/** The short links of meetings: /m/abc-defg-hij, like a meeting link of Google Meet. */
const SHORT_CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
export const MEETING_SITE = "https://taskcalendar.co.uk";

/** The link the email gives: the short one when the meeting has a code, else the long one. */
export const meetingLink = (m: { shortCode?: string | null; joinUrl: string }): string =>
  m.shortCode && SHORT_CODE.test(m.shortCode) ? `${MEETING_SITE}/m/${m.shortCode}` : m.joinUrl;

/**
 * "Wednesday 2 December 2026 · 15:00 – 15:30 (Europe/London)": the day, when it
 * starts and when it ends, in the organiser's zone (UTC for a zone that is not one).
 */
export function timeRange(startsAt: string, minutes: number, timeZone: unknown): string {
  const start = new Date(startsAt);
  const end = new Date(start.getTime() + Math.max(1, minutes) * 60_000);
  const words = (zone: string): string => {
    const day = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).formatToParts(start);
    const get = (type: string): string => day.find((p) => p.type === type)?.value ?? "";
    const clock = (at: Date): string => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
    return `${get("weekday")} ${get("day")} ${get("month")} ${get("year")} · ${clock(start)} – ${clock(end)} (${zone})`;
  };
  if (typeof timeZone === "string" && timeZone.length <= 64) {
    try {
      return words(timeZone);
    } catch {
      // Not a time zone: fall through to UTC.
    }
  }
  return words("UTC");
}

export type InviteWords = {
  firstName: string; from: string; title: string; when: string; joinUrl: string; message: string;
  /** The person's own words. When there are any they open the email, in place of the greeting and "has invited you". */
  body?: string;
};

/** The longest subject and words of an invite somebody wrote themselves: the same as an email to a lead. */
export const INVITE_SUBJECT_MAX = 200;
export const INVITE_BODY_MAX = 20000;

/** "elena" → "Elena": a greeting starts with a capital. */
const greetName = (name: string): string => (name ? name.charAt(0).toUpperCase() + name.slice(1) : "");

/** The email, as plain text. */
export function inviteText(p: InviteWords): string {
  const name = greetName(p.firstName);
  const opening = p.body ? [p.body] : [name ? `Hi ${name},` : "Hi,", "", `${p.from} has invited you to a video meeting.`];
  const lines = [
    ...opening,
    "",
    p.title,
    p.when,
    "",
    `Join the meeting: ${p.joinUrl}`,
  ];
  if (p.message) lines.push("", p.message);
  lines.push("", "No app or account needed: open the link, type your name, and the host will let you in.");
  return lines.join("\n");
}

const esc = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The email as a page: the meeting in a card, and a Join meeting button. Every word is escaped. */
export function inviteHtml(p: InviteWords): string {
  const name = greetName(p.firstName);
  const url = esc(p.joinUrl);
  const message = p.message
    ? `<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1f2937">${esc(p.message).replace(/\r\n|\r|\n/g, "<br>")}</p>`
    : "";
  const opening = p.body
    ? `<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1f2937">${esc(p.body).replace(/\r\n|\r|\n/g, "<br>")}</p>`
    : `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#1f2937">${name ? `Hi ${esc(name)},` : "Hi,"}</p>
<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1f2937">${esc(p.from)} has invited you to a video meeting.</p>`;
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f3f4f6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;font-family:Arial,Helvetica,sans-serif">
<tr><td style="padding:28px 28px 8px">
${opening}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:10px;background:#f9fafb">
<tr><td style="padding:16px 18px">
<p style="margin:0 0 6px;font-size:17px;font-weight:bold;color:#111827">${esc(p.title)}</p>
<p style="margin:0;font-size:14px;color:#4b5563">${esc(p.when)}</p>
</td></tr></table>
</td></tr>
<tr><td style="padding:20px 28px 8px">
${message}<a href="${url}" style="display:inline-block;background:#1a73e8;color:#ffffff;text-decoration:none;font-size:15px;font-weight:bold;padding:12px 26px;border-radius:8px">Join meeting</a>
<p style="margin:14px 0 0;font-size:13px;color:#6b7280">Or open: <a href="${url}" style="color:#1a73e8">${url}</a></p>
</td></tr>
<tr><td style="padding:18px 28px 26px">
<p style="margin:0;font-size:12px;line-height:1.5;color:#6b7280">No app or account needed: open the link, type your name, and the host will let you in.</p>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
}

/** One line of plain words. */
const oneLine = (value: string, max: number): string => value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export const MEETING_TOO_SOON_MESSAGE = "The meeting starts before your sending hours open, so the invite can't wait. Copy the link and send it yourself.";

export type InviteResult = { sentTo: string; queued?: true; at?: string; when?: string };

export async function sendMeetingInvite(deps: AutoDeps, user: SignedInUser, id: string, body: Record<string, unknown>): Promise<InviteResult> {
  const ctx = await currentWorkspace(deps.store, user);
  const meeting = isUuid(id) ? await deps.store.getMeeting(ctx.workspaceId, id) : null;
  if (!meeting || meeting.cancelledAt) throw new AppError(MEETING_NOT_FOUND_MESSAGE, 404);
  if (!JOIN_LINK.test(meeting.joinUrl)) throw new AppError(BAD_LINK_MESSAGE);
  if (!meeting.contactId) throw new AppError(NO_LEAD_MESSAGE);
  const lead = await deps.store.getLead(ctx.workspaceId, meeting.contactId);
  const to = lead ? leadAddress(lead) : null;
  if (!lead || !to) throw new AppError(NO_ADDRESS_MESSAGE);
  const blocked = await deps.store.emailSuppressed(ctx.organizationId, to);
  if (blocked) throw new AppError(`${notEmailedSentence(blocked, "the invite was not emailed")} You can also copy the link and send it another way.`);
  if (!deps.mail) throw new AppError(INVITE_NOT_SENT_MESSAGE, 503);

  // The person's own subject (one line: a line break could start a header of its own) and words.
  const subject = typeof body.subject === "string" ? oneLine(body.subject, INVITE_SUBJECT_MAX) : "";
  const words = typeof body.body === "string" ? body.body.replace(/\r\n/g, "\n").trim() : "";
  if (words.length > INVITE_BODY_MAX) throw new AppError(`Keep the email to ${INVITE_BODY_MAX.toLocaleString("en-GB")} characters.`);
  const details = {
    timeZone: typeof body.timeZone === "string" ? body.timeZone.slice(0, 64) : "",
    message: typeof body.message === "string" ? body.message.replace(/\r\n/g, "\n").trim().slice(0, 2000) : "",
  };
  const fromMailbox = chosenMailbox(body.fromMailbox);
  // Outside the sending hours, or over today's limit: it waits, but never past the start of the meeting.
  const plan = await sendPlan(deps.mail, ctx.workspaceId, nowOf(deps));
  if (!plan.now) {
    if (Date.parse(plan.at) >= Date.parse(meeting.startsAt)) throw new AppError(MEETING_TOO_SOON_MESSAGE);
    await deps.store.queueCrmEmail({
      organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, contactId: lead.id, userId: user.id,
      kind: "meeting-invite", meetingId: meeting.id, subject, body: words, details, fromMailbox: fromMailbox ?? null, dueAt: plan.at,
    });
    return { sentTo: to, queued: true, at: plan.at, when: planSentence(plan) };
  }
  return deliverMeetingInvite(deps, ctx, meeting, lead, user.id, { ...details, subject, body: words, fromMailbox });
}

/** Emails one meeting's invite now and records it: the steps of "send now" and of a queued invite whose time has come. */
export async function deliverMeetingInvite(
  deps: AutoDeps,
  ctx: SendingContext,
  meeting: NonNullable<Awaited<ReturnType<AutoDeps["store"]["getMeeting"]>>>,
  lead: Lead,
  userId: string,
  opts: { timeZone: unknown; message: string; subject?: string; body?: string; fromMailbox?: string },
): Promise<InviteResult> {
  const to = leadAddress(lead);
  if (!to) throw new AppError(NO_ADDRESS_MESSAGE);
  if (!deps.mail) throw new AppError(INVITE_NOT_SENT_MESSAGE, 503);
  const title = oneLine(meeting.title, 150) || "Meeting";
  const when = whenWords(meeting.startsAt, opts.timeZone);
  const range = timeRange(meeting.startsAt, meeting.durationMinutes, opts.timeZone);
  const link = meetingLink(meeting);
  const message = opts.message;
  const ownWords = (opts.body ?? "").trim();
  const ownSubject = oneLine(opts.subject ?? "", INVITE_SUBJECT_MAX);
  try {
    // The documents server's own row for this workspace (same id): its sender name and mailboxes.
    const sender = await deps.mail.store.ensureWorkspace(ctx.workspaceId, ctx.name, userId);
    await sendMail(deps.mail, sender, {
      to,
      subject: ownSubject || `Invitation: ${title}, ${when}`,
      ...(() => {
        const words: InviteWords = { firstName: oneLine(lead.firstName ?? "", 80), from: oneLine(sender.senderName || sender.name || ctx.name, 120), title, when: range, joinUrl: link, message, body: ownWords };
        return { text: inviteText(words), html: inviteHtml(words) };
      })(),
      purpose: MEETING_INVITE_PURPOSE,
      lead: true,
      ...(opts.fromMailbox ? { fromMailbox: opts.fromMailbox } : {}),
    });
  } catch (e) {
    // The status or the name only: the text of a mail failure can carry the address.
    console.error("[automation] meeting invite not sent", e instanceof AppError ? e.status : e instanceof Error ? e.name : "unknown");
    throw sendFailure(e, INVITE_NOT_SENT_MESSAGE);
  }

  // The email is out. Bookkeeping after that must never make it look unsent.
  try {
    await deps.store.markMeetingInvited(ctx.workspaceId, meeting.id, to, nowOf(deps).toISOString());
    await deps.store.logActivity(lead, {
      type: "meeting", description: `Meeting invite sent: “${title}”, ${when}${ownWords ? `\n\n${ownWords.slice(0, 4000)}` : ""}`, contactId: lead.id, companyId: lead.companyId, dealId: null,
      metadata: { source: "meeting-invite", meetingId: meeting.id, startsAt: meeting.startsAt }, userId,
    });
  } catch (e) {
    console.error("[automation] sent meeting invite not recorded", e instanceof Error ? e.name : "unknown");
  }
  return { sentTo: to };
}
