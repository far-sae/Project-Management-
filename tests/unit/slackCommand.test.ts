import { describe, expect, it } from "vitest";
import { parseCommand, runCommand, type CommandStore, type CmdProject } from "@/supabase-functions/slack-events/command";

/**
 * /taskcalendar in Slack: the person is found by their Slack email among the
 * people of the organisation that connected this Slack, and gets exactly the
 * rights they have in the app.
 */

const ORG = "org-1";
const OWNER = "u-owner";
const MEMBER = "u-member";
const VIEWER = "u-viewer";

function world() {
  const roles: Record<string, string> = { [OWNER]: "owner", [MEMBER]: "member", [VIEWER]: "viewer" };
  /** The one workspace an Org admin runs (the Team page), when the owner placed them. */
  const home: { of: string[] | string | null } = { of: null };
  const emails: Record<string, string> = { "owner@team.test": OWNER, "mia@team.test": MEMBER, "vic@team.test": VIEWER };
  const slackUsers: Record<string, string> = { U1: "owner@team.test", U2: "mia@team.test", U3: "vic@team.test", U4: "stranger@else.test" };
  const pages: Record<string, string> = {};
  const projects: CmdProject[] = [
    { id: "p1", name: "Website", ownerId: OWNER, members: [{ userId: MEMBER, role: "member" }, { userId: VIEWER, role: "viewer" }], archived: false, locked: false, columns: [{ id: "todo", title: "To-do" }] },
    { id: "p2", name: "Secret plans", ownerId: OWNER, members: [], archived: false, locked: false, columns: [] },
  ];
  const made: Array<{ projectId: string; title: string; createdBy: string; status: string }> = [];
  const store: CommandStore = {
    orgForTeam: async (team) => (team === "T1" ? { organizationId: ORG, token: "xoxb" } : null),
    slackEmail: async (_t, user) => slackUsers[user] ?? null,
    memberByEmail: async (_org, email) => emails[email] ?? null,
    orgRole: async (_org, user) => (roles[user] as "owner" | "admin" | "member" | "viewer") ?? null,
    adminHome: async () => home.of,
    pageGiven: async (_org, user, area) => (area === "dashboard" ? pages[user] ?? null : null),
    projects: async () => projects,
    createTask: async (t) => {
      made.push({ projectId: t.projectId, title: t.title, createdBy: t.createdBy, status: t.status });
      return "t-new";
    },
    myTasks: async () => [{ title: "Write the home page", projectId: "p1", status: "todo", due: null }],
  };
  const run = (user: string, text: string, team = "T1") => runCommand(store, { teamId: team, slackUserId: user, text }, "https://app.example.test");
  return { run, made, pages, roles, projects, home };
}

describe("/taskcalendar: reading what was typed", () => {
  it("reads add, with the last ' in ' naming the project", () => {
    expect(parseCommand("add Fix the footer in Website")).toEqual({ kind: "add", title: "Fix the footer", project: "Website" });
    expect(parseCommand("add Check in with Sam in Sales calls")).toEqual({ kind: "add", title: "Check in with Sam", project: "Sales calls" });
    expect(parseCommand("ADD   x in   y ")).toEqual({ kind: "add", title: "x", project: "y" });
    expect(parseCommand("add Fix the footer")).toEqual({ kind: "add", title: "Fix the footer", project: "" });
    expect(parseCommand("")).toEqual({ kind: "help" });
    expect(parseCommand("help")).toEqual({ kind: "help" });
    expect(parseCommand("mine")).toEqual({ kind: "mine" });
    expect(parseCommand("dance")).toEqual({ kind: "help" });
  });
});

describe("/taskcalendar: doing it with the person's own rights", () => {
  it("adds a task to a project the person is on", async () => {
    const w = world();
    const reply = await w.run("U2", "add Fix the footer in website");
    expect(reply).toContain('Added "Fix the footer" to Website.');
    expect(reply).toContain("https://app.example.test/project/p1");
    expect(w.made).toEqual([{ projectId: "p1", title: "Fix the footer", createdBy: MEMBER, status: "todo" }]);
  });

  it("does not add to a project the person is not on, and does not say it exists", async () => {
    const w = world();
    expect(await w.run("U2", "add Peek in Secret plans")).toContain('No project called "Secret plans"');
    expect(w.made).toEqual([]);
  });

  it("an Org admin with several workspaces gets the projects of all of them; with none, no project", async () => {
    const w = world();
    w.roles[MEMBER] = "admin";
    w.projects[0].workspaceId = "ws-a";
    w.projects[1].workspaceId = "ws-b";
    w.home.of = ["ws-a", "ws-b"];
    await w.run("U2", "add Plan the launch in Secret plans");
    expect(w.made.map((t) => t.projectId)).toEqual(["p2"]);
    // Given nothing: fenced, with nothing inside.
    w.home.of = [];
    await w.run("U2", "add Fix the footer in Website");
    expect(w.made.map((t) => t.projectId)).toEqual(["p2"]);
  });

  it("keeps an Org admin who runs one workspace to the projects of that workspace", async () => {
    const w = world();
    w.roles[MEMBER] = "admin";
    w.projects[0].workspaceId = "ws-a";
    w.projects[1].workspaceId = "ws-b";
    w.home.of = "ws-a";
    // "Secret plans" is in another workspace: for them it is as if it were not there.
    await w.run("U2", "add Sneak in in Secret plans");
    expect(w.made).toEqual([]);
    await w.run("U2", "add Fix the footer in Website");
    expect(w.made.map((t) => t.projectId)).toEqual(["p1"]);
    // Not placed yet: every project, as before. The owner is never fenced.
    w.home.of = null;
    await w.run("U2", "add Plan the launch in Secret plans");
    expect(w.made.map((t) => t.projectId)).toEqual(["p1", "p2"]);
    w.home.of = "ws-a";
    await w.run("U1", "add Owner task in Secret plans");
    expect(w.made.map((t) => t.projectId)).toEqual(["p1", "p2", "p2"]);
  });

  it("refuses a viewer, a person with Project Management closed, and a Slack user who is not in the team", async () => {
    const w = world();
    expect(await w.run("U3", "add x in Website")).toContain("can only view");
    w.pages[MEMBER] = "off";
    expect(await w.run("U2", "add x in Website")).toContain("Project Management is not open for you");
    expect(await w.run("U4", "add x in Website")).toContain("could not find you");
    expect(await w.run("U1", "add x in Website", "T9")).toContain("not connected");
    expect(w.made).toEqual([]);
  });

  it("asks for the project when none was named, and lists the person's own tasks", async () => {
    const w = world();
    expect(await w.run("U2", "add Fix the footer")).toContain("/taskcalendar add <task> in <project>");
    expect(await w.run("U2", "mine")).toContain("Write the home page (Website, To-do)");
    expect(await w.run("U2", "help")).toContain("/taskcalendar add <task> in <project>");
  });
});
