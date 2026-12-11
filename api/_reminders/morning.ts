import { claimReminder, MORNING, notifyPerson, opens, opensCrm, plain, usesPage, type Notice, type Reach, type ReminderBase, type ReminderContext, type ReminderPerson } from "./core.js";
import { FOLLOW_UPS_PAGE, followUpLink, leadLink, type CrmReads } from "./crm.js";
import { FOLLOW_UP_DUE, followUpTitle, type FollowUp, type FollowUpReads } from "./followUps.js";
import { groupOf, type NoticeItem } from "./shared/types.js";
import { clockOf, dayLabel, dueDay, hasTimeOfDay, localDate, MORNING_HOUR, MORNING_UNTIL_HOUR, zonesInWindow } from "./times.js";

/**
 * The morning pass: once a day, from 8 in the morning of the person's own
 * day, one look at what today holds for them.
 *
 *   the summary   one line in the bell ("Your day: 3 tasks, 2 follow-ups,
 *                 1 meeting") and one email that lists the things, grouped,
 *                 each with its link and its workspace. Only when there is
 *                 something. Switch: Morning summary.
 *   on its own    a person who switched the summary off still gets the line
 *                 about overdue follow-ups (switch: CRM reminders). It is
 *                 part of the summary otherwise, never sent on top of it.
 *   not twice     a follow-up that is due today and listed in the summary
 *                 gets no "due today" notice of its own beside it (the
 *                 notice a few minutes before its time still comes).
 *
 * Only things of workspaces the person opens are counted or named.
 *
 * To add something to the summary (HR requests that wait, posts to approve):
 * write a DayPart and add it to DAY_PARTS. It gets the person and what they
 * open, and gives back sections; an empty one is left out.
 */

export { MORNING, MORNING_UNTIL_HOUR };
/** People looked at in one run. */
export const MORNING_BATCH = 40;
const HOUR = 3_600_000;
const LIST_LIMIT = 200;

export const MY_TASKS_PAGE = "/tasks";
export const CALENDAR_PAGE = "/calendar";
export const EMAIL_TASKS_PAGE = "/email?tab=tasks";
export const APPROVALS_PAGE = "/crm/automation";

export type DaySection = {
  key: string;
  /** What the title counts it as, one and many: sections with the same words are added up ("3 tasks"). */
  word: [string, string];
  /** The heading of its list in the email. */
  title: string;
  /** One sentence for the bell: "2 tasks due today". */
  summary: string;
  items: NoticeItem[];
  /** How many things it stands for, when that is not the number of items. */
  count?: number;
  /** Where the bell line leads when this is the first section. */
  link: string;
  /** What goes out in its place when the person switched the summary off (left out: nothing). */
  alone?: Notice;
  /**
   * Reminders of their own that the summary stands for. When the summary goes
   * out, each is written into the log for this person, so it is not sent on
   * top (a follow-up that is due today, listed in the summary).
   */
  covers?: Array<{ kind: string; subjectId: string; slot: string }>;
};

export type DayInput<S extends ReminderBase = ReminderBase> = { ctx: ReminderContext<S>; person: ReminderPerson; reach: Reach; today: string };
export type DayPart<S extends ReminderBase = ReminderBase> = (input: DayInput<S>) => Promise<DaySection[]>;

// ── what the parts read ─────────────────────────────────────────────────

export type DayTask = { id: string; title: string; dueDate: string | null; meetingAt: string | null; projectId: string };
export type DayProject = { id: string; name: string; organizationId: string; workspaceId: string | null };
export type DayCrmMeeting = { id: string; title: string; startsAt: string; organizationId: string; workspaceId: string | null; contactId: string | null };
export type DayBooking = { id: string; title: string; name: string; startsAt: string; organizationId: string; workspaceId: string | null; contactId: string | null; taskId: string | null };
export type DaySequenceTask = { id: string; kind: string; dueAt: string; sequenceName: string; organizationId: string; workspaceId: string | null };

export interface DayReads {
  /** Tasks given to the person that are not done and are due before `until`, latest first. */
  tasksDue(userId: string, until: string, limit: number): Promise<DayTask[]>;
  /** Tasks with a meeting between the two moments that are given to the person or were made by them. */
  taskMeetings(userId: string, from: string, until: string): Promise<DayTask[]>;
  projects(ids: string[]): Promise<DayProject[]>;
  /** Meetings with leads the person planned (crm_meetings) that are not cancelled and start between the two moments. */
  crmMeetings(userId: string, from: string, until: string): Promise<DayCrmMeeting[]>;
  /** Meetings booked with the person (crm_bookings) that still stand and start between the two moments. */
  bookings(userId: string, from: string, until: string): Promise<DayBooking[]>;
  /** Open tasks of email sequences (a call, an email to write) given to the person and due before `until`. */
  sequenceTasks(userId: string, until: string, limit: number): Promise<DaySequenceTask[]>;
  /** How many approvals wait for a person's yes in each of these workspaces (workspaces with none are absent). */
  approvalsWaiting(workspaceIds: string[]): Promise<Record<string, number>>;
}

type Store = ReminderBase & DayReads & FollowUpReads & CrmReads;

// ── words ───────────────────────────────────────────────────────────────

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;
const joined = (...parts: Array<string | null | undefined>): string | undefined => parts.filter((p): p is string => !!p).join(" · ") || undefined;
const sizeOf = (s: DaySection): number => s.count ?? s.items.length;

/** "Your day: 3 tasks, 2 follow-ups, 1 meeting" */
export function dayTitle(sections: DaySection[]): string {
  const counts = new Map<string, { n: number; word: [string, string] }>();
  for (const s of sections) {
    const kept = counts.get(s.word[1]) ?? { n: 0, word: s.word };
    kept.n += sizeOf(s);
    counts.set(s.word[1], kept);
  }
  return `Your day: ${[...counts.values()].map((c) => many(c.n, c.word[0], c.word[1])).join(", ")}`;
}

/** The whole summary as one notice. */
export function dayNotice(userId: string, sections: DaySection[]): Notice {
  return {
    userId, type: "daily_summary", prefKey: "dailySummary",
    title: dayTitle(sections),
    message: `${sections.map((s) => s.summary).join(". ")}.`,
    link: sections[0].link,
    // It gathers every workspace the person opens, so it belongs to none.
    workspaceId: null,
    details: { groups: sections.map((s) => groupOf(s.title, s.items)) },
  };
}

/** One sentence about a person's overdue follow-ups, oldest first. */
export function overdueMessage(overdue: Array<{ title: string; day: string }>): string {
  const oldest = overdue[0];
  const title = followUpTitle(oldest.title);
  return overdue.length === 1
    ? `“${title}” has been open since ${dayLabel(oldest.day)}.`
    : `${overdue.length} follow-ups are overdue. The oldest is “${title}”, due ${dayLabel(oldest.day)}.`;
}

// ── the parts ───────────────────────────────────────────────────────────

/** Tasks due today and overdue tasks, with their project and workspace. */
export const taskPart: DayPart<Store> = async ({ ctx, person, reach, today }) => {
  // Everything due up to the end of today, wherever on earth today is.
  const tasks = (await ctx.store.tasksDue(person.userId, new Date(ctx.now.getTime() + 24 * HOUR).toISOString(), LIST_LIMIT)).filter((t) => t.dueDate);
  if (tasks.length === 0) return [];
  const projects = new Map((await ctx.store.projects([...new Set(tasks.map((t) => t.projectId))])).map((p) => [p.id, p]));
  const dueToday: NoticeItem[] = [];
  const overdue: NoticeItem[] = [];
  for (const t of tasks) {
    const project = projects.get(t.projectId);
    if (!project || !opens(reach, project.organizationId, project.workspaceId)) continue;
    const day = localDate(new Date(t.dueDate as string), person.timeZone);
    if (day > today) continue;
    const workspace = reach.workspaces.find((w) => w.workspaceId === project.workspaceId)?.name;
    const link = `/project/${project.id}?taskId=${encodeURIComponent(t.id)}`;
    if (day === today) dueToday.push({ text: plain(t.title, 120), link, note: joined(project.name, workspace) });
    else overdue.push({ text: plain(t.title, 120), link, note: joined(`due ${dayLabel(day)}`, project.name, workspace) });
  }
  const out: DaySection[] = [];
  if (dueToday.length > 0) out.push({ key: "tasks-today", word: ["task", "tasks"], title: "Tasks due today", summary: many(dueToday.length, "task due today", "tasks due today"), items: dueToday, link: MY_TASKS_PAGE });
  if (overdue.length > 0) out.push({ key: "tasks-overdue", word: ["task", "tasks"], title: "Overdue tasks", summary: many(overdue.length, "overdue task", "overdue tasks"), items: overdue, link: MY_TASKS_PAGE });
  return out;
};

export const OVERDUE_FOLLOW_UPS = "follow-ups-overdue";

/** CRM follow-ups due today and overdue ones. A follow-up a booking made is left to the meetings. */
export const followUpPart: DayPart<Store> = async ({ ctx, person, reach, today }) => {
  const all = await ctx.store.followUpsOf(person.userId, new Date(ctx.now.getTime() + 24 * HOUR).toISOString(), LIST_LIMIT);
  const mine = all.filter((f) => opensCrm(reach, f.organizationId, f.workspaceId));
  if (mine.length === 0) return [];
  const booked = new Set((await ctx.store.bookings(person.userId, new Date(ctx.now.getTime() - 24 * HOUR).toISOString(), new Date(ctx.now.getTime() + 24 * HOUR).toISOString())).map((b) => b.taskId).filter(Boolean));
  const leadIds = [...new Set(mine.map((f) => f.contactId).filter((id): id is string => !!id))];
  const names = new Map((leadIds.length > 0 ? await ctx.store.leads(leadIds) : []).map((l) => [l.id, l.name]));
  const workspaceOf = (f: FollowUp): string | undefined => reach.workspaces.find((w) => w.workspaceId === f.workspaceId)?.name;

  const dueToday: NoticeItem[] = [];
  const covers: NonNullable<DaySection["covers"]> = [];
  const overdue: Array<{ followUp: FollowUp; day: string }> = [];
  for (const f of mine) {
    const day = dueDay(f.dueDate, person.timeZone);
    if (day > today) continue;
    if (day < today) overdue.push({ followUp: f, day });
    else if (!booked.has(f.id)) {
      const time = hasTimeOfDay(f.dueDate) ? `${clockOf(f.dueDate, person.timeZone)} ` : "";
      dueToday.push({ text: `${time}${followUpTitle(f.title)}`, link: followUpLink(f.id), note: joined(f.contactId ? names.get(f.contactId) : undefined, workspaceOf(f)) });
      // The same slot as the follow-up's own "due today" notice (followUps.ts): the summary says it instead.
      covers.push({ kind: FOLLOW_UP_DUE, subjectId: f.id, slot: `due:${day}` });
    }
  }
  const out: DaySection[] = [];
  if (dueToday.length > 0) out.push({ key: "follow-ups-today", word: ["follow-up", "follow-ups"], title: "Follow-ups today", summary: many(dueToday.length, "follow-up today", "follow-ups today"), items: dueToday, link: FOLLOW_UPS_PAGE, covers });
  if (overdue.length > 0) {
    const items = overdue.map(({ followUp: f, day }): NoticeItem => ({ text: followUpTitle(f.title), link: followUpLink(f.id), note: joined(`due ${dayLabel(day)}`, f.contactId ? names.get(f.contactId) : undefined, workspaceOf(f)) }));
    const workspaces = [...new Set(overdue.map((o) => o.followUp.workspaceId))];
    out.push({
      key: OVERDUE_FOLLOW_UPS, word: ["follow-up", "follow-ups"], title: "Overdue follow-ups",
      summary: many(overdue.length, "overdue follow-up", "overdue follow-ups"), items, link: FOLLOW_UPS_PAGE,
      alone: {
        userId: person.userId, type: "crm_follow_up", prefKey: "crmReminders", title: "Overdue follow-ups",
        message: overdueMessage(overdue.map((o) => ({ title: o.followUp.title, day: o.day }))),
        link: overdue.length === 1 ? followUpLink(overdue[0].followUp.id) : FOLLOW_UPS_PAGE,
        workspaceId: workspaces.length === 1 ? workspaces[0] : null,
        details: { groups: [groupOf("Overdue follow-ups", items)] },
      },
    });
  }
  return out;
};

/** Today's meetings: on a task, planned with a lead, or booked by somebody. Earliest first. */
export const meetingPart: DayPart<Store> = async ({ ctx, person, reach, today }) => {
  const from = new Date(ctx.now.getTime() - 24 * HOUR).toISOString();
  const until = new Date(ctx.now.getTime() + 24 * HOUR).toISOString();
  const isToday = (iso: string): boolean => localDate(new Date(iso), person.timeZone) === today;
  const workspaceOf = (id: string | null): string | undefined => reach.workspaces.find((w) => w.workspaceId === id)?.name;
  const found: Array<{ at: string; item: NoticeItem }> = [];
  const covers: NonNullable<DaySection["covers"]> = [];

  const onTasks = (await ctx.store.taskMeetings(person.userId, from, until)).filter((t) => t.meetingAt && isToday(t.meetingAt));
  if (onTasks.length > 0) {
    const projects = new Map((await ctx.store.projects([...new Set(onTasks.map((t) => t.projectId))])).map((p) => [p.id, p]));
    for (const t of onTasks) {
      const project = projects.get(t.projectId);
      if (!project || !opens(reach, project.organizationId, project.workspaceId)) continue;
      const at = t.meetingAt as string;
      found.push({ at, item: { text: `${clockOf(at, person.timeZone)} ${plain(t.title, 120)}`, link: `/project/${project.id}?taskId=${encodeURIComponent(t.id)}`, note: joined(project.name, workspaceOf(project.workspaceId)) } });
    }
  }
  for (const m of await ctx.store.crmMeetings(person.userId, from, until)) {
    if (!isToday(m.startsAt) || !opensCrm(reach, m.organizationId, m.workspaceId)) continue;
    found.push({ at: m.startsAt, item: { text: `${clockOf(m.startsAt, person.timeZone)} ${plain(m.title, 120)}`, link: m.contactId ? leadLink(m.contactId) : CALENDAR_PAGE, note: workspaceOf(m.workspaceId) } });
  }
  for (const b of await ctx.store.bookings(person.userId, from, until)) {
    if (!isToday(b.startsAt) || !opensCrm(reach, b.organizationId, b.workspaceId)) continue;
    // The follow-up the booking put on the person's list is this same meeting: no "due today" notice for it on top.
    if (b.taskId) covers.push({ kind: FOLLOW_UP_DUE, subjectId: b.taskId, slot: `due:${today}` });
    // The booker's name is a stranger's words: plain text, cut short.
    found.push({ at: b.startsAt, item: { text: `${clockOf(b.startsAt, person.timeZone)} ${plain(b.title, 80)}`, link: b.contactId ? leadLink(b.contactId) : CALENDAR_PAGE, note: joined(plain(b.name, 60) ? `with ${plain(b.name, 60)}` : undefined, workspaceOf(b.workspaceId)) } });
  }
  if (found.length === 0) return [];
  found.sort((a, b) => a.at.localeCompare(b.at));
  return [{ key: "meetings", word: ["meeting", "meetings"], title: "Meetings today", summary: many(found.length, "meeting today", "meetings today"), items: found.map((f) => f.item), link: CALENDAR_PAGE, covers }];
};

const SEQUENCE_TASK_WORDS: Record<string, string> = { call: "Call", manual_email: "Write an email", linkedin: "LinkedIn step", todo: "To-do" };

/** Tasks of email sequences that are due: a call to make, an email to write by hand. */
export const sequencePart: DayPart<Store> = async ({ ctx, person, reach, today }) => {
  const tasks = await ctx.store.sequenceTasks(person.userId, new Date(ctx.now.getTime() + 24 * HOUR).toISOString(), LIST_LIMIT);
  const items: NoticeItem[] = [];
  for (const t of tasks) {
    // Sequences are on the Email page: somebody whose Email is switched off has no email tasks to be told about.
    if (!usesPage(reach, t.organizationId, t.workspaceId, "email") || localDate(new Date(t.dueAt), person.timeZone) > today) continue;
    items.push({ text: `${SEQUENCE_TASK_WORDS[t.kind] ?? "Task"}${t.sequenceName ? `: ${plain(t.sequenceName, 80)}` : ""}`, link: EMAIL_TASKS_PAGE, note: reach.workspaces.find((w) => w.workspaceId === t.workspaceId)?.name });
  }
  if (items.length === 0) return [];
  return [{ key: "sequence-tasks", word: ["email task", "email tasks"], title: "Email tasks due", summary: many(items.length, "email task due", "email tasks due"), items, link: EMAIL_TASKS_PAGE }];
};

/** What waits for this person's yes: the approvals of the CRM agents, for the people who may give them (owner and admins). */
export const approvalPart: DayPart<Store> = async ({ ctx, reach }) => {
  const mine = reach.workspaces.filter((w) => w.role === "owner" || w.role === "admin");
  if (mine.length === 0) return [];
  const waiting = await ctx.store.approvalsWaiting(mine.map((w) => w.workspaceId));
  const items: NoticeItem[] = [];
  let count = 0;
  for (const w of mine) {
    const n = waiting[w.workspaceId] ?? 0;
    if (n <= 0) continue;
    count += n;
    items.push({ text: many(n, "approval", "approvals"), link: APPROVALS_PAGE, note: w.name });
  }
  if (count === 0) return [];
  return [{ key: "approvals", word: ["approval waiting", "approvals waiting"], title: "Waiting for your yes", summary: many(count, "approval waiting for your yes", "approvals waiting for your yes"), items, count, link: APPROVALS_PAGE }];
};

/** Everything the summary is made of, in the order it is shown. Add a part here to put something else in it. */
export const DAY_PARTS: Array<DayPart<Store>> = [taskPart, followUpPart, meetingPart, sequencePart, approvalPart];

// ── the pass ────────────────────────────────────────────────────────────

/** What today holds for one person. */
export async function dayOf(ctx: ReminderContext<Store>, userId: string, parts: Array<DayPart<Store>> = DAY_PARTS): Promise<DaySection[]> {
  const person = await ctx.person(userId);
  const reach = await ctx.reach(userId);
  // Somebody who is in no team has nothing to be told about.
  if (reach.orgs.length === 0) return [];
  const input: DayInput<Store> = { ctx, person, reach, today: localDate(ctx.now, person.timeZone) };
  const sections: DaySection[] = [];
  for (const part of parts) sections.push(...(await part(input)));
  return sections.filter((s) => sizeOf(s) > 0);
}

/**
 * Looks at the people whose morning it is and who were not looked at today.
 * Returns how many notices went out.
 */
export async function runMorning(ctx: ReminderContext<Store>, parts: Array<DayPart<Store>> = DAY_PARTS): Promise<number> {
  const { store, now } = ctx;
  const zones = zonesInWindow(await store.timeZones(), now, MORNING_HOUR, MORNING_UNTIL_HOUR);
  if (zones.length === 0) return 0;
  const people = await store.peopleToServe(MORNING, zones.map((z) => ({ zone: z.zone, slot: z.date })), MORNING_BATCH);
  let sent = 0;
  for (const p of people) {
    if (ctx.outOfTime()) break;
    try {
      const person = await ctx.person(p.userId);
      const today = localDate(now, person.timeZone);
      // Read first, then take today's turn: a failure while reading leaves the turn for the next run.
      const sections = await dayOf(ctx, p.userId, parts);
      if (!(await claimReminder(store, MORNING, p.userId, p.userId, today))) continue;
      if (sections.length === 0) continue;
      if (await notifyPerson(store, dayNotice(p.userId, sections))) {
        sent += 1;
        // What the summary stands for is not sent on top of it.
        for (const s of sections) for (const c of s.covers ?? []) await claimReminder(store, c.kind, c.subjectId, p.userId, c.slot);
        continue;
      }
      // The summary is switched off: what a section sends on its own still goes (each under its own switch).
      for (const s of sections) if (s.alone && (await notifyPerson(store, s.alone))) sent += 1;
    } catch (e) {
      // One person's trouble never costs the others their morning. The name only: the text can carry what somebody wrote.
      console.error("[reminders] a morning summary was not made", e instanceof Error ? e.name : "unknown");
    }
  }
  return sent;
}
