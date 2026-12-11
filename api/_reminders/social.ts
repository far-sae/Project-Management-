import { managesSocial } from "../_social/access.js";
import { NO_CREDITS_TITLE } from "../_social/shared/autopilot.js";
import type { BillingReads } from "./billing.js";
import { claimReminder, notifyPerson, opens, orgOf, plain, type ReminderBase, type ReminderContext } from "./core.js";
import type { CrmReads } from "./crm.js";
import { clockOf, dayLabel, localDate, minuteSlot } from "./times.js";

/**
 * Social media: told when something went wrong, or is about to be missed.
 *
 *   a post was not posted   a post that was marked as failed (the worker's
 *                           markFailed, or the database stopping one that
 *                           took too long): at once, to the person who made
 *                           the post, else the organisation's owner.
 *   connect again           when the post's account needs connecting again
 *                           (the worker's markAccount), the notice says that
 *                           instead, once a day per account, and opens the
 *                           Accounts tab.
 *   waiting for a yes       a post in review whose planned time is within 24
 *                           hours: one nudge to each person who manages
 *                           Social media in that workspace (not to the person
 *                           who made the post). It is NOT posted when its
 *                           time comes: only an approved post ever is.
 *   autopilot paused        the autopilot stopped because the team has no
 *                           credits: one notice a day to the owner.
 *
 * "At once" is the next run, at most five minutes later. Only people who
 * open the workspace and have Social media are told. Switch: Social media
 * alerts.
 */

export type SocialPost = {
  id: string;
  title: string;
  organizationId: string;
  workspaceId: string;
  /** Who made it; null for a post the autopilot made. */
  createdBy: string | null;
  accountId: string | null;
  /** ISO moment, or null. */
  scheduledAt: string | null;
  /** When its status last changed. */
  updatedAt: string;
  /** The sentence the page shows under a post that was not posted. */
  lastError: string;
  fromAutopilot: boolean;
};

export type SocialAccount = { id: string; name: string; /** "connected", "error" (needs connecting again), "disconnected". */ status: string; lastError: string };

export interface SocialReads {
  /** Posts that were marked as not posted since `since`, oldest first. */
  failedPosts(since: string, limit: number): Promise<SocialPost[]>;
  /** Posts in review whose planned time is between the two moments, earliest first. */
  postsToApproveSoon(from: string, until: string, limit: number): Promise<SocialPost[]>;
  socialAccounts(ids: string[]): Promise<SocialAccount[]>;
  /** The members of an organisation who were given all of Social media (the owner and the admins are asked for apart). */
  socialGiven(organizationId: string): Promise<string[]>;
  /** Workspaces whose autopilot wrote, since `since`, that it stopped for the problem with this title. */
  autopilotProblems(title: string, since: string, limit: number): Promise<Array<{ organizationId: string; workspaceId: string }>>;
}

export const POST_FAILED = "social_post_failed";
export const ACCOUNT_BROKEN = "social_account_broken";
export const POST_IN_REVIEW = "social_post_review";
export const AUTOPILOT_NO_CREDITS = "autopilot_no_credits";
/** How far back a run looks for posts that failed: a few runs, so one that was missed is caught. */
const FAILED_REACH_MS = 2 * 3_600_000;
const DAY = 86_400_000;
export const SOCIAL_POSTS_PAGE = "/social?tab=library";
export const SOCIAL_ACCOUNTS_PAGE = "/social?tab=accounts";
export const AUTOPILOT_PAGE = "/social?tab=autopilot";

type Store = ReminderBase & SocialReads & CrmReads & BillingReads;
type Ctx = ReminderContext<Store>;

const postTitle = (p: SocialPost): string => plain(p.title, 80) || "Post";

/** Who is told about a post: the person who made it, else the organisation's owner. Only somebody who has Social media in that workspace. */
async function postRecipient(ctx: Ctx, post: SocialPost): Promise<string | null> {
  if (post.createdBy && (await ctx.canUsePage(post.createdBy, post.organizationId, post.workspaceId, "social"))) return post.createdBy;
  const owner = await ctx.store.orgOwner(post.organizationId);
  return owner && (await ctx.canUsePage(owner, post.organizationId, post.workspaceId, "social")) ? owner : null;
}

/** Tells about posts that were not posted, and accounts that need connecting again. Returns how many notices went out. */
export async function tellFailedPosts(ctx: Ctx): Promise<number> {
  const { store, now } = ctx;
  const posts = await store.failedPosts(new Date(now.getTime() - FAILED_REACH_MS).toISOString(), 100);
  if (posts.length === 0) return 0;
  const accountIds = [...new Set(posts.map((p) => p.accountId).filter((id): id is string => !!id))];
  const accounts = new Map((accountIds.length > 0 ? await store.socialAccounts(accountIds) : []).map((a) => [a.id, a]));
  let sent = 0;
  for (const post of posts) {
    if (ctx.outOfTime()) break;
    const userId = await postRecipient(ctx, post);
    if (!userId) continue;
    // One chance for this failure of this post. A post that is tried again and fails again is a new one.
    if (!(await claimReminder(store, POST_FAILED, post.id, userId, `failed:${minuteSlot(post.updatedAt)}`))) continue;
    const account = post.accountId ? accounts.get(post.accountId) : undefined;
    if (account && account.status === "error") {
      // The account is the trouble: said once a day for that account, however many of its posts fail.
      const { timeZone } = await ctx.person(userId);
      if (!(await claimReminder(store, ACCOUNT_BROKEN, account.id, userId, localDate(now, timeZone)))) continue;
      const name = plain(account.name, 60) || "An account";
      const told = await notifyPerson(store, {
        userId, type: "social_alert", prefKey: "socialAlerts", title: `Connect ${name} again`,
        message: `“${postTitle(post)}” was not posted. ${plain(account.lastError, 300) || `${name} needs to be connected again.`}`,
        link: SOCIAL_ACCOUNTS_PAGE, workspaceId: post.workspaceId,
      });
      if (told) sent += 1;
      continue;
    }
    const told = await notifyPerson(store, {
      userId, type: "social_alert", prefKey: "socialAlerts", title: `A post was not posted: ${postTitle(post)}`,
      message: plain(post.lastError, 300) || "It could not be posted. Open it to try again.",
      link: post.fromAutopilot ? AUTOPILOT_PAGE : SOCIAL_POSTS_PAGE, workspaceId: post.workspaceId,
    });
    if (told) sent += 1;
  }
  return sent;
}

/** The people who can say yes to a post of this workspace: they manage Social media and open the workspace. */
async function approversOf(ctx: Ctx, post: SocialPost): Promise<string[]> {
  const candidates = new Set([...(await ctx.store.orgAdmins(post.organizationId)), ...(await ctx.store.socialGiven(post.organizationId))]);
  const out: string[] = [];
  for (const userId of candidates) {
    const reach = await ctx.reach(userId);
    const org = orgOf(reach, post.organizationId, post.workspaceId);
    if (org && opens(reach, post.organizationId, post.workspaceId) && managesSocial(org.role, org.access.social ?? null)) out.push(userId);
  }
  return out;
}

/** Nudges the people who can approve a post that waits and is planned within 24 hours. It never approves or posts it. */
export async function nudgePostsToApprove(ctx: Ctx): Promise<number> {
  const { store, now } = ctx;
  const posts = await store.postsToApproveSoon(now.toISOString(), new Date(now.getTime() + DAY).toISOString(), 100);
  let sent = 0;
  for (const post of posts) {
    if (!post.scheduledAt) continue;
    for (const userId of await approversOf(ctx, post)) {
      if (ctx.outOfTime()) return sent;
      // The person who put it in review knows it waits.
      if (userId === post.createdBy) continue;
      if (!(await claimReminder(store, POST_IN_REVIEW, post.id, userId, `planned:${minuteSlot(post.scheduledAt)}`))) continue;
      const { timeZone } = await ctx.person(userId);
      const day = localDate(new Date(post.scheduledAt), timeZone);
      const when = `${day === localDate(now, timeZone) ? "today" : dayLabel(day)} at ${clockOf(post.scheduledAt, timeZone)}`;
      const told = await notifyPerson(store, {
        userId, type: "social_alert", prefKey: "socialAlerts", title: `A post is waiting for your yes: ${postTitle(post)}`,
        message: `It is planned for ${when} and is still waiting for approval. It is not posted until somebody says yes.`,
        link: post.fromAutopilot ? AUTOPILOT_PAGE : SOCIAL_POSTS_PAGE, workspaceId: post.workspaceId,
      });
      if (told) sent += 1;
    }
  }
  return sent;
}

/** Tells the owner, once a day, that a workspace's autopilot stopped because the team has no credits. */
export async function tellAutopilotPaused(ctx: Ctx): Promise<number> {
  const { store, now } = ctx;
  const paused = await store.autopilotProblems(NO_CREDITS_TITLE, new Date(now.getTime() - DAY).toISOString(), 100);
  let sent = 0;
  for (const p of paused) {
    if (ctx.outOfTime()) break;
    const owner = await store.orgOwner(p.organizationId);
    if (!owner || !(await ctx.canUsePage(owner, p.organizationId, p.workspaceId, "social"))) continue;
    const { timeZone } = await ctx.person(owner);
    if (!(await claimReminder(store, AUTOPILOT_NO_CREDITS, p.workspaceId, owner, localDate(now, timeZone)))) continue;
    const name = (await ctx.reach(owner)).workspaces.find((w) => w.workspaceId === p.workspaceId)?.name ?? "";
    const told = await notifyPerson(store, {
      userId: owner, type: "social_alert", prefKey: "socialAlerts", title: "The social autopilot is paused",
      message: `${name ? `The autopilot of ${plain(name, 60)}` : "The autopilot"} is paused: your team is out of credits. It carries on after a top-up.`,
      link: AUTOPILOT_PAGE, workspaceId: p.workspaceId,
    });
    if (told) sent += 1;
  }
  return sent;
}
