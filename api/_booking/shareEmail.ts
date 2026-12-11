import { AppError } from "../_signroom/errors.js";
import { planSentence, sendPlan } from "../_signroom/crmEmail.js";
import { canSend, platformSenderName, sendMail, workspaceSenderName } from "../_signroom/mail.js";
import { isUuid } from "../_signroom/validate.js";
import { leadAddress } from "../_automation/actions.js";
import { currentWorkspace, type SignedInUser } from "../_automation/context.js";
import { nowOf, type AutoDeps } from "../_automation/deps.js";
import { optOutFooter } from "../_automation/email.js";
import { chosenMailbox, deliverLeadEmail, LEAD_EMAIL_NOT_SENT_MESSAGE, LEAD_EMAIL_PURPOSE } from "../_automation/leadEmail.js";
import type { Lead } from "../_automation/store.js";
import type { SuppressionReason } from "../_automation/suppression.js";
import { bookingOpenFor } from "./shared/access.js";
import {
  fillShare, isAddress, shareProblem, SHARE_AT_ONCE_MAX, SHARE_SUBJECT_MAX, SHARE_TYPED_MAX,
  type LeftOutWhy, type ShareCheck, type ShareResult, type ShareSender,
} from "./shared/share.js";
import { bookingPath } from "./shared/types.js";
import type { BookingEvent, HostAccess } from "./store.js";

/**
 * "Email this link" on the Booking page: the person's own booking link, sent
 * from the CRM's mailbox to a few people at once.
 *
 *   GET  booking-link/sender   who sends, and what this person may do
 *   POST booking-link/check    who of these addresses would be left out, and when it goes
 *   POST booking-link/send     send it (after the window's own "Yes, send")
 *
 * It lives on the automation server (every function slot is in use), because
 * an email to a lead is that server's: each person here gets a normal email
 * to a lead, through the very same steps (leadEmail.ts): the CRM mailbox
 * chosen in From, else the default one, else the app's sender; the sending
 * hours and the day's limit of emails to leads; the do-not-email list; the
 * workspace's sending limits; the lead's timeline; the answer in the CRM
 * inbox. Somebody who is not a lead yet gets the same email from the same
 * mailbox with the same checks; no lead is made for them (the booking page
 * makes one when they book, and finds it again by the address).
 *
 * What is never taken from the browser: the link (it is the sender's own
 * page, read here), a lead's address (read from the CRM), and who is sending.
 * Each person gets an email of their own: nobody sees anybody else's address.
 * Nothing is sent to more than SHARE_AT_ONCE_MAX people; more is a campaign
 * of the Email page, which the window hands over to and which has its own
 * approval.
 */

/** What this needs of the Booking page's own store (api/automation.ts builds it; a test hands in a few lines). */
export type ShareBooking = {
  /** The site's own address, for the link. */
  site: string;
  /** The person's own page in a workspace, or null. */
  page(workspaceId: string, userId: string): Promise<{ id: string; slug: string; enabled: boolean } | null>;
  /** Who the person is in the organisation, and what the owner chose for them (Booking, the CRM, the Email button). */
  access(organizationId: string, userId: string): Promise<HostAccess>;
  /** The workspace's lead with this address, or null. */
  leadByEmail(workspaceId: string, email: string): Promise<{ id: string } | null>;
  /** The addresses among these that are on the organisation's do-not-email list, with the reason. */
  suppressed(organizationId: string, emails: string[]): Promise<Map<string, SuppressionReason>>;
  /** The addresses among these of people who asked to be deleted (the do-not-contact list). */
  doNotContact(organizationId: string, emails: string[]): Promise<Set<string>>;
  /** One line for the Activity tab. */
  logEvent(event: BookingEvent): Promise<void>;
};

export const SHARE_NOT_HERE_MESSAGE = "The link cannot be emailed from here right now. Copy it and send it yourself.";
export const BOOKING_CLOSED_MESSAGE = "Booking is switched off for you. Ask the owner of your team.";
export const LEAD_EMAIL_CLOSED_MESSAGE = "Emailing leads is switched off for you. Copy the link and send it yourself, or ask the owner of your team.";
export const PAGE_OFF_MESSAGE = "Your booking page is off. Switch it on and save it before you send the link.";
export const NOBODY_MESSAGE = "Choose at least one person to email.";
export const tooManyMessage = (): string => `That is more than ${SHARE_AT_ONCE_MAX} people. Send it as a campaign from the Email page.`;
const STRANGERS_CANNOT_WAIT = "An email to somebody who is not a lead yet cannot wait. Send it to them again then.";

type Who = Awaited<ReturnType<typeof currentWorkspace>>;
type Rights = { booking: boolean; email: boolean; pickLeads: boolean };

function bookingOf(deps: AutoDeps): ShareBooking {
  if (!deps.booking) throw new AppError(SHARE_NOT_HERE_MESSAGE, 503);
  return deps.booking;
}

/** What the owner left open for this person: Booking itself, the Email button of a lead, and the CRM (its leads). */
async function rightsOf(booking: ShareBooking, ctx: Who): Promise<Rights> {
  const access = await booking.access(ctx.organizationId, ctx.userId);
  const owner = access.role === "owner";
  return {
    booking: bookingOpenFor(access),
    email: owner || access.rows.crm_lead_email !== "off",
    pickLeads: owner || access.rows.crm !== "off",
  };
}

async function linkOf(booking: ShareBooking, ctx: Who): Promise<{ pageId: string; link: string } | null> {
  const page = await booking.page(ctx.workspaceId, ctx.userId);
  return page && page.enabled && page.slug ? { pageId: page.id, link: `${booking.site}${bookingPath(page.slug)}` } : null;
}

/** GET booking-link/sender: what the Share box and the window say before anything is pressed. Refuses nobody of the workspace: it says what is closed. */
export async function shareSender(deps: AutoDeps, user: SignedInUser): Promise<ShareSender> {
  const ctx = await currentWorkspace(deps.store, user);
  const booking = bookingOf(deps);
  const [rights, page] = await Promise.all([rightsOf(booking, ctx), linkOf(booking, ctx)]);
  let name = ctx.name;
  let app: ShareSender["app"] = null;
  if (deps.mail) {
    // The documents server's own row for this workspace (same id): its sender name and reply address.
    const sender = await deps.mail.store.ensureWorkspace(ctx.workspaceId, ctx.name, user.id);
    name = workspaceSenderName(sender);
    if (canSend(deps.mail) && deps.mail.from) app = { address: deps.mail.from, name: await platformSenderName(deps.mail, sender), replyTo: isAddress(sender.replyTo) ? sender.replyTo : null };
  }
  return {
    name,
    app,
    mailboxes: Boolean(deps.mail?.key),
    link: rights.booking ? (page?.link ?? null) : null,
    canEmail: rights.booking && rights.email,
    canPickLeads: rights.pickLeads,
    atOnce: SHARE_AT_ONCE_MAX,
  };
}

/** The addresses of a request, each once, in small letters; what is not an address is dropped. */
function addressesOf(v: unknown, most: number): string[] {
  const seen = new Set<string>();
  for (const each of Array.isArray(v) ? v.slice(0, most * 2) : []) {
    const address = typeof each === "string" ? each.trim().toLowerCase() : "";
    if (isAddress(address) && seen.size < most) seen.add(address);
  }
  return [...seen];
}

/** Who must not be written to, by address: the do-not-email list (with its reason) and the people who asked to be deleted. */
async function leftOutOf(booking: ShareBooking, organizationId: string, emails: string[]): Promise<Map<string, LeftOutWhy>> {
  const out = new Map<string, LeftOutWhy>();
  if (emails.length === 0) return out;
  const [listed, gone] = await Promise.all([booking.suppressed(organizationId, emails), booking.doNotContact(organizationId, emails)]);
  for (const email of emails) {
    const why = listed.get(email);
    if (why) out.set(email, why);
    else if (gone.has(email)) out.set(email, "do_not_contact");
  }
  return out;
}

async function refuseUnlessMaySend(booking: ShareBooking, ctx: Who): Promise<Rights> {
  const rights = await rightsOf(booking, ctx);
  if (!rights.booking) throw new AppError(BOOKING_CLOSED_MESSAGE, 403);
  if (!rights.email) throw new AppError(LEAD_EMAIL_CLOSED_MESSAGE, 403);
  return rights;
}

/** POST booking-link/check: who of these addresses would be left out, and whether an email to a lead goes now. Sends nothing. */
export async function checkShare(deps: AutoDeps, user: SignedInUser, body: Record<string, unknown>): Promise<ShareCheck> {
  const ctx = await currentWorkspace(deps.store, user);
  const booking = bookingOf(deps);
  await refuseUnlessMaySend(booking, ctx);
  const emails = addressesOf(body.emails, SHARE_TYPED_MAX);
  const out = await leftOutOf(booking, ctx.organizationId, emails);
  const plan = deps.mail ? await sendPlan(deps.mail, ctx.workspaceId, nowOf(deps)) : ({ now: true } as const);
  return {
    leftOut: emails.flatMap((email) => { const why = out.get(email); return why ? [{ email, why }] : []; }),
    now: plan.now,
    when: plan.now ? "" : planSentence(plan),
  };
}

type Person = { email: string; lead: Lead | null };

/** POST booking-link/send: one email of their own to each person, after the window's "Yes, send". */
export async function sendShare(deps: AutoDeps, user: SignedInUser, body: Record<string, unknown>): Promise<ShareResult> {
  const ctx = await currentWorkspace(deps.store, user);
  const booking = bookingOf(deps);
  const rights = await refuseUnlessMaySend(booking, ctx);
  const page = await linkOf(booking, ctx);
  if (!page) throw new AppError(PAGE_OFF_MESSAGE, 409);

  // A subject is one line: a line break in it could start a header of its own.
  const subject = typeof body.subject === "string" ? body.subject.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, SHARE_SUBJECT_MAX) : "";
  const text = typeof body.body === "string" ? body.body.replace(/\r\n?/g, "\n").trim() : "";
  const problem = shareProblem(subject, text);
  if (problem) throw new AppError(problem);

  // Who: the leads picked (read from the CRM, of this workspace only), then the addresses typed. A typed address
  // that is a lead of the workspace is that lead. Refused before anything is read when it is plainly too many.
  const ids = [...new Set((Array.isArray(body.leadIds) ? body.leadIds : []).filter((id): id is string => typeof id === "string" && isUuid(id)))];
  const typed = addressesOf(body.emails, SHARE_AT_ONCE_MAX + 1);
  if (ids.length > SHARE_AT_ONCE_MAX || typed.length > SHARE_AT_ONCE_MAX) throw new AppError(tooManyMessage());
  const people = new Map<string, Person>();
  const leftOut: ShareResult["leftOut"] = [];
  for (const id of rights.pickLeads ? ids : []) {
    const lead = await deps.store.getLead(ctx.workspaceId, id);
    if (!lead) continue;
    const email = leadAddress(lead);
    if (!email) leftOut.push({ email: "", why: "no_address" });
    else if (!people.has(email)) people.set(email, { email, lead });
  }
  for (const email of typed) {
    if (people.has(email)) continue;
    const found = rights.pickLeads ? await booking.leadByEmail(ctx.workspaceId, email) : null;
    const lead = found ? await deps.store.getLead(ctx.workspaceId, found.id) : null;
    people.set(email, { email, lead });
  }
  if (people.size > SHARE_AT_ONCE_MAX) throw new AppError(tooManyMessage());
  if (people.size === 0 && leftOut.length === 0) throw new AppError(NOBODY_MESSAGE);
  if (!deps.mail) throw new AppError(LEAD_EMAIL_NOT_SENT_MESSAGE, 503);
  const mail = deps.mail;

  const blocked = await leftOutOf(booking, ctx.organizationId, [...people.keys()]);
  const going = [...people.values()].filter((p) => {
    const why = blocked.get(p.email);
    if (why) leftOut.push({ email: p.email, why });
    return !why;
  });

  const fromMailbox = chosenMailbox(body.fromMailbox);
  // How to stop these emails is said when it goes to several people, or to somebody who is not a lead: one email
  // to one lead is a person's own letter and goes as it was written, like every email from a lead's page.
  const several = going.length > 1;
  const sending = { organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, name: ctx.name };
  const out: ShareResult = { sent: 0, queued: 0, when: "", leftOut, notSent: 0, problem: null };

  for (let i = 0; i < going.length; i++) {
    const { email, lead } = going[i];
    const words = { firstName: lead?.firstName ?? "", link: page.link };
    const own = { subject: fillShare(subject, words).replace(/\s+/g, " ").trim(), text: fillShare(text, words) };
    try {
      const plan = await sendPlan(mail, ctx.workspaceId, nowOf(deps));
      if (lead) {
        const stopUrl = several && deps.unsubscribeUrl ? await deps.unsubscribeUrl(lead.id).catch(() => null) : null;
        const footer = several ? optOutFooter(stopUrl) : "";
        if (!plan.now) {
          // Outside the sending hours, or over today's limit: it waits in the line of emails to leads, as one from a lead's page does.
          await deps.store.queueCrmEmail({
            organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, contactId: lead.id, userId: user.id,
            kind: "lead-email", meetingId: null, subject: own.subject, body: own.text + footer, details: {}, fromMailbox: fromMailbox ?? null, dueAt: plan.at,
          });
          out.queued += 1;
          out.when = planSentence(plan);
          continue;
        }
        await deliverLeadEmail(deps, sending, lead, user.id, { ...own, ...(fromMailbox ? { fromMailbox } : {}), ...(footer ? { footer } : {}) });
      } else {
        if (!plan.now) {
          // The line of waiting emails holds emails to leads only.
          out.notSent += 1;
          out.when = planSentence(plan);
          out.problem = STRANGERS_CANNOT_WAIT;
          continue;
        }
        const sender = await mail.store.ensureWorkspace(ctx.workspaceId, ctx.name, user.id);
        await sendMail(mail, sender, { to: email, ...own, footer: optOutFooter(null), purpose: LEAD_EMAIL_PURPOSE, lead: true, ...(fromMailbox ? { fromMailbox } : {}) });
      }
      out.sent += 1;
    } catch (e) {
      // The status or the name only: the text of a mail failure can carry the address.
      console.error("[booking] link email not sent", e instanceof AppError ? e.status : e instanceof Error ? e.name : "unknown");
      // It stops here: a limit or a mailbox that cannot send would refuse the others too, and an email is never tried twice.
      out.notSent += going.length - i;
      out.problem = e instanceof AppError && (e.status === 429 || e.status === 409) ? e.message : LEAD_EMAIL_NOT_SENT_MESSAGE;
      break;
    }
  }

  // One line for the Activity tab: who, and to how many. Nobody's address.
  if (out.sent + out.queued > 0) {
    try {
      await booking.logEvent({
        organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, userId: user.id, pageId: page.pageId, bookingId: null,
        kind: "link_emailed", actor: { kind: "member", id: user.id }, detail: { sent: out.sent, queued: out.queued },
      });
    } catch (e) {
      console.error("[booking] link email not written to the activity log", e instanceof Error ? e.name : "unknown");
    }
  }
  return out;
}
