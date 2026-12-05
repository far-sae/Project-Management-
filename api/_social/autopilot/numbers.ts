/**
 * The numbers of a workspace's own pages, for the Analytics tab.
 *
 * The autopilot reads the pages it was given while it is on. The Analytics tab
 * needs the numbers of every connected page, also with the autopilot off, so
 * they are read here too:
 *
 *   timer    the autopilot's five-minute timer takes a few workspaces whose
 *            numbers are older than six hours, before its own run;
 *   button   "Refresh numbers" reads one workspace now, at most once every
 *            fifteen minutes (a read by the timer counts too).
 *
 * Which workspaces are due, and that two reads never take one workspace at
 * once, is decided by the database (claim_social_feed_reads, migration 238).
 */
import type { ServiceDeps } from "../service.js";
import type { PilotAccount } from "./engine.js";
import { FEED_TIMEOUT_MS, FeedError, readFeed, type FeedItem } from "./feed.js";

/** The workspace a page's posts are kept for. */
export type FeedOwner = { workspaceId: string; organizationId: string };
/** How the last read of one account went. "permission": it was connected for posting alone and must be connected again. */
export type FeedState = "ok" | "permission" | "failed";

export type NumbersStore = {
  /** Up to `limit` workspaces read last before `dueBefore` (or never), or just this one; each marked busy. */
  claimReads(limit: number, now: Date, dueBefore: Date, workspaceId?: string): Promise<FeedOwner[]>;
  /** Lets a workspace go. `readAt` null: it was not read, and keeps its place. */
  finishRead(workspaceId: string, readAt: Date | null): Promise<void>;
  lastRead(workspaceId: string): Promise<Date | null>;
  accounts(workspaceId: string): Promise<PilotAccount[]>;
  saveFeed(owner: FeedOwner, accountId: string, platform: string, items: FeedItem[], now: Date): Promise<void>;
  /** Writes down how reading one account went. Never throws. */
  markFeed(accountId: string, state: FeedState, at: Date): Promise<void>;
};

export type NumbersDeps = ServiceDeps & { now: () => number };

/** The timer reads a workspace again after this long. */
export const NUMBERS_EVERY_MS = 6 * 3_600_000;
/** The button reads a workspace at most this often. */
export const REFRESH_GAP_MS = 15 * 60_000;
/** How many workspaces one tick of the timer reads, and for how long at most. */
export const NUMBERS_PER_TICK = 3;
export const NUMBERS_BUDGET_MS = 45_000;

export type NumbersRead = {
  /** How many accounts could be asked. */
  accounts: number;
  /** How many were read. */
  read: number;
  /** The names of the accounts that must be connected again before their numbers can be read. */
  reconnect: string[];
  /** Set when the time ran out before every account was read. */
  unfinished?: true;
};

/**
 * Reads every connected account of one workspace and keeps its posts and
 * their numbers. With a `deadline` (a time on d.now()'s clock) no account is
 * started once it has passed, and no feed may take beyond it.
 */
export async function readNumbers(store: NumbersStore, d: NumbersDeps, owner: FeedOwner, deadline?: number): Promise<NumbersRead> {
  const accounts = (await store.accounts(owner.workspaceId)).filter((a) => a.serviceId && a.status !== "disconnected");
  const out: NumbersRead = { accounts: accounts.length, read: 0, reconnect: [] };
  for (const account of accounts) {
    const left = deadline === undefined ? FEED_TIMEOUT_MS : deadline - d.now();
    if (left <= 0) {
      out.unfinished = true;
      break;
    }
    try {
      const items = await readFeed(d, account.serviceId as string, account.provider, Math.min(FEED_TIMEOUT_MS, left));
      await store.saveFeed(owner, account.id, account.provider, items, new Date(d.now()));
      await store.markFeed(account.id, "ok", new Date(d.now()));
      out.read += 1;
    } catch (e) {
      if (!(e instanceof FeedError)) throw e;
      await store.markFeed(account.id, e.kind, new Date(d.now()));
      if (e.kind === "permission") out.reconnect.push(account.name);
    }
  }
  return out;
}

/**
 * One tick of the timer: the workspaces whose numbers are due, until
 * `deadline` (on d.now()'s clock; NUMBERS_BUDGET_MS from now when left out).
 * Answers how many workspaces were read to the end.
 */
export async function readDueNumbers(store: NumbersStore, d: NumbersDeps, deadline?: number): Promise<number> {
  const started = d.now();
  const until = deadline ?? started + NUMBERS_BUDGET_MS;
  const owners = await store.claimReads(NUMBERS_PER_TICK, new Date(started), new Date(started - NUMBERS_EVERY_MS));
  let done = 0;
  for (const owner of owners) {
    // A workspace the time ran out on (before it or part-way) is let go unread: it stays due for the next tick.
    let finished = false;
    try {
      if (d.now() < until) {
        const read = await readNumbers(store, d, owner, until);
        finished = !read.unfinished;
        if (finished) done += 1;
      }
    } catch (e) {
      // A read that failed still counts as done: it is tried again in six hours, not at every tick.
      finished = true;
      console.error("[numbers] a read failed", e instanceof Error ? e.name : "unknown");
    } finally {
      await store.finishRead(owner.workspaceId, finished ? new Date(d.now()) : null).catch(() => undefined);
    }
  }
  return done;
}

export type Refresh = { status: "ok"; read: NumbersRead } | { status: "wait"; minutes: number } | { status: "busy" };

/** "Refresh numbers": one workspace now, unless it was read in the last fifteen minutes or is being read. */
export async function refreshNumbers(store: NumbersStore, d: NumbersDeps, workspaceId: string): Promise<Refresh> {
  const now = d.now();
  const owners = await store.claimReads(1, new Date(now), new Date(now - REFRESH_GAP_MS), workspaceId);
  if (owners.length === 0) {
    const last = await store.lastRead(workspaceId);
    if (last && now - last.getTime() < REFRESH_GAP_MS) return { status: "wait", minutes: Math.max(1, Math.ceil((last.getTime() + REFRESH_GAP_MS - now) / 60_000)) };
    return { status: "busy" };
  }
  let read: NumbersRead | null = null;
  try {
    read = await readNumbers(store, d, owners[0]);
    return { status: "ok", read };
  } finally {
    // With no account to read nothing was read: the button may be pressed again as soon as one is connected.
    await store.finishRead(workspaceId, read && read.accounts === 0 ? null : new Date(d.now())).catch(() => undefined);
  }
}
