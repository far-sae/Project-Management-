// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { handleConnectors, type ConnectorsDeps, type ConnectorsRequest } from "../../../api/_connectors/entry";
import type { SlackDeps } from "../../../api/_connectors/slack";
import type { SupportDeps } from "../../../api/_connectors/support";

/** The addresses under /api/connectors: our own pages, signed in; the cron with its secret. */

const ORG = "0b000000-0000-4000-8000-000000000001";
const OWNER = "0c000000-0000-4000-8000-000000000001";

function world() {
  const sent: unknown[] = [];
  const support: SupportDeps = { supportEmail: "help@site.test", ownerIds: [], emailOf: async () => null, spend: async () => ({ ok: true }), send: async (m) => (sent.push(m), true) };
  const posts: unknown[] = [];
  const slack: SlackDeps = {
    site: "https://app.example.test",
    store: {
      ready: async () => true,
      orgRole: async (org, user) => (org === ORG && user === OWNER ? "owner" : null),
      link: async () => null,
      setChannel: async () => {},
      revoke: async () => {},
      pending: async () => [],
      projects: async () => new Map(),
      finish: async () => {},
    },
    api: async (method, _t, params) => (posts.push({ method, params }), { ok: true }),
  };
  const deps: ConnectorsDeps = { support, slack, cronSecret: "cron-secret" };
  const call = (over: Partial<ConnectorsRequest>) =>
    handleConnectors(deps, { method: "GET", route: "", query: {}, body: {}, ownPage: true, authorization: "", signedIn: async () => ({ userId: OWNER, email: "owner@team.test" }), ...over });
  return { deps, call, sent, posts };
}

describe("/api/connectors", () => {
  it("answers our own signed-in pages only", async () => {
    const w = world();
    expect((await w.call({ route: "support", ownPage: false })).status).toBe(403);
    expect((await w.call({ route: "support", signedIn: async () => null })).status).toBe(401);
    expect(await w.call({ route: "support" })).toEqual({ status: 200, json: { email: "help@site.test" } });
  });

  it("sends a support message from the signed-in account, never from an address in the body", async () => {
    const w = world();
    const out = await w.call({ method: "POST", route: "support", body: { subject: "Hello", message: "A question", email: "someone@else.test", name: "Sam" } });
    expect(out.status).toBe(200);
    expect(w.sent).toMatchObject([{ replyTo: "owner@team.test" }]);
  });

  it("gives the Slack card its state", async () => {
    const w = world();
    expect(await w.call({ route: "slack", query: { organizationId: ORG } })).toMatchObject({ status: 200, json: { connected: false, mayManage: true } });
    expect((await w.call({ route: "slack", query: { organizationId: "nope" } })).status).toBe(400);
  });

  it("runs the notices for the cron only, with its secret", async () => {
    const w = world();
    expect((await w.call({ route: "slack/run", ownPage: false, signedIn: async () => null })).status).toBe(403);
    expect((await w.call({ route: "slack/run", ownPage: false, authorization: "Bearer wrong" })).status).toBe(403);
    expect(await w.call({ route: "slack/run", ownPage: false, authorization: "Bearer cron-secret" })).toEqual({ status: 200, json: { sent: 0, failed: 0 } });
    const none = await handleConnectors({ ...w.deps, cronSecret: undefined }, { method: "GET", route: "slack/run", query: {}, body: {}, ownPage: false, authorization: "Bearer x", signedIn: vi.fn() });
    expect(none.status).toBe(503);
  });

  it("knows no other address", async () => {
    expect((await world().call({ route: "elsewhere" })).status).toBe(404);
  });
});

describe("vercel.json for the connectors", () => {
  it("sends /api/connectors/* to the email function before the page rewrite, and runs the Slack notices every minute", async () => {
    const { readFileSync } = await import("node:fs");
    const v = JSON.parse(readFileSync("vercel.json", "utf8"));
    const at = v.rewrites.findIndex((r: { source: string }) => r.source === "/api/connectors/:path*");
    const spa = v.rewrites.findIndex((r: { destination: string }) => r.destination === "/index.html");
    expect(v.rewrites[at]).toEqual({ source: "/api/connectors/:path*", destination: "/api/email/warmup?connectors=:path*" });
    expect(spa).toBeGreaterThan(at);
    expect(v.crons).toContainEqual({ path: "/api/email/warmup?connectors=slack/run", schedule: "* * * * *" });
  });
});
