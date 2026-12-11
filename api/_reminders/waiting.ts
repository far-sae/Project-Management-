import { managesSocial } from "../_social/access.js";
import { usesPage, type ReminderBase } from "./core.js";
import type { DayPart, DaySection } from "./morning.js";
import { hrDecides } from "./shared/pageAccess.js";
import { groupOf, type NoticeItem } from "./shared/types.js";

/**
 * "Waiting for your yes": once a day, the things that have waited more than
 * 24 hours for this person to decide, each kind with its count and its page.
 *
 *   HR          leave requests, clock-out requests, time fixes and expenses,
 *               for the people who decide them: the owner, and the people
 *               the owner gave HR to (expenses need all of HR). Never a
 *               person's own request. Switch: HR reminders.
 *   approvals   what the CRM agents ask before they act, for the owner and
 *               admins of a workspace whose CRM they use. Switch: CRM
 *               reminders.
 *   posts       social posts in review, for the people who manage Social
 *               media in that workspace. Switch: Social media alerts.
 *
 * They are parts of the morning summary (morning.ts), so a person gets one
 * email. Somebody who switched the summary off gets each line on its own,
 * under its own switch, once a day.
 *
 * A nudge only. Nothing here decides anything when time runs out: a request
 * stays open, and a post that waits for a yes is never posted because its
 * time came (only posts that were approved are ever sent).
 */

export type HrWaitingKind = "leave" | "clock_out" | "time_fix" | "expense";
export type HrWaiting = { kind: HrWaitingKind; /** Who asked. */ userId: string };

export interface WaitingReads {
  /** The HR requests of an organisation that still wait for a decision and were made before `before`. */
  hrWaiting(organizationId: string, before: string): Promise<HrWaiting[]>;
  /** How many approvals have waited for a person's yes since before `before`, in each of these workspaces (workspaces with none are absent). */
  approvalsWaiting(workspaceIds: string[], before?: string): Promise<Record<string, number>>;
  /** How many social posts have been in review since before `before`, in each of these workspaces (workspaces with none are absent). */
  postsInReview(workspaceIds: string[], before: string): Promise<Record<string, number>>;
}

/** A thing is mentioned once it has waited this long: until then its own notice is fresh. */
export const WAITING_AFTER_MS = 24 * 3_600_000;

export const HR_PAGE = "/hr";
export const LEAVE_PAGE = "/hr?tab=leave";
export const ATTENDANCE_PAGE = "/hr?tab=attendance";
export const EXPENSES_PAGE = "/hr?tab=expenses";
export const APPROVALS_PAGE = "/crm/automation";
export const POSTS_PAGE = "/social?tab=library";

const many = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

const HR_WORDS: Record<HrWaitingKind, { one: string; more: string; link: string }> = {
  leave: { one: "leave request", more: "leave requests", link: LEAVE_PAGE },
  clock_out: { one: "clock-out request", more: "clock-out requests", link: ATTENDANCE_PAGE },
  time_fix: { one: "time to fix", more: "times to fix", link: ATTENDANCE_PAGE },
  expense: { one: "expense", more: "expenses", link: EXPENSES_PAGE },
};
const HR_ORDER: HrWaitingKind[] = ["leave", "clock_out", "time_fix", "expense"];

type Store = ReminderBase & WaitingReads;

/** HR requests that wait for this person. */
export const hrWaitingPart: DayPart<Store> = async ({ ctx, person, reach }) => {
  const before = new Date(ctx.now.getTime() - WAITING_AFTER_MS).toISOString();
  const counts: Record<HrWaitingKind, number> = { leave: 0, clock_out: 0, time_fix: 0, expense: 0 };
  for (const org of reach.orgs) {
    const decides = hrDecides(org.role, org.access);
    if (!decides.requests && !decides.expenses) continue;
    for (const w of await ctx.store.hrWaiting(org.organizationId, before)) {
      // Nobody is asked to decide their own request.
      if (w.userId === person.userId) continue;
      if (w.kind === "expense" ? !decides.expenses : !decides.requests) continue;
      counts[w.kind] += 1;
    }
  }
  const items: NoticeItem[] = HR_ORDER.filter((k) => counts[k] > 0).map((k) => ({ text: many(counts[k], HR_WORDS[k].one, HR_WORDS[k].more), link: HR_WORDS[k].link }));
  const count = HR_ORDER.reduce((n, k) => n + counts[k], 0);
  if (count === 0) return [];
  const link = items.length === 1 ? (items[0].link as string) : HR_PAGE;
  const title = "HR requests waiting for your yes";
  const section: DaySection = {
    key: "hr-waiting", word: ["HR request waiting", "HR requests waiting"], title,
    summary: many(count, "HR request waiting for your yes", "HR requests waiting for your yes"), items, count, link,
    alone: {
      userId: person.userId, type: "hr_reminder", prefKey: "hrReminders", title,
      message: `${items.map((i) => i.text).join(", ")} ${count === 1 ? "has" : "have"} waited more than a day.`,
      // HR belongs to the whole team, not to one workspace.
      link, workspaceId: null, details: { groups: [groupOf(title, items)] },
    },
  };
  return [section];
};

/** What the CRM agents ask before they act, for the people who may say yes (owner and admins). */
export const approvalsWaitingPart: DayPart<Store> = async ({ ctx, person, reach }) => {
  const mine = reach.workspaces.filter((w) => (w.role === "owner" || w.role === "admin") && usesPage(reach, w.organizationId, w.workspaceId, "crm"));
  if (mine.length === 0) return [];
  const waiting = await ctx.store.approvalsWaiting(mine.map((w) => w.workspaceId), new Date(ctx.now.getTime() - WAITING_AFTER_MS).toISOString());
  const items: NoticeItem[] = [];
  const workspaces: string[] = [];
  let count = 0;
  for (const w of mine) {
    const n = waiting[w.workspaceId] ?? 0;
    if (n <= 0) continue;
    count += n;
    workspaces.push(w.workspaceId);
    items.push({ text: many(n, "approval", "approvals"), link: APPROVALS_PAGE, note: w.name });
  }
  if (count === 0) return [];
  const title = "Waiting for your yes";
  return [{
    key: "approvals", word: ["approval waiting", "approvals waiting"], title,
    summary: many(count, "approval waiting for your yes", "approvals waiting for your yes"), items, count, link: APPROVALS_PAGE,
    alone: {
      userId: person.userId, type: "crm_reminder", prefKey: "crmReminders", title: "Approvals are waiting for you",
      message: `${many(count, "approval has", "approvals have")} waited more than a day for your yes.`,
      link: APPROVALS_PAGE, workspaceId: workspaces.length === 1 ? workspaces[0] : null, details: { groups: [groupOf(title, items)] },
    },
  }];
};

/** Social posts in review, for the people who manage Social media in the workspace. */
export const postsWaitingPart: DayPart<Store> = async ({ ctx, person, reach }) => {
  const mine = reach.workspaces.filter((w) => managesSocial(w.role, reach.orgs.find((o) => o.organizationId === w.organizationId)?.access.social ?? null));
  if (mine.length === 0) return [];
  const waiting = await ctx.store.postsInReview(mine.map((w) => w.workspaceId), new Date(ctx.now.getTime() - WAITING_AFTER_MS).toISOString());
  const items: NoticeItem[] = [];
  const workspaces: string[] = [];
  let count = 0;
  for (const w of mine) {
    const n = waiting[w.workspaceId] ?? 0;
    if (n <= 0) continue;
    count += n;
    workspaces.push(w.workspaceId);
    items.push({ text: many(n, "post", "posts"), link: POSTS_PAGE, note: w.name });
  }
  if (count === 0) return [];
  const title = "Posts waiting for your yes";
  return [{
    key: "posts-waiting", word: ["post to approve", "posts to approve"], title,
    summary: many(count, "post waiting for your yes", "posts waiting for your yes"), items, count, link: POSTS_PAGE,
    alone: {
      userId: person.userId, type: "social_alert", prefKey: "socialAlerts", title: "Posts are waiting for your yes",
      message: `${many(count, "post has", "posts have")} waited more than a day. A post is not sent until somebody says yes.`,
      link: POSTS_PAGE, workspaceId: workspaces.length === 1 ? workspaces[0] : null, details: { groups: [groupOf(title, items)] },
    },
  }];
};
