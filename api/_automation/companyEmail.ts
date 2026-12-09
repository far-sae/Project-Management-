import { AppError } from "../_signroom/errors.js";
import { sendMail } from "../_signroom/mail.js";
import { sendPlan } from "../_signroom/crmEmail.js";
import { isUuid } from "../_signroom/validate.js";
import { leadAddress } from "./actions.js";
import { notEmailedSentence } from "./suppression.js";
import { currentWorkspace, type SignedInUser } from "./context.js";
import { nowOf, type AutoDeps } from "./deps.js";
import { BODY_MAX, chosenMailbox, LEAD_EMAIL_PURPOSE, sendFailure, SUBJECT_MAX } from "./leadEmail.js";

/**
 * One email from a person to a company, written on the company's page.
 *
 * It goes to the company's own address from the CRM: the request names the
 * company, never an address, so this route cannot be used to write to anybody
 * else. It goes out like an email to a lead: through the documents server's
 * sendMail, from the CRM's own mailbox (the one chosen in From, else the
 * default one; the app's sender when there is none), with the same limits,
 * the same signature and the same delivery log, and it is written on the
 * company's timeline with the words that were sent. An address that asked for
 * no more email is not written to.
 *
 * When: at once, inside the company's sending hours and under the day's limit.
 * Outside them it is not sent and the person is told when it can go: the line
 * of waiting emails holds emails to leads only (crm_email_queue needs a lead).
 *
 * Its answer goes to the mailbox it was sent from. It is not shown in the CRM
 * inbox, which matches answers to leads; so `tracked` is always false.
 */

export const COMPANY_NOT_FOUND_MESSAGE = "This company was not found.";
export const NO_COMPANY_ADDRESS_MESSAGE = "This company has no email address. Add one on the company first.";
export const COMPANY_EMAIL_NOT_SENT_MESSAGE = "The email could not be sent from here. Check the CRM mailbox in CRM Settings → Email, or send it from your own mail program.";

export type CompanyEmailResult = { sentTo: string; tracked: false };

export async function sendEmailToCompany(deps: AutoDeps, user: SignedInUser, id: string, body: Record<string, unknown>): Promise<CompanyEmailResult> {
  const ctx = await currentWorkspace(deps.store, user);
  const company = isUuid(id) ? await deps.store.getCompany(ctx.workspaceId, id) : null;
  if (!company) throw new AppError(COMPANY_NOT_FOUND_MESSAGE, 404);

  // A subject is one line: a line break in it could start a header of its own.
  const subject = typeof body.subject === "string" ? body.subject.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, SUBJECT_MAX) : "";
  const text = typeof body.body === "string" ? body.body.replace(/\r\n/g, "\n").trim() : "";
  if (!subject) throw new AppError("Give the email a subject.");
  if (!text) throw new AppError("Write the email first.");
  if (text.length > BODY_MAX) throw new AppError(`Keep the email to ${BODY_MAX.toLocaleString("en-GB")} characters.`);

  const to = leadAddress(company);
  if (!to) throw new AppError(NO_COMPANY_ADDRESS_MESSAGE);
  const blocked = await deps.store.emailSuppressed(ctx.organizationId, to);
  if (blocked) throw new AppError(notEmailedSentence(blocked, "the email was not sent"));
  if (!deps.mail) throw new AppError(COMPANY_EMAIL_NOT_SENT_MESSAGE, 503);
  const fromMailbox = chosenMailbox(body.fromMailbox);

  const plan = await sendPlan(deps.mail, ctx.workspaceId, nowOf(deps));
  if (!plan.now) {
    const why = plan.why === "limit" ? "Today's limit of emails is reached" : "It is outside your sending hours";
    throw new AppError(`${why}, and an email to a company does not wait in line. Send it on ${plan.words}.`, 409);
  }

  try {
    // The documents server's own row for this workspace (same id): its sender name and mailboxes.
    const sender = await deps.mail.store.ensureWorkspace(ctx.workspaceId, ctx.name, user.id);
    await sendMail(deps.mail, sender, { to, subject, text, purpose: LEAD_EMAIL_PURPOSE, lead: true, ...(fromMailbox ? { fromMailbox } : {}) });
  } catch (e) {
    // The status or the name only: the text of a mail failure can carry the address.
    console.error("[automation] company email not sent", e instanceof AppError ? e.status : e instanceof Error ? e.name : "unknown");
    throw sendFailure(e, COMPANY_EMAIL_NOT_SENT_MESSAGE);
  }

  // The email is out. Bookkeeping after that must never make it look unsent.
  try {
    await deps.store.logActivity({ organizationId: ctx.organizationId, workspaceId: ctx.workspaceId }, {
      type: "email", description: `Sent “${subject}”\n\n${text.slice(0, 4000)}`, contactId: null, companyId: company.id, dealId: null,
      metadata: { source: "company-email", direction: "out" }, userId: user.id,
    });
  } catch (e) {
    console.error("[automation] sent company email not recorded", e instanceof Error ? e.name : "unknown");
  }
  return { sentTo: to, tracked: false };
}
