import { NOBODY } from "../_reminders/core.js";
import { minuteSlot } from "../_reminders/times.js";
import { sendPlan } from "../_signroom/crmEmail.js";
import { AppError } from "../_signroom/errors.js";
import { sendMail } from "../_signroom/mail.js";
import { leadAddress } from "./actions.js";
import { nowOf, type AutoDeps } from "./deps.js";
import { inviteHtml, inviteText, isJoinLink, MEETING_INVITE_PURPOSE, meetingLink, timeRange, whenWords, type InviteWords } from "./meetings.js";
import type { StoredMeeting } from "./store.js";

/**
 * A reminder for the LEAD of a meeting planned by hand: one email, the day
 * before.
 *
 * It is the only reminder that writes to somebody outside the team, so it
 * goes out only when a person asked for it: the switch "Remind the lead by
 * email" on that meeting (crm_meetings.remind_lead, migration 287), off
 * unless ticked. And only when all of this holds:
 *
 *   - the meeting is not cancelled and was not made by a booking (the booking
 *     page reminds its own);
 *   - it starts in at most 24 hours and in more than 1 hour;
 *   - the invite (or, with no invite, the planning of the meeting) is at
 *     least 12 hours old, so the lead is not written to twice in a row;
 *   - the lead has an address, did not unsubscribe, bounce or complain, and
 *     is not on the do-not-contact list;
 *   - the workspace's sending hours are open and today's limit is not used
 *     up. Otherwise it waits for a later run, never past the start.
 *
 * It goes out through the same path as the invite (sendMail, the same
 * purpose, so the same limits, mailbox and delivery log), with fixed words
 * and the meeting's own link. Exactly once: the meeting and its start time
 * are written into reminder_log before the email is sent, so a failure never
 * sends it twice, and a meeting that is moved is reminded for its new time.
 */

export const MEETING_LEAD_REMINDER = "crm_meeting_lead_reminder";
/** Meetings looked at in one run. */
export const LEAD_REMINDER_BATCH = 30;
const HOUR = 3_600_000;
/** The reminder goes when the meeting is at most this far away… */
export const REMIND_WITHIN_MS = 24 * HOUR;
/** …and not when it is this close: by then a reminder is only noise. */
export const REMIND_NOT_WITHIN_MS = HOUR;
/** The lead is not written to again this soon after the invite. */
export const QUIET_AFTER_INVITE_MS = 12 * HOUR;

const oneLine = (value: string, max: number): string => value.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const greetName = (name: string): string => (name ? name.charAt(0).toUpperCase() + name.slice(1) : "");

/** The words of the reminder. Fixed: nothing a person or an AI wrote. */
export function reminderWords(p: { firstName: string; from: string; title: string; when: string; joinUrl: string }): InviteWords {
  const name = greetName(p.firstName);
  return { firstName: p.firstName, from: p.from, title: p.title, when: p.when, joinUrl: p.joinUrl, message: "", body: `${name ? `Hi ${name},` : "Hi,"}\n\nThis is a reminder of your video meeting with ${p.from}.` };
}

/** Sends the reminders to leads that are owed now. Returns how many went out. Never throws. */
export async function remindLeadsOfMeetings(deps: AutoDeps): Promise<number> {
  if (!deps.mail || !deps.reminders) return 0;
  const now = nowOf(deps);
  let meetings: StoredMeeting[];
  try {
    meetings = await deps.store.meetingsToRemind(new Date(now.getTime() + REMIND_NOT_WITHIN_MS).toISOString(), new Date(now.getTime() + REMIND_WITHIN_MS).toISOString(), LEAD_REMINDER_BATCH);
  } catch (e) {
    console.error("[automation] meetings to remind not read", e instanceof Error ? e.name : "unknown");
    return 0;
  }
  let sent = 0;
  for (const meeting of meetings) {
    try {
      if (await remindLead(deps, meeting, now)) sent += 1;
    } catch (e) {
      // The status or the name only: the text of a mail failure can carry the address.
      console.error("[automation] meeting reminder not sent", e instanceof AppError ? e.status : e instanceof Error ? e.name : "unknown");
    }
  }
  return sent;
}

async function remindLead(deps: AutoDeps, meeting: StoredMeeting, now: Date): Promise<boolean> {
  const mail = deps.mail;
  const reminders = deps.reminders;
  if (!mail || !reminders || meeting.remindLead !== true || meeting.cancelledAt || !meeting.contactId || !isJoinLink(meeting.joinUrl)) return false;
  const ahead = Date.parse(meeting.startsAt) - now.getTime();
  if (!(ahead > REMIND_NOT_WITHIN_MS && ahead <= REMIND_WITHIN_MS)) return false;
  const last = meeting.invitedAt ?? meeting.createdAt ?? null;
  if (last && now.getTime() - Date.parse(last) < QUIET_AFTER_INVITE_MS) return false;

  const lead = await deps.store.getLead(meeting.workspaceId, meeting.contactId);
  const to = lead ? leadAddress(lead) : null;
  if (!lead || !to) return false;
  if (await deps.store.emailSuppressed(meeting.organizationId, to)) return false;
  if (await deps.store.doNotContact(meeting.organizationId, to)) return false;
  // The person who planned it must still be in the team: a meeting with no host is not announced.
  const host = meeting.createdBy ? await deps.store.workspaceAccess(meeting.workspaceId, meeting.createdBy) : null;
  if (!meeting.createdBy || !host || host.role === "viewer") return false;
  // Outside the sending hours, or over today's limit: a later run tries again.
  if (!(await sendPlan(mail, meeting.workspaceId, now)).now) return false;

  // The one chance to send it for this start time. Taken before the email, so nothing can send it twice.
  if (!(await reminders.claim(MEETING_LEAD_REMINDER, meeting.id, NOBODY, minuteSlot(meeting.startsAt)))) return false;

  // The time is written in the zone of the person who planned it, with the zone named.
  const zone = (await reminders.people([meeting.createdBy]))[0]?.timeZone ?? "UTC";
  // The documents server's own row for this workspace (same id): its sender name and mailboxes.
  const sender = await mail.store.ensureWorkspace(meeting.workspaceId, host.name, meeting.createdBy);
  const title = oneLine(meeting.title, 150) || "Meeting";
  const words = reminderWords({
    firstName: oneLine(lead.firstName ?? "", 80), from: oneLine(sender.senderName || sender.name || host.name, 120) || "us",
    title, when: timeRange(meeting.startsAt, meeting.durationMinutes, zone), joinUrl: meetingLink(meeting),
  });
  await sendMail(mail, sender, { to, subject: `Reminder: ${title}, ${whenWords(meeting.startsAt, zone)}`, text: inviteText(words), html: inviteHtml(words), purpose: MEETING_INVITE_PURPOSE, lead: true });

  // The email is out. Bookkeeping after that must never make it look unsent.
  try {
    await deps.store.logActivity(lead, {
      type: "meeting", description: `Meeting reminder sent: “${title}”, ${whenWords(meeting.startsAt, zone)}`, contactId: lead.id, companyId: lead.companyId, dealId: null,
      metadata: { source: "meeting-reminder", meetingId: meeting.id, startsAt: meeting.startsAt }, userId: meeting.createdBy,
    });
  } catch (e) {
    console.error("[automation] sent meeting reminder not recorded", e instanceof Error ? e.name : "unknown");
  }
  return true;
}
