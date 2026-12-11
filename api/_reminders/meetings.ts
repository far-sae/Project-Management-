import { claimReminder, notifyPerson, plain, type ReminderBase, type ReminderContext } from "./core.js";
import { leadLink, type CrmReads } from "./crm.js";
import { addDays, clockOf, isMorningOrLater, localDate, minuteSlot } from "./times.js";

/**
 * Reminders for meetings somebody planned by hand with a lead (crm_meetings,
 * migration 221), to the person who planned it (the host).
 *
 *   the day before   once, on the day before the meeting in the host's own
 *                    time zone, from 8 in the morning there.
 *   in a few minutes once, about 15 minutes before it starts.
 *
 * A cancelled meeting is left out. So is a meeting that a booking made: the
 * booking page sends its own reminders (api/_booking/reminders.ts), and one
 * meeting is never announced twice. A meeting that is moved is a new
 * reminder (the log keeps the day and the minute it was for).
 *
 * The lead is not written to here. That is a switch on the meeting ("Remind
 * the lead by email"), sent by api/_automation/meetingReminders.ts.
 *
 * Who: the host, when they open the workspace's CRM. Switch: CRM reminders.
 */

export type PlannedMeeting = {
  id: string;
  title: string;
  /** ISO moment. */
  startsAt: string;
  /** Who planned it (created_by). */
  hostId: string;
  organizationId: string;
  workspaceId: string | null;
  contactId: string | null;
};

export interface MeetingReads {
  /** Meetings planned by hand (not cancelled, not made by a booking, with a host) that start between the two moments, earliest first. */
  plannedMeetings(from: string, until: string, limit: number): Promise<PlannedMeeting[]>;
}

export const MEETING_DAY_BEFORE = "crm_meeting_day_before";
export const MEETING_SOON = "crm_meeting_soon";
/** A meeting is announced when it is at most this far away. With a run every 5 minutes that is 15 to 20 minutes before. */
export const MEETING_SOON_MINUTES = 20;
/** Meetings looked at in one run. */
export const MEETING_LIMIT = 300;
/** Far enough ahead to hold "tomorrow" wherever on earth the host is. */
const AHEAD_MS = 50 * 3_600_000;
const CALENDAR_PAGE = "/calendar";

export const meetingTitle = (title: string): string => plain(title, 80) || "Meeting";
const withLead = (name: string | undefined): string => (name ? `, with ${name}` : "");

/** Sends the meeting reminders that are owed now. Returns how many went out. */
export async function remindMeetings(ctx: ReminderContext<ReminderBase & MeetingReads & CrmReads>): Promise<number> {
  const { store, now } = ctx;
  const meetings = await store.plannedMeetings(now.toISOString(), new Date(now.getTime() + AHEAD_MS).toISOString(), MEETING_LIMIT);
  if (meetings.length === 0) return 0;
  await ctx.preload(meetings.map((m) => m.hostId));

  // Which of them are owed something now, before anything else is read.
  const owed: Array<{ meeting: PlannedMeeting; zone: string; kind: "soon" | "tomorrow"; day: string }> = [];
  for (const m of meetings) {
    const { timeZone } = await ctx.person(m.hostId);
    const ahead = Date.parse(m.startsAt) - now.getTime();
    const day = localDate(new Date(m.startsAt), timeZone);
    if (ahead > 0 && ahead <= MEETING_SOON_MINUTES * 60_000) owed.push({ meeting: m, zone: timeZone, kind: "soon", day });
    else if (day === addDays(localDate(now, timeZone), 1) && isMorningOrLater(now, timeZone)) owed.push({ meeting: m, zone: timeZone, kind: "tomorrow", day });
  }
  if (owed.length === 0) return 0;

  const leadIds = [...new Set(owed.map((o) => o.meeting.contactId).filter((id): id is string => !!id))];
  const names = new Map((leadIds.length > 0 ? await store.leads(leadIds) : []).map((l) => [l.id, l.name]));

  let sent = 0;
  for (const { meeting: m, zone, kind, day } of owed) {
    if (ctx.outOfTime()) break;
    if (!(await ctx.canOpenCrm(m.hostId, m.organizationId, m.workspaceId))) continue;
    const slot = kind === "soon" ? `soon:${minuteSlot(m.startsAt)}` : `day:${day}`;
    if (!(await claimReminder(store, kind === "soon" ? MEETING_SOON : MEETING_DAY_BEFORE, m.id, m.hostId, slot))) continue;
    const lead = withLead(m.contactId ? names.get(m.contactId) || undefined : undefined);
    const minutes = Math.max(1, Math.ceil((Date.parse(m.startsAt) - now.getTime()) / 60_000));
    const told = await notifyPerson(store, {
      userId: m.hostId, type: "crm_reminder", prefKey: "crmReminders",
      title: kind === "soon" ? `Meeting in ${minutes} ${minutes === 1 ? "minute" : "minutes"}: ${meetingTitle(m.title)}` : `Meeting tomorrow: ${meetingTitle(m.title)}`,
      message: kind === "soon" ? `Starts at ${clockOf(m.startsAt, zone)}${lead}.` : `Tomorrow at ${clockOf(m.startsAt, zone)}${lead}.`,
      // The lead's page shows the meeting with its Join button.
      link: m.contactId ? leadLink(m.contactId) : CALENDAR_PAGE, workspaceId: m.workspaceId,
    });
    if (told) sent += 1;
  }
  return sent;
}
