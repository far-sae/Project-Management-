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
 */

export const LEAD_EMAIL_PURPOSE = "lead-email";
export const LEAD_NOT_FOUND_MESSAGE = "This lead was not found.";
export const NO_LEAD_ADDRESS_MESSAGE = "This lead has no email address. Add one on the lead first.";
export const LEAD_UNSUBSCRIBED_MESSAGE = "This person asked not to get emails from you, so the email was not sent.";
export const LEAD_EMAIL_NOT_SENT_MESSAGE = "The email could not be sent from here. Connect a mailbox in Email, or send it from your own mail program.";
export const SUBJECT_MAX = 200;
export const BODY_MAX = 20000;

export async function sendEmailToLead(deps: AutoDeps, user: SignedInUser, id: string, body: Record<string, unknown>): Promise<{ sentTo: string }> {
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

  try {
    // The documents server's own row for this workspace (same id): its sender name, reply-to and mailbox.
    const sender = await deps.mail.store.ensureWorkspace(ctx.workspaceId, ctx.name, user.id);
    await sendMail(deps.mail, sender, { to, subject, text, purpose: LEAD_EMAIL_PURPOSE });
  } catch (e) {
    // The status or the name only: the text of a mail failure can carry the address.
    console.error("[automation] lead email not sent", e instanceof AppError ? e.status : e instanceof Error ? e.name : "unknown");
    if (e instanceof AppError && e.status === 429) throw e;
    throw new AppError(LEAD_EMAIL_NOT_SENT_MESSAGE, e instanceof StoreError ? 503 : 502);
  }

  // The email is out. Bookkeeping after that must never make it look unsent.
  try {
    await deps.store.logActivity(lead, {
      type: "email", description: `Sent “${subject}”\n\n${text.slice(0, 4000)}`, contactId: lead.id, companyId: lead.companyId, dealId: null,
      metadata: { source: LEAD_EMAIL_PURPOSE, direction: "out" }, userId: user.id,
    });
    await deps.store.updateLead(lead, {
      lastContactedAt: nowOf(deps).toISOString(),
      ...(lead.leadStatus === "new" || lead.leadStatus === "open" ? { leadStatus: "attempted_to_contact" as const } : {}),
    });
  } catch (e) {
    console.error("[automation] sent lead email not recorded", e instanceof Error ? e.name : "unknown");
  }
  return { sentTo: to };
}
