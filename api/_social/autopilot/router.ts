/**
 * The autopilot's routes. /api/social/autopilot/<route> arrives at
 * api/social/publish.ts as ?autopilot=<route> (see vercel.json).
 *
 *   GET  ready   signed-in: which parts are switched on (no names, no values)
 *   POST run     owner or admin: one run for one workspace, now
 *   POST remake  owner or admin: make the picture or video of one idea again
 *   POST improve owner or admin: a second try for a post that is out
 *   POST one     owner or admin: write one post (a picture or a reel) now, and start its file
 *   POST learn   owner or admin: read the business's website and propose the brief
 *   POST compose whoever may use Social media: "Write it for me" in the New
 *                post window (fills the boxes, never posts)
 *   POST trends  owner or admin: look the latest trends up now
 *   POST numbers owner or admin: read the numbers of every connected page now
 *                (at most once every fifteen minutes; see numbers.ts)
 *   *    tick    the timer, with the worker secret: the workspaces whose
 *                numbers are due, then those whose autopilot is due
 *
 * The switch and the brief are saved by the screen straight to the database,
 * which lets only the owner and admins do so.
 */
import { AppError } from "../../_signroom/errors.js";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { AiError } from "../../_automation/ai.js";
import { CHANGE_MAX, SPOKEN_MAX, siteOf, type AutopilotReady, type RunReport, type SiteReading } from "../shared/autopilot.js";
import { briefFromSite, readSite } from "./brain.js";
import { serviceOn } from "../service.js";
import { makerOn } from "./runway.js";
import { NUMBERS_BUDGET_MS, readDueNumbers, refreshNumbers, type NumbersStore } from "./numbers.js";
import { TICK_BUDGET_MS, improvePost, refreshTrends, remake, runMedia, runNow, tick, type EngineDeps, type PilotStore, paidThinking } from "./engine.js";
import { readComposeRequest, writePost } from "../compose/write.js";
import { makeOne, type MadeOne } from "./engine.js";
import type { MediaFormat } from "../shared/autopilot.js";

export type PilotRouterDeps = {
  engine: EngineDeps;
  store: PilotStore;
  /** Where the numbers of the pages are read and kept for the Analytics tab. Left out: they are not read here. */
  numbers?: NumbersStore;
  isWorker: (req: VercelRequest) => boolean;
  /** The signed-in person's id, or null. */
  userOf: (req: VercelRequest) => Promise<string | null>;
  /** The organisation a workspace belongs to, or null when there is no such workspace. */
  organizationOf: (workspaceId: string) => Promise<string | null>;
  /** `workspaceId`: the workspace the request is about, so an Org admin who runs one workspace is refused for another. */
  isAdmin: (organizationId: string, userId: string, workspaceId?: string) => Promise<boolean>;
  /** Who may write posts in the New post window: whoever may use Social media. Left out: `isAdmin`. */
  mayPost?: (organizationId: string, userId: string, workspaceId?: string) => Promise<boolean>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const readyOf = (d: EngineDeps): AutopilotReady => ({ writing: d.claude !== null, media: makerOn(d.env), posting: serviceOn(d.env) });

export const NOTHING_DUE = "Nothing was due just now. The autopilot looks again every five minutes.";
export const BUSY = "The autopilot is already working on this workspace. Look again in a minute.";
export const SWITCH_ON_FIRST = "Switch the autopilot on first.";
export const SAVE_FIRST = "Save the autopilot's settings first: choose how it works, then press Save.";
export const RUN_FAILED = "That step did not work this time. Nothing was posted. Press Run now again in a minute.";
export const WRITING_OFF = "The autopilot read what it could, but it cannot study or plan yet: writing is not switched on.";
export const DONE_BEFORE = "A second try was already made for this post.";
export const SITE_UNREADABLE = "That website could not be read. Check the address, or write about your business yourself.";
export const TRENDS_NOTHING = "The search gave nothing this time. Please try again in a little while.";
export const TRENDS_FAILED = "The trends could not be looked up just now. Please try again.";
export const NUMBERS_BUSY = "The numbers are being brought up to date right now. Look again in a minute.";
export const NUMBERS_FAILED = "The numbers cannot be brought up to date just now. Please try again later.";
export const numbersWait = (minutes: number): string =>
  `The numbers were brought up to date a few minutes ago. You can refresh them again in ${minutes === 1 ? "1 minute" : `${minutes} minutes`}.`;
const ID = /^[A-Za-z0-9-]{1,64}$/;
export const COMPOSE_FAILED = "The post could not be written just now. Please try again.";
export const COMPOSE_NOTHING = "Nothing could be written from that. Add a few more words and try again.";

/** "Make one post now". */
export const ONE_FAILED = "The autopilot could not write the post just now. Please try again.";
export const ONE_NOTHING = "The autopilot could not write a post this time. Please try again.";
export const noAccountFor = (format: MediaFormat): string =>
  format === "image" ? "No connected account takes a picture. Connect one on the Accounts tab, or choose a reel." : "No connected account takes a video. Connect one on the Accounts tab.";

export function pilotHandler(d: PilotRouterDeps) {
  const answer = routes(d);
  return async function handler(req: VercelRequest, res: VercelResponse, route: string): Promise<void> {
    try {
      await answer(req, res, route);
    } catch (e) {
      // The team cannot pay for what was asked: said in the one sentence for that, not as a failure.
      if (e instanceof AppError && e.status === 402) {
        res.status(402).json({ error: e.message });
        return;
      }
      throw e;
    }
  };
}

function routes(d: PilotRouterDeps) {
  return async function handler(req: VercelRequest, res: VercelResponse, route: string): Promise<void> {
    res.setHeader("Cache-Control", "private, no-store");

    if (route === "tick") {
      if (!d.isWorker(req)) { res.status(401).json({ error: "Unauthorized" }); return; }
      // One deadline for the whole tick, inside the function's time limit. The
      // numbers first (a quick read a long autopilot run must not crowd out),
      // with at most NUMBERS_BUDGET_MS of it; the autopilot gets what is left.
      const started = d.engine.now();
      const until = started + TICK_BUDGET_MS;
      if (d.numbers) {
        await readDueNumbers(d.numbers, d.engine, Math.min(until, started + NUMBERS_BUDGET_MS))
          .catch((e: unknown) => console.error("[numbers] the timed read failed", e instanceof Error ? e.name : "unknown"));
      }
      const result = await tick(d.store, d.engine, undefined, until);
      res.status(200).json({ workspaces: result.workspaces });
      return;
    }

    const userId = await d.userOf(req);
    if (!userId) { res.status(401).json({ error: "Unauthorized" }); return; }

    if (route === "ready" && req.method === "GET") {
      res.status(200).json(readyOf(d.engine));
      return;
    }

    if (route === "run" && req.method === "POST") {
      const workspaceId = String((req.body ?? {}).workspaceId ?? "");
      const organizationId = UUID.test(workspaceId) ? await d.organizationOf(workspaceId) : null;
      // The same answer for "no such workspace" and "not yours": nothing is told about other organisations.
      if (!organizationId || !(await d.isAdmin(organizationId, userId, workspaceId))) { res.status(403).json({ error: "Only the owner or an admin can run the autopilot." }); return; }
      const result = await runNow(d.store, d.engine, workspaceId);
      const why = result.status === "none" ? SAVE_FIRST
        : result.status === "off" ? SWITCH_ON_FIRST
        : result.status === "busy" ? BUSY
        : result.status === "failed" ? RUN_FAILED
        // The step ran. What it could not get past comes first; then that writing is off; then that nothing was due.
        : result.stop ?? (!d.engine.claude ? WRITING_OFF : result.did.length === 0 && !result.more ? NOTHING_DUE : "");
      const report: RunReport = { did: result.did, next: why, more: result.more };
      res.status(200).json(report);
      return;
    }

    if (route === "learn" && req.method === "POST") {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const workspaceId = String(body.workspaceId ?? "");
      const organizationId = UUID.test(workspaceId) ? await d.organizationOf(workspaceId) : null;
      if (!organizationId || !(await d.isAdmin(organizationId, userId, workspaceId))) { res.status(403).json({ error: "Only the owner or an admin can do this." }); return; }
      const site = siteOf(typeof body.website === "string" ? body.website : "");
      if (!site) { res.status(400).json({ error: "The website address does not look right. It should look like yourbusiness.com." }); return; }
      if (!d.engine.claude) { res.status(503).json({ error: "Writing is not switched on yet." }); return; }
      const ai = { claude: d.engine.claude, store: { insertUsage: async () => undefined } };
      const payer = { organizationId, workspaceId, userId };
      try {
        const notes = await paidThinking(d.engine, payer, "social_research", () => readSite(ai, { workspaceId, feature: "web" }, site));
        if (!notes) { res.status(422).json({ error: SITE_UNREADABLE }); return; }
        const reading: SiteReading = { ...(await paidThinking(d.engine, payer, "social_ai", () => briefFromSite(ai, { workspaceId, feature: "step" }, notes))), notes };
        res.status(200).json(reading);
      } catch (e) {
        if (!(e instanceof AiError)) throw e;
        res.status(503).json({ error: "The website could not be read just now. Please try again." });
      }
      return;
    }

    // "Write it for me" in the New post window: fills the boxes, never posts (see ../compose/write.ts).
    if (route === "compose" && req.method === "POST") {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const workspaceId = String(body.workspaceId ?? "");
      const organizationId = UUID.test(workspaceId) ? await d.organizationOf(workspaceId) : null;
      const mayPost = d.mayPost ?? d.isAdmin;
      if (!organizationId || !(await mayPost(organizationId, userId, workspaceId))) { res.status(403).json({ error: "You cannot write posts for this workspace." }); return; }
      const ask = readComposeRequest(body);
      if (typeof ask === "string") { res.status(400).json({ error: ask }); return; }
      if (!d.engine.claude) { res.status(503).json({ error: "Writing is not switched on yet." }); return; }
      const ai = { claude: d.engine.claude, store: { insertUsage: async () => undefined } };
      try {
        const written = await paidThinking(d.engine, { organizationId, workspaceId, userId }, "social_ai", () => writePost(ai, { workspaceId, feature: "step", userId }, ask));
        if (!written.title && !written.text) { res.status(422).json({ error: COMPOSE_NOTHING }); return; }
        res.status(200).json(written);
      } catch (e) {
        if (!(e instanceof AiError)) throw e;
        res.status(503).json({ error: COMPOSE_FAILED });
      }
      return;
    }

    if (route === "trends" && req.method === "POST") {
      const workspaceId = String((req.body ?? {}).workspaceId ?? "");
      const organizationId = UUID.test(workspaceId) ? await d.organizationOf(workspaceId) : null;
      if (!organizationId || !(await d.isAdmin(organizationId, userId, workspaceId))) { res.status(403).json({ error: "Only the owner or an admin can do this." }); return; }
      if (!d.engine.claude) { res.status(503).json({ error: "Writing is not switched on yet." }); return; }
      // Taken like a run, so a timed run does not look the trends up at the same moment.
      const claimed = await d.store.claim(1, new Date(d.engine.now()), workspaceId);
      if (claimed.length === 0) {
        const row = await d.store.get(workspaceId);
        res.status(409).json({ error: !row || row.settings.mode === "off" ? SWITCH_ON_FIRST : BUSY });
        return;
      }
      try {
        const result = await refreshTrends(d.store, d.engine, claimed[0]);
        if (result === "nothing") res.status(422).json({ error: TRENDS_NOTHING });
        else res.status(200).json({ ok: true });
      } catch (e) {
        if (!(e instanceof AiError)) throw e;
        res.status(503).json({ error: TRENDS_FAILED });
      } finally {
        await d.store.release(workspaceId, null).catch(() => undefined);
      }
      return;
    }

    if (route === "numbers" && req.method === "POST") {
      const workspaceId = String((req.body ?? {}).workspaceId ?? "");
      const organizationId = UUID.test(workspaceId) ? await d.organizationOf(workspaceId) : null;
      if (!organizationId || !(await d.isAdmin(organizationId, userId, workspaceId))) { res.status(403).json({ error: "Only the people who manage social media can refresh the numbers." }); return; }
      if (!d.numbers) { res.status(503).json({ error: NUMBERS_FAILED }); return; }
      let result: Awaited<ReturnType<typeof refreshNumbers>>;
      try {
        result = await refreshNumbers(d.numbers, d.engine, workspaceId);
      } catch (e) {
        console.error("[numbers] a refresh failed", e instanceof Error ? e.name : "unknown");
        res.status(503).json({ error: NUMBERS_FAILED });
        return;
      }
      if (result.status === "wait") res.status(429).json({ error: numbersWait(result.minutes) });
      else if (result.status === "busy") res.status(409).json({ error: NUMBERS_BUSY });
      else res.status(200).json(result.read);
      return;
    }

    if (route === "one" && req.method === "POST") {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const workspaceId = String(body.workspaceId ?? "");
      const organizationId = UUID.test(workspaceId) ? await d.organizationOf(workspaceId) : null;
      if (!organizationId || !(await d.isAdmin(organizationId, userId, workspaceId))) { res.status(403).json({ error: "Only the owner or an admin can do this." }); return; }
      const format = body.format === "image" || body.format === "video" ? body.format : null;
      if (!format) { res.status(400).json({ error: "Choose a picture or a reel." }); return; }
      const row = await d.store.get(workspaceId);
      if (!row || row.settings.mode === "off") { res.status(409).json({ error: SWITCH_ON_FIRST }); return; }
      if (!d.engine.claude) { res.status(503).json({ error: "Writing is not switched on yet." }); return; }
      let made: MadeOne;
      try {
        made = await makeOne(d.store, d.engine, row, format, userId);
      } catch (e) {
        if (!(e instanceof AiError)) throw e;
        res.status(503).json({ error: ONE_FAILED });
        return;
      }
      if (made.status === "no account") { res.status(409).json({ error: noAccountFor(format) }); return; }
      if (made.status === "nothing") { res.status(422).json({ error: ONE_NOTHING }); return; }
      // Start on the picture or video at once. When a timed run has the workspace just now, that run starts it.
      const claimed = await d.store.claim(1, new Date(d.engine.now()), workspaceId);
      if (claimed.length > 0) {
        try { await runMedia(d.store, d.engine, claimed[0]); }
        finally { await d.store.release(workspaceId, null).catch(() => undefined); }
      }
      res.status(200).json({ ok: true, title: made.title, format: made.format });
      return;
    }

    if ((route === "remake" || route === "improve") && req.method === "POST") {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const workspaceId = String(body.workspaceId ?? "");
      const organizationId = UUID.test(workspaceId) ? await d.organizationOf(workspaceId) : null;
      if (!organizationId || !(await d.isAdmin(organizationId, userId, workspaceId))) { res.status(403).json({ error: "Only the owner or an admin can do this." }); return; }
      const row = await d.store.get(workspaceId);
      if (!row || row.settings.mode === "off") { res.status(409).json({ error: SWITCH_ON_FIRST }); return; }

      if (route === "remake") {
        const groupId = String(body.groupId ?? "");
        const change = typeof body.change === "string" ? body.change : "";
        const spoken = typeof body.spoken === "string" ? body.spoken : undefined;
        if (!ID.test(groupId) || change.length > CHANGE_MAX || (spoken ?? "").length > SPOKEN_MAX) { res.status(400).json({ error: "That text is too long. Make it shorter." }); return; }
        if (!makerOn(d.engine.env)) { res.status(503).json({ error: "Making pictures and videos is not switched on yet." }); return; }
        if ((await remake(d.store, d.engine, row, groupId, { change, spoken })) === "gone") { res.status(404).json({ error: "This post can no longer be changed." }); return; }
      } else {
        const contentId = String(body.contentId ?? "");
        if (!ID.test(contentId)) { res.status(404).json({ error: "This post was not found." }); return; }
        if (!d.engine.claude) { res.status(503).json({ error: "Writing is not switched on yet." }); return; }
        let result: Awaited<ReturnType<typeof improvePost>>;
        try {
          result = await improvePost(d.store, d.engine, row, contentId);
        } catch (e) {
          if (!(e instanceof AiError)) throw e;
          res.status(503).json({ error: "The autopilot could not write just now. Please try again." });
          return;
        }
        if (result === "done before") { res.status(409).json({ error: DONE_BEFORE }); return; }
        if (result === "gone") { res.status(404).json({ error: "This post was not found, or there is no account left to post it to." }); return; }
      }

      // Start on the picture or video at once. When a timed run has the workspace just now, that run starts it.
      const claimed = await d.store.claim(1, new Date(d.engine.now()), workspaceId);
      if (claimed.length > 0) {
        try { await runMedia(d.store, d.engine, claimed[0]); }
        finally { await d.store.release(workspaceId, null).catch(() => undefined); }
      }
      res.status(200).json({ ok: true });
      return;
    }

    res.status(404).json({ error: "Not found" });
  };
}
