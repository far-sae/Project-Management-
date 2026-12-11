import { claimReminder, MORNING, notifyPerson, plain, type ReminderBase, type ReminderContext } from "./core.js";
import { followUpLink, type CrmReads } from "./crm.js";
import { clockOf, dueDay, hasTimeOfDay, inLocalHours, isMorningOrLater, localDate, minuteSlot, MORNING_HOUR, MORNING_UNTIL_HOUR } from "./times.js";

/**
 * Reminders for CRM follow-ups (crm_tasks with no project: the project board
 * reminds the ones that have one).
 *
 *   due today   once, on the day it is due in the person's own time zone,
 *               from 8 in the morning there.
 *   in a few    a follow-up with a time of day (a call at 15:00, the follow-up
 *   minutes     a booking makes) also gets a notice about 15 minutes before.
 *               Whatever the hour: the person chose that time.
 *
 * In the morning the "due today" notice waits until the morning pass has
 * looked at the person (morning.ts): a follow-up the summary lists is said
 * there and not a second time here. Somebody with the summary switched off
 * gets the notice right after the pass.
 *
 * Both are remembered in reminder_log, not by looking for the notice: a
 * person who deletes the notice is not told again. A new due day or a new
 * time is a new reminder. The morning line about overdue follow-ups is part
 * of the morning pass (morning.ts), so it is never sent on top of the summary.
 *
 * Who: the person the follow-up is given to, when they open its workspace.
 * Switch: CRM reminders.
 */

export type FollowUp = {
  id: string;
  title: string;
  /** ISO moment. */
  dueDate: string;
  assignedTo: string;
  organizationId: string;
  workspaceId: string | null;
  contactId: string | null;
};

export interface FollowUpReads {
  /** Open follow-ups with no project and somebody to do them, due between the two moments, earliest first. */
  followUpsDue(from: string, until: string, limit: number): Promise<FollowUp[]>;
  /** One person's open follow-ups with no project that are due before `before`, oldest first. */
  followUpsOf(userId: string, before: string, limit: number): Promise<FollowUp[]>;
}

export const FOLLOW_UP_DUE = "crm_follow_up_due";
export const FOLLOW_UP_SOON = "crm_follow_up_soon";
/** A timed follow-up is announced when it is at most this far away. With a run every 5 minutes that is 15 to 20 minutes before. */
export const SOON_MINUTES = 20;
/** Follow-ups looked at in one run. */
export const FOLLOW_UP_LIMIT = 500;
/** How far either side of now a follow-up can be and still be "today" somewhere on earth. */
const DAY_REACH_MS = 36 * 3_600_000;

export const followUpTitle = (title: string): string => plain(title, 80) || "Follow-up";

const about = (leadName: string | undefined): string => (leadName ? `, about ${leadName}` : "");

/** "Due today at 15:00, about Elena Rossi." */
export function dueTodayMessage(f: Pick<FollowUp, "dueDate">, zone: string, leadName?: string): string {
  return hasTimeOfDay(f.dueDate) ? `Due today at ${clockOf(f.dueDate, zone)}${about(leadName)}.` : `Due today${about(leadName)}.`;
}

/** "Follow-up in 15 minutes: Call Elena Rossi" */
export function soonTitle(f: Pick<FollowUp, "title" | "dueDate">, now: Date): string {
  const minutes = Math.max(1, Math.ceil((Date.parse(f.dueDate) - now.getTime()) / 60_000));
  return `Follow-up in ${minutes} ${minutes === 1 ? "minute" : "minutes"}: ${followUpTitle(f.title)}`;
}

/** Sends the follow-up reminders that are owed now. Returns how many went out. */
export async function remindFollowUps(ctx: ReminderContext<ReminderBase & FollowUpReads & CrmReads>): Promise<number> {
  const { store, now } = ctx;
  const due = await store.followUpsDue(new Date(now.getTime() - DAY_REACH_MS).toISOString(), new Date(now.getTime() + DAY_REACH_MS).toISOString(), FOLLOW_UP_LIMIT);
  if (due.length === 0) return 0;

  // Which of them are owed something now, before anything else is read.
  const soon = due.filter((f) => {
    const ahead = Date.parse(f.dueDate) - now.getTime();
    return hasTimeOfDay(f.dueDate) && ahead > 0 && ahead <= SOON_MINUTES * 60_000;
  });
  const today: Array<{ followUp: FollowUp; day: string; zone: string }> = [];
  await ctx.preload(due.map((f) => f.assignedTo));
  for (const f of due) {
    const { timeZone } = await ctx.person(f.assignedTo);
    const day = dueDay(f.dueDate, timeZone);
    if (day === localDate(now, timeZone) && isMorningOrLater(now, timeZone)) today.push({ followUp: f, day, zone: timeZone });
  }
  if (soon.length === 0 && today.length === 0) return 0;

  // While it is morning for somebody, wait until the morning pass has looked at them today.
  const mornings = new Map<string, string[]>();
  for (const t of today) {
    if (!inLocalHours(now, t.zone, MORNING_HOUR, MORNING_UNTIL_HOUR)) continue;
    const date = localDate(now, t.zone);
    mornings.set(date, [...(mornings.get(date) ?? []), t.followUp.assignedTo]);
  }
  const waiting = new Set<string>();
  for (const [date, userIds] of mornings) {
    const unique = [...new Set(userIds)];
    const looked = new Set(await store.claimed(MORNING, unique, date));
    for (const id of unique) if (!looked.has(id)) waiting.add(id);
  }

  const leadIds = [...new Set([...soon, ...today.map((t) => t.followUp)].map((f) => f.contactId).filter((id): id is string => !!id))];
  const names = new Map((leadIds.length > 0 ? await store.leads(leadIds) : []).map((l) => [l.id, l.name]));
  const nameOf = (f: FollowUp): string | undefined => (f.contactId ? names.get(f.contactId) || undefined : undefined);

  let sent = 0;
  for (const f of soon) {
    if (ctx.outOfTime()) return sent;
    if (!(await ctx.canOpenCrm(f.assignedTo, f.organizationId, f.workspaceId))) continue;
    const { timeZone } = await ctx.person(f.assignedTo);
    if (!(await claimReminder(store, FOLLOW_UP_SOON, f.id, f.assignedTo, `soon:${minuteSlot(f.dueDate)}`))) continue;
    // The notice a few minutes before says it all: no separate "due today" after it.
    await claimReminder(store, FOLLOW_UP_DUE, f.id, f.assignedTo, `due:${dueDay(f.dueDate, timeZone)}`);
    const told = await notifyPerson(store, {
      userId: f.assignedTo, type: "crm_follow_up", prefKey: "crmReminders",
      title: soonTitle(f, now), message: `Due at ${clockOf(f.dueDate, timeZone)}${about(nameOf(f))}.`,
      link: followUpLink(f.id), workspaceId: f.workspaceId,
    });
    if (told) sent += 1;
  }

  for (const { followUp: f, day, zone } of today) {
    if (ctx.outOfTime()) return sent;
    if (waiting.has(f.assignedTo)) continue;
    if (!(await ctx.canOpenCrm(f.assignedTo, f.organizationId, f.workspaceId))) continue;
    if (!(await claimReminder(store, FOLLOW_UP_DUE, f.id, f.assignedTo, `due:${day}`))) continue;
    const told = await notifyPerson(store, {
      userId: f.assignedTo, type: "crm_follow_up", prefKey: "crmReminders",
      title: `Follow-up due today: ${followUpTitle(f.title)}`, message: dueTodayMessage(f, zone, nameOf(f)),
      link: followUpLink(f.id), workspaceId: f.workspaceId,
    });
    if (told) sent += 1;
  }
  return sent;
}
