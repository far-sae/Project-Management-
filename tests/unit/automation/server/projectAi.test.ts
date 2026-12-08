// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OUT_OF_CREDITS_MESSAGE } from "../../../../api/_credits/shared/actions";
import { AI_FAILED_MESSAGE } from "../../../../api/_automation/messages";
import {
  NOT_ON_PROJECT_MESSAGE,
  PROJECT_AI_ACTION,
  PROJECT_AI_FEATURE,
  PROJECT_AI_OFF_MESSAGE,
  PROJECT_AI_PER_HOUR,
  PROJECT_AI_LIMIT_MESSAGE,
  PROJECT_AI_TASK_LIMIT,
  REQUEST_MESSAGE,
  VIEW_ONLY_MESSAGE,
  PROJECT_AI_CLOSED_MESSAGE,
} from "../../../../api/_automation/projectAi";
import type { AiOrg, AiProject, AiTask, ProjectAiStore } from "../../../../api/_automation/projectAiStore";
import type { ProjectAiCreate, ProjectAiPlan, ProjectAiUpdate } from "../../../../api/_automation/shared/projectAi";
import type { SignedInUser } from "../../../../api/_automation/context";
import { fakeCredits } from "../../credits/fakeCredits";
import { errorOf, ORG, WS, world, type World } from "./helpers";

/**
 * The AI assistant of the project pages: a person writes what they want done
 * and the server answers with a plan. It changes nothing; it checks the person
 * is on every project, keeps only people and tasks that are really there,
 * and charges the team's credits once (given back when the AI gave nothing).
 */

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  logged.mockRestore();
});

const SAM: SignedInUser = { id: "0c000000-0000-4000-8000-000000000001", email: "sam@studio.example" };
const DANA: SignedInUser = { id: "0c000000-0000-4000-8000-000000000002", email: "dana@studio.example" };
const TOM: SignedInUser = { id: "0c000000-0000-4000-8000-000000000003", email: "tom@studio.example" };
const VIC: SignedInUser = { id: "0c000000-0000-4000-8000-000000000004", email: "vic@studio.example" };
const PRIYA: SignedInUser = { id: "0c000000-0000-4000-8000-000000000006", email: "priya@studio.example" };
const ELENA_ID = "0c000000-0000-4000-8000-000000000007";

const WEB = "0d000000-0000-4000-8000-000000000001";
const HIRING = "0d000000-0000-4000-8000-000000000002";
const ELSEWHERE = "0d000000-0000-4000-8000-000000000009";
const T_LOGO = "0e000000-0000-4000-8000-000000000001";
const T_COPY = "0e000000-0000-4000-8000-000000000002";
const T_HIRE = "0e000000-0000-4000-8000-000000000003";

const person = (u: SignedInUser, name: string) => ({ userId: u.id, name, email: u.email, photoURL: "" });
const COLUMNS = [
  { id: "todo", title: "To-do" },
  { id: "inprogress", title: "On-Progress" },
  { id: "done", title: "Done" },
];

function projectWorld() {
  const projects: AiProject[] = [
    { id: WEB, name: "Website launch", organizationId: ORG, workspaceId: WS, ownerId: SAM.id, columns: COLUMNS, members: [person(SAM, "Sam"), person(DANA, "Dana"), person(TOM, "Tom Okafor")] },
    { id: HIRING, name: "Hiring", organizationId: ORG, workspaceId: WS, ownerId: PRIYA.id, columns: COLUMNS, members: [person(PRIYA, "Priya Nair")] },
    { id: ELSEWHERE, name: "Other company", organizationId: "0b000000-0000-4000-8000-000000000009", workspaceId: null, ownerId: ELENA_ID, columns: COLUMNS, members: [] },
  ];
  const tasks: AiTask[] = [
    { id: T_LOGO, projectId: WEB, title: "Logo", status: "inprogress", dueAt: "2026-12-03T00:00:00.000Z", priority: "medium", assignees: [{ userId: TOM.id, displayName: "Tom Okafor" }] },
    { id: T_COPY, projectId: WEB, title: "Homepage copy", status: "todo", dueAt: null, priority: "low", assignees: [] },
    { id: T_HIRE, projectId: HIRING, title: "Post the job", status: "todo", dueAt: null, priority: "high", assignees: [] },
  ];
  const org: AiOrg = {
    owner_id: "0c000000-0000-4000-8000-0000000000ff",
    members: [
      { userId: SAM.id, role: "admin", status: "active" },
      { userId: DANA.id, role: "member", status: "active" },
      { userId: TOM.id, role: "member", status: "active" },
      { userId: VIC.id, role: "viewer", status: "active" },
      { userId: PRIYA.id, role: "member", status: "active" },
    ],
  };
  const reads: Array<{ what: string; arg: unknown }> = [];
  /** What the owner chose for people on Team -> Pages, by person. */
  const accessRows: Record<string, Record<string, string>> = {};
  const store: ProjectAiStore = {
    async access(organizationId, userId) {
      reads.push({ what: "access", arg: { organizationId, userId } });
      return { ...(accessRows[userId] ?? {}) };
    },
    async projects(ids) {
      reads.push({ what: "projects", arg: ids });
      return projects.filter((p) => ids.includes(p.id)).map((p) => structuredClone(p));
    },
    async org(id) {
      reads.push({ what: "org", arg: id });
      return id === ORG ? structuredClone(org) : null;
    },
    async tasks(ids, limit) {
      reads.push({ what: "tasks", arg: { ids, limit } });
      return tasks.filter((t) => ids.includes(t.projectId)).slice(0, limit).map((t) => structuredClone(t));
    },
  };
  return { store, reads, projects, tasks, accessRows };
}

/** Monday 7 December 2026, 10:00 in London. */
const MONDAY = "2026-12-07T10:00:00.000Z";
const EXAMPLE = "create 5 tasks for the website launch, due next Friday, give them to Dana";

function setUp(opts: { key?: boolean; empty?: boolean } = {}) {
  const w = world({ key: opts.key });
  w.setNow(MONDAY);
  const p = projectWorld();
  const wallet = fakeCredits({ empty: opts.empty });
  w.deps.projects = p.store;
  w.deps.credits = wallet.credits;
  return { w, p, wallet };
}

const plan = (w: World, user: SignedInUser, body: Record<string, unknown>) => w.call(user, "POST", "project-ai/plan", body);
const okPlan = async (w: World, user: SignedInUser, body: Record<string, unknown>) => {
  const out = await plan(w, user, body);
  if (out.status !== 200) throw new Error(`answered ${out.status}: ${JSON.stringify(out.json)}`);
  return out.json as ProjectAiPlan;
};

const create = (over: Record<string, unknown> = {}) => ({ type: "create_task", project: "P1", title: "Task", description: null, status: null, due_date: null, assignee: null, priority: null, ...over });
const update = (over: Record<string, unknown> = {}) => ({ type: "update_task", task: "T1", title: null, status: null, due_date: null, assignee: null, priority: null, ...over });

describe("POST project-ai/plan", () => {
  it("turns the example sentence into five new tasks for Dana due on Friday, and changes nothing", async () => {
    const { w, p } = setUp();
    const titles = ["Final check of every page", "Set up the domain", "Write the launch email", "Test on phones", "Go live"];
    w.ai.next((params: Record<string, unknown>) => {
      // The fake reads the refs the way the model would: the project and Dana by their tags.
      const text = w.ai.userText(params);
      const project = /(P\d+) Website launch/.exec(text)?.[1];
      const dana = /(U\d+) Dana/.exec(text)?.[1];
      return { question: null, summary: "Five launch tasks for Dana, due Friday 11 December.", actions: titles.map((title) => create({ project, title, due_date: "2026-12-11", assignee: dana })) };
    });
    const before = JSON.stringify({ projects: p.projects, tasks: p.tasks });
    const out = await okPlan(w, SAM, { request: EXAMPLE, projectIds: [WEB], timeZone: "Europe/London" });
    expect(out.organizationId).toBe(ORG);
    expect(out.question).toBeNull();
    expect(out.summary).toBe("Five launch tasks for Dana, due Friday 11 December.");
    expect(out.notes).toEqual([]);
    expect(out.actions).toHaveLength(5);
    const first = out.actions[0] as ProjectAiCreate;
    expect(first).toEqual({
      id: "a1", kind: "create_task", projectId: WEB, projectName: "Website launch", title: "Final check of every page", description: "",
      status: "todo", statusLabel: "To-do", dueDate: "2026-12-11", assignee: person(DANA, "Dana"), priority: "medium",
    });
    expect(out.actions.map((a) => (a as ProjectAiCreate).title)).toEqual(titles);
    // Nothing was written: the store has no way to write, and what it holds is as it was.
    expect(JSON.stringify({ projects: p.projects, tasks: p.tasks })).toBe(before);
    expect(w.store.projectTasks()).toEqual([]);
  });

  it("the call: the person's day and the next two weeks, the projects, people and tasks as data, and the request in its own tag", async () => {
    const { w } = setUp();
    w.ai.next({ question: null, summary: "Nothing to do.", actions: [] });
    await okPlan(w, SAM, { request: EXAMPLE, projectIds: [WEB], timeZone: "Europe/London" });
    const [call] = w.ai.calls;
    expect(call.kind).toBe("parse");
    expect(call.params.model).toBe("claude-opus-5-5");
    expect(call.params.thinking).toEqual({ type: "adaptive" });
    expect(call.params.output_config.format.schema.required).toEqual(["question", "summary", "actions"]);
    const text = w.ai.userText(call.params);
    expect(text).toContain("Today is Monday 2026-12-07");
    expect(text).toContain("Fri 2026-12-11");
    expect(text).toContain("Website launch");
    expect(text).toContain("Tom Okafor");
    expect(text).toContain("Logo");
    expect(text).toContain("due 2026-12-03");
    expect(text).not.toContain(T_LOGO);
    expect(text.endsWith(`<request>\n${EXAMPLE}\n</request>`)).toBe(true);
    expect(String(call.params.system)).not.toContain(EXAMPLE);
    expect(w.store.usage()).toEqual([expect.objectContaining({ workspaceId: WS, feature: PROJECT_AI_FEATURE, userId: SAM.id })]);
  });

  it("reads today in the person's own time zone", async () => {
    const { w } = setUp();
    w.setNow("2026-12-07T23:30:00.000Z");
    w.ai.next({ question: null, summary: "ok", actions: [] });
    await okPlan(w, SAM, { request: "move the logo to tomorrow", projectIds: [WEB], timeZone: "Asia/Tokyo" });
    expect(w.ai.userText(w.ai.calls[0].params)).toContain("Today is Tuesday 2026-12-08");
  });

  it("sends at most the task limit, without locked tasks (the store leaves them out)", async () => {
    const { w, p } = setUp();
    w.ai.next({ question: null, summary: "ok", actions: [] });
    await okPlan(w, SAM, { request: "tidy up", projectIds: [WEB], timeZone: "Europe/London" });
    expect(p.reads.find((r) => r.what === "tasks")?.arg).toEqual({ ids: [WEB], limit: PROJECT_AI_TASK_LIMIT });
    expect(PROJECT_AI_TASK_LIMIT).toBe(300);
  });

  it("refuses a project the person is not on, before the AI is asked or anything is charged", async () => {
    const { w, wallet } = setUp();
    const out = await plan(w, DANA, { request: "mark everything done", projectIds: [HIRING], timeZone: "Europe/London" });
    expect(out.status).toBe(403);
    expect(errorOf(out)).toBe(NOT_ON_PROJECT_MESSAGE);
    expect(w.ai.calls).toHaveLength(0);
    expect(wallet.entries).toEqual([]);
  });

  it("refuses when one of several projects is not theirs, a project that is not there, or one of another organisation", async () => {
    const { w } = setUp();
    for (const projectIds of [[WEB, HIRING], [WEB, "0d000000-0000-4000-8000-0000000000aa"], [WEB, ELSEWHERE]]) {
      const out = await plan(w, DANA, { request: "mark everything done", projectIds, timeZone: "Europe/London" });
      expect(out.status).toBe(403);
      expect(errorOf(out)).toBe(NOT_ON_PROJECT_MESSAGE);
    }
    expect(w.ai.calls).toHaveLength(0);
  });

  it("an organisation admin may plan for any project of the organisation; a viewer may not plan at all", async () => {
    const { w } = setUp();
    w.ai.next({ question: null, summary: "ok", actions: [] });
    expect((await plan(w, SAM, { request: "check hiring", projectIds: [HIRING], timeZone: "Europe/London" })).status).toBe(200);
    const viewer = await plan(w, VIC, { request: "check", projectIds: [WEB], timeZone: "Europe/London" });
    expect(viewer.status).toBe(403);
    expect(errorOf(viewer)).toBe(VIEW_ONLY_MESSAGE);
  });

  it("refuses when the owner switched off Ask AI or the AI page for the person", async () => {
    const { w, p } = setUp();
    p.accessRows[DANA.id] = { project_ai: "off" };
    let out = await plan(w, DANA, { request: "check", projectIds: [WEB], timeZone: "Europe/London" });
    expect(out.status).toBe(403);
    expect(errorOf(out)).toBe(PROJECT_AI_CLOSED_MESSAGE);
    p.accessRows[DANA.id] = { action_ai: "off" };
    out = await plan(w, DANA, { request: "check", projectIds: [WEB], timeZone: "Europe/London" });
    expect(out.status).toBe(403);
    expect(errorOf(out)).toBe(PROJECT_AI_CLOSED_MESSAGE);
    // An admin too: only the owner is never limited.
    p.accessRows[SAM.id] = { project_ai: "off" };
    expect((await plan(w, SAM, { request: "check", projectIds: [WEB], timeZone: "Europe/London" })).status).toBe(403);
    expect(w.ai.calls).toHaveLength(0);
    // Nothing chosen: open.
    w.ai.next({ question: null, summary: "ok", actions: [] });
    expect((await plan(w, TOM, { request: "check", projectIds: [WEB], timeZone: "Europe/London" })).status).toBe(200);
  });

  it("refuses an empty or too long request and a missing project", async () => {
    const { w } = setUp();
    for (const body of [
      { request: "  ", projectIds: [WEB] },
      { request: "x".repeat(1001), projectIds: [WEB] },
    ]) {
      const out = await plan(w, SAM, body);
      expect(out.status).toBe(400);
      expect(errorOf(out)).toBe(REQUEST_MESSAGE);
    }
    expect((await plan(w, SAM, { request: "hello", projectIds: [] })).status).toBe(400);
    expect((await plan(w, SAM, { request: "hello", projectIds: ["not-an-id"] })).status).toBe(400);
    expect(w.ai.calls).toHaveLength(0);
  });

  it("keeps only people of that project and tasks that are there, and says what it left out", async () => {
    const { w } = setUp();
    w.ai.next((params: Record<string, unknown>) => {
      const text = w.ai.userText(params);
      const logo = /(T\d+) Logo/.exec(text)?.[1];
      const tom = /(U\d+) Tom Okafor/.exec(text)?.[1];
      return {
        question: null,
        summary: "A few changes.",
        actions: [
          create({ title: "Brief Elena", assignee: "U99" }),
          update({ task: "T99", status: "done" }),
          { type: "add_comment", task: "T42", text: "Where are the files?" },
          update({ task: logo, assignee: tom }),
          { type: "delete_task", task: logo },
          update({ task: logo, due_date: "2026-02-30" }),
          { type: "add_comment", task: logo, text: "Please send the final files." },
        ],
      };
    });
    const out = await okPlan(w, SAM, { request: "do things", projectIds: [WEB], timeZone: "Europe/London" });
    expect(out.actions.map((a) => a.kind)).toEqual(["create_task", "add_comment"]);
    const made = out.actions[0] as ProjectAiCreate;
    expect(made.title).toBe("Brief Elena");
    expect(made.assignee).toBeNull();
    expect(out.actions[1]).toMatchObject({ kind: "add_comment", taskId: T_LOGO, taskTitle: "Logo", text: "Please send the final files.", projectId: WEB });
    expect((out.actions[1] as { visibleTo: string[] }).visibleTo.sort()).toEqual([SAM.id, DANA.id, TOM.id].sort());
    expect(out.actions.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(out.notes.length).toBeGreaterThan(0);
    expect(out.notes.join(" ")).toMatch(/not on the project/);
    expect(out.notes.join(" ")).toMatch(/could not be found/);
  });

  it("an update says what it was before and only what really changes", async () => {
    const { w } = setUp();
    w.ai.next((params: Record<string, unknown>) => {
      const text = w.ai.userText(params);
      const logo = /(T\d+) Logo/.exec(text)?.[1];
      const dana = /(U\d+) Dana/.exec(text)?.[1];
      return { question: null, summary: "Logo moved.", actions: [update({ task: logo, status: "done", due_date: "2026-12-14", assignee: dana, priority: "medium", title: "Logo" })] };
    });
    const out = await okPlan(w, SAM, { request: "logo done, monday, to dana", projectIds: [WEB], timeZone: "Europe/London" });
    const u = out.actions[0] as ProjectAiUpdate;
    expect(u.kind).toBe("update_task");
    expect(u.taskId).toBe(T_LOGO);
    expect(u.changes).toEqual({ status: "done", statusLabel: "Done", dueDate: "2026-12-14", assignee: person(DANA, "Dana") });
    expect(u.before).toEqual({ title: "Logo", status: "inprogress", statusLabel: "On-Progress", dueDate: "2026-12-03", assignees: [{ userId: TOM.id, displayName: "Tom Okafor" }], priority: "medium" });
  });

  it("a status that is not a column of the project is left out; a new task goes to the first open column", async () => {
    const { w } = setUp();
    w.ai.next((params: Record<string, unknown>) => {
      const logo = /(T\d+) Logo/.exec(w.ai.userText(params))?.[1];
      return { question: null, summary: "ok", actions: [update({ task: logo, status: "archived" }), create({ title: "New one", status: "nowhere" })] };
    });
    const out = await okPlan(w, SAM, { request: "x", projectIds: [WEB], timeZone: "Europe/London" });
    expect(out.actions.map((a) => a.kind)).toEqual(["create_task"]);
    expect((out.actions[0] as ProjectAiCreate).status).toBe("todo");
  });

  it("asks which project when it cannot tell, and plans nothing then", async () => {
    const { w } = setUp();
    w.ai.next({ question: "Which project: Website launch or Hiring?", summary: "", actions: [create({ title: "Something" })] });
    const out = await okPlan(w, SAM, { request: "add a task", projectIds: [WEB, HIRING], timeZone: "Europe/London" });
    expect(out.question).toBe("Which project: Website launch or Hiring?");
    expect(out.actions).toEqual([]);
  });

  it("charges the team once, before the AI is asked", async () => {
    const { w, wallet } = setUp();
    let chargedFirst = false;
    w.ai.next(() => {
      chargedFirst = wallet.of("charge").length === 1;
      return { question: null, summary: "ok", actions: [] };
    });
    await okPlan(w, DANA, { request: "x", projectIds: [WEB], timeZone: "Europe/London" });
    expect(chargedFirst).toBe(true);
    expect(wallet.of("charge")).toEqual([expect.objectContaining({ action: PROJECT_AI_ACTION, units: 1, organizationId: ORG, workspaceId: WS, userId: DANA.id })]);
    expect(wallet.of("refund")).toEqual([]);
  });

  it("gives the credits back when the AI fails", async () => {
    const { w, wallet } = setUp();
    w.ai.next(new Error("boom"));
    const out = await plan(w, SAM, { request: "x", projectIds: [WEB], timeZone: "Europe/London" });
    expect(out.status).toBe(503);
    expect(errorOf(out)).toBe(AI_FAILED_MESSAGE);
    const [charge] = wallet.of("charge");
    expect(wallet.of("refund")).toEqual([{ verb: "refund", ref: (charge as { ref: string }).ref }]);
  });

  it("refuses with the out-of-credits sentence when the team has none, and never asks the AI", async () => {
    const { w } = setUp({ empty: true });
    const out = await plan(w, SAM, { request: "x", projectIds: [WEB], timeZone: "Europe/London" });
    expect(out.status).toBe(402);
    expect(errorOf(out)).toBe(OUT_OF_CREDITS_MESSAGE);
    expect(w.ai.calls).toHaveLength(0);
  });

  it("says plainly when the AI is not available, without charging", async () => {
    const { w, wallet } = setUp({ key: false });
    const out = await plan(w, SAM, { request: "x", projectIds: [WEB], timeZone: "Europe/London" });
    expect(out.status).toBe(503);
    expect(errorOf(out)).toBe(PROJECT_AI_OFF_MESSAGE);
    expect(PROJECT_AI_OFF_MESSAGE).not.toMatch(/ANTHROPIC|Vercel|key/i);
    expect(wallet.entries).toEqual([]);
  });

  it("limits how often one person asks in an hour", async () => {
    const { w } = setUp();
    for (let i = 0; i < PROJECT_AI_PER_HOUR; i++) {
      await w.store.insertUsage({ workspaceId: WS, runId: null, agentId: null, userId: SAM.id, feature: PROJECT_AI_FEATURE, model: "m", inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, webSearches: 0, costMicroUsd: 0 });
    }
    const out = await plan(w, SAM, { request: "x", projectIds: [WEB], timeZone: "Europe/London" });
    expect(out.status).toBe(429);
    expect(errorOf(out)).toBe(PROJECT_AI_LIMIT_MESSAGE);
  });

  it("a time zone that is not real is read as UTC", async () => {
    const { w } = setUp();
    w.ai.next({ question: null, summary: "ok", actions: [] });
    expect((await plan(w, SAM, { request: "x", projectIds: [WEB], timeZone: "Mars/Olympus" })).status).toBe(200);
    expect(w.ai.userText(w.ai.calls[0].params)).toContain("Today is Monday 2026-12-07");
  });
});
