import { AppError } from "../_signroom/errors.js";
import { planSentence, sendPlan } from "../_signroom/crmEmail.js";
import { leadAddress } from "./actions.js";
import { currentWorkspace, type SignedInUser } from "./context.js";
import { nowOf, type AutoDeps } from "./deps.js";
import { deliverLeadEmail } from "./leadEmail.js";
import { deliverMeetingInvite } from "./meetings.js";
import type { QueuedCrmEmail } from "./store.js";

/**
 * Emails to leads that waited for the company's sending hours, or for the
 * next day's limit (crm_email_queue, migration 244). Where they wait: the
 * automation server's own table, because the steps that send them and write
 * them on the lead's timeline are this server's (leadEmail.ts, meetings.ts);
 * the documents server's job queue only knows agreement emails. The scheduled
 * run (ops/run, every five minutes) sends the ones that are due, through the
 * very same steps as "send now".
 *
 * At its time each email is checked again: the lead must still be there,
 * still have an address and not have asked for no more email. When the day's
 * limit is reached again it waits for the next day. One that cannot go is
 * marked failed with a plain line on the lead's timeline, and never sent
 * twice: it is taken (queued -> sending) before it is sent.
 */

const PER_RUN = 25;

async function failed(deps: AutoDeps, q: QueuedCrmEmail, why: string): Promise<void> {
  await deps.store.settleCrmEmail(q.id, { state: "failed", error: why });
  try {
    const lead = await deps.store.getLead(q.workspaceId, q.contactId);
    if (!lead) return;
    const what = q.kind === "meeting-invite" ? "The meeting invite" : `The email “${q.subject}”`;
    await deps.store.logActivity(lead, {
      type: "email", description: `${what} was not sent: ${why}`, contactId: lead.id, companyId: lead.companyId, dealId: null,
      metadata: { source: q.kind, direction: "out", queued: true, failed: true }, userId: q.userId,
    });
  } catch (e) {
    console.error("[automation] unsent queued email not recorded", e instanceof Error ? e.name : "unknown");
  }
}

async function sendOne(deps: AutoDeps, q: QueuedCrmEmail): Promise<"sent" | "later" | "failed"> {
  if (!deps.mail) {
    await deps.store.settleCrmEmail(q.id, { state: "queued" });
    return "later";
  }
  const plan = await sendPlan(deps.mail, q.workspaceId, nowOf(deps));
  if (!plan.now) {
    await deps.store.settleCrmEmail(q.id, { state: "queued", dueAt: plan.at });
    return "later";
  }
  const lead = await deps.store.getLead(q.workspaceId, q.contactId);
  if (!lead) {
    await deps.store.settleCrmEmail(q.id, { state: "failed", error: "The lead was removed." });
    return "failed";
  }
  const to = leadAddress(lead);
  if (!to) return failed(deps, q, "the lead has no email address.").then(() => "failed" as const);
  if (await deps.store.emailSuppressed(q.organizationId, to)) return failed(deps, q, "they asked not to get emails.").then(() => "failed" as const);
  const ws = await deps.mail.store.getWorkspace(q.workspaceId);
  const ctx = { organizationId: q.organizationId, workspaceId: q.workspaceId, name: ws?.name ?? "" };
  const userId = q.userId ?? lead.ownerId ?? "";
  try {
    if (q.kind === "meeting-invite") {
      const meeting = q.meetingId ? await deps.store.getMeeting(q.workspaceId, q.meetingId) : null;
      if (!meeting || meeting.cancelledAt) return failed(deps, q, "the meeting was cancelled.").then(() => "failed" as const);
      if (Date.parse(meeting.startsAt) <= nowOf(deps).getTime()) return failed(deps, q, "the meeting had already started.").then(() => "failed" as const);
      await deliverMeetingInvite(deps, ctx, meeting, lead, userId, {
        timeZone: q.details.timeZone,
        message: typeof q.details.message === "string" ? q.details.message : "",
        // The subject and the words somebody wrote for it, kept with the waiting email.
        subject: q.subject, body: q.body,
        ...(q.fromMailbox ? { fromMailbox: q.fromMailbox } : {}),
      });
    } else {
      await deliverLeadEmail(deps, ctx, lead, userId, { subject: q.subject, text: q.body, ...(q.fromMailbox ? { fromMailbox: q.fromMailbox } : {}) });
    }
  } catch (e) {
    // Never sent again: an email that may have gone out must not go twice.
    await failed(deps, q, e instanceof AppError ? e.message.replace(/\.$/, "") + "." : "it could not be sent.");
    return "failed";
  }
  await deps.store.settleCrmEmail(q.id, { state: "sent" });
  return "sent";
}

/** The scheduled run's part: every queued email that is due. Never throws. */
export async function sendDueCrmEmails(deps: AutoDeps): Promise<{ sent: number; later: number; failed: number }> {
  const out = { sent: 0, later: 0, failed: 0 };
  let due: QueuedCrmEmail[];
  try {
    due = await deps.store.listDueCrmEmails(nowOf(deps).toISOString(), PER_RUN);
  } catch (e) {
    // Before migration 244 there is no queue, and nothing waits in it.
    console.error("[automation] queued emails not read", e instanceof Error ? e.name : "unknown");
    return out;
  }
  for (const each of due) {
    try {
      const q = await deps.store.claimCrmEmail(each.id);
      if (!q) continue;
      out[await sendOne(deps, q)]++;
    } catch (e) {
      console.error("[automation] queued email failed", e instanceof Error ? e.name : "unknown");
    }
  }
  return out;
}

/** What the confirm step says before an email to a lead is sent: now, or when. */
export async function crmSendPlan(deps: AutoDeps, user: SignedInUser): Promise<{ now: boolean; at?: string; sentence: string }> {
  const ctx = await currentWorkspace(deps.store, user);
  if (!deps.mail) return { now: true, sentence: planSentence({ now: true }) };
  const plan = await sendPlan(deps.mail, ctx.workspaceId, nowOf(deps));
  return plan.now ? { now: true, sentence: planSentence(plan) } : { now: false, at: plan.at, sentence: planSentence(plan) };
}
