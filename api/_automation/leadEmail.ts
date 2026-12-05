import { AppError, StoreError } from "../_signroom/errors.js";
import { sendMail } from "../_signroom/mail.js";
import { isUuid } from "../_signroom/validate.js";
import { leadAddress } from "./actions.js";
import { currentWorkspace, type SignedInUser } from "./context.js";
import { nowOf, type AutoDeps } from "./deps.js";

/**
 * One email from a person to one lead, written on the lead's page.
 *
 * It goes to the lead's own address from the CRM: the request names the lead,
 * never an address, so this route cannot be used to write to anybody else. It
 * goes out through the documents server's sendMail (the workspace's own
 * mailbox when one is connected, else the app's sender), with the same limits
 * and delivery log as every other email of the workspace, and it is written
 * on the lead's timeline with the words that were sent.
 *
 * It is a person's own letter, sent as it was written: nothing is added to
 * it. Somebody who asked for no more email is still not written to.
 *
 * Its answer: when the workspace (or the whole organisation) has a mailbox in
 * Email whose inbox the app reads, the email asks for the answer there
 * (Reply-To) and is kept (crm_lead_emails), so the mail worker can match the
 * answer, show it in the CRM inbox and put it on the lead's timeline. Without
 * such a mailbox it goes exactly as before and its answer is not tracked:
 * `tracked` in the result says which.
 */

export const LEAD_EMAIL_PURPOSE = "lead-email";
export const LEAD_NOT_FOUND_MESSAGE = "This lead was not found.";
export const NO_LEAD_ADDRESS_MESSAGE = "This lead has no email address. Add one on the lead first.";
export const LEAD_UNSUBSCRIBED_MESSAGE = "This person asked not to get emails from you, so the email was not sent.";
export const LEAD_EMAIL_NOT_SENT_MESSAGE = "The email could not be sent from here. Connect a mailbox in Email, or send it from your own mail program.";
export const SUBJECT_MAX = 200;
export const BODY_MAX = 20000;

export async function sendEmailToLead(deps: AutoDeps, user: SignedInUser, id: string, body: Record<string, unknown>): Promise<{ sentTo: string; tracked: boolean }> {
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
  if (await deps.store.emailSuppressed(ctx.organizationId, to)) throw new AppError(LEAD_UNSUBSCRIBED_MESSAGE);
  if (!deps.mail) throw new AppError(LEAD_EMAIL_NOT_SENT_MESSAGE, 503);

  // A mailbox the app reads, for the answer; null sends it as before (never throws).
  const replyTo = await deps.store.replyMailbox(ctx.organizationId, ctx.workspaceId);

  try {
    // The documents server's own row for this workspace (same id): its sender name, reply-to and mailbox.
    const sender = await deps.mail.store.ensureWorkspace(ctx.workspaceId, ctx.name, user.id);
    await sendMail(deps.mail, sender, { to, subject, text, purpose: LEAD_EMAIL_PURPOSE, ...(replyTo ? { replyTo } : {}) });
  } catch (e) {
    // The status or the name only: the text of a mail failure can carry the address.
    console.error("[automation] lead email not sent", e instanceof AppError ? e.status : e instanceof Error ? e.name : "unknown");
    if (e instanceof AppError && e.status === 429) throw e;
    throw new AppError(LEAD_EMAIL_NOT_SENT_MESSAGE, e instanceof StoreError ? 503 : 502);
  }

  // The email is out. Bookkeeping after that must never make it look unsent.
  const sentAt = nowOf(deps).toISOString();
  let tracked = false;
  if (replyTo) {
    try {
      await deps.store.recordLeadEmail({
        organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, contactId: lead.id, userId: user.id,
        toEmail: to, subject, body: text, replyTo, sentAt,
      });
      tracked = true;
    } catch (e) {
      console.error("[automation] sent lead email not kept for its answer", e instanceof Error ? e.name : "unknown");
    }
  }
  try {
    await deps.store.logActivity(lead, {
      type: "email", description: `Sent “${subject}”\n\n${text.slice(0, 4000)}`, contactId: lead.id, companyId: lead.companyId, dealId: null,
      metadata: { source: LEAD_EMAIL_PURPOSE, direction: "out" }, userId: user.id,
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
