import { remindDueFollowUps, remindOverdueDaily } from "./followUps.js";
import { nowOf } from "./deps.js";
import { AppError, StoreError } from "../_signroom/errors.js";
import { SIGN_IN_MESSAGE } from "../_signroom/host/auth.js";
import { archiveAgent, createAgent, listAgents, patchAgent, setPaused } from "./agents.js";
import { approve, listApprovals, reject } from "./approvals.js";
import { ask } from "./assistant.js";
import { createAutomation, getAutomation, listAutomations, patchAutomation, setStatus, testAgent, testAutomation, testDraft } from "./automations.js";
import type { SignedInUser } from "./context.js";
import type { AutoDeps } from "./deps.js";
import { sendEmailToLead } from "./leadEmail.js";
import { crmSendPlan, sendDueCrmEmails } from "./crmQueue.js";
import { sendMeetingInvite } from "./meetings.js";
import { remindLeadsOfMeetings } from "./meetingReminders.js";
import { sendEmailToCompany } from "./companyEmail.js";
import { checkShare, sendShare, shareSender } from "../_booking/shareEmail.js";
import { FAILED_MESSAGE, NOT_FOUND_MESSAGE, setupSentence, TABLES_MISSING_MESSAGE } from "./messages.js";
import { getOverview, setUp } from "./overview.js";
import { aiTurn } from "./aiChat.js";
import { checkDraft, getDraftCheckSettings, saveDraftCheckSettings, translateReply, writeVersionB } from "./drafts.js";
import { getReplyLabelSettings, labelDueReplies, labelReply, saveReplyLabelSettings, setReplyLabel } from "./replyLabels.js";
import { getRules, listPeople, listWorkspaces, saveRules } from "./rules.js";
import { runDue } from "./runner.js";
import { remindersReady, runReminders } from "../_reminders/run.js";
import { getRun, listRuns, nudge, replied, stop } from "./runs.js";

/**
 * The automation server's paths. One request in, one result out; it never
 * throws. Every signed-in path checks the workspace again (context.ts), so a
 * path here never decides who may do what: the function it calls does.
 */

export type RouteRequest = {
  method: string;
  path: string[];
  query: Record<string, string>;
  body: Record<string, unknown>;
  /** The signed-in account; workspaceId is the X-Workspace-Id header, checked on every request. */
  user: SignedInUser | null;
  /** Set only by the entry, after the cron secret check: the scheduled run. */
  cron?: boolean;
};

export type RouteResult = { status: number; json?: unknown };

export { FAILED_MESSAGE, NOT_FOUND_MESSAGE, TABLES_MISSING_MESSAGE };

/** POST project-ai/plan: the old "Ask AI" inside projects, which is gone. */
export const PROJECT_AI_GONE_MESSAGE = "Ask AI inside projects has been removed. Use the AI page in the menu.";

const notFound = (): RouteResult => ({ status: 404, json: { error: NOT_FOUND_MESSAGE } });
const ok = (json: unknown): RouteResult => ({ status: 200, json });

async function userRoute(deps: AutoDeps, r: RouteRequest, user: SignedInUser): Promise<RouteResult> {
  const [head, second, third] = r.path;
  const n = r.path.length;
  const { method, body } = r;
  const get = method === "GET";
  const post = method === "POST";

  if (head === "overview" && n === 1 && get) return ok(await getOverview(deps, user));
  if (head === "setup" && n === 1 && post) return ok(await setUp(deps, user));
  if (head === "nudge" && n === 1 && post) return ok(await nudge(deps, user));
  if (head === "workspaces" && n === 1 && get) return ok(await listWorkspaces(deps, user));
  if (head === "people" && n === 1 && get) return ok(await listPeople(deps, user));
  if (head === "assistant" && n === 1 && post) return ok(await ask(deps, user, body));
  // "Ask AI inside projects" is gone: the AI page in the menu does this now.
  if (head === "project-ai" && second === "plan" && n === 2 && post) return { status: 410, json: { error: PROJECT_AI_GONE_MESSAGE } };
  // The AI page: one agent's turn (an answer and, maybe, a plan). It changes nothing; the page does, after "Yes, do it".
  if (head === "ai" && second === "turn" && n === 2 && post) return ok(await aiTurn(deps, user, body));

  if (head === "rules" && n === 1) {
    if (get) return ok(await getRules(deps, user));
    if (post) return ok(await saveRules(deps, user, body));
    return notFound();
  }

  if (head === "agents") {
    if (n === 1 && get) return ok(await listAgents(deps, user));
    if (n === 1 && post) return ok(await createAgent(deps, user, body));
    if (n === 2 && method === "PATCH") return ok(await patchAgent(deps, user, second, body));
    if (n === 2 && method === "DELETE") return ok(await archiveAgent(deps, user, second));
    if (n === 3 && post && (third === "pause" || third === "resume")) return ok(await setPaused(deps, user, second, third === "pause"));
    if (n === 3 && post && third === "test") return ok(await testAgent(deps, user, second, body));
    return notFound();
  }

  if (head === "automations") {
    if (n === 1 && get) return ok(await listAutomations(deps, user));
    if (n === 1 && post) return ok(await createAutomation(deps, user, body));
    // Before the :id paths: "test-draft" is a word, never an id.
    if (n === 2 && second === "test-draft") return post ? ok(await testDraft(deps, user, body)) : notFound();
    if (n === 2 && get) return ok(await getAutomation(deps, user, second));
    if (n === 2 && method === "PATCH") return ok(await patchAutomation(deps, user, second, body));
    if (n === 3 && post && third === "turn-on") return ok(await setStatus(deps, user, second, "on"));
    if (n === 3 && post && third === "pause") return ok(await setStatus(deps, user, second, "paused"));
    if (n === 3 && post && third === "test") return ok(await testAutomation(deps, user, second, body));
    return notFound();
  }

  if (head === "runs") {
    if (n === 1 && get) return ok(await listRuns(deps, user, r.query));
    if (n === 2 && get) return ok(await getRun(deps, user, second));
    if (n === 3 && post && third === "stop") return ok(await stop(deps, user, second));
    if (n === 3 && post && third === "replied") return ok(await replied(deps, user, second, body));
    return notFound();
  }

  // One email from a person to one lead, written on the lead's page.
  if (head === "leads") {
    if (n === 3 && post && third === "email") return ok(await sendEmailToLead(deps, user, second, body));
    return notFound();
  }

  // One email from a person to a company, written on the company's page.
  if (head === "companies") {
    if (n === 3 && post && third === "email") return ok(await sendEmailToCompany(deps, user, second, body));
    return notFound();
  }

  // When an email to a lead would go: the confirm step says it before "Yes, send it".
  if (head === "crm-email" && second === "plan" && n === 2 && get) return ok(await crmSendPlan(deps, user));

  // "Email this link" on the Booking page: the person's own booking link, to a few people at once, as emails to leads.
  if (head === "booking-link" && n === 2) {
    if (second === "sender" && get) return ok(await shareSender(deps, user));
    if (second === "check" && post) return ok(await checkShare(deps, user, body));
    if (second === "send" && post) return ok(await sendShare(deps, user, body));
    return notFound();
  }

  // The link of a meeting with a lead, emailed to that lead.
  if (head === "meetings") {
    if (n === 3 && post && third === "invite") return ok(await sendMeetingInvite(deps, user, second, body));
    return notFound();
  }

  // The label of a reply (Email, Inbox tab, and the CRM inbox): the workspace's switch, the Label button, a label by hand.
  if (head === "reply-labels" && n === 2) {
    if (second === "settings" && get) return ok(await getReplyLabelSettings(deps, user));
    if (second === "settings" && post) return ok(await saveReplyLabelSettings(deps, user, body));
    if (second === "label" && post) return ok(await labelReply(deps, user, body));
    if (second === "set" && post) return ok(await setReplyLabel(deps, user, body));
    return notFound();
  }

  // AI drafts: the workspace's switch for the check, version B of an A/B test, and the check of one draft.
  if (head === "draft-check" && n === 2) {
    if (second === "settings" && get) return ok(await getDraftCheckSettings(deps, user));
    if (second === "settings" && post) return ok(await saveDraftCheckSettings(deps, user, body));
    if (second === "version-b" && post) return ok(await writeVersionB(deps, user, body));
    if (second === "check" && post) return ok(await checkDraft(deps, user, body));
    return notFound();
  }

  // A reply in the reader's language (Email, Inbox tab, the CRM inbox and the lead's page).
  if (head === "reply-translations" && second === "translate" && n === 2 && post) return ok(await translateReply(deps, user, body));

  if (head === "approvals") {
    if (n === 1 && get) return ok(await listApprovals(deps, user));
    if (n === 3 && post && third === "approve") return ok(await approve(deps, user, second, body));
    if (n === 3 && post && third === "reject") return ok(await reject(deps, user, second, body));
    return notFound();
  }
  return notFound();
}

/**
 * One request to a result. AppError keeps its status and sentence; a database
 * error that means migration 187 has not been run is a 503 naming the file;
 * anything else is a plain 500 with nothing of the error in it.
 */
export async function route(deps: AutoDeps, r: RouteRequest): Promise<RouteResult> {
  try {
    // The scheduled run: only the entry's checked cron call reaches it.
    if (r.path[0] === "ops") {
      if (r.cron === true && r.method === "POST" && r.path.length === 2 && r.path[1] === "run") {
        // Reminders go out whether or not any workspace uses automation, and never stop the run.
        // Once migration 285 is run they are the reminders of api/_reminders (follow-ups, the morning summary, leads, deals).
        // Before it, the follow-up reminders of before go on as they were. When that cannot be told, none are sent this time.
        const reminders: "new" | "old" | "none" = await remindersReady(deps.reminders).then((ready) => (ready ? "new" : "old"), () => "none");
        if (reminders === "old") await remindDueFollowUps(deps.store, nowOf(deps)).catch((e) => console.error("[automation] follow-up reminders not sent", e instanceof Error ? e.name : "unknown"));
        // Emails to leads that waited for the sending hours or for today's limit, when their time has come (never throws).
        await sendDueCrmEmails(deps);
        // After the reminders above, so a follow-up first seen today gets its own reminder and not two lines at once.
        if (reminders === "old") await remindOverdueDaily(deps.store, nowOf(deps)).catch((e) => console.error("[automation] overdue summary not sent", e instanceof Error ? e.name : "unknown"));
        // Never throws, and keeps to its own time (run.ts).
        if (reminders === "new" && deps.reminders) await runReminders(deps.reminders, nowOf(deps));
        // The one reminder for somebody outside the team: a lead whose meeting has "Remind the lead by email" switched on. Never throws.
        if (reminders === "new") await remindLeadsOfMeetings(deps);
        // New replies get their label, in the workspaces that switched it on (never throws, and keeps to a short time).
        await labelDueReplies(deps);
        return ok(await runDue(deps));
      }
      return notFound();
    }
    if (!r.user) return { status: 401, json: { error: SIGN_IN_MESSAGE } };
    // Until migration 187 is run, every path says so (rather than some of them working by half).
    await deps.store.ready();
    return await userRoute(deps, r, r.user);
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, json: { error: e.message } };
    const setup = e instanceof StoreError ? setupSentence(e.message) : null;
    if (setup) return { status: 503, json: { error: setup } };
    // The error name only: its text can carry what a person or the AI wrote.
    console.error("[automation] failed", e instanceof Error ? e.name : "unknown");
    return { status: 500, json: { error: FAILED_MESSAGE } };
  }
}
