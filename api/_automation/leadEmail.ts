import { AppError, StoreError } from "../_signroom/errors.js";
import { sendMail } from "../_signroom/mail.js";
import { planSentence, sendPlan } from "../_signroom/crmEmail.js";
import { isMailboxRef } from "../_signroom/crmEmailStore.js";
import { readsReplies } from "../_signroom/crmReplies.js";
import { isUuid } from "../_signroom/validate.js";
import { leadAddress } from "./actions.js";
import { notEmailedSentence } from "./suppression.js";
import { currentWorkspace, type SignedInUser } from "./context.js";
import { nowOf, type AutoDeps } from "./deps.js";
import type { Lead } from "./store.js";

/**
 * One email from a person to one lead, written on the lead's page.
 *
 * It goes to the lead's own address from the CRM: the request names the lead,
 * never an address, so this route cannot be used to write to anybody else. It
 * goes out through the documents server's sendMail from the CRM's own mailbox
 * (the one chosen in From, else the default one; the app's sender when there
 * is none), with the same limits and delivery log as every other email of the
 * workspace, and it is written on the lead's timeline with the words that
 * were sent.
 *
 * It is a person's own letter, sent as it was written, with the company's
 * signature under it (CRM Settings -> Email). Somebody who asked for no more
 * email is still not written to.
 *
 * When: at once inside the company's sending hours and under the day's limit
 * of emails to leads; otherwise it waits in crm_email_queue and the automation
 * server's scheduled run sends it at the time the answer names (crmQueue.ts),
 * through deliverLeadEmail below, the very same steps as "send now".
 *
 * Its answer: asked for in the CRM mailbox it went from (Reply-To that
 * mailbox), never in a mailbox of the Email page. The email is kept
 * (crm_lead_emails, with that mailbox), so the documents server can read the
 * answer there and show it in the CRM inbox and on the lead's timeline.
 * `tracked` says whether that mailbox's answers are read.
 */

export const LEAD_EMAIL_PURPOSE = "lead-email";
export const LEAD_NOT_FOUND_MESSAGE = "This lead was not found.";
export const NO_LEAD_ADDRESS_MESSAGE = "This lead has no email address. Add one on the lead first.";
export const LEAD_EMAIL_NOT_SENT_MESSAGE = "The email could not be sent from here. Check the CRM mailbox in CRM Settings → Email, or send it from your own mail program.";
export const SUBJECT_MAX = 200;
export const BODY_MAX = 20000;

export type LeadEmailResult = { sentTo: string; tracked: boolean; queued?: true; at?: string; when?: string };

/** The workspace an email is sent for: its organisation and name (the documents server's sender row is made from them). */
export type SendingContext = { organizationId: string; workspaceId: string; name: string };

/** A mailbox reference from a request, or nothing (the default mailbox). */
export const chosenMailbox = (v: unknown): string | undefined => (isMailboxRef(v) ? v : undefined);

/** A failure of sendMail as the person sees it: limits and a refused From choice keep their own sentence. */
export function sendFailure(e: unknown, fallback: string): AppError {
  if (e instanceof AppError && (e.status === 429 || e.status === 409)) return e;
  return new AppError(fallback, e instanceof StoreError ? 503 : 502);
}

export async function sendEmailToLead(deps: AutoDeps, user: SignedInUser, id: string, body: Record<string, unknown>): Promise<LeadEmailResult> {
  const ctx = await currentWorkspace(deps.store, user);
  const lead = isUuid(id) ? await deps.store.getLead(ctx.workspaceId, id) : null;
  if (!lead) throw new AppError(LEAD_NOT_FOUND_MESSAGE, 404);

  // A subject is one line: a line break in it could start a header of its own.
  const subject = typeof body.subject === "string" ? body.subject.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, SUBJECT_MAX) : "";
  const text = typeof body.body === "string" ? body.body.replace(/\r\n/g, "\n").trim() : "";
  if (!subject) throw new AppError("Give the email a subject.");
  if (!text) throw new AppError("Write the email first.");
  if (text.length > BODY_MAX) throw new AppError(`Keep the email to ${BODY_MAX.toLocaleString("en-GB")} characters.`);

  const to = leadAddress(lead);
  if (!to) throw new AppError(NO_LEAD_ADDRESS_MESSAGE);
  const blocked = await deps.store.emailSuppressed(ctx.organizationId, to);
  if (blocked) throw new AppError(notEmailedSentence(blocked, "the email was not sent"));
  if (!deps.mail) throw new AppError(LEAD_EMAIL_NOT_SENT_MESSAGE, 503);
  const fromMailbox = chosenMailbox(body.fromMailbox);

  // Outside the sending hours, or over today's limit: it waits, and the person is told when it goes.
  const plan = await sendPlan(deps.mail, ctx.workspaceId, nowOf(deps));
  if (!plan.now) {
    await deps.store.queueCrmEmail({
      organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, contactId: lead.id, userId: user.id,
      kind: "lead-email", meetingId: null, subject, body: text, details: {}, fromMailbox: fromMailbox ?? null, dueAt: plan.at,
    });
    return { sentTo: to, tracked: false, queued: true, at: plan.at, when: planSentence(plan) };
  }
  return deliverLeadEmail(deps, ctx, lead, user.id, { subject, text, fromMailbox });
}

/** Sends one email to a lead now and records it: the steps of "send now" and of a queued email whose time has come. */
export async function deliverLeadEmail(
  deps: AutoDeps,
  ctx: SendingContext,
  lead: Lead,
  userId: string,
  /** `footer`: lines that go last, after the signature (how to stop these emails, when one email goes to several people). */
  email: { subject: string; text: string; fromMailbox?: string; footer?: string },
): Promise<LeadEmailResult> {
  const to = leadAddress(lead);
  if (!to) throw new AppError(NO_LEAD_ADDRESS_MESSAGE);
  if (!deps.mail) throw new AppError(LEAD_EMAIL_NOT_SENT_MESSAGE, 503);
  const { subject, text } = email;

  let sent: Awaited<ReturnType<typeof sendMail>>;
  try {
    // The documents server's own row for this workspace (same id): its sender name and mailboxes.
    const sender = await deps.mail.store.ensureWorkspace(ctx.workspaceId, ctx.name, userId);
    sent = await sendMail(deps.mail, sender, { to, subject, text, purpose: LEAD_EMAIL_PURPOSE, lead: true, ...(email.fromMailbox ? { fromMailbox: email.fromMailbox } : {}), ...(email.footer ? { footer: email.footer } : {}) });
  } catch (e) {
    // The status or the name only: the text of a mail failure can carry the address.
    console.error("[automation] lead email not sent", e instanceof AppError ? e.status : e instanceof Error ? e.name : "unknown");
    throw sendFailure(e, LEAD_EMAIL_NOT_SENT_MESSAGE);
  }

  // The email is out. Bookkeeping after that must never make it look unsent.
  const sentAt = nowOf(deps).toISOString();
  let tracked = false;
  if (sent.mailbox) {
    try {
      await deps.store.recordLeadEmail({
        organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, contactId: lead.id, userId,
        toEmail: to, subject, body: text, replyTo: sent.address ?? null, fromMailbox: sent.mailbox, sentAt,
      });
      tracked = await readsReplies(deps.mail, ctx.workspaceId, sent.mailbox);
    } catch (e) {
      console.error("[automation] sent lead email not kept for its answer", e instanceof Error ? e.name : "unknown");
    }
  }
  try {
    await deps.store.logActivity(lead, {
      type: "email", description: `Sent “${subject}”\n\n${text.slice(0, 4000)}`, contactId: lead.id, companyId: lead.companyId, dealId: null,
      metadata: { source: LEAD_EMAIL_PURPOSE, direction: "out" }, userId,
    });
    await deps.store.updateLead(lead, {
      lastContactedAt: sentAt,
      ...(lead.leadStatus === "new" || lead.leadStatus === "open" ? { leadStatus: "attempted_to_contact" as const } : {}),
    });
  } catch (e) {
    console.error("[automation] sent lead email not recorded", e instanceof Error ? e.name : "unknown");
  }
  return { sentTo: to, tracked };
}
