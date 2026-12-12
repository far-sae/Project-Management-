/**
 * The autopilot's loop, one workspace at a time.
 *
 * A run does the cheap work every time and at most one piece of thinking:
 *
 *   media    looks at the pictures and videos being made: a finished one is
 *            kept and its posts are released; a waiting one is started. (The
 *            AI Studio's pictures and videos are made by the same steps, see
 *            `advanceJob`; they belong to no post.)
 *   read     every six hours, reads the workspace's pages and keeps the day's
 *            numbers of every post;
 *   think    one of: look up the trends, study the records, plan the week.
 *            Each is due once a week.
 *
 * So a workspace that has just been switched on reads its pages and looks up
 * the trends in its first run, studies in the second, plans in the third, and
 * its first pictures are ready a run or two later.
 *
 * Money: only the team's credits. Each paid piece of work (a piece of
 * thinking, a picture, a video) is charged before it is done. A team that
 * cannot pay gets a note, nothing paid is done, and nothing is put off: the
 * first run after a top-up carries on where it waited.
 *
 * Nothing here posts anything: a finished post is handed to the posts list as
 * "waiting for a yes" or "scheduled", and the publisher that sends every other
 * post sends these too (and charges each one).
 */
import { FREE, billOf, type Credits } from "../../_credits/credits.js";
import { AppError } from "../../_signroom/errors.js";
import type { AutoClaude, AiDeps } from "../../_automation/ai.js";
import { AiError } from "../../_automation/ai.js";
import { isPlatform, startingOptions, type Platform, type PlatformOptions, type PostMedia } from "../shared/platforms.js";
import {
  CHANGE_MAX, CREDIT_CENTS, MAKER_NO_CREDIT, MEDIA_PAUSED_BODY, MEDIA_PAUSED_TITLE, NO_CREDITS_BODY, NO_CREDITS_TITLE, SPOKEN_MAX, VIDEO_SECONDS,
  canSpeak, jobCredits, median, shortWithSound, videoLengthOf, score, siteOf, verdictOf,
  type AutopilotSettings, type JobStatus, type MediaFormat, type MusicChoice, type NoteKind, type PostIdea } from "../shared/autopilot.js";
import { FeedError, readFeed, type FeedItem } from "./feed.js";
import type { FeedOwner } from "./numbers.js";
import { MakerError, fetchMade, imageRequest, makerOn, startMaking, taskState, videoPrompt, videoRequest } from "./runway.js";
import { STUDY_NEEDS, STUDY_READS, findingsOf, howItDid, improve as askImprove, plan as askPlan, readSite, study as askStudy, takes, trends as askTrends, usable, type StudyPost } from "./brain.js";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const WEEK_MS = 7 * DAY_MS;
/** The pages are read again after this long. */
export const READ_EVERY_MS = 6 * HOUR_MS;
/** A piece of thinking that failed is tried again after this long, not at the next run. */
export const RETRY_MS = 6 * HOUR_MS;
/** A study that found too few posts looks again after this long. */
export const STUDY_AGAIN_MS = 2 * DAY_MS;
/** The business's website is read again after this long: what it sells and offers changes. */
export const SITE_EVERY_MS = 30 * DAY_MS;
/** A post is looked at for a second try once it has been out this long, and not any more after this long. */
export const SECOND_TRY_AFTER_MS = 2 * DAY_MS;
export const SECOND_TRY_UNTIL_MS = 10 * DAY_MS;
/** How many posts of the pages are looked through for a weak one. */
export const REVIEW_READS = 200;
/** How many pictures or videos one run starts, and how many it looks at. */
export const START_PER_RUN = 3;
export const WATCH_PER_RUN = 10;
/** A picture or video is asked for at most this often. */
export const MAX_ATTEMPTS = 3;
/** A job the maker refused for want of credit (its own, not the team's) is asked for again after this long. */
export const PAUSE_RETRY_MS = 30 * 60_000;
/** An AI Studio job that waited this long for the maker's credit is given up: the person has long gone. */
export const STUDIO_PAUSE_GIVE_UP_MS = DAY_MS;
/** A job taken to be started has no task yet: for this long it is being started, after that the start died half-way. */
export const START_GRACE_MS = 3 * 60_000;
/** How many AI Studio pictures and videos one timed run looks at, across all workspaces. */
export const STUDIO_PER_TICK = 10;
/** A run that stopped half-way leaves its workspace marked busy: after this long another run may take it. */
export const BUSY_FOR_MS = 10 * 60_000;

export const MEDIA_FAILED = "The picture or video for this post could not be made. Add your own, or delete the post.";
export const MEDIA_REFUSED = "The picture and video maker would not make this one. Add your own picture or video, or delete the post.";

export type PilotRow = {
  workspaceId: string;
  organizationId: string;
  settings: AutopilotSettings;
  playbook: string;
  collectedAt: string | null;
  studiedAt: string | null;
  trendsAt: string | null;
  plannedAt: string | null;
  reviewedAt: string | null;
  /** What the business's website says, and when it was last read. */
  siteNotes: string;
  siteAt: string | null;
};

/** The posts of one idea (one for each account). */
export type PilotGroup = {
  groupId: string;
  campaignId: string | null;
  title: string;
  body: string;
  idea: PostIdea | null;
  scheduledAt: string | null;
  posts: Array<{ id: string; accountId: string | null; status: string }>;
};

export type PilotAccount = { id: string; provider: string; name: string; status: string; serviceId: string | null };

/**
 * A picture or video asked of the maker. `prompt` is without its head (see
 * `packJobPrompt`). `seconds`: a video's length (eight for one made before
 * lengths existed), 0 for a picture. `studio`: asked for in the AI Studio, for
 * no post. `error`: why it failed, or MAKER_NO_CREDIT while it waits for the
 * maker's credit. `updatedAt`: when it last changed.
 */
export type JobRow = {
  id: string; groupId: string; kind: MediaFormat; prompt: string; withVoice: boolean; taskId: string | null; attempts: number;
  seconds: number; studio: boolean; error: string | null; createdAt: string | null; updatedAt: string | null;
};
/** A job as it is now, with its state and (when done) its kept file. */
export type StoredJob = JobRow & { status: JobStatus; url: string | null };
/** The workspace and organisation a job belongs to. */
export type JobOwner = { organizationId: string; workspaceId: string };
export type NewJob = { groupId: string; kind: MediaFormat; prompt: string; withVoice: boolean; seconds?: number; studio?: boolean };

export type NewPost = {
  accountId: string;
  groupId: string;
  campaignId: string | null;
  title: string;
  body: string;
  options: unknown;
  scheduledAt: string;
  idea: PostIdea;
};

export type NewNote = { kind: NoteKind; title: string; body: string; data?: Record<string, unknown>; costMicroUsd?: number };
export type Stamp = "collected_at" | "studied_at" | "trends_at" | "planned_at" | "reviewed_at" | "site_at";

export type PilotStore = {
  /** One workspace's row, whatever its state. Null when the autopilot was never set up there. */
  get(workspaceId: string): Promise<PilotRow | null>;
  /** The autopilot's posts of one idea, found by the idea or by one of its posts. */
  group(workspaceId: string, by: { groupId: string } | { contentId: string }): Promise<PilotGroup | null>;
  /** Gives up the pictures or videos still waiting or being made for one idea. */
  cancelJobs(groupId: string): Promise<void>;
  /** Puts the posts of one idea that are not out yet back to "waiting for their file", with the changed idea. */
  resetGroup(workspaceId: string, groupId: string, idea: PostIdea): Promise<void>;
  /** Remembers on the posts of one idea that a second try was made. */
  markRetried(workspaceId: string, groupId: string): Promise<void>;
  /** The workspaces whose autopilot is on (or just this one), the one that waited longest first, each now marked busy. */
  claim(limit: number, now: Date, workspaceId?: string): Promise<PilotRow[]>;
  /** Lets a workspace go. `workedAt` is null when the run did not get to it: it then keeps its place at the front. */
  release(workspaceId: string, workedAt: Date | null): Promise<void>;
  stamp(workspaceId: string, what: Stamp, at: Date): Promise<void>;
  savePlaybook(workspaceId: string, playbook: string): Promise<void>;
  saveSiteNotes(workspaceId: string, notes: string): Promise<void>;
  accounts(workspaceId: string): Promise<PilotAccount[]>;
  /** Keeps the posts of one account and their numbers of today. */
  saveFeed(owner: FeedOwner, accountId: string, platform: string, items: FeedItem[], now: Date): Promise<void>;
  /** The latest posts of the workspace's pages, newest first. */
  feed(workspaceId: string, limit: number): Promise<StudyPost[]>;
  addNote(row: JobOwner, note: NewNote): Promise<void>;
  latestNote(workspaceId: string, kind: NoteKind): Promise<{ title: string; body: string; createdAt: string } | null>;
  /** Titles of the workspace's posts made since `since`. */
  recentTitles(workspaceId: string, since: string): Promise<string[]>;
  createCampaign(row: PilotRow, name: string, goal: string): Promise<string>;
  createPosts(row: PilotRow, posts: NewPost[]): Promise<void>;
  /** Asks for a picture or video. Returns the job's id. */
  createJob(owner: JobOwner, job: NewJob): Promise<string>;
  jobs(workspaceId: string, status: "waiting" | "running", limit: number): Promise<JobRow[]>;
  /** One job of one workspace, or null. */
  job(workspaceId: string, id: string): Promise<StoredJob | null>;
  /**
   * Takes a waiting job to start it: running, no task yet, one more try. Only
   * when it is still waiting with this many tries: of two runs at the same
   * moment, one gets it. False: somebody else has it.
   */
  claimJob(id: string, attempts: number): Promise<boolean>;
  /** AI Studio jobs still waiting or being made, in every workspace, the oldest first. */
  openStudioJobs(limit: number): Promise<Array<StoredJob & JobOwner>>;
  /** Whether a job waits for the maker's credit and was refused for it since `since`. */
  makerPaused(since: Date): Promise<boolean>;
  /** The maker has credit again: every job that waited for it may start at once. */
  unpauseJobs(): Promise<void>;
  updateJob(id: string, patch: { status?: "waiting" | "running" | "done" | "failed"; taskId?: string | null; credits?: number; url?: string; error?: string | null; attempts?: number }): Promise<void>;
  /** Puts the finished file on the posts of one idea and releases them: waiting for a yes, or scheduled. */
  attachMedia(groupId: string, media: PostMedia, release: "in_review" | "scheduled", now: Date): Promise<void>;
  /** Says on the posts of one idea why they have no picture. */
  failGroup(groupId: string, message: string): Promise<void>;
  /** Keeps a file where the platforms can fetch it. Returns its public address. */
  saveFile(workspaceId: string, name: string, bytes: Uint8Array, mime: string): Promise<string>;
};

export type EngineDeps = {
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
  now: () => number;
  uuid: () => string;
  /** Null when writing is not switched on. */
  claude: AutoClaude | null;
  /** The team's credits: the autopilot's writing, pictures and videos are charged to them. Nothing is charged when left out. */
  credits?: Credits;
};

export { NO_CREDITS_BODY, NO_CREDITS_TITLE };
const outOfCredits = (e: unknown): boolean => e instanceof AppError && e.status === 402;

/**
 * One piece of AI work for Social, charged to the workspace's team before the
 * AI is asked and given back when the AI gave nothing (threw). `social_research`:
 * the week's plan, the study of the pages, the trends, reading a website.
 * `social_ai`: a caption, an improvement, a summary. A team that cannot pay is
 * refused here (AppError 402).
 */
export async function paidThinking<T>(
  d: Pick<EngineDeps, "credits">, who: { organizationId: string; workspaceId: string; userId?: string | null },
  action: "social_ai" | "social_research", work: () => Promise<T>,
): Promise<T> {
  const bill = billOf(d.credits, "social-ai");
  await bill.take({ organizationId: who.organizationId, workspaceId: who.workspaceId, userId: who.userId ?? null, action });
  try {
    return await work();
  } catch (e) {
    await bill.undo();
    throw e;
  }
}

const due = (last: string | null, every: number, now: number): boolean => !last || now - new Date(last).getTime() >= every;
/** The time to write down so that the step is due again `after` from now, for a step that is due every week. */
/** The time to write down so that something done every `every` is due again `after` from now. */
const dueAgainIn = (after: number, now: number, every: number = WEEK_MS): Date => new Date(now - every + Math.min(after, every));

/** How often the latest trends are looked up: the owner's choice, a week unless said. */
export const trendsEvery = (row: PilotRow): number => row.settings.custom.trendsEveryDays * DAY_MS;

export const NO_TRENDS_TITLE = "The latest trends could not be looked up";
export const NO_TRENDS_BODY = "The search on the web gave nothing this time. The autopilot tries again in a few hours. Until then it plans from your own numbers.";

// ── Dates in the workspace's own time ────────────────────────────────────

function partsIn(timeZone: string, at: number): { y: number; m: number; d: number; h: number; min: number; s: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at));
  const n = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: n("year"), m: n("month"), d: n("day"), h: n("hour"), min: n("minute"), s: n("second") };
}

/** A time zone the server knows, or UTC. */
export function safeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

/** The moment that is `hhmm` on the day `days` after today, in the given time zone. */
export function localTime(now: number, days: number, hhmm: string, timeZone: string): Date {
  const zone = safeZone(timeZone);
  const today = partsIn(zone, now);
  const [h, min] = hhmm.split(":").map(Number);
  const wall = Date.UTC(today.y, today.m - 1, today.d + days, h, min, 0);
  const offsetAt = (at: number): number => {
    const p = partsIn(zone, at);
    return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(at / 1000) * 1000;
  };
  let utc = wall - offsetAt(wall);
  // Around a clock change the first guess can be an hour out: one more look settles it.
  utc = wall - offsetAt(utc);
  return new Date(utc);
}

/** The weekday (0 is Sunday) of the day `days` after today, in the given time zone. */
export function weekdayIn(now: number, days: number, timeZone: string): number {
  const p = partsIn(safeZone(timeZone), now);
  return new Date(Date.UTC(p.y, p.m - 1, p.d + days)).getUTCDay();
}

const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * A planned day and time, moved to where the owner posts: the first allowed
 * weekday on or after the planned day, and the allowed time nearest to the
 * planned one. With nothing set by the owner it comes back as it was.
 */
export function fitSchedule(day: number, time: string, s: Pick<AutopilotSettings, "postDays" | "postTimes" | "timezone">, now: number): { day: number; time: string } {
  let fitDay = day;
  if (s.postDays.length > 0 && s.postDays.length < 7) {
    for (let step = 0; step < 7 && !s.postDays.includes(weekdayIn(now, fitDay, s.timezone)); step++) fitDay += 1;
  }
  const fitTime = s.postTimes.length === 0 ? time : s.postTimes.reduce((best, t) => (Math.abs(minutes(t) - minutes(time)) < Math.abs(minutes(best) - minutes(time)) ? t : best));
  return { day: fitDay, time: fitTime };
}

export const todayWords = (now: number, timeZone: string): string =>
  new Intl.DateTimeFormat("en-GB", { timeZone: safeZone(timeZone), weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date(now));

// ── Helpers ──────────────────────────────────────────────────────────────

/** A meter for one piece of thinking: what its calls cost together. */
function metered(claude: AutoClaude | null): { ai: AiDeps; cost: () => number } {
  let micro = 0;
  return { ai: { claude, store: { insertUsage: async (u) => { micro += u.costMicroUsd; } } }, cost: () => micro };
}

/** A note about a problem, once a day at most for the same problem. */
async function problem(store: PilotStore, row: PilotRow, title: string, body: string, now: number): Promise<void> {
  const last = await store.latestNote(row.workspaceId, "problem");
  if (last && last.title === title && now - new Date(last.createdAt).getTime() < DAY_MS) return;
  await store.addNote(row, { kind: "problem", title, body });
}

/** The accounts the autopilot works with: the chosen ones, or all, that are connected and on a platform we post to. */
export function chosenAccounts(settings: AutopilotSettings, accounts: PilotAccount[]): Array<PilotAccount & { provider: Platform }> {
  const wanted = new Set(settings.accountIds);
  return accounts.filter((a): a is PilotAccount & { provider: Platform } =>
    isPlatform(a.provider) && a.status === "connected" && (wanted.size === 0 || wanted.has(a.id)));
}

/** What one account's part of a post holds, with the answers a platform asks of every post already given. */
export function optionsFor(platform: Platform, shared: { title: string; text: string; tags: string[] }, settings: AutopilotSettings): PlatformOptions[Platform] {
  const options = startingOptions(platform, shared);
  // Posts for a business's customers are not made for children.
  if (platform === "youtube") return { ...(options as PlatformOptions["youtube"]), madeForKids: false };
  // TikTok: who may see it is the owner's own choice, made once in the settings; the video promotes the poster's own business.
  if (platform === "tiktok") return { ...(options as PlatformOptions["tiktok"]), privacy: settings.tiktokPrivacy, brandOrganic: true };
  return options;
}

// ── Media ────────────────────────────────────────────────────────────────

/**
 * Where a job's finished file goes. An autopilot job's file goes on the posts
 * of its idea, which are released (waiting for a yes, or scheduled); an AI
 * Studio job belongs to no post. `row`: the autopilot's row, for its notes;
 * null where a job is looked at outside a run (AI Studio).
 */
type MediaCtx = JobOwner & { release: "in_review" | "scheduled"; row: PilotRow | null };

/** The name a finished file is kept under. */
export const mediaFileName = (job: Pick<JobRow, "id" | "kind" | "studio">): string =>
  `${job.studio ? "studio" : "autopilot"}-${job.id}.${job.kind === "video" ? "mp4" : "jpg"}`;

/** The length a job's video is charged and made for (0 for a picture). */
const lengthOf = (job: JobRow): number => (job.kind === "video" ? job.seconds || VIDEO_SECONDS : 0);

/** Looks at one job the maker is working on: kept when finished; asked for again, or failed, when it failed. */
async function watchJob(store: PilotStore, d: EngineDeps, ctx: MediaCtx, job: JobRow, did: string[]): Promise<void> {
  try {
    // Taken to be started a moment ago (by this or another run): its task is not there yet.
    if (!job.taskId && job.updatedAt && d.now() - new Date(job.updatedAt).getTime() < START_GRACE_MS) return;
    const state = job.taskId ? await taskState(d, job.taskId) : ({ state: "failed", refused: false } as const);
    if (state.state === "working") return;
    if (state.state === "done") {
      const file = await fetchMade(d, state.url, job.kind);
      const name = mediaFileName(job);
      const url = await store.saveFile(ctx.workspaceId, name, file.bytes, file.mime);
      if (!job.studio) await store.attachMedia(job.groupId, { url, kind: job.kind, mime: file.mime, bytes: file.bytes.length, name }, ctx.release, new Date(d.now()));
      await store.updateJob(job.id, { status: "done", url, error: null, ...(state.credits > 0 ? { credits: state.credits } : {}) });
      did.push(job.kind === "video" ? "finished a video" : "finished a picture");
      return;
    }
    // It failed: nothing was made, so what this try cost the team comes back.
    await (d.credits ?? FREE).refund(`media:${job.id}:${job.attempts}`);
    // Ask once more unless the maker refuses this one for good.
    if (!state.refused && job.attempts < MAX_ATTEMPTS) {
      await store.updateJob(job.id, { status: "waiting", taskId: null, credits: 0 });
    } else {
      await store.updateJob(job.id, { status: "failed", credits: 0, error: state.refused ? "refused" : "failed" });
      if (!job.studio) {
        await store.failGroup(job.groupId, state.refused ? MEDIA_REFUSED : MEDIA_FAILED);
        if (ctx.row) await problem(store, ctx.row, "A picture or video could not be made", "One planned post has no picture or video. Open it in the posts list to add your own, or delete it.", d.now());
      }
    }
  } catch (e) {
    // The maker or the storage could not be reached: the job stays as it is for the next look.
    if (!(e instanceof MakerError)) console.error("[autopilot] a finished file was not kept", e instanceof Error ? e.name : "unknown");
  }
}

/**
 * What came of trying to start one job.
 *   started      the maker is working on it
 *   skipped      not now: it waits for the maker's credit, or another run took it
 *   no credits   the team cannot pay (nothing after it can be paid either)
 *   paused       the maker has no credit (nothing after it can be made either)
 *   not started  the maker would not take it this time, or ever
 */
type Started = "started" | "skipped" | "no credits" | "paused" | "not started";

async function startJob(store: PilotStore, d: EngineDeps, ctx: MediaCtx, job: JobRow, did: string[]): Promise<Started> {
  const now = d.now();
  if (job.error === MAKER_NO_CREDIT) {
    // A Studio job that waited a whole day for the maker is given up; nothing was charged for it.
    if (job.studio && job.createdAt && now - new Date(job.createdAt).getTime() >= STUDIO_PAUSE_GIVE_UP_MS) {
      await store.updateJob(job.id, { status: "failed" });
      return "not started";
    }
    if (job.updatedAt && now - new Date(job.updatedAt).getTime() < PAUSE_RETRY_MS) return "skipped";
  }
  const seconds = lengthOf(job);
  const cost = jobCredits(job.kind, job.withVoice, seconds || VIDEO_SECONDS) * CREDIT_CENTS;
  // The team's credits: a picture, or each second of a video. Named by this try of this job,
  // so a try that failed and was given back is not confused with the next one.
  const ref = `media:${job.id}:${job.attempts + 1}`;
  try {
    await (d.credits ?? FREE).charge({
      organizationId: ctx.organizationId, workspaceId: ctx.workspaceId, ref,
      ...(job.kind === "video" ? { action: "social_video_second" as const, units: seconds } : { action: "social_picture" as const, units: 1 }),
    });
  } catch (e) {
    if (!outOfCredits(e)) throw e;
    if (job.studio) await store.updateJob(job.id, { status: "failed", error: "no credits" });
    else if (ctx.row) await problem(store, ctx.row, NO_CREDITS_TITLE, NO_CREDITS_BODY, now);
    return "no credits";
  }
  // Of two runs at the same moment, one starts it. The other's charge had the same name:
  // it was taken once, so nothing is given back here.
  if (!(await store.claimJob(job.id, job.attempts))) return "skipped";
  try {
    const taskId = await startMaking(d, job.kind === "video" ? videoRequest(job.prompt, job.withVoice, seconds) : imageRequest(job.prompt));
    await store.updateJob(job.id, { status: "running", taskId, attempts: job.attempts + 1, credits: cost / CREDIT_CENTS, error: null });
    // The maker has credit again: whatever waited for it may start now.
    if (job.error === MAKER_NO_CREDIT) await store.unpauseJobs();
    did.push(job.kind === "video" ? "started a video" : "started a picture");
    return "started";
  } catch (e) {
    // Not started: nothing was made, the credits come back.
    await (d.credits ?? FREE).refund(ref);
    if (!(e instanceof MakerError)) throw e;
    if (e.kind === "no credit") {
      // Our account at the maker is empty: not this job's fault, so not counted as a try.
      // It waits, and is asked for again after PAUSE_RETRY_MS.
      await store.updateJob(job.id, { status: "waiting", taskId: null, attempts: job.attempts, error: MAKER_NO_CREDIT });
      if (!job.studio && ctx.row) await problem(store, ctx.row, MEDIA_PAUSED_TITLE, MEDIA_PAUSED_BODY, now);
      return "paused";
    }
    if (e.kind === "refused" || job.attempts + 1 >= MAX_ATTEMPTS) {
      await store.updateJob(job.id, { status: "failed", attempts: job.attempts + 1, error: e.kind });
      if (!job.studio) await store.failGroup(job.groupId, e.kind === "refused" ? MEDIA_REFUSED : MEDIA_FAILED);
    } else {
      await store.updateJob(job.id, { status: "waiting", taskId: null, attempts: job.attempts + 1 });
    }
    return "not started";
  }
}

async function media(store: PilotStore, d: EngineDeps, row: PilotRow, did: string[]): Promise<void> {
  if (!makerOn(d.env)) return;
  const ctx: MediaCtx = { organizationId: row.organizationId, workspaceId: row.workspaceId, release: row.settings.mode === "auto" ? "scheduled" : "in_review", row };
  for (const job of await store.jobs(row.workspaceId, "running", WATCH_PER_RUN)) await watchJob(store, d, ctx, job, did);
  for (const job of await store.jobs(row.workspaceId, "waiting", START_PER_RUN)) {
    const started = await startJob(store, d, ctx, job, did);
    // The team cannot pay, or the maker cannot make: the jobs behind this one would fare no better.
    if (started === "no credits" || started === "paused") break;
  }
}

/**
 * One AI Studio job, one step further: a waiting one is started, a running
 * one is looked at (and kept when it is finished). Returns the job as it is
 * afterwards, or null when the workspace has no such job. With the maker
 * switched off it is only read. (Meant for Studio jobs: an autopilot job's
 * posts would be released as "waiting for a yes" whatever the switch says.)
 */
export async function advanceJob(store: PilotStore, d: EngineDeps, owner: JobOwner, jobId: string): Promise<StoredJob | null> {
  const job = await store.job(owner.workspaceId, jobId);
  if (!job || !makerOn(d.env) || (job.status !== "waiting" && job.status !== "running")) return job;
  const ctx: MediaCtx = { ...owner, release: "in_review", row: null };
  if (job.status === "running") await watchJob(store, d, ctx, job, []);
  else await startJob(store, d, ctx, job, []);
  return store.job(owner.workspaceId, jobId);
}

/**
 * The timer's look at the AI Studio's jobs, in every workspace (also where the
 * autopilot is off, which a timed run never takes). Nothing is looked at after
 * `until` (on d.now()'s clock). Returns what it did, in words.
 */
export async function finishStudioJobs(store: PilotStore, d: EngineDeps, until: number): Promise<string[]> {
  if (!makerOn(d.env)) return [];
  const did: string[] = [];
  let paused = false;
  for (const job of await store.openStudioJobs(STUDIO_PER_TICK)) {
    if (d.now() >= until) break;
    const ctx: MediaCtx = { organizationId: job.organizationId, workspaceId: job.workspaceId, release: "in_review", row: null };
    try {
      if (job.status === "running") await watchJob(store, d, ctx, job, did);
      // Once the maker has said it has no credit, nothing more is started in this run.
      else if (!paused) paused = (await startJob(store, d, ctx, job, did)) === "paused";
    } catch (e) {
      console.error("[studio] a picture or video was not looked at", e instanceof Error ? e.name : "unknown");
    }
  }
  return did;
}

/** Looks at the pictures and videos of one workspace now (after one was asked for again). */
export async function runMedia(store: PilotStore, d: EngineDeps, row: PilotRow): Promise<string[]> {
  const did: string[] = [];
  await media(store, d, row, did);
  return did;
}

/**
 * The job that makes an idea's picture or video: what is asked of the maker,
 * with the video's length. A video too long to speak has no voice. `music`:
 * the owner's choice. `withVoice` is the short model's sound switch: on for a
 * voice, and for any music choice but "let it choose" (as before: silent).
 */
export function jobOf(groupId: string, format: MediaFormat, visual: string, spoken: string, seconds: number = VIDEO_SECONDS, music: MusicChoice = "auto"): NewJob {
  if (format !== "video") return { groupId, kind: "image", prompt: visual, withVoice: false };
  const length = videoLengthOf(seconds);
  const short = canSpeak(length);
  const said = short ? spoken.trim() : "";
  return { groupId, kind: "video", prompt: videoPrompt(visual, said, length, music), withVoice: short && shortWithSound(said !== "", music), seconds: length };
}

const NOT_OUT_YET = ["draft", "in_review", "scheduled"];
const cut = (value: string, max: number): string => (value.length > max ? value.slice(0, max) : value);

/**
 * Makes the picture or video of one idea again. `change` says what should be
 * different; `spoken` (videos) replaces the voice's words, "" for no voice.
 * The posts go back to waiting for their file, and come back to be approved
 * (or scheduled) when it is there. "gone": nothing of the idea can still be changed.
 */
export async function remake(store: PilotStore, d: EngineDeps, row: PilotRow, groupId: string, input: { change: string; spoken?: string }): Promise<"ok" | "gone"> {
  const group = await store.group(row.workspaceId, { groupId });
  const idea = group?.idea;
  if (!group || !idea?.format || !group.posts.some((p) => NOT_OUT_YET.includes(p.status))) return "gone";
  const change = cut(input.change.trim(), CHANGE_MAX);
  // Only the latest wish is kept: a row of wishes on top of each other confuses the maker.
  const base = idea.visual.split(" Change: ")[0];
  const visual = change ? `${cut(base, 1500 - change.length - 9)} Change: ${change}` : base;
  const spoken = idea.format === "video" && canSpeak(idea.seconds ?? VIDEO_SECONDS) ? (input.spoken === undefined ? idea.spoken : cut(input.spoken.trim(), SPOKEN_MAX)) : "";
  await store.cancelJobs(groupId);
  await store.resetGroup(row.workspaceId, groupId, { ...idea, visual, spoken });
  await store.createJob(row, jobOf(groupId, idea.format, visual, spoken, idea.seconds, row.settings.custom.music));
  return "ok";
}

/** The clock time of a moment in a time zone, as "HH:MM". */
function clockIn(iso: string | null, timeZone: string): string {
  if (!iso) return "18:00";
  const p = partsIn(safeZone(timeZone), new Date(iso).getTime());
  return `${String(p.h).padStart(2, "0")}:${String(p.min).padStart(2, "0")}`;
}

/**
 * A second try: a better version of one of the autopilot's posts that is out,
 * posted as a new post tomorrow at the same hour, to the same accounts. Once
 * for each post. "gone": no such post, or no account left to post it to.
 */
export async function improvePost(store: PilotStore, d: EngineDeps, row: PilotRow, contentId: string): Promise<"ok" | "done before" | "gone"> {
  const s = row.settings;
  const group = await store.group(row.workspaceId, { contentId });
  const idea = group?.idea;
  if (!group || !idea?.format) return "gone";
  if (idea.retried) return "done before";
  const accounts = chosenAccounts(s, await store.accounts(row.workspaceId))
    .filter((a) => group.posts.some((p) => p.accountId === a.id) && takes(a.provider, idea.format) && (a.provider !== "tiktok" || s.tiktokPrivacy !== ""));
  if (accounts.length === 0) return "gone";

  const feed = await store.feed(row.workspaceId, REVIEW_READS);
  const record = feed.find((p) => p.contentId !== null && group.posts.some((g) => g.id === p.contentId)) ?? null;
  const usual = record ? median(feed.filter((p) => p.accountId === record.accountId && p.id !== record.id).map(score)) : 0;
  const meter = metered(d.claude);
  const answer = await paidThinking(d, row, "social_ai", () => askImprove(meter.ai, { workspaceId: row.workspaceId, feature: "step" }, { settings: s, playbook: row.playbook, title: group.title, caption: group.body, idea, did: howItDid(record, usual) }));
  if (!answer.caption || !answer.visual) return "gone";

  const groupId = d.uuid();
  const slot = fitSchedule(1, clockIn(group.scheduledAt, s.timezone), s, d.now());
  const when = localTime(d.now(), slot.day, slot.time, s.timezone).toISOString();
  const shared = { title: answer.title, text: answer.caption, tags: answer.tags };
  const next: PostIdea = { format: idea.format, hook: answer.hook, why: answer.why, experiment: `Second try: ${answer.change}`, tags: answer.tags, visual: answer.visual, spoken: answer.spoken, improves: group.title, ...(idea.seconds ? { seconds: idea.seconds } : {}) };
  await store.createPosts(row, accounts.map((a) => ({
    accountId: a.id, groupId, campaignId: group.campaignId, title: answer.title, body: answer.caption, options: optionsFor(a.provider, shared, s), scheduledAt: when, idea: next,
  })));
  await store.createJob(row, jobOf(groupId, idea.format, answer.visual, answer.spoken, idea.seconds, s.custom.music));
  await store.markRetried(row.workspaceId, group.groupId);
  await store.addNote(row, { kind: "plan", title: `A second try for “${group.title}”`.slice(0, 200), body: `${answer.why} This time: ${answer.change}.`, costMicroUsd: meter.cost(), data: { improves: contentId } });
  return "ok";
}

/** Once a day: is one of the autopilot's posts doing clearly worse than the usual post of its page? Then it gets a second try. */
async function reviewPosts(store: PilotStore, d: EngineDeps, row: PilotRow, did: string[]): Promise<void> {
  // Written down first: whatever happens below, this is not done again at the next run.
  await store.stamp(row.workspaceId, "reviewed_at", new Date(d.now()));
  if (!row.settings.retryWeak) return;
  const now = d.now();
  const feed = await store.feed(row.workspaceId, REVIEW_READS);
  const weak = feed.find((p) => {
    if (!p.contentId || !p.idea || p.idea.retried || p.idea.improves || !p.postedAt) return false;
    const age = now - new Date(p.postedAt).getTime();
    return age >= SECOND_TRY_AFTER_MS && age <= SECOND_TRY_UNTIL_MS && verdictOf(p, feed.filter((o) => o.accountId === p.accountId), now) === "weaker";
  });
  if (weak?.contentId && (await improvePost(store, d, row, weak.contentId)) === "ok") did.push("made a better version of a weak post");
}

// ── Reading the pages ────────────────────────────────────────────────────

async function read(store: PilotStore, d: EngineDeps, row: PilotRow, did: string[]): Promise<void> {
  const accounts = chosenAccounts(row.settings, await store.accounts(row.workspaceId)).filter((a) => a.serviceId);
  let readAny = false;
  for (const account of accounts) {
    try {
      const items = await readFeed(d, account.serviceId as string, account.provider);
      await store.saveFeed(row, account.id, account.provider, items, new Date(d.now()));
      readAny = true;
    } catch (e) {
      if (!(e instanceof FeedError)) throw e;
      if (e.kind === "permission") {
        await problem(store, row, `Connect ${account.name} again`, `The autopilot cannot read the posts and numbers of ${account.name} yet. Open the Accounts tab and connect it again: the log-in now also asks for that.`, d.now());
      }
    }
  }
  await store.stamp(row.workspaceId, "collected_at", new Date(d.now()));
  if (readAny) did.push("read your pages");
}

// ── Thinking ─────────────────────────────────────────────────────────────

/** Reads the business's own website and keeps what it says, for every plan after it. */
async function learnSite(store: PilotStore, d: EngineDeps, row: PilotRow, did: string[]): Promise<void> {
  // Written down first: a site that cannot be read is not tried again at every run.
  await store.stamp(row.workspaceId, "site_at", new Date(d.now()));
  const site = siteOf(row.settings.website);
  if (!site) return;
  const meter = metered(d.claude);
  const notes = await paidThinking(d, row, "social_research", () => readSite(meter.ai, { workspaceId: row.workspaceId, feature: "web" }, site));
  if (!notes) {
    await problem(store, row, "Your website could not be read", `The autopilot could not read ${site.domain}. Check the address in the autopilot's settings. Until then it works from what you wrote about your business.`, d.now());
    // Said, not passed over in silence: the person pressed a button and should hear what came of it.
    did.push("tried to read your website and could not");
    return;
  }
  await store.saveSiteNotes(row.workspaceId, notes);
  row.siteNotes = notes;
  await store.addNote(row, { kind: "study", title: "Read your website", body: notes, costMicroUsd: meter.cost(), data: { website: site.domain } });
  did.push("read your website");
}

/** Looks the trends up and keeps them. False when the search gave nothing: then nothing is kept as trends. */
async function lookUpTrends(store: PilotStore, d: EngineDeps, row: PilotRow, did: string[]): Promise<boolean> {
  const meter = metered(d.claude);
  const platforms = [...new Set(chosenAccounts(row.settings, await store.accounts(row.workspaceId)).map((a) => a.provider))];
  const found = await paidThinking(d, row, "social_research", () => askTrends(meter.ai, { workspaceId: row.workspaceId, feature: "web" }, { settings: row.settings, platforms, today: todayWords(d.now(), row.settings.timezone) }));
  if (!found.text) {
    await store.stamp(row.workspaceId, "trends_at", dueAgainIn(RETRY_MS, d.now(), trendsEvery(row)));
    // The look-up was still paid for: its cost is written down with the notice.
    const last = await store.latestNote(row.workspaceId, "problem");
    if (!last || last.title !== NO_TRENDS_TITLE || d.now() - new Date(last.createdAt).getTime() >= DAY_MS) {
      await store.addNote(row, { kind: "problem", title: NO_TRENDS_TITLE, body: NO_TRENDS_BODY, costMicroUsd: meter.cost() });
    }
    did.push("looked for the latest trends and found none this time");
    return false;
  }
  // The short list goes with the note: the owner picks from it which trends the plans follow.
  await store.addNote(row, { kind: "trends", title: "What is working right now", body: found.text, costMicroUsd: meter.cost(), data: { items: found.items } });
  await store.stamp(row.workspaceId, "trends_at", new Date(d.now()));
  did.push("looked up the latest trends");
  return true;
}

/**
 * The owner asks for the trends now, whatever their turn is. "found" or
 * "nothing". Throws AiError when the call itself failed, and AppError 402
 * (before anything is asked) when the team cannot pay.
 */
export async function refreshTrends(store: PilotStore, d: EngineDeps, row: PilotRow): Promise<"found" | "nothing"> {
  return (await lookUpTrends(store, d, row, [])) ? "found" : "nothing";
}

async function studyPages(store: PilotStore, d: EngineDeps, row: PilotRow, did: string[]): Promise<void> {
  const posts = await store.feed(row.workspaceId, STUDY_READS);
  if (posts.filter((p) => score(p) > 0).length < STUDY_NEEDS) {
    const title = "Not enough posts to learn from yet";
    const last = await store.latestNote(row.workspaceId, "study");
    if (!last || last.title !== title) {
      await store.addNote(row, { kind: "study", title, body: "Your pages have too few posts with numbers to compare. The autopilot starts from the latest trends, tries a different thing in each post, and studies again as soon as the numbers come in." });
    }
    await store.stamp(row.workspaceId, "studied_at", dueAgainIn(STUDY_AGAIN_MS, d.now()));
    did.push("looked at your pages: too few posts with numbers to learn from yet");
    return;
  }
  const meter = metered(d.claude);
  const result = await paidThinking(d, row, "social_research", () => askStudy(meter.ai, { workspaceId: row.workspaceId, feature: "step" }, { settings: row.settings, playbook: row.playbook, posts }));
  await store.addNote(row, { kind: "study", title: "Study of your pages", body: result.summary.trim(), data: { ...findingsOf(result), posts: posts.length }, costMicroUsd: meter.cost() });
  if (result.playbook) {
    await store.savePlaybook(row.workspaceId, result.playbook);
    row.playbook = result.playbook;
  }
  await store.stamp(row.workspaceId, "studied_at", new Date(d.now()));
  did.push("studied your pages");
}

async function planWeek(store: PilotStore, d: EngineDeps, row: PilotRow, did: string[]): Promise<void> {
  const s = row.settings;
  const accounts = chosenAccounts(s, await store.accounts(row.workspaceId))
    // TikTok asks who may see each video. Until the owner has chosen, nothing is planned for it.
    .filter((a) => a.provider !== "tiktok" || s.tiktokPrivacy !== "");
  // Somewhere to post the kinds that are allowed: a workspace with only YouTube and pictures only has nowhere.
  const platforms = [...new Set(accounts.map((a) => a.provider))].filter((p) => s.formats.some((f) => takes(p, f)));
  if (platforms.length === 0) {
    await problem(store, row, "No account to post to", "Connect at least one social account on the Accounts tab. For TikTok, also choose in the autopilot's settings who can see the videos.", d.now());
    await store.stamp(row.workspaceId, "planned_at", dueAgainIn(RETRY_MS, d.now()));
    return;
  }
  const meter = metered(d.claude);
  const trendsNote = await store.latestNote(row.workspaceId, "trends");
  const recent = await store.recentTitles(row.workspaceId, new Date(d.now() - 30 * DAY_MS).toISOString());
  const answer = await paidThinking(d, row, "social_research", () => askPlan(meter.ai, { workspaceId: row.workspaceId, feature: "step" }, {
    settings: s, playbook: row.playbook, trends: trendsNote?.body ?? "", site: row.siteNotes, platforms, recent: recent.slice(0, 40), today: todayWords(d.now(), s.timezone),
  }));
  const posts = answer.posts.map((p) => usable(p, s, platforms)).filter((p): p is NonNullable<typeof p> => p !== null).slice(0, s.postsPerWeek);
  if (posts.length === 0) {
    await problem(store, row, "The week could not be planned", "The autopilot could not make a plan this time. It tries again in a few hours.", d.now());
    await store.stamp(row.workspaceId, "planned_at", dueAgainIn(RETRY_MS, d.now()));
    return;
  }

  const campaignId = await store.createCampaign(row, answer.campaignName.trim().slice(0, 120) || `Week of ${todayWords(d.now(), s.timezone)}`, answer.campaignGoal.trim().slice(0, 500));
  for (const post of posts) {
    const groupId = d.uuid();
    const slot = fitSchedule(post.day, post.time, s, d.now());
    const when = localTime(d.now(), slot.day, slot.time, s.timezone).toISOString();
    const shared = { title: post.title, text: post.caption, tags: post.tags };
    const rows: NewPost[] = accounts.filter((a) => post.platforms.includes(a.provider)).map((a) => ({
      accountId: a.id, groupId, campaignId, title: post.title, body: post.caption, options: optionsFor(a.provider, shared, s), scheduledAt: when, idea: post.idea,
    }));
    if (rows.length === 0) continue;
    await store.createPosts(row, rows);
    await store.createJob(row, jobOf(groupId, post.format, post.visual, post.spoken, post.idea.seconds, s.custom.music));
  }
  await store.addNote(row, {
    kind: "plan", title: answer.campaignName.trim().slice(0, 120) || "The week's plan", body: answer.summary.trim(), costMicroUsd: meter.cost(),
    data: { campaignId, posts: posts.map((p) => ({ title: p.title, day: p.day, time: p.time, format: p.format, platforms: p.platforms, experiment: p.idea.experiment })) },
  });
  await store.stamp(row.workspaceId, "planned_at", new Date(d.now()));
  did.push(`planned ${posts.length} ${posts.length === 1 ? "post" : "posts"}`);
}

/** Which piece of thinking is due, in the order a new workspace needs them. */
export function nextThinking(row: PilotRow, now: number): Stamp | null {
  // The website first: everything after it is written from what it says.
  if (row.settings.website.trim() && due(row.siteAt, SITE_EVERY_MS, now)) return "site_at";
  if (due(row.trendsAt, trendsEvery(row), now)) return "trends_at";
  if (due(row.studiedAt, WEEK_MS, now)) return "studied_at";
  if (due(row.plannedAt, WEEK_MS, now)) return "planned_at";
  if (due(row.reviewedAt, DAY_MS, now)) return "reviewed_at";
  return null;
}

/** What each piece of thinking is charged as. (Reading the pages is free, and is never a piece of thinking.) */
export const STEP_ACTION: Record<Stamp, "social_ai" | "social_research"> = {
  collected_at: "social_research",
  trends_at: "social_research",
  studied_at: "social_research",
  planned_at: "social_research",
  reviewed_at: "social_ai",
  site_at: "social_research",
};

export const STEP_WORDS: Record<Stamp, string> = {
  collected_at: "read your pages",
  trends_at: "look up the latest trends",
  studied_at: "study your pages",
  planned_at: "plan the week",
  reviewed_at: "look for a post that needs a second try",
  site_at: "read your website",
};

/** One run for one workspace. Returns what it did, in words. */
export async function runWorkspace(store: PilotStore, d: EngineDeps, row: PilotRow): Promise<string[]> {
  const did: string[] = [];
  const now = d.now();

  await media(store, d, row, did);
  if (due(row.collectedAt, READ_EVERY_MS, now)) await read(store, d, row, did);

  const step = nextThinking(row, now);
  if (!step || !d.claude) return did;
  // The team must be able to pay for the step before anything of it is done. When it cannot,
  // the step is not put off: the first run after a top-up does it.
  try {
    await (d.credits ?? FREE).check({ organizationId: row.organizationId, workspaceId: row.workspaceId, action: STEP_ACTION[step] });
  } catch (e) {
    if (!outOfCredits(e)) throw e;
    await problem(store, row, NO_CREDITS_TITLE, NO_CREDITS_BODY, now);
    return did;
  }
  try {
    if (step === "site_at") await learnSite(store, d, row, did);
    else if (step === "trends_at") await lookUpTrends(store, d, row, did);
    else if (step === "studied_at") await studyPages(store, d, row, did);
    else if (step === "planned_at") await planWeek(store, d, row, did);
    else await reviewPosts(store, d, row, did);
  } catch (e) {
    if (!(e instanceof AiError) && !outOfCredits(e)) throw e;
    // The team could not pay after all (it spent its last credits in the meantime): said once a day,
    // and, like above, not put off, so it carries on after a top-up. Nothing was asked of the AI.
    if (outOfCredits(e)) {
      await problem(store, row, NO_CREDITS_TITLE, NO_CREDITS_BODY, now);
      return did;
    }
    // Not at the next run again: a call that fails every five minutes costs money and teaches nothing.
    // (The daily look at the posts has written its time down already.)
    if (step !== "reviewed_at" && step !== "site_at") await store.stamp(row.workspaceId, step, dueAgainIn(RETRY_MS, now, step === "trends_at" ? trendsEvery(row) : WEEK_MS));
    if (step === "planned_at") await problem(store, row, "The week could not be planned", "The autopilot could not make a plan this time. It tries again in a few hours.", now);
  }
  return did;
}

/**
 * "Run now": one step for one workspace, and the truth about what came of it.
 *
 * A step that found nothing, a switch that is off, a workspace another run
 * holds, a step that failed and a plan that could not be made all used to end
 * the same way for the person who pressed the button: nothing. Each has its
 * own answer here.
 *   status  "none"   the autopilot was never saved for this workspace
 *           "off"    it is switched off
 *           "busy"   another run holds the workspace
 *           "failed" the step threw (the workspace is let go again)
 *           "ok"     the step ran
 *   more    another step is due right now, so asking again does something
 *   stop    what the step wrote down as the reason it could not go on, if anything
 */
export type RunNow = { status: "none" | "off" | "busy" | "failed" | "ok"; did: string[]; more: boolean; stop: string | null };

export async function runNow(store: PilotStore, d: EngineDeps, workspaceId: string): Promise<RunNow> {
  const nothing = { did: [] as string[], more: false, stop: null };
  const before = await store.get(workspaceId);
  if (!before) return { status: "none", ...nothing };
  if (before.settings.mode === "off") return { status: "off", ...nothing };
  const started = d.now();
  const rows = await store.claim(1, new Date(started), workspaceId);
  if (rows.length === 0) return { status: "busy", ...nothing };

  let did: string[] = [];
  let failed = false;
  try {
    did = await runWorkspace(store, d, rows[0]);
  } catch (e) {
    failed = true;
    console.error("[autopilot] a run failed", e instanceof Error ? e.name : "unknown");
  } finally {
    await store.release(workspaceId, new Date(d.now())).catch(() => undefined);
  }
  if (failed) return { status: "failed", ...nothing };

  // What the step wrote down as a problem: in this run, or (when the run did nothing at all) earlier today.
  const note = await store.latestNote(workspaceId, "problem");
  const written = note ? new Date(note.createdAt).getTime() : 0;
  const stop = note && (written >= started || (did.length === 0 && d.now() - written < DAY_MS)) ? `${note.title}. ${note.body}` : null;

  const after = await store.get(workspaceId);
  const more = stop === null && d.claude !== null && after !== null && nextThinking(after, d.now()) !== null;
  return { status: "ok", did, more, stop };
}

/** How many workspaces one timed run takes, and how long it may go on. */
export const TICK_WORKSPACES = 3;
export const TICK_BUDGET_MS = 200_000;

/**
 * A timed run: the workspaces whose autopilot is on, the one that waited
 * longest first. With `workspaceId`, only that one (the "Run now" button).
 * No workspace is started after `until` (on d.now()'s clock; TICK_BUDGET_MS
 * from now when left out), so a timer that did other work first passes on
 * only the time that is left.
 */
export async function tick(store: PilotStore, d: EngineDeps, workspaceId?: string, until?: number): Promise<{ workspaces: number; did: string[] }> {
  const started = d.now();
  const deadline = until ?? started + TICK_BUDGET_MS;
  const rows = await store.claim(workspaceId ? 1 : TICK_WORKSPACES, new Date(started), workspaceId);
  const did: string[] = [];
  let worked = 0;
  for (const row of rows) {
    // A workspace that cannot start in time is let go untouched: the next run takes it first.
    const inTime = d.now() < deadline;
    try {
      if (inTime) {
        did.push(...(await runWorkspace(store, d, row)));
        worked += 1;
      }
    } catch (e) {
      console.error("[autopilot] a run failed", e instanceof Error ? e.name : "unknown");
    } finally {
      await store.release(row.workspaceId, inTime ? new Date(d.now()) : null).catch(() => undefined);
    }
  }
  return { workspaces: worked, did };
}
