// @vitest-environment node
import { describe, expect, it } from "vitest";
import { noticeText, runNotices, slackChannel, slackChannels, slackDisconnect, slackStatus, type Notice, type SlackDeps, type SlackLink } from "../../../api/_connectors/slack";

/**
 * Slack in Settings → Connectors: what is connected, choosing the channel for
 * notices, disconnecting, and the notices themselves. Nothing here reaches
 * Slack or a database.
 */

const ORG = "0b000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const MEMBER = "0c000000-0000-4000-8000-000000000003";
const P1 = "0a100000-0000-4000-8000-000000000001";
const SITE = "https://app.example.test";

function world() {
  const roles: Record<string, string> = { [OWNER]: "owner", [MEMBER]: "member" };
  const link: { value: SlackLink | null } = { value: { id: "int-1", userId: OWNER, teamName: "Northwind", channelId: null, channelName: null, token: "xoxb-secret" } };
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const notices: Notice[] = [
    { id: "n1", organizationId: ORG, kind: "task_created", projectId: P1, taskId: "t1", detail: { title: "Fix <the> footer", status: "todo", assignees: [{ userId: MEMBER, displayName: "Mia Member" }], due: "2026-12-20T12:00:00Z" } },
    { id: "n2", organizationId: ORG, kind: "task_moved", projectId: P1, taskId: "t1", detail: { title: "Fix the footer", from: "todo", to: "done" } },
  ];
  const finished: Array<{ id: string; ok: boolean }> = [];
  const deps: SlackDeps = {
    site: SITE,
    store: {
      ready: async () => true,
      orgRole: async (org, user) => (org === ORG ? (roles[user] as "owner" | "member") ?? null : null),
      link: async () => link.value,
      setChannel: async (_id, channel) => {
        if (link.value) Object.assign(link.value, { channelId: channel.id, channelName: channel.name });
      },
      revoke: async () => {
        link.value = null;
      },
      pending: async () => notices.filter((n) => !finished.some((f) => f.id === n.id)),
      projects: async () => new Map([[P1, { name: "Website", columns: [{ id: "todo", title: "To-do" }, { id: "done", title: "Done" }] }]]),
      finish: async (id, ok) => void finished.push({ id, ok }),
    },
    api: async (method, _token, params) => {
      calls.push({ method, params });
      if (method === "conversations.list") return { ok: true, channels: [{ id: "C1", name: "general", is_private: false }, { id: "C2", name: "projects", is_private: false }] };
      return { ok: true };
    },
  };
  return { deps, link, calls, finished };
}

describe("Slack: the card's state", () => {
  it("says what is connected, without the token, and who may change it", async () => {
    const w = world();
    const owner = await slackStatus(w.deps, ORG, OWNER);
    expect(owner).toMatchObject({ status: 200, json: { ready: true, connected: true, team: "Northwind", channel: null, mayManage: true, command: "/taskcalendar" } });
    expect(JSON.stringify(owner)).not.toContain("xoxb");
    expect((await slackStatus(w.deps, ORG, MEMBER)).json).toMatchObject({ connected: true, mayManage: false });
    expect((await slackStatus(w.deps, ORG, "0c000000-0000-4000-8000-000000000999")).status).toBe(403);
  });

  it("lists the channels for the owner, and saves the chosen one only when it is in the list", async () => {
    const w = world();
    expect((await slackChannels(w.deps, ORG, OWNER)).json).toEqual({ channels: [{ id: "C1", name: "general", private: false }, { id: "C2", name: "projects", private: false }] });
    expect((await slackChannels(w.deps, ORG, MEMBER)).status).toBe(403);
    expect((await slackChannel(w.deps, ORG, OWNER, "C9")).status).toBe(400);
    expect((await slackChannel(w.deps, ORG, MEMBER, "C2")).status).toBe(403);
    expect((await slackChannel(w.deps, ORG, OWNER, "C2")).status).toBe(200);
    expect(w.link.value).toMatchObject({ channelId: "C2", channelName: "projects" });
  });

  it("lets the owner disconnect, and tells Slack to forget the token", async () => {
    const w = world();
    expect((await slackDisconnect(w.deps, ORG, MEMBER)).status).toBe(403);
    expect((await slackDisconnect(w.deps, ORG, OWNER)).status).toBe(200);
    expect(w.calls.map((c) => c.method)).toContain("auth.revoke");
    expect((await slackStatus(w.deps, ORG, OWNER)).json).toMatchObject({ connected: false });
  });
});

describe("Slack: notices", () => {
  it("writes each notice in plain words, with a link, and safe for Slack", () => {
    const project = { name: "Website", columns: [{ id: "todo", title: "To-do" }, { id: "done", title: "Done" }] };
    const made = noticeText({ id: "n", organizationId: ORG, kind: "task_created", projectId: P1, taskId: "t1", detail: { title: "Fix <the> footer", assignees: [{ displayName: "Mia Member" }], due: "2026-12-20T12:00:00Z" } }, project, SITE);
    expect(made).toContain('New task in *Website*: "Fix &lt;the&gt; footer"');
    expect(made).toContain("For Mia Member");
    expect(made).toContain("Due 20 Dec 2026");
    expect(made).toContain(`<${SITE}/project/${P1}|Open in TaskCalendar>`);
    expect(noticeText({ id: "n", organizationId: ORG, kind: "task_moved", projectId: P1, taskId: "t1", detail: { title: "Fix", from: "todo", to: "done" } }, project, SITE)).toContain('"Fix" in *Website* moved from To-do to Done.');
    expect(noticeText({ id: "n", organizationId: ORG, kind: "project_created", projectId: P1, taskId: null, detail: { name: "Website" } }, project, SITE)).toContain("New project: *Website*");
  });

  it("sends waiting notices to the chosen channel and marks them sent", async () => {
    const w = world();
    w.link.value!.channelId = "C2";
    const out = await runNotices(w.deps);
    expect(out).toEqual({ sent: 2, failed: 0 });
    const posts = w.calls.filter((c) => c.method === "chat.postMessage");
    expect(posts).toHaveLength(2);
    expect(posts[0].params).toMatchObject({ channel: "C2" });
    expect(w.finished).toEqual([{ id: "n1", ok: true }, { id: "n2", ok: true }]);
  });

  it("puts notices aside when the organisation has no channel or no Slack any more", async () => {
    const w = world();
    expect(await runNotices(w.deps)).toEqual({ sent: 0, failed: 2 });
    expect(w.calls.filter((c) => c.method === "chat.postMessage")).toEqual([]);
  });
});
