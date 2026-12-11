import { remindNumbers, remindPlans } from "./billing.js";
import { reminderContext, type ReminderContext } from "./core.js";
import { remindColdDeals } from "./deals.js";
import { remindFollowUps } from "./followUps.js";
import { remindOpenShifts } from "./hr.js";
import { nudgeNewLeads, nudgeUnansweredReplies, tellLeadReplies } from "./leads.js";
import { remindMeetings } from "./meetings.js";
import { runMorning } from "./morning.js";
import { nudgePostsToApprove, tellAutopilotPaused, tellFailedPosts } from "./social.js";
import type { ReminderStore } from "./store.js";

/**
 * Where the reminders run: one call from the automation server's scheduled
 * run (api/_automation/router.ts, ops/run, every 5 minutes). No function file
 * and no cron line of their own.
 *
 * Each reminder is one job. A job that fails is logged by name and never
 * stops the others, or the run it is part of. The jobs share one budget of
 * time: when it is used up, what is left waits for the next run (every job
 * works in small batches and takes up where it stopped, because what it has
 * sent is in reminder_log).
 */

export type ReminderJob = {
  name: string;
  /** Sends what is owed now. Returns how many notices went out. */
  run: (ctx: ReminderContext<ReminderStore>) => Promise<number>;
  /**
   * The most of one run's time this job may use (0 to 1). For a job that has
   * much to read for each person (the morning pass): it stops there and goes
   * on in five minutes, so the reminders after it, some of which cannot wait
   * (a meeting in a few minutes), still get their turn in every run.
   */
  share?: number;
};

/**
 * Every reminder, the ones that cannot wait first. The morning pass comes
 * before the follow-ups, so a follow-up the summary lists is not announced
 * beside it. Add a new reminder here.
 */
export const REMINDER_JOBS: ReminderJob[] = [
  { name: "lead replies", run: tellLeadReplies },
  { name: "failed posts", run: tellFailedPosts },
  { name: "morning", run: runMorning, share: 0.6 },
  { name: "follow-ups", run: remindFollowUps },
  { name: "meetings", run: remindMeetings },
  { name: "open shifts", run: remindOpenShifts },
  { name: "posts to approve", run: nudgePostsToApprove },
  { name: "unanswered replies", run: nudgeUnansweredReplies },
  { name: "new leads", run: nudgeNewLeads },
  { name: "cold deals", run: remindColdDeals },
  { name: "phone numbers", run: remindNumbers },
  { name: "plans", run: remindPlans },
  { name: "autopilot paused", run: tellAutopilotPaused },
];

/** The time one run gives the reminders. The scheduled run has 300 seconds for everything. */
export const REMINDER_BUDGET_MS = 45_000;

export type ReminderRun = { sent: Record<string, number>; failed: string[]; skipped: string[] };

/**
 * True when the reminders can run: the store is there and migration 285 has
 * been run. False (the old follow-up reminders then go on as before) when it
 * has not. It throws when that cannot be told, so a hiccup never brings the
 * old reminders back beside the new ones.
 */
export async function remindersReady(store: Pick<ReminderStore, "ready"> | null | undefined): Promise<boolean> {
  return store ? store.ready() : false;
}

/** One pass over every reminder. Never throws. */
export async function runReminders(
  store: ReminderStore,
  now: Date,
  opts: { budgetMs?: number; clock?: () => number; jobs?: ReminderJob[] } = {},
): Promise<ReminderRun> {
  const clock = opts.clock ?? Date.now;
  const budget = opts.budgetMs ?? REMINDER_BUDGET_MS;
  const deadline = clock() + budget;
  const outOfTime = (): boolean => clock() >= deadline;
  const ctx = reminderContext(store, now, outOfTime);
  const out: ReminderRun = { sent: {}, failed: [], skipped: [] };
  for (const job of opts.jobs ?? REMINDER_JOBS) {
    if (outOfTime()) {
      out.skipped.push(job.name);
      continue;
    }
    try {
      // A job with a share stops when its own part of the time is used up; what it read in this run is kept for the others.
      const until = job.share ? Math.min(deadline, clock() + budget * job.share) : deadline;
      out.sent[job.name] = await job.run(job.share ? { ...ctx, outOfTime: () => clock() >= until } : ctx);
    } catch (e) {
      out.failed.push(job.name);
      // The name only: the text of an error can carry what somebody wrote.
      console.error(`[reminders] ${job.name} failed`, e instanceof Error ? e.name : "unknown");
    }
  }
  return out;
}
