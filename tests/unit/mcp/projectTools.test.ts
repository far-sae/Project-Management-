// @vitest-environment node
import { describe, expect, it } from "vitest";
import { callTool, TOOLS, type EmailStore, type ToolDeps } from "../../../api/_mcp/tools";
import { PM_CLOSED_MESSAGE, PROJECT_NOT_FOUND_MESSAGE, TASK_NOT_FOUND_MESSAGE, VIEW_ONLY_MESSAGE, type PmProject, type PmTask, type ProjectStore } from "../../../api/_mcp/projectTools";

/**
 * Project work through the connector (Claude or ChatGPT): the same rights as
 * in the app. A store in memory stands in for the database.
 */

const ORG = "0b000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const ADMIN = "0c000000-0000-4000-8000-000000000002";
const MEMBER = "0c000000-0000-4000-8000-000000000003";
const VIEWER = "0c000000-0000-4000-8000-000000000004";
const OUTSIDER = "0c000000-0000-4000-8000-000000000005";
const P1 = "0a100000-0000-4000-8000-000000000001";
const P2 = "0a100000-0000-4000-8000-000000000002";
const LOCKED = "0a100000-0000-4000-8000-000000000003";
const T1 = "0a200000-0000-4000-8000-000000000001";
const T2 = "0a200000-0000-4000-8000-000000000002";

function world() {
  const roles: Record<string, "owner" | "admin" | "member" | "viewer"> = { [OWNER]: "owner", [ADMIN]: "admin", [MEMBER]: "member", [VIEWER]: "viewer" };
  const pages: Record<string, Record<string, string>> = {};
  const projects: PmProject[] = [
    {
      id: P1, organizationId: ORG, name: "Website", workspaceId: null, ownerId: OWNER, archived: false, locked: false,
      members: [{ userId: MEMBER, displayName: "Mia Member", email: "mia@team.test", role: "member" }, { userId: VIEWER, displayName: "Vic Viewer", email: "vic@team.test", role: "viewer" }],
      columns: [{ id: "todo", title: "To-do" }, { id: "inprogress", title: "On-Progress" }, { id: "done", title: "Done" }],
    },
    { id: P2, organizationId: ORG, name: "Secret plans", workspaceId: null, ownerId: OWNER, archived: false, locked: false, members: [], columns: [] },
    { id: LOCKED, organizationId: ORG, name: "Locked one", workspaceId: null, ownerId: OWNER, archived: false, locked: true, members: [{ userId: MEMBER, displayName: "Mia Member", email: "mia@team.test", role: "member" }], columns: [] },
  ];
  const tasks: PmTask[] = [
    { id: T1, projectId: P1, title: "Write the home page", status: "todo", priority: "medium", dueDate: null, assignees: [{ userId: MEMBER, displayName: "Mia Member" }], locked: false, createdBy: OWNER },
    { id: T2, projectId: P2, title: "Hidden work", status: "todo", priority: "high", dueDate: null, assignees: [], locked: false, createdBy: OWNER },
  ];
  const comments: Array<{ taskId: string; userId: string; text: string }> = [];
  const actions: Array<{ tool: string; targetId: string | null; summary: string; userId: string }> = [];
  let n = 0;
  /** The one workspace the Org admin runs (the Team page), when the owner placed them. */
  const home: { of: string | null } = { of: null };

  const pm: ProjectStore = {
    adminHome: async () => home.of,
    orgRole: async (org, user) => (org === ORG ? roles[user] ?? null : null),
    pageGiven: async (_org, user, area) => pages[user]?.[area] ?? null,
    projects: async (org) => projects.filter((p) => p.organizationId === org),
    tasks: async (_org, f) => tasks.filter((t) => f.projectIds.includes(t.projectId) && (!f.assigneeId || t.assignees.some((a) => a.userId === f.assigneeId))).slice(0, f.limit),
    task: async (_org, id) => tasks.find((t) => t.id === id) ?? null,
    createTask: async (t) => {
      const id = `0a200000-0000-4000-8000-${String(100 + ++n).padStart(12, "0")}`;
      tasks.push({ id, projectId: t.projectId, title: t.title, status: t.status, priority: t.priority, dueDate: t.dueDate, assignees: t.assignees, locked: false, createdBy: t.createdBy });
      return id;
    },
    updateTask: async (_org, id, patch) => {
      const t = tasks.find((x) => x.id === id);
      if (!t) return false;
      Object.assign(t, patch);
      return true;
    },
    addComment: async (c) => {
      comments.push({ taskId: c.task.id, userId: c.userId, text: c.text });
      return `comment-${++n}`;
    },
    personName: async (_org, user) => (user === MEMBER ? "Mia Member" : "Someone"),
    notify: async () => {},
    logAction: async (a) => void actions.push({ tool: a.tool, targetId: a.targetId, summary: a.summary, userId: a.userId }),
    countActions: async (_org, tool) => actions.filter((a) => a.tool === tool).length,
  };
  // The Email side: nobody here was given Email, so only the owner and the admin could use the email tools.
  const email = {
    orgRole: pm.orgRole,
    emailGiven: async () => null,
    workspaces: async () => [],
    memberWorkspaceIds: async () => [],
  } as unknown as EmailStore;
  const deps: ToolDeps = { store: email, projects: pm, site: "https://app.example.test", now: () => new Date("2026-12-07T10:00:00Z") };
  const as = (userId: string) => (name: string, args: Record<string, unknown> = {}) => callTool(deps, { organizationId: ORG, userId, connectionId: "conn-1" }, name, args);
  return { pages, projects, tasks, comments, actions, as, home };
}

const refusal = (r: { ok: boolean; message?: string }) => (r.ok ? "" : r.message ?? "");
const data = <T>(r: { ok: boolean; data?: unknown }) => {
  if (!r.ok) throw new Error(`refused: ${(r as { message?: string }).message}`);
  return r.data as T;
};

describe("project tools: what is offered", () => {
  it("adds the project tools next to the email tools", () => {
    const names = TOOLS.map((t) => t.name);
    for (const name of ["list_projects", "list_tasks", "create_task", "update_task", "add_comment", "list_workspaces", "prepare_campaign"]) expect(names).toContain(name);
  });
});

describe("project tools: who sees what", () => {
  it("shows a member only the projects they are on, and not a project with a PIN", async () => {
    const w = world();
    const out = data<{ projects: Array<{ id: string; name: string }> }>(await w.as(MEMBER)("list_projects"));
    expect(out.projects.map((p) => p.name)).toEqual(["Website"]);
  });

  it("shows the owner and an admin every project", async () => {
    const w = world();
    for (const who of [OWNER, ADMIN]) {
      const out = data<{ projects: Array<{ id: string }> }>(await w.as(who)("list_projects"));
      expect(out.projects.map((p) => p.id).sort()).toEqual([P1, P2, LOCKED].sort());
    }
  });

  it("shows an Org admin who runs one workspace the projects of that workspace only, and lets them change nothing outside it", async () => {
    const w = world();
    const STUDIO = "0a000000-0000-4000-8000-0000000000aa";
    w.projects[0].workspaceId = STUDIO;
    w.projects[1].workspaceId = "0a000000-0000-4000-8000-0000000000bb";
    w.home.of = STUDIO;
    const mine = data<{ projects: Array<{ name: string }> }>(await w.as(ADMIN)("list_projects"));
    expect(mine.projects.map((p) => p.name)).toEqual(["Website"]);
    expect((await w.as(ADMIN)("create_task", { project_id: P2, title: "Sneak in" })).ok).toBe(false);
    expect(w.tasks.some((t) => t.title === "Sneak in")).toBe(false);
    expect((await w.as(ADMIN)("create_task", { project_id: P1, title: "Fix the footer" })).ok).toBe(true);
    // The owner is never fenced, and an Org admin who is not placed yet sees everything as before.
    expect(data<{ projects: unknown[] }>(await w.as(OWNER)("list_projects")).projects).toHaveLength(3);
    w.home.of = null;
    expect(data<{ projects: unknown[] }>(await w.as(ADMIN)("list_projects")).projects).toHaveLength(3);
  });

  it("works without the Email page: project tools do not need it, email tools still do", async () => {
    const w = world();
    expect((await w.as(MEMBER)("list_projects")).ok).toBe(true);
    expect(refusal(await w.as(MEMBER)("list_workspaces"))).toContain("can no longer use Email");
  });

  it("refuses a person who is not in the organisation", async () => {
    const w = world();
    expect(refusal(await w.as(OUTSIDER)("list_projects"))).toBe(PM_CLOSED_MESSAGE);
  });

  it("refuses everything when the owner closed Project Management for the person, admins included; never the owner", async () => {
    const w = world();
    w.pages[MEMBER] = { dashboard: "off" };
    w.pages[ADMIN] = { dashboard: "off" };
    w.pages[OWNER] = { dashboard: "off" };
    for (const [tool, args] of [["list_projects", {}], ["list_tasks", {}], ["create_task", { project_id: P1, title: "x" }], ["update_task", { task_id: T1, status: "done" }], ["add_comment", { task_id: T1, text: "hi" }]] as const) {
      expect(refusal(await w.as(MEMBER)(tool, args)), tool).toBe(PM_CLOSED_MESSAGE);
      expect(refusal(await w.as(ADMIN)(tool, args)), tool).toBe(PM_CLOSED_MESSAGE);
    }
    expect((await w.as(OWNER)("list_projects")).ok).toBe(true);
    expect(w.actions).toEqual([]);
  });

  it("lists a person's own tasks, and a project's tasks only for a project they are on", async () => {
    const w = world();
    const mine = data<{ tasks: Array<{ id: string; status: string; project: string }> }>(await w.as(MEMBER)("list_tasks", {}));
    expect(mine.tasks).toMatchObject([{ id: T1, status: "To-do", project: "Website" }]);
    expect(refusal(await w.as(MEMBER)("list_tasks", { project_id: P2 }))).toBe(PROJECT_NOT_FOUND_MESSAGE);
    expect(data<{ tasks: unknown[] }>(await w.as(OWNER)("list_tasks", { project_id: P2 })).tasks).toHaveLength(1);
  });
});

describe("project tools: changing things", () => {
  it("creates a task with its status, priority, due date and assignee, and writes it down", async () => {
    const w = world();
    const out = data<{ task_id: string; status: string; assignee: string }>(
      await w.as(OWNER)("create_task", { project_id: P1, title: "Fix the footer", due_date: "2026-12-20", assignee: "mia", priority: "high", status: "On-Progress" }),
    );
    const made = w.tasks.find((t) => t.id === out.task_id);
    expect(made).toMatchObject({ projectId: P1, title: "Fix the footer", status: "inprogress", priority: "high", createdBy: OWNER, assignees: [{ userId: MEMBER, displayName: "Mia Member" }] });
    expect(made?.dueDate?.startsWith("2026-12-20")).toBe(true);
    expect(w.actions).toMatchObject([{ tool: "create_task", targetId: out.task_id, userId: OWNER }]);
    expect(w.actions[0].summary).toContain("Fix the footer");
  });

  it("puts a new task in the project's first column when no status is given", async () => {
    const w = world();
    const out = data<{ task_id: string }>(await w.as(MEMBER)("create_task", { project_id: P1, title: "Small thing" }));
    expect(w.tasks.find((t) => t.id === out.task_id)?.status).toBe("todo");
  });

  it("refuses a task in a project the person is not on, and writes nothing", async () => {
    const w = world();
    const before = w.tasks.length;
    expect(refusal(await w.as(MEMBER)("create_task", { project_id: P2, title: "Sneaky" }))).toBe(PROJECT_NOT_FOUND_MESSAGE);
    expect(refusal(await w.as(MEMBER)("create_task", { project_id: LOCKED, title: "Sneaky" }))).toBe(PROJECT_NOT_FOUND_MESSAGE);
    expect(refusal(await w.as(MEMBER)("update_task", { task_id: T2, status: "done" }))).toBe(TASK_NOT_FOUND_MESSAGE);
    expect(refusal(await w.as(MEMBER)("add_comment", { task_id: T2, text: "hi" }))).toBe(TASK_NOT_FOUND_MESSAGE);
    expect(w.tasks.length).toBe(before);
    expect(w.comments).toEqual([]);
    expect(w.actions).toEqual([]);
  });

  it("lets a viewer read but not change", async () => {
    const w = world();
    expect((await w.as(VIEWER)("list_tasks", { project_id: P1 })).ok).toBe(true);
    expect(refusal(await w.as(VIEWER)("create_task", { project_id: P1, title: "x" }))).toBe(VIEW_ONLY_MESSAGE);
    expect(refusal(await w.as(VIEWER)("update_task", { task_id: T1, status: "done" }))).toBe(VIEW_ONLY_MESSAGE);
    expect(w.actions).toEqual([]);
  });

  it("refuses an assignee who is not on the project, and a status the project does not have", async () => {
    const w = world();
    expect(refusal(await w.as(OWNER)("create_task", { project_id: P1, title: "x", assignee: "nobody@else.test" }))).toContain("not on this project");
    expect(refusal(await w.as(OWNER)("update_task", { task_id: T1, status: "Flying" }))).toContain("To-do, On-Progress, Done");
  });

  it("changes a task's status, due date and assignee, and writes it down", async () => {
    const w = world();
    const out = await w.as(MEMBER)("update_task", { task_id: T1, status: "done", due_date: "2026-12-24", assignee: OWNER });
    expect(out.ok).toBe(true);
    expect(w.tasks[0]).toMatchObject({ status: "done", assignees: [{ userId: OWNER }] });
    expect(w.tasks[0].dueDate?.startsWith("2026-12-24")).toBe(true);
    expect(w.actions).toMatchObject([{ tool: "update_task", targetId: T1, userId: MEMBER }]);
  });

  it("adds a comment as the person, and writes it down", async () => {
    const w = world();
    const out = await w.as(MEMBER)("add_comment", { task_id: T1, text: "Done the first part." });
    expect(out.ok).toBe(true);
    expect(w.comments).toEqual([{ taskId: T1, userId: MEMBER, text: "Done the first part." }]);
    expect(w.actions).toMatchObject([{ tool: "add_comment", targetId: T1 }]);
  });
});
