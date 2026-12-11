import { claimReminder, notifyPerson, plain, type ReminderBase, type ReminderContext } from "./core.js";
import type { DayPart, DaySection } from "./morning.js";
import { hrDecides } from "./shared/pageAccess.js";
import { groupOf, type NoticeItem } from "./shared/types.js";
import { addDays, clockOf, dayLabel, daysBetween, localDate } from "./times.js";

/**
 * HR reminders. ("Your payslip is ready" and the leave notices are written
 * by the database the moment it happens: migration 287.)
 *
 *   still clocked in   a shift that has been open for 10 hours: one reminder
 *                      to that person, once per shift. A REMINDER ONLY. The
 *                      clock is never stopped for anybody and no request is
 *                      filed for them (migration 225 removed the last job
 *                      that did): only the person ends their own shift.
 *   a document         an HR document with an expiry date (a contract, an ID,
 *   expires            a certificate): at 30 days, at 7 days and on the day,
 *                      to the person it belongs to and to the people who
 *                      decide in HR. Part of the morning summary.
 *   pay day is near    a pay run that is still a draft with its pay day in 2
 *                      days or less: to the owner, once per run. Part of the
 *                      morning summary. The run is never finished or marked
 *                      paid by a reminder.
 *
 * Switch: HR reminders. HR belongs to the whole team, so these notices carry
 * no workspace.
 */

// ── still clocked in ────────────────────────────────────────────────────

export type OpenShift = { id: string; userId: string; organizationId: string; /** ISO moment. */ clockedInAt: string };

export interface ClockReads {
  /** Shifts that are still open and began at or before `before`, the newest first. */
  openShifts(before: string, limit: number): Promise<OpenShift[]>;
}

export const CLOCK_STILL_IN = "clock_still_in";
/** A shift is mentioned once it has been open this long. */
export const OPEN_SHIFT_HOURS = 10;
export const SHIFT_LIMIT = 300;
export const MY_HOURS_PAGE = "/hr?tab=me";

/** "You are still clocked in since 08:02. Clock out if you have finished." With the day when the shift began on an earlier one. */
export function stillClockedInMessage(clockedInAt: string, now: Date, zone: string): string {
  const day = localDate(new Date(clockedInAt), zone);
  const on = day === localDate(now, zone) ? "" : ` on ${dayLabel(day)}`;
  return `You are still clocked in since ${clockOf(clockedInAt, zone)}${on}. Clock out if you have finished.`;
}

/** Reminds people whose shift has been open for 10 hours. It only reminds. Returns how many notices went out. */
export async function remindOpenShifts(ctx: ReminderContext<ReminderBase & ClockReads>): Promise<number> {
  const { store, now } = ctx;
  const shifts = await store.openShifts(new Date(now.getTime() - OPEN_SHIFT_HOURS * 3_600_000).toISOString(), SHIFT_LIMIT);
  let sent = 0;
  for (const shift of shifts) {
    if (ctx.outOfTime()) break;
    // Somebody who left the team is not written to.
    if (!(await ctx.reach(shift.userId)).orgs.some((o) => o.organizationId === shift.organizationId)) continue;
    if (!(await claimReminder(store, CLOCK_STILL_IN, shift.id, shift.userId, "once"))) continue;
    const { timeZone } = await ctx.person(shift.userId);
    const told = await notifyPerson(store, {
      userId: shift.userId, type: "hr_reminder", prefKey: "hrReminders", title: "You are still clocked in",
      message: stillClockedInMessage(shift.clockedInAt, now, timeZone), link: MY_HOURS_PAGE, workspaceId: null,
    });
    if (told) sent += 1;
  }
  return sent;
}

// ── documents that expire, and a pay day that is near ───────────────────

export type ExpiringDocument = {
  id: string;
  title: string;
  /** Whose document it is. */
  userId: string;
  /** Their name, for the people who decide in HR; "" when it is not known. */
  personName: string;
  organizationId: string;
  /** "2027-01-10". */
  expiresOn: string;
};

export type DraftPayRun = { id: string; organizationId: string; periodStart: string; periodEnd: string; /** "2026-12-31". */ payDate: string };

export interface HrDayReads {
  /** HR documents of an organisation that expire between the two dates (both counted). With `userId`: that person's own only. */
  documentsExpiring(organizationId: string, from: string, until: string, userId: string | null): Promise<ExpiringDocument[]>;
  /** Pay runs of an organisation that are still a draft and have their pay day between the two dates (both counted). */
  draftPayRuns(organizationId: string, from: string, until: string): Promise<DraftPayRun[]>;
}

export const DOCUMENT_EXPIRES = "document_expires";
export const PAY_DAY_NEAR = "pay_day_near";
/** The three times a document is mentioned: within this many days, each once. */
export const EXPIRY_STEPS = [30, 7, 0] as const;
/** A draft pay run is mentioned when its pay day is at most this many days away. */
export const PAY_DAY_WARN_DAYS = 2;
export const MY_DOCUMENTS_PAGE = "/hr?tab=me&me=documents";
export const DOCUMENTS_PAGE = "/hr?tab=documents";
export const PAYROLL_PAGE = "/hr?tab=payroll";

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;
const joined = (...parts: Array<string | null | undefined>): string | undefined => parts.filter((p): p is string => !!p).join(" · ") || undefined;

/** The step a document is in with this many days left: 0 on its last day, 7 in its last week, 30 in its last 30 days; null outside them. */
export function expiryStep(daysLeft: number): number | null {
  if (daysLeft < 0 || daysLeft > EXPIRY_STEPS[0]) return null;
  return daysLeft === 0 ? 0 : daysLeft <= 7 ? 7 : 30;
}

/** "expires today", "expires tomorrow", "expires in 12 days". */
export const expiresWords = (daysLeft: number): string => (daysLeft === 0 ? "expires today" : daysLeft === 1 ? "expires tomorrow" : `expires in ${daysLeft} days`);

type Store = ReminderBase & HrDayReads;

/** HR documents that expire soon: the person's own, and everybody's for the people who decide in HR. */
export const documentPart: DayPart<Store> = async ({ ctx, person, reach, today }) => {
  const until = addDays(today, EXPIRY_STEPS[0]);
  const found: Array<{ doc: ExpiringDocument; daysLeft: number; step: number }> = [];
  for (const org of reach.orgs) {
    // A client who only looks at projects has no HR.
    if (org.role === "viewer") continue;
    const all = hrDecides(org.role, org.access).requests;
    for (const doc of await ctx.store.documentsExpiring(org.organizationId, today, until, all ? null : person.userId)) {
      const daysLeft = daysBetween(today, doc.expiresOn);
      const step = expiryStep(daysLeft);
      if (step !== null) found.push({ doc, daysLeft, step });
    }
  }
  if (found.length === 0) return [];
  // Each step is said once per document to each person: what was said already is left out.
  const said = new Set<string>();
  for (const step of EXPIRY_STEPS) {
    const ids = found.filter((f) => f.step === step).map((f) => f.doc.id);
    if (ids.length > 0) for (const id of await ctx.store.claimed(DOCUMENT_EXPIRES, ids, `step:${step}`, person.userId)) said.add(`${id}:${step}`);
  }
  const fresh = found.filter((f) => !said.has(`${f.doc.id}:${f.step}`)).sort((a, b) => a.daysLeft - b.daysLeft);
  if (fresh.length === 0) return [];

  const mine = (f: { doc: ExpiringDocument }): boolean => f.doc.userId === person.userId;
  const items: NoticeItem[] = fresh.map((f) => ({
    text: plain(f.doc.title, 120) || "Document", link: mine(f) ? MY_DOCUMENTS_PAGE : DOCUMENTS_PAGE,
    note: joined(mine(f) ? "yours" : f.doc.personName, `${expiresWords(f.daysLeft)} (${dayLabel(f.doc.expiresOn)})`),
  }));
  const link = fresh.every(mine) ? MY_DOCUMENTS_PAGE : DOCUMENTS_PAGE;
  const first = fresh[0];
  const title = "Documents that expire";
  const section: DaySection = {
    key: "documents-expiring", word: ["document expiring", "documents expiring"], title,
    summary: many(fresh.length, "document expires soon", "documents expire soon"), items, link,
    covers: fresh.map((f) => ({ kind: DOCUMENT_EXPIRES, subjectId: f.doc.id, slot: `step:${f.step}` })),
    alone: {
      userId: person.userId, type: "hr_reminder", prefKey: "hrReminders",
      title: fresh.length === 1 ? `A document ${expiresWords(first.daysLeft)}: ${plain(first.doc.title, 80) || "Document"}` : title,
      message: fresh.length === 1
        ? `${mine(first) ? "Your document" : first.doc.personName ? `${first.doc.personName}'s document` : "A document"} “${plain(first.doc.title, 80) || "Document"}” ${expiresWords(first.daysLeft)} (${dayLabel(first.doc.expiresOn)}).`
        : `${fresh.length} documents expire soon. The first one ${expiresWords(first.daysLeft)}.`,
      link, workspaceId: null, details: { groups: [groupOf(title, items)] },
    },
  };
  return [section];
};

/** A pay run that is still a draft with its pay day near: for the owner. */
export const payDayPart: DayPart<Store> = async ({ ctx, person, reach, today }) => {
  const runs: DraftPayRun[] = [];
  for (const org of reach.orgs) {
    // Only the owner finishes a pay run.
    if (org.role === "owner") runs.push(...(await ctx.store.draftPayRuns(org.organizationId, today, addDays(today, PAY_DAY_WARN_DAYS))));
  }
  if (runs.length === 0) return [];
  const said = new Set(await ctx.store.claimed(PAY_DAY_NEAR, runs.map((r) => r.id), "once", person.userId));
  const fresh = runs.filter((r) => !said.has(r.id)).sort((a, b) => a.payDate.localeCompare(b.payDate));
  if (fresh.length === 0) return [];
  const period = (r: DraftPayRun): string => `${dayLabel(r.periodStart)} to ${dayLabel(r.periodEnd)}`;
  const when = (r: DraftPayRun): string => {
    const days = daysBetween(today, r.payDate);
    return days === 0 ? "today" : days === 1 ? "tomorrow" : `in ${days} days`;
  };
  const items: NoticeItem[] = fresh.map((r) => ({ text: `Pay run ${period(r)}`, link: PAYROLL_PAGE, note: `pay day ${when(r)} (${dayLabel(r.payDate)}) · still a draft` }));
  const first = fresh[0];
  const title = "Pay day is near";
  return [{
    key: "pay-day-near", word: ["pay run to finish", "pay runs to finish"], title,
    summary: many(fresh.length, "pay run is still a draft", "pay runs are still a draft"), items, link: PAYROLL_PAGE,
    covers: fresh.map((r) => ({ kind: PAY_DAY_NEAR, subjectId: r.id, slot: "once" })),
    alone: {
      userId: person.userId, type: "hr_reminder", prefKey: "hrReminders", title: `Pay day ${when(first)}: the pay run is still a draft`,
      message: `The pay run for ${period(first)} has its pay day on ${dayLabel(first.payDate)} and is still a draft. Nothing is paid until you finish it.`,
      link: PAYROLL_PAGE, workspaceId: null, details: { groups: [groupOf(title, items)] },
    },
  }];
};
