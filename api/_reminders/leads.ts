import { claimReminder, NOBODY, notifyPerson, plain, type Notice, type ReminderBase, type ReminderContext } from "./core.js";
import { EMAIL_INBOX_PAGE, leadLink, leadRecipient, LEADS_PAGE, type CrmReads, type LeadInfo } from "./crm.js";
import { groupOf, type NoticeItem } from "./shared/types.js";
import { dayLabel, inLocalHours, localDate, localTime, MORNING_HOUR, workingHoursBetween } from "./times.js";

/**
 * A lead answered, and leads that wait.
 *
 *   answered      when a reply from a lead is recorded, the lead's owner is
 *                 told on the next run (within 5 minutes): "Elena Rossi
 *                 answered", with the first line of what they wrote.
 *   no answer     24 hours after their reply nobody has written back or
 *                 logged anything on the lead: one nudge.
 *   new lead      a lead nobody has contacted one working day after it came
 *                 in: one nudge.
 *
 * One place sees every reply, whoever recorded it: the answers to emails
 * written on a lead's page (crm_email_replies: the mail worker's
 * record_crm_reply and the documents server's record_crm_mailbox_reply both
 * write there) and the answers to campaigns and sequences
 * (email_inbox_events with their words in email_reply_texts).
 *
 * Who: the lead's owner, else the organisation's owner. Never the lead.
 * The nudges wait for the day (8 to 20 on the person's own clock); the one
 * about a new lead also waits for a working day. Switch: CRM reminders.
 *
 * What a lead wrote is a stranger's words: shown as plain text, one line,
 * cut short. It is never read as HTML and never acted on.
 */

export type LeadReply = {
  /** crm: an answer to an email written on a lead's page. campaign: an answer to a campaign or sequence email. */
  source: "crm" | "campaign";
  id: string;
  organizationId: string;
  workspaceId: string | null;
  contactId: string | null;
  /** The address it came from. */
  address: string;
  body: string;
  /** When it came. */
  at: string;
};

/** Something done on a lead that is not the lead's own doing: an email out, a call, a note, a meeting. */
export type LeadTouch = { contactId: string; type: string; at: string };

export interface LeadReads {
  /** The replies recorded between the two moments, oldest first. */
  repliesBetween(from: string, until: string, limit: number): Promise<LeadReply[]>;
  /** What was done on these leads since `since` by the team or its agents (never the lead's own reply or a bounce). */
  touchesSince(contactIds: string[], since: string): Promise<LeadTouch[]>;
  /** CRM leads (not prospects) that came in between the two moments, are still new and were never emailed. Oldest first. */
  newLeads(from: string, until: string, limit: number): Promise<LeadInfo[]>;
}

type Store = ReminderBase & CrmReads & LeadReads;

export const LEAD_REPLY = "crm_lead_reply";
export const LEAD_REPLY_WAITING = "crm_lead_reply_waiting";
export const LEAD_NOT_CONTACTED = "crm_lead_not_contacted";
const ONCE = "once";

const HOUR = 3_600_000;
/** A reply recorded longer ago than this is no longer announced (the run was down, or the reminders were just set up). */
export const REPLY_LOOK_BACK_HOURS = 6;
/** A reply waits this long before the nudge. */
export const REPLY_WAIT_HOURS = 24;
/** A reply older than this is not nudged about any more. */
export const REPLY_NUDGE_UNTIL_HOURS = 72;
/** A new lead waits this many working hours (one working day) before the nudge. */
export const NEW_LEAD_WAIT_HOURS = 24;
/** A lead older than this is not nudged about any more. */
export const NEW_LEAD_LOOK_BACK_DAYS = 7;
/** Nudges go out in the day only. */
export const NUDGE_UNTIL_HOUR = 20;
const BATCH = 200;
/** What counts as having contacted a lead. */
const CONTACT_TYPES = new Set(["call", "email", "meeting"]);
/** Lines the timeline writes by itself. */
const AUTOMATIC_TYPES = new Set(["contact_created", "company_created"]);

/**
 * The first line of what somebody wrote, as plain words: no quoted earlier
 * email, no tags, one line, cut short.
 */
export function firstLine(body: string, max: number = 140): string {
  for (const raw of String(body ?? "").split(/\r?\n/)) {
    const line = plain(raw.replace(/<[^>]*>/g, " "), 2000);
    if (!line || line.startsWith(">")) continue;
    // "On 10 Dec, Sam wrote:" opens the quoted email: what follows is ours.
    if (/^on .{0,200}wrote:?$/i.test(line) || /^-{2,} ?original message/i.test(line)) break;
    return plain(line, max);
  }
  return "";
}

const nameOf = (lead: LeadInfo | undefined, address: string): string => plain(lead?.name || address || "A lead", 80);

/** Tells the owner of each lead that just answered. Returns how many notices went out. */
export async function tellLeadReplies(ctx: ReminderContext<Store>): Promise<number> {
  const { store, now } = ctx;
  const replies = await store.repliesBetween(new Date(now.getTime() - REPLY_LOOK_BACK_HOURS * HOUR).toISOString(), now.toISOString(), BATCH);
  if (replies.length === 0) return 0;
  const done = new Set(await store.claimed(LEAD_REPLY, replies.map((r) => r.id)));
  const fresh = replies.filter((r) => !done.has(r.id));
  if (fresh.length === 0) return 0;
  const leadIds = [...new Set(fresh.map((r) => r.contactId).filter((id): id is string => !!id))];
  const leads = new Map((leadIds.length > 0 ? await store.leads(leadIds) : []).map((l) => [l.id, l]));

  let sent = 0;
  for (const r of fresh) {
    if (ctx.outOfTime()) break;
    const lead = r.contactId ? leads.get(r.contactId) : undefined;
    const to = await leadRecipient(ctx, lead, r.organizationId, r.workspaceId);
    // Nobody to tell: written down all the same, so it is not looked at again.
    if (!(await claimReminder(store, LEAD_REPLY, r.id, to ?? NOBODY, ONCE)) || !to) continue;
    const words = firstLine(r.body);
    const told = await notifyPerson(store, {
      userId: to, type: "crm_lead_reply", prefKey: "crmReminders",
      title: `${nameOf(lead, r.address)} answered`,
      message: words ? `“${words}”` : "Open the lead to read the answer.",
      // A prospect of the Email page has no page in the CRM: its answers are read in the Email inbox.
      link: lead && !lead.isProspect ? leadLink(lead.id) : EMAIL_INBOX_PAGE,
      workspaceId: r.workspaceId,
    });
    if (told) sent += 1;
  }
  return sent;
}

/** One nudge for a reply nobody answered in 24 hours. Returns how many went out. */
export async function nudgeUnansweredReplies(ctx: ReminderContext<Store>): Promise<number> {
  const { store, now } = ctx;
  const all = await store.repliesBetween(new Date(now.getTime() - REPLY_NUDGE_UNTIL_HOURS * HOUR).toISOString(), new Date(now.getTime() - REPLY_WAIT_HOURS * HOUR).toISOString(), BATCH);
  const replies = all.filter((r) => r.contactId);
  if (replies.length === 0) return 0;
  const done = new Set(await store.claimed(LEAD_REPLY_WAITING, replies.map((r) => r.id)));
  const open = replies.filter((r) => !done.has(r.id));
  if (open.length === 0) return 0;
  const contactIds = [...new Set(open.map((r) => r.contactId as string))];
  const leads = new Map((await store.leads(contactIds)).map((l) => [l.id, l]));
  const earliest = open.reduce((min, r) => (r.at < min ? r.at : min), open[0].at);
  const touches = await store.touchesSince(contactIds, earliest);

  let sent = 0;
  for (const r of open) {
    if (ctx.outOfTime()) break;
    const lead = leads.get(r.contactId as string);
    const answered = touches.some((t) => t.contactId === r.contactId && t.at > r.at && !AUTOMATIC_TYPES.has(t.type));
    const to = !lead || lead.isProspect || answered ? null : await leadRecipient(ctx, lead, r.organizationId, r.workspaceId);
    if (!to) {
      // Answered, gone, or nobody to tell: settled.
      await claimReminder(store, LEAD_REPLY_WAITING, r.id, NOBODY, ONCE);
      continue;
    }
    const { timeZone } = await ctx.person(to);
    if (!inLocalHours(now, timeZone, MORNING_HOUR, NUDGE_UNTIL_HOUR)) continue;
    if (!(await claimReminder(store, LEAD_REPLY_WAITING, r.id, to, ONCE))) continue;
    const told = await notifyPerson(store, {
      userId: to, type: "crm_lead_waiting", prefKey: "crmReminders",
      title: `${nameOf(lead, r.address)} is waiting for an answer`,
      message: `Their email came on ${dayLabel(localDate(new Date(r.at), timeZone))}. Nobody has written back yet.`,
      link: leadLink((lead as LeadInfo).id), workspaceId: r.workspaceId,
    });
    if (told) sent += 1;
  }
  return sent;
}

/** One line about one new lead, or one about several: a list brought in at once never becomes a flood of notices. */
export function newLeadNotice(userId: string, leads: LeadInfo[], zone: string): Notice {
  const first = leads[0];
  const workspaces = [...new Set(leads.map((l) => l.workspaceId))];
  const workspaceId = workspaces.length === 1 ? workspaces[0] : null;
  if (leads.length === 1) {
    return {
      userId, type: "crm_lead_waiting", prefKey: "crmReminders",
      title: `New lead not contacted: ${nameOf(first, first.email)}`,
      message: `Added on ${dayLabel(localDate(new Date(first.created), zone))}. Nobody has contacted this lead yet.`,
      link: leadLink(first.id), workspaceId,
    };
  }
  const items = leads.map((l): NoticeItem => ({ text: nameOf(l, l.email), link: leadLink(l.id), note: `added ${dayLabel(localDate(new Date(l.created), zone))}` }));
  return {
    userId, type: "crm_lead_waiting", prefKey: "crmReminders",
    title: `${leads.length} new leads are not contacted yet`,
    message: `Nobody has contacted them yet. The first is ${nameOf(first, first.email)}.`,
    link: LEADS_PAGE, workspaceId,
    details: { groups: [groupOf("New leads nobody has contacted", items)] },
  };
}

/** One nudge for a new lead nobody contacted after a working day. Returns how many notices went out. */
export async function nudgeNewLeads(ctx: ReminderContext<Store>): Promise<number> {
  const { store, now } = ctx;
  const found = await store.newLeads(new Date(now.getTime() - NEW_LEAD_LOOK_BACK_DAYS * 24 * HOUR).toISOString(), new Date(now.getTime() - NEW_LEAD_WAIT_HOURS * HOUR).toISOString(), BATCH);
  if (found.length === 0) return 0;
  const done = new Set(await store.claimed(LEAD_NOT_CONTACTED, found.map((l) => l.id)));
  const open = found.filter((l) => !done.has(l.id));
  if (open.length === 0) return 0;
  const touches = await store.touchesSince(open.map((l) => l.id), open.reduce((min, l) => (l.created < min ? l.created : min), open[0].created));

  const owed = new Map<string, LeadInfo[]>();
  for (const lead of open) {
    if (ctx.outOfTime()) break;
    const contacted = touches.some((t) => t.contactId === lead.id && CONTACT_TYPES.has(t.type));
    const to = contacted ? null : await leadRecipient(ctx, lead, lead.organizationId, lead.workspaceId);
    if (!to) {
      await claimReminder(store, LEAD_NOT_CONTACTED, lead.id, NOBODY, ONCE);
      continue;
    }
    const { timeZone } = await ctx.person(to);
    // A working day of the person's own week, and then only in the day, Monday to Friday.
    if (workingHoursBetween(new Date(lead.created), now, timeZone) < NEW_LEAD_WAIT_HOURS) continue;
    if (!inLocalHours(now, timeZone, MORNING_HOUR, NUDGE_UNTIL_HOUR) || localTime(now, timeZone).weekday > 5) continue;
    if (!(await claimReminder(store, LEAD_NOT_CONTACTED, lead.id, to, ONCE))) continue;
    owed.set(to, [...(owed.get(to) ?? []), lead]);
  }

  let sent = 0;
  for (const [userId, leads] of owed) {
    const { timeZone } = await ctx.person(userId);
    if (await notifyPerson(store, newLeadNotice(userId, leads, timeZone))) sent += 1;
  }
  return sent;
}
