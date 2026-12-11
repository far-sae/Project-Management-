// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getExpectedTwilioSignature } from "twilio/lib/webhooks/webhooks";
import { readConfig, usesHouseNumbers, type VoiceConfig } from "../../../api/_voice/config";
import {
  CALLS_OWNER_ONLY_MESSAGE,
  CALL_HOLD_MINUTES,
  DAILY_CAP_MESSAGE,
  ORG_CALLS_PER_DAY,
  ORG_CALL_MINUTES_PER_DAY,
  callReach,
  LEAD_NOT_FOUND_MESSAGE,
  ORG_NOT_ALLOWED_MESSAGE,
  CALLS_PER_MINUTE,
  CALL_IN_PROGRESS_MESSAGE,
  CALL_NOT_FOUND_MESSAGE,
  CHOOSE_WORKSPACE_MESSAGE,
  DELETE_OWNER_ONLY_MESSAGE,
  describeCall,
  NO_REASON_DETAIL,
  NO_WORKSPACE_MESSAGE,
  NOT_FOUND_MESSAGE,
  OWNER_ONLY_MESSAGE,
  PAGE_SIZE,
  RECORDING_NOT_DELETED_MESSAGE,
  route,
  TABLES_MISSING_MESSAGE,
  TOO_MANY_MESSAGE,
  webhook,
  noTeamNumberMessage,
  pausedNumberMessage,
  type VoiceDeps,
} from "../../../api/_voice/router";
import { isUnansweredCallEntry, type CallList, type PersonCalls, type StartedCall } from "../../../api/_voice/shared/types";
import type { Call, CallPatch, Target, TeamLine, VoiceStore } from "../../../api/_voice/store";
import { ANSWER_TOKEN_SECONDS, answerToken, callToken, identityOf, TOKEN_SECONDS } from "../../../api/_voice/token";
import { dialTwiml, noticeTwiml, RECORDING_NOTICE, RING_SECONDS } from "../../../api/_voice/twiml";
import { everyTeamPays, signedOrigin, voiceHandler, type VoiceHandlerDeps } from "../../../api/voice";

/**
 * The calling server: who may call, which numbers, what the phone provider is
 * told to do, and what a finished call leaves on the timeline. Nothing here
 * touches the network.
 */

import { OUT_OF_CREDITS_MESSAGE } from "../../../api/_credits/shared/actions";
import { fakeCredits } from "../credits/fakeCredits";

const ORG = "0b000000-0000-4000-8000-000000000001";
const WS = "0a000000-0000-4000-8000-000000000001";
const WS2 = "0a000000-0000-4000-8000-000000000002";
const OWNER = "0c000000-0000-4000-8000-000000000001";
const ADMIN = "0c000000-0000-4000-8000-000000000002";
const MEMBER = "0c000000-0000-4000-8000-000000000003";
const LEAD = "0d000000-0000-4000-8000-000000000001";
const LEAD_NO_WS = "0d000000-0000-4000-8000-000000000002";
const COMPANY = "0e000000-0000-4000-8000-000000000001";
/** A customer team: not the site owner's, so it may use only its own phone numbers. */
const CORG = "0b000000-0000-4000-8000-000000000002";
const CWS = "0a000000-0000-4000-8000-000000000003";
const C_OWNER = "0c000000-0000-4000-8000-000000000004";
const CLEAD = "0d000000-0000-4000-8000-000000000003";

const HEX = "0123456789abcdef0123456789abcdef";
const ENV = {
  TWILIO_ACCOUNT_SID: "AC" + HEX,
  TWILIO_AUTH_TOKEN: "auth-token-for-tests-0123456789",
  TWILIO_API_KEY_SID: "SK" + HEX,
  TWILIO_API_KEY_SECRET: "api-key-secret-for-tests-0123456789",
  TWILIO_TWIML_APP_SID: "AP" + HEX,
  TWILIO_NUMBER_US: "+14155550100",
  TWILIO_NUMBER_UK: "+442079460000",
  // The person who runs the site owns ORG: with no list of organisations, ORG may call.
  VITE_APP_OWNER_USER_IDS: "0c000000-0000-4000-8000-000000000001",
};
const CONFIG = readConfig(ENV).config as VoiceConfig;
const CALL_SID = "CA" + HEX;
const REC_SID = "RE" + HEX;

type Activity = { id: string; description: string; metadata: Record<string, unknown>; contactId: string | null; companyId: string | null; workspaceId: string | null };

function fakeStore() {
  const calls = new Map<string, Call>();
  const activities = new Map<string, Activity>();
  const roles: Record<string, "owner" | "admin" | "member" | "viewer"> = { [OWNER]: "owner", [ADMIN]: "admin", [MEMBER]: "member" };
  /** What the owner gave a person for calling on the Team page. */
  const given: Record<string, "use" | "manage"> = {};
  const targets: Record<string, Target> = {
    [LEAD]: { kind: "contact", id: LEAD, organizationId: ORG, workspaceId: WS },
    [LEAD_NO_WS]: { kind: "contact", id: LEAD_NO_WS, organizationId: ORG, workspaceId: null },
    [COMPANY]: { kind: "company", id: COMPANY, organizationId: ORG, workspaceId: WS },
    [CLEAD]: { kind: "contact", id: CLEAD, organizationId: CORG, workspaceId: CWS },
  };
  /** The phone numbers on the workspace's leads, as people typed them. */
  const phones: Array<{ id: string; phone: string }> = [{ id: LEAD, phone: "020 7946 0958" }, { id: LEAD_NO_WS, phone: "not a number" }];
  let n = 0;
  let tick = 0;
  const state = { ready: true, now: new Date("2026-11-20T10:00:00Z") };
  const whoFits = (c: Call, who: { direction?: "in" | "out"; callerId?: string; answeredBy?: string }) =>
    // Like the table, a call with no direction is one we placed.
    (!who.direction || (c.direction ?? "out") === who.direction) && (!who.callerId || c.userId === who.callerId) && (!who.answeredBy || c.answeredBy === who.answeredBy);
  const newestFirst = (a: Call, b: Call) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : b.id.localeCompare(a.id));
  const store: VoiceStore = {
    tablesReady: async () => state.ready,
    workspaceOrg: async (id) => (id === WS || id === WS2 ? ORG : id === CWS ? CORG : null),
    listCalls: async (workspaceId, opts) =>
      [...calls.values()]
        .filter((c) => c.workspaceId === workspaceId && c.status !== "starting" && (!opts.before || c.createdAt < opts.before) && (!opts.after || c.createdAt >= opts.after) && (!opts.userId || c.userId === opts.userId) && whoFits(c, opts))
        .sort(newestFirst)
        .slice(0, opts.limit),
    callResults: async (workspaceId, since, userId, until, who = {}) =>
      [...calls.values()].filter((c) => c.workspaceId === workspaceId && c.status !== "starting" && c.createdAt >= since && (!until || c.createdAt < until) && (!userId || c.userId === userId) && whoFits(c, who)).map((c) => ({ status: c.status, seconds: c.seconds })),
    countCalls: async (workspaceId, opts) =>
      [...calls.values()].filter((c) => c.workspaceId === workspaceId && c.status !== "starting" && (!opts.before || c.createdAt < opts.before) && (!opts.after || c.createdAt >= opts.after) && (!opts.userId || c.userId === opts.userId) && whoFits(c, opts)).length,
    callPeople: async (workspaceId, userId) => {
      const mine = [...calls.values()].filter((c) => c.workspaceId === workspaceId && c.status !== "starting" && (!userId || c.userId === userId));
      return {
        callers: [...new Set(mine.filter((c) => c.direction !== "in").map((c) => c.userId))],
        answerers: [...new Set(mine.filter((c) => c.direction === "in" && c.answeredBy).map((c) => c.answeredBy as string))],
      };
    },
    names: async (ids) => ({
      contacts: Object.fromEntries(ids.contacts.filter((id) => id === LEAD).map((id) => [id, "Elena Rossi"])),
      companies: Object.fromEntries(ids.companies.filter((id) => id === COMPANY).map((id) => [id, "Harbour Dental"])),
      users: Object.fromEntries(ids.users.filter((id) => id === OWNER).map((id) => [id, "Sam"])),
    }),
    orgRole: async (org, user) => (org === ORG ? roles[user] ?? null : org === CORG && user === C_OWNER ? "owner" : null),
    callsGiven: async (org, user) => (org === ORG ? given[user] ?? null : null),
    contact: async (id) => (targets[id]?.kind === "contact" ? targets[id] : null),
    company: async (id) => (targets[id]?.kind === "company" ? targets[id] : null),
    callsSince: async (user, since) => [...calls.values()].filter((c) => c.userId === user && c.createdAt >= since).length,
    orgCallsSince: async (org, since) => {
      const mine = [...calls.values()].filter((c) => c.organizationId === org && c.createdAt >= since);
      return { calls: mine.filter((c) => c.direction !== "in").length, minutes: mine.reduce((sum, c) => sum + Math.ceil(Math.max(0, c.seconds) / 60), 0) };
    },
    insertCall: async (c) => {
      n += 1;
      const id = `0f000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
      const call: Call = { ...c, id, status: "starting", callSid: null, seconds: 0, recordingSid: null, recordingSeconds: 0, outcome: null, note: "", createdAt: state.now.toISOString(), endedAt: null, updatedAt: `t${(tick += 1)}` };
      calls.set(id, call);
      return call;
    },
    getCall: async (id) => calls.get(id) ?? null,
    patchCall: async (id, patch: CallPatch) => {
      const call = calls.get(id);
      if (!call) return null;
      const next = { ...call, ...patch, updatedAt: `t${(tick += 1)}` };
      calls.set(id, next);
      return next;
    },
    deleteCall: async (id) => {
      calls.delete(id);
      activities.delete(id);
    },
    callsOfContact: async (contactId) => [...calls.values()].filter((c) => c.contactId === contactId).sort(newestFirst),
    leadPhones: async (workspaceId) => (workspaceId === WS ? phones : []),
    saveActivity: async (call, description, metadata) => {
      activities.set(call.id, { id: call.id, description, metadata, contactId: call.contactId, companyId: call.companyId, workspaceId: call.workspaceId });
    },
  };
  return { store, calls, activities, roles, given, state, phones };
}

function world() {
  const fake = fakeStore();
  const fetchMock = vi.fn(async () => new Response("mp3-bytes", { status: 200, headers: { "content-length": "9", "content-type": "audio/mpeg" } }));
  const deps: VoiceDeps = { store: fake.store, config: () => readConfig(ENV), token: () => "token-for-tests", fetch: fetchMock as never, now: () => fake.state.now };
  const as = (user: string) => ({
    get: (path: string, query: Record<string, string> = {}) => route(deps, { method: "GET", path: path.split("/"), body: {}, query, user: { id: user } }),
    post: (path: string, body: Record<string, unknown> = {}) => route(deps, { method: "POST", path: path.split("/"), body, user: { id: user } }),
    del: (path: string) => route(deps, { method: "DELETE", path: path.split("/"), body: {}, user: { id: user } }),
  });
  const hook = (what: "twiml" | "notice" | "done" | "recording", params: Record<string, string>, query: Record<string, string> = {}) =>
    webhook(deps, { what, base: "https://app.example.com", query, params: { AccountSid: CONFIG.accountSid, ...params } });
  const startCall = async (user = OWNER, body: Record<string, unknown> = { contactId: LEAD, to: "+44 7700 900123" }) => {
    const out = await as(user).post("calls", body);
    return (out.json as { id: string }).id;
  };
  return { ...fake, deps, as, hook, startCall, fetchMock };
}

describe("calling: an Org admin who runs one workspace", () => {
  const ELSEWHERE = "0a000000-0000-4000-8000-0000000000ee";
  const placedIn = (home: string | null) => {
    const w = world();
    w.deps.store = { ...w.store, adminHome: async () => home };
    return w;
  };

  it("cannot call a lead of another workspace: it is as if the lead were not there", async () => {
    const w = placedIn(ELSEWHERE);
    const out = await w.as(ADMIN).post("calls", { contactId: LEAD, to: "+44 7700 900123" });
    expect(out.status).toBe(404);
    expect(w.calls.size).toBe(0);
  });

  it("calls the leads of their own workspace as before, and so does an Org admin who is not placed yet", async () => {
    expect((await placedIn(WS).as(ADMIN).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).status).toBe(200);
    expect((await placedIn(null).as(ADMIN).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).status).toBe(200);
  });

  it("does not fence the owner", async () => {
    expect((await placedIn(ELSEWHERE).as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).status).toBe(200);
  });
});

describe("calling: settings", () => {
  it("is not configured while no setting exists, so the Call button stays as it was", () => {
    expect(readConfig({})).toEqual({ configured: false, config: null, problem: null });
  });

  it("names the first setting that is missing, never a value", () => {
    const { TWILIO_AUTH_TOKEN: _omit, ...rest } = ENV;
    expect(readConfig(rest).problem).toBe("Calling is not set up yet: TWILIO_AUTH_TOKEN is missing in Vercel's environment variables.");
    const wrong = readConfig({ ...ENV, TWILIO_TWIML_APP_SID: "not-an-app-sid" });
    expect(wrong.problem).toBe("Calling is not set up yet: TWILIO_TWIML_APP_SID in Vercel's environment variables must be the TwiML app's SID, which starts with AP.");
    expect(wrong.problem).not.toContain("not-an-app-sid");
  });

  it("needs each number to be of its own country", () => {
    expect(readConfig({ ...ENV, TWILIO_NUMBER_UK: "+14155550100" }).problem).toContain("TWILIO_NUMBER_UK");
    expect(readConfig({ ...ENV, TWILIO_NUMBER_US: "4155550100" }).problem).toContain("TWILIO_NUMBER_US");
    // The site owner's own numbers are for the site owner's own team: calling works without them for a team with its own.
    expect(readConfig({ ...ENV, TWILIO_NUMBER_US: "", TWILIO_NUMBER_UK: "" })).toMatchObject({ problem: null, config: { numbers: {} } });
    expect(readConfig({ ...ENV, TWILIO_NUMBER_UK: "" }).config?.numbers).toEqual({ US: "+14155550100" });
  });

  it("reports what is ready to the page", async () => {
    const w = world();
    expect((await w.as(MEMBER).get("setup", { workspaceId: WS })).json).toEqual({ configured: true, ready: true, problem: null, numbers: { US: true, GB: true }, paused: { US: false, GB: false } });
    w.state.ready = false;
    expect((await w.as(OWNER).get("setup")).json).toMatchObject({ configured: true, ready: false, problem: TABLES_MISSING_MESSAGE });
    w.deps.config = () => readConfig({});
    expect((await w.as(OWNER).get("setup")).json).toEqual({ configured: false, ready: false, problem: null, numbers: { US: false, GB: false }, paused: { US: false, GB: false } });
  });

  it("is not ready while the provider refuses a setting, and says which", async () => {
    const w = world();
    const check = vi.fn(async () => "Twilio did not accept the API key." as string | null);
    w.deps.check = check;
    expect((await w.as(OWNER).get("setup", { workspaceId: WS })).json).toEqual({ configured: true, ready: false, problem: "Twilio did not accept the API key.", numbers: { US: true, GB: true }, paused: { US: false, GB: false } });
    expect(check).toHaveBeenCalledWith(CONFIG);
    check.mockResolvedValue(null);
    expect((await w.as(OWNER).get("setup")).json).toMatchObject({ ready: true, problem: null });
    // The provider is not asked while something nearer is still missing.
    check.mockClear();
    w.state.ready = false;
    await w.as(OWNER).get("setup");
    expect(check).not.toHaveBeenCalled();
  });
});

describe("calling: the pass a browser calls with", () => {
  it("can only place calls through our app, as that person, for ten minutes", () => {
    const jwt = callToken(CONFIG, OWNER);
    const [head, body] = jwt.split(".").slice(0, 2).map((p) => JSON.parse(Buffer.from(p, "base64url").toString("utf8")));
    expect(head).toMatchObject({ alg: "HS256", typ: "JWT" });
    expect(body.iss).toBe(CONFIG.apiKeySid);
    expect(body.sub).toBe(CONFIG.accountSid);
    expect(body.exp - body.iat).toBe(TOKEN_SECONDS);
    // Outgoing through our app only; no permission to receive calls is in it at all.
    expect(body.grants).toEqual({ identity: identityOf(OWNER), voice: { outgoing: { application_sid: CONFIG.appSid } } });
    expect(identityOf(OWNER)).toMatch(/^[A-Za-z0-9_]+$/);
    expect(jwt).not.toContain(CONFIG.apiKeySecret);
  });

  it("a waiting browser's pass can only receive the calls rung at that person, for an hour, and place none", () => {
    const jwt = answerToken(CONFIG, OWNER);
    const body = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
    expect(body.iss).toBe(CONFIG.apiKeySid);
    expect(body.sub).toBe(CONFIG.accountSid);
    expect(body.exp - body.iat).toBe(ANSWER_TOKEN_SECONDS);
    expect(ANSWER_TOKEN_SECONDS).toBe(3600);
    expect(body.grants).toEqual({ identity: identityOf(OWNER), voice: { incoming: { allow: true } } });
    expect(jwt).not.toContain(CONFIG.apiKeySecret);
  });
});

describe("calling: waiting for call-backs in the browser", () => {
  const ask = (w: ReturnType<typeof world>, user: string, organizationId: string = ORG) => w.as(user).get("line", { organizationId });
  const withPass = () => {
    const w = world();
    w.deps.answerToken = (_config, userId) => `answer-pass-for-${userId}`;
    return w;
  };

  it("gives the owner and admins a pass of their own, and says how long it lasts", async () => {
    const w = withPass();
    expect(await ask(w, OWNER)).toEqual({ status: 200, json: { token: `answer-pass-for-${OWNER}`, seconds: ANSWER_TOKEN_SECONDS } });
    expect((await ask(w, ADMIN)).json).toMatchObject({ token: `answer-pass-for-${ADMIN}` });
  });

  it("gives a member one only once calling was given to them on the Team page", async () => {
    const w = withPass();
    expect(await ask(w, MEMBER)).toEqual({ status: 403, json: { error: OWNER_ONLY_MESSAGE } });
    w.given[MEMBER] = "use";
    expect((await ask(w, MEMBER)).status).toBe(200);
  });

  it("refuses an outsider, another organisation and an id that is not one", async () => {
    const w = withPass();
    expect((await ask(w, "0c000000-0000-4000-8000-000000000099")).status).toBe(403);
    expect((await ask(w, OWNER, "0b000000-0000-4000-8000-000000000009")).status).toBe(403);
    expect((await ask(w, OWNER, "not-an-id")).status).toBe(403);
    expect((await w.as(OWNER).get("line")).status).toBe(403);
  });

  it("is not opened to a team that may not call", async () => {
    const w = withPass();
    w.deps.config = () => readConfig({ ...ENV, TWILIO_ALLOWED_ORGS: "0b000000-0000-4000-8000-000000000009" });
    expect(await ask(w, OWNER)).toEqual({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
    w.deps.config = () => readConfig({ ...ENV, TWILIO_ALLOWED_ORGS: ORG });
    expect((await ask(w, OWNER)).status).toBe(200);
  });

  it("gives nothing while calling is not set up", async () => {
    const w = withPass();
    w.deps.config = () => readConfig({});
    expect((await ask(w, OWNER)).status).toBe(503);
    const bare = world();
    expect((await ask(bare, OWNER)).status).toBe(503);
  });
});

describe("calling: starting a call", () => {
  it("lets an owner or an admin call a lead, from the number of the country being rung", async () => {
    const w = world();
    const out = await w.as(OWNER).post("calls", { contactId: LEAD, to: "07700 900123" });
    expect(out.status).toBe(200);
    expect(out.json).toMatchObject({ to: "+447700900123", display: "+44 7700 900123", country: "GB", token: "token-for-tests" });
    const call = [...w.calls.values()][0];
    expect(call).toMatchObject({ userId: OWNER, contactId: LEAD, companyId: null, workspaceId: WS, toNumber: "+447700900123", fromNumber: "+442079460000", status: "starting" });

    const us = await w.as(ADMIN).post("calls", { companyId: COMPANY, to: "(415) 555-0132" });
    expect(us.json).toMatchObject({ to: "+14155550132", country: "US" });
    expect([...w.calls.values()][1]).toMatchObject({ userId: ADMIN, contactId: null, companyId: COMPANY, fromNumber: "+14155550100" });
  });

  it("calls from the team's own number of that country when it has one, and from the site's when it has none", async () => {
    const w = world();
    w.store.orgNumber = async (org, country) => (org === ORG && country === "US" ? "+14155550199" : null);
    await w.as(OWNER).post("calls", { companyId: COMPANY, to: "(415) 555-0132" });
    await w.as(OWNER).post("calls", { contactId: LEAD, to: "07700 900123" });
    expect([...w.calls.values()].map((c) => c.fromNumber)).toEqual(["+14155550199", "+442079460000"]);
  });

  it("is not stopped by a team number that could not be read", async () => {
    const w = world();
    w.store.orgNumber = async () => { throw new Error("relation org_phone_numbers does not exist"); };
    expect((await w.as(OWNER).post("calls", { companyId: COMPANY, to: "(415) 555-0132" })).status).toBe(200);
    expect([...w.calls.values()][0].fromNumber).toBe("+14155550100");
  });

  it("can ring a country the site has no number for, once the team has bought one", async () => {
    const w = world();
    w.deps.config = () => readConfig({ ...ENV, TWILIO_NUMBER_UK: "" });
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "07700 900123" })).status).toBe(409);
    w.store.orgNumber = async (_org, country) => (country === "GB" ? "+442079460958" : null);
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "07700 900123" })).status).toBe(200);
    expect([...w.calls.values()][0].fromNumber).toBe("+442079460958");
    // The page is told the same, for this team only.
    expect((await w.as(OWNER).get("setup", { workspaceId: WS })).json).toMatchObject({ numbers: { US: true, GB: true } });
    // Without a team, or for somebody outside it, no number is counted at all.
    expect((await w.as(OWNER).get("setup")).json).toMatchObject({ numbers: { US: false, GB: false } });
    expect((await w.as("0c000000-0000-4000-8000-000000000099").get("setup", { workspaceId: WS })).json).toMatchObject({ numbers: { US: false, GB: false } });
  });

  it("refuses a member, an outsider and a record that is not there", async () => {
    const w = world();
    expect(await w.as(MEMBER).post("calls", { contactId: LEAD, to: "+14155550132" })).toEqual({ status: 403, json: { error: OWNER_ONLY_MESSAGE } });
    expect((await w.as("0c000000-0000-4000-8000-000000000099").post("calls", { contactId: LEAD, to: "+14155550132" })).status).toBe(403);
    expect(await w.as(OWNER).post("calls", { contactId: COMPANY, to: "+14155550132" })).toEqual({ status: 404, json: { error: NOT_FOUND_MESSAGE } });
    expect((await w.as(OWNER).post("calls", { to: "+14155550132" })).status).toBe(404);
    expect(await w.as(OWNER).post("calls", { contactId: LEAD_NO_WS, to: "+14155550132" })).toEqual({ status: 409, json: { error: NO_WORKSPACE_MESSAGE } });
    expect(w.calls.size).toBe(0);
  });

  it("refuses numbers it must not ring, and a country with no number to call from", async () => {
    const w = world();
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "+33 1 42 68 53 00" })).json).toEqual({ error: "Calls can go to United States and United Kingdom numbers only." });
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "+1 900 555 0132" })).status).toBe(400);
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "555 0132" })).status).toBe(400);
    w.deps.config = () => readConfig({ ...ENV, TWILIO_NUMBER_UK: "" });
    const out = await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" });
    expect(out.status).toBe(409);
    expect((out.json as { error: string }).error).toContain("TWILIO_NUMBER_UK");
    expect(w.calls.size).toBe(0);
  });

  it("says what is missing while calling is not set up", async () => {
    const w = world();
    w.state.ready = false;
    expect(await w.as(OWNER).post("calls", { contactId: LEAD, to: "+14155550132" })).toEqual({ status: 503, json: { error: TABLES_MISSING_MESSAGE } });
    w.deps.config = () => readConfig({ TWILIO_ACCOUNT_SID: ENV.TWILIO_ACCOUNT_SID });
    const out = await w.as(OWNER).post("calls", { contactId: LEAD, to: "+14155550132" });
    expect(out.status).toBe(503);
    expect((out.json as { error: string }).error).toContain("TWILIO_AUTH_TOKEN");
  });

  it("stops a runaway: only so many calls a minute", async () => {
    const w = world();
    for (let i = 0; i < CALLS_PER_MINUTE; i += 1) expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "+14155550132" })).status).toBe(200);
    expect(await w.as(OWNER).post("calls", { contactId: LEAD, to: "+14155550132" })).toEqual({ status: 429, json: { error: TOO_MANY_MESSAGE } });
    w.state.now = new Date(w.state.now.getTime() + 61_000);
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "+14155550132" })).status).toBe(200);
  });
});

describe("calling: what the phone provider is told", () => {
  it("rings the number on our own row, records both sides and plays the notice first", async () => {
    const w = world();
    const id = await w.startCall();
    // The browser asks for another number: it is ignored, the row decides.
    const out = await w.hook("twiml", { callId: id, From: "client:" + identityOf(OWNER), CallSid: CALL_SID, To: "+19005550132" });
    expect(out).toContain("<Number");
    expect(out).toContain(">+447700900123</Number>");
    expect(out).not.toContain("+19005550132");
    expect(out).toContain('callerId="+442079460000"');
    expect(out).toContain('answerOnBridge="true"');
    expect(out).toContain('record="record-from-answer-dual"');
    expect(out).toContain(`recordingStatusCallback="https://app.example.com/api/voice?path=recording&amp;call=${id}"`);
    expect(out).toContain(`action="https://app.example.com/api/voice?path=done&amp;call=${id}"`);
    expect(out).toContain(`url="https://app.example.com/api/voice?path=notice&amp;call=${id}&amp;country=GB"`);
    expect(w.calls.get(id)).toMatchObject({ status: "ringing", callSid: CALL_SID });
  });

  it("hangs up for anyone else's call, a used one, a stale one and another account", async () => {
    const w = world();
    const id = await w.startCall();
    const from = "client:" + identityOf(OWNER);
    expect(await w.hook("twiml", { callId: id, From: "client:" + identityOf(ADMIN), CallSid: CALL_SID })).not.toContain("<Dial");
    expect(await w.hook("twiml", { callId: "nope", From: from, CallSid: CALL_SID })).not.toContain("<Dial");
    expect(await webhook(w.deps, { what: "twiml", base: "https://app.example.com", query: {}, params: { AccountSid: "AC" + "f".repeat(32), callId: id, From: from } })).not.toContain("<Dial");
    // Once it has been connected, the same id cannot place a second call.
    expect(await w.hook("twiml", { callId: id, From: from, CallSid: CALL_SID })).toContain("<Dial");
    expect(await w.hook("twiml", { callId: id, From: from, CallSid: CALL_SID })).not.toContain("<Dial");

    const late = await w.startCall();
    w.state.now = new Date(w.state.now.getTime() + 6 * 60_000);
    expect(await w.hook("twiml", { callId: late, From: from, CallSid: CALL_SID })).not.toContain("<Dial");
  });

  it("hangs up when the caller is no longer an admin", async () => {
    const w = world();
    const id = await w.startCall(ADMIN);
    w.roles[ADMIN] = "member";
    expect(await w.hook("twiml", { callId: id, From: "client:" + identityOf(ADMIN), CallSid: CALL_SID })).not.toContain("<Dial");
  });

  it("speaks the recording notice in the accent of the country rung", () => {
    expect(noticeTwiml("GB")).toContain(`<Say language="en-GB">${RECORDING_NOTICE}</Say>`);
    expect(noticeTwiml("US")).toContain('language="en-US"');
  });

  it("escapes what goes into the instructions", () => {
    const out = dialTwiml({ base: "https://app.example.com", callId: 'a"b<c', to: "+14155550132", callerId: "+14155550100", country: "US" });
    expect(out).not.toContain('a"b<c');
    expect(out).toContain("a%22b%3Cc");
  });
});

describe("calling: after the call", () => {
  it("logs an answered call on the lead with its length, then adds the recording", async () => {
    const w = world();
    const id = await w.startCall();
    await w.hook("twiml", { callId: id, From: "client:" + identityOf(OWNER), CallSid: CALL_SID });
    expect(w.activities.size).toBe(0);

    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "192" }, { call: id });
    expect(w.calls.get(id)).toMatchObject({ status: "completed", seconds: 192 });
    expect(w.activities.get(id)).toMatchObject({ description: "Called +44 7700 900123. 3 min 12 s.", contactId: LEAD, workspaceId: WS });
    expect(w.activities.get(id)?.metadata).toEqual({ callId: id, to: "+447700900123", country: "GB", status: "completed", seconds: 192, outcome: null, recorded: false });

    await w.hook("recording", { RecordingStatus: "completed", RecordingSid: REC_SID, RecordingDuration: "190" }, { call: id });
    expect(w.calls.get(id)).toMatchObject({ recordingSid: REC_SID, recordingSeconds: 190 });
    expect(w.activities.get(id)?.metadata).toMatchObject({ recorded: true });
    expect(w.activities.size).toBe(1);
  });

  it("logs a call nobody answered", async () => {
    const w = world();
    const id = await w.startCall();
    await w.hook("done", { DialCallStatus: "no-answer" }, { call: id });
    expect(w.activities.get(id)?.description).toBe("Called +44 7700 900123. No answer.");
    const busy = await w.startCall();
    await w.hook("done", { DialCallStatus: "busy" }, { call: busy });
    expect(w.activities.get(busy)?.description).toBe("Called +44 7700 900123. The line was busy.");
  });

  it("adds the caller's outcome and note to the same entry", async () => {
    const w = world();
    const id = await w.startCall();
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "45" }, { call: id });
    const out = await w.as(OWNER).post(`calls/${id}/end`, { outcome: "voicemail", note: "  Asked her to ring back on Friday. ", seconds: 44, answered: true });
    expect(out).toEqual({ status: 200, json: { ok: true } });
    expect(w.activities.size).toBe(1);
    expect(w.activities.get(id)?.description).toBe("Called +44 7700 900123. 45 s. Left a voicemail.\nAsked her to ring back on Friday.");
    // The provider's length stands, not the browser's.
    expect(w.calls.get(id)).toMatchObject({ seconds: 45, outcome: "voicemail" });
  });

  it("still logs the call when the provider's report never arrives", async () => {
    const w = world();
    const id = await w.startCall();
    await w.as(OWNER).post(`calls/${id}/end`, { seconds: 75, answered: true, outcome: "connected" });
    expect(w.calls.get(id)).toMatchObject({ status: "completed", seconds: 75 });
    expect(w.activities.get(id)?.description).toBe("Called +44 7700 900123. 1 min 15 s. Spoke to them.");
    // The report arriving afterwards corrects the length and keeps the outcome.
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "80" }, { call: id });
    expect(w.activities.get(id)?.description).toBe("Called +44 7700 900123. 1 min 20 s. Spoke to them.");
  });

  it("lets only the caller say how their call went", async () => {
    const w = world();
    const id = await w.startCall(OWNER);
    expect((await w.as(ADMIN).post(`calls/${id}/end`, { outcome: "connected" })).status).toBe(404);
    expect((await w.as(MEMBER).post(`calls/${id}/end`, { outcome: "connected" })).status).toBe(403);
    expect((await w.as(OWNER).post("calls/not-an-id/end", {})).status).toBe(404);
    // An outcome that is not one of ours is ignored rather than stored.
    await w.as(OWNER).post(`calls/${id}/end`, { outcome: "<b>hi</b>" });
    expect(w.calls.get(id)?.outcome).toBeNull();
  });

  it("can tell its own entry of an unanswered call from a conversation", () => {
    const base = { toNumber: "+14155550132", seconds: 0, status: "completed" as const, outcome: null, note: "" };
    for (const status of ["no_answer", "busy", "failed", "canceled"] as const) expect(isUnansweredCallEntry(describeCall({ ...base, status })), status).toBe(true);
    for (const outcome of ["no_answer", "voicemail", "busy", "wrong_number"] as const) expect(isUnansweredCallEntry(describeCall({ ...base, seconds: 20, outcome })), outcome).toBe(true);
    expect(isUnansweredCallEntry(describeCall({ ...base, seconds: 192 }))).toBe(false);
    expect(isUnansweredCallEntry(describeCall({ ...base, seconds: 192, outcome: "connected", note: "No answer. at first" }))).toBe(false);
    // Only its own entries are judged, never what a person typed.
    expect(isUnansweredCallEntry("Called her, no answer.")).toBe(false);
    expect(isUnansweredCallEntry("")).toBe(false);
  });

  it("writes the entry in plain words", () => {
    const base = { toNumber: "+14155550132", seconds: 0, status: "completed" as const, outcome: null, note: "" };
    expect(describeCall({ ...base, seconds: 120 })).toBe("Called +1 (415) 555-0132. 2 min.");
    expect(describeCall({ ...base, status: "canceled" })).toBe("Called +1 (415) 555-0132. Hung up before it was answered.");
    expect(describeCall({ ...base, status: "failed" })).toBe("Called +1 (415) 555-0132. The call did not connect.");
    expect(describeCall({ ...base, status: "no_answer", outcome: "wrong_number" })).toBe("Called +1 (415) 555-0132. Wrong number.");
  });
});

describe("calling for a person who is not an admin, given by the owner on the Team page", () => {
  const SALES = MEMBER;

  it("knows how far a person's calling goes", async () => {
    const w = world();
    expect(await callReach(w.store, ORG, OWNER)).toBe("all");
    expect(await callReach(w.store, ORG, ADMIN)).toBe("all");
    expect(await callReach(w.store, ORG, SALES)).toBeNull();
    w.given[SALES] = "use";
    expect(await callReach(w.store, ORG, SALES)).toBe("own");
    w.given[SALES] = "manage";
    expect(await callReach(w.store, ORG, SALES)).toBe("all");
    // A viewer never calls, and what was given in one organisation says nothing about another.
    w.roles[SALES] = "viewer";
    expect(await callReach(w.store, ORG, SALES)).toBeNull();
    expect(await callReach(w.store, "99999999-9999-4999-8999-999999999999", OWNER)).toBeNull();
  });

  it("lets them place a call, and the line opens for them", async () => {
    const w = world();
    w.given[SALES] = "use";
    const out = await w.as(SALES).post("calls", { contactId: LEAD, to: "+44 7700 900123" });
    expect(out.status).toBe(200);
    const id = (out.json as { id: string }).id;
    const twiml = await w.hook("twiml", { callId: id, From: `client:${identityOf(SALES)}`, CallSid: CALL_SID });
    expect(twiml).toContain("<Dial");
    expect(twiml).toContain("+447700900123");
  });

  it("hangs up when calling was taken away between pressing Call and the line opening", async () => {
    const w = world();
    w.given[SALES] = "use";
    const id = await w.startCall(SALES);
    delete w.given[SALES];
    const twiml = await w.hook("twiml", { callId: id, From: `client:${identityOf(SALES)}`, CallSid: CALL_SID });
    expect(twiml).not.toContain("<Dial");
    expect(twiml).toContain("<Hangup/>");
  });

  it("shows a person with their own calls only those, and sums up only those", async () => {
    const w = world();
    w.given[SALES] = "use";
    const mine = await w.startCall(SALES);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "60" }, { call: mine });
    w.state.now = new Date(w.state.now.getTime() + 60_000);
    const theirs = await w.startCall(OWNER);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "300" }, { call: theirs });

    const own = (await w.as(SALES).get("calls", { workspaceId: WS })).json as CallList;
    expect(own.calls.map((c) => c.id)).toEqual([mine]);
    expect(own.summary).toMatchObject({ total: 1, answered: 1, seconds: 60 });
    const all = (await w.as(OWNER).get("calls", { workspaceId: WS })).json as CallList;
    expect(all.calls.map((c) => c.id)).toEqual([theirs, mine]);
    expect(all.summary).toMatchObject({ total: 2, seconds: 360 });
  });

  it("shows a person who was given all calls every call", async () => {
    const w = world();
    w.given[SALES] = "manage";
    const theirs = await w.startCall(OWNER);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "300" }, { call: theirs });
    const all = (await w.as(SALES).get("calls", { workspaceId: WS })).json as CallList;
    expect(all.calls.map((c) => c.id)).toEqual([theirs]);
  });

  it("never plays somebody else's recording to a person with their own calls only, and says no more than 'not found'", async () => {
    const w = world();
    w.given[SALES] = "use";
    const theirs = await w.startCall(OWNER);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "300" }, { call: theirs });
    await w.hook("recording", { RecordingStatus: "completed", RecordingSid: REC_SID, RecordingDuration: "300" }, { call: theirs });
    const refused = await w.as(SALES).get(`calls/${theirs}/recording`);
    expect(refused).toEqual({ status: 404, json: { error: CALL_NOT_FOUND_MESSAGE } });
    expect(w.fetchMock).not.toHaveBeenCalled();
    expect((await w.as(SALES).get(`calls/${theirs}/result`)).status).toBe(404);
    expect((await w.as(SALES).post(`calls/${theirs}/end`, { outcome: "connected" })).status).toBe(404);

    const mine = await w.startCall(SALES);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "60" }, { call: mine });
    await w.hook("recording", { RecordingStatus: "completed", RecordingSid: REC_SID, RecordingDuration: "60" }, { call: mine });
    expect((await w.as(SALES).get(`calls/${mine}/recording`)).status).toBe(200);
    expect((await w.as(SALES).post(`calls/${mine}/end`, { outcome: "connected", note: "Wants a quote" })).status).toBe(200);
  });

  it("plays any recording to a person who was given all calls", async () => {
    const w = world();
    w.given[SALES] = "manage";
    const theirs = await w.startCall(OWNER);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "300" }, { call: theirs });
    await w.hook("recording", { RecordingStatus: "completed", RecordingSid: REC_SID, RecordingDuration: "300" }, { call: theirs });
    expect((await w.as(SALES).get(`calls/${theirs}/recording`)).status).toBe(200);
  });

  it("still keeps deleting a call for the owner, and who takes call-backs for the owner and admins", async () => {
    const w = world();
    w.given[SALES] = "manage";
    const mine = await w.startCall(SALES);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "60" }, { call: mine });
    expect(await w.as(SALES).del(`calls/${mine}`)).toEqual({ status: 403, json: { error: DELETE_OWNER_ONLY_MESSAGE } });
    expect((await w.as(SALES).get("callbacks", { workspaceId: WS })).status).toBe(403);
    expect((await w.as(SALES).get(`contacts/${LEAD}/calls`)).status).toBe(403);
  });

  it("gives nothing to a member the owner gave nothing", async () => {
    const w = world();
    expect(await w.as(SALES).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).toEqual({ status: 403, json: { error: OWNER_ONLY_MESSAGE } });
    expect(await w.as(SALES).get("calls", { workspaceId: WS })).toEqual({ status: 403, json: { error: CALLS_OWNER_ONLY_MESSAGE } });
  });
});

describe("calling: the list of calls", () => {
  it("lists a workspace's calls newest first, with who was rung, by whom, and how the month went", async () => {
    const w = world();
    const first = await w.startCall(OWNER);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "192" }, { call: first });
    await w.hook("recording", { RecordingStatus: "completed", RecordingSid: REC_SID, RecordingDuration: "190" }, { call: first });
    await w.as(OWNER).post(`calls/${first}/end`, { outcome: "connected", note: "Send the quote on Friday" });
    w.state.now = new Date(w.state.now.getTime() + 60_000);
    const second = await w.startCall(ADMIN, { companyId: COMPANY, to: "+1 415 555 0132" });
    await w.hook("done", { DialCallStatus: "no-answer" }, { call: second });
    // Pressed Call, but the line failed before the provider was reached: not a call.
    await w.startCall(OWNER);

    const out = await w.as(ADMIN).get("calls", { workspaceId: WS });
    expect(out.status).toBe(200);
    const body = out.json as CallList;
    expect(body.calls.map((c) => c.id)).toEqual([second, first]);
    expect(body.calls[1]).toEqual({
      id: first,
      at: "2026-11-20T10:00:00.000Z",
      status: "completed",
      seconds: 192,
      outcome: "connected",
      note: "Send the quote on Friday",
      to: "+447700900123",
      display: "+44 7700 900123",
      country: "GB",
      recorded: true,
      contact: { id: LEAD, name: "Elena Rossi" },
      company: null,
      caller: { id: OWNER, name: "Sam" },
    });
    expect(body.calls[0]).toMatchObject({ status: "no_answer", recorded: false, contact: null, company: { id: COMPANY, name: "Harbour Dental" }, caller: { id: ADMIN, name: "" } });
    expect(body.more).toBe(false);
    expect(body.summary).toEqual({ days: 30, total: 2, answered: 1, seconds: 192 });
  });

  it("is for the owner and admins of that workspace's organisation only", async () => {
    const w = world();
    expect(await w.as(MEMBER).get("calls", { workspaceId: WS })).toEqual({ status: 403, json: { error: CALLS_OWNER_ONLY_MESSAGE } });
    expect(await w.as("0c000000-0000-4000-8000-000000000099").get("calls", { workspaceId: WS })).toEqual({ status: 403, json: { error: CHOOSE_WORKSPACE_MESSAGE } });
    expect(await w.as(OWNER).get("calls", { workspaceId: "0a000000-0000-4000-8000-000000000009" })).toEqual({ status: 403, json: { error: CHOOSE_WORKSPACE_MESSAGE } });
    expect((await w.as(OWNER).get("calls", {})).status).toBe(403);
    w.state.ready = false;
    expect(await w.as(OWNER).get("calls", { workspaceId: WS })).toEqual({ status: 503, json: { error: TABLES_MISSING_MESSAGE } });
  });

  it("keeps each workspace's calls to itself", async () => {
    const w = world();
    const id = await w.startCall(OWNER);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "30" }, { call: id });
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS2 })).json as CallList).calls).toEqual([]);
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS2 })).json as CallList).summary.total).toBe(0);
  });

  it("hands out older calls a page at a time", async () => {
    const w = world();
    for (let i = 0; i < PAGE_SIZE + 3; i += 1) {
      w.state.now = new Date(w.state.now.getTime() + 61_000);
      const id = await w.startCall(OWNER);
      await w.hook("done", { DialCallStatus: "busy" }, { call: id });
    }
    const page = (await w.as(OWNER).get("calls", { workspaceId: WS })).json as CallList;
    expect(page.calls).toHaveLength(PAGE_SIZE);
    expect(page.more).toBe(true);
    // Every call that fits is counted, not only this page.
    expect(page.count).toBe(PAGE_SIZE + 3);
    const older = (await w.as(OWNER).get("calls", { workspaceId: WS, before: page.calls[PAGE_SIZE - 1].at })).json as CallList;
    expect(older.calls).toHaveLength(3);
    expect(older.more).toBe(false);
    expect(new Set([...page.calls, ...older.calls].map((c) => c.id)).size).toBe(PAGE_SIZE + 3);
    // A `before` that is not a time is ignored rather than trusted.
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS, before: "'; drop" })).json as CallList).calls).toHaveLength(PAGE_SIZE);
  });

  it("keeps to the chosen dates and times, the totals too", async () => {
    const w = world();
    const at: Record<string, string> = {};
    for (const [name, time, seconds] of [["early", "2026-11-21T08:30:00Z", "30"], ["inside", "2026-11-21T10:15:00Z", "90"], ["late", "2026-11-21T17:45:00Z", "40"]] as const) {
      w.state.now = new Date(time);
      const id = await w.startCall(OWNER);
      await w.hook("done", { DialCallStatus: "completed", DialCallDuration: seconds }, { call: id });
      at[name] = id;
    }
    const range = { from: "2026-11-21T09:00:00.000Z", to: "2026-11-21T17:00:00.000Z" };
    const out = (await w.as(OWNER).get("calls", { workspaceId: WS, ...range })).json as CallList;
    expect(out.calls.map((c) => c.id)).toEqual([at.inside]);
    expect(out.summary).toEqual({ days: 30, total: 1, answered: 1, seconds: 90, ranged: true });
    // Only a start, or only an end.
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS, from: range.from })).json as CallList).calls.map((c) => c.id)).toEqual([at.late, at.inside]);
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS, to: range.to })).json as CallList).calls.map((c) => c.id)).toEqual([at.inside, at.early]);
    // An older page inside the range keeps to it as well.
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS, from: "2026-11-21T08:00:00.000Z", before: "2026-11-21T10:15:00.000Z" })).json as CallList).calls.map((c) => c.id)).toEqual([at.early]);
    // A time that is not a time is ignored rather than trusted.
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS, from: "'; drop", to: "soon" })).json as CallList).calls).toHaveLength(3);
  });

  it("keeps to who called and who took the call, and names the people to choose from", async () => {
    const w = world();
    const make = async (user: string, seconds: string) => {
      w.state.now = new Date(w.state.now.getTime() + 61_000);
      const id = await w.startCall(user);
      await w.hook("done", { DialCallStatus: "completed", DialCallDuration: seconds }, { call: id });
      return id;
    };
    const bySam = await make(OWNER, "30");
    const byAdmin = await make(ADMIN, "40");
    // A lead who rang back, taken by Dana.
    const back = await make(OWNER, "50");
    w.calls.set(back, { ...w.calls.get(back)!, direction: "in", answeredBy: "Dana", fromNumber: "+447700900123" });
    const ids = async (q: Record<string, string>) => ((await w.as(OWNER).get("calls", { workspaceId: WS, ...q })).json as CallList).calls.map((c) => c.id);

    const all = (await w.as(OWNER).get("calls", { workspaceId: WS })).json as CallList;
    expect(all.people).toEqual({ callers: [{ id: OWNER, name: "Sam" }, { id: ADMIN, name: "" }], receivers: ["Dana"] });
    expect(all.count).toBe(3);
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS, receiver: "lead" })).json as CallList).count).toBe(2);
    expect(await ids({ caller: OWNER })).toEqual([bySam]);
    expect(await ids({ caller: ADMIN })).toEqual([byAdmin]);
    expect(await ids({ caller: "lead" })).toEqual([back]);
    expect(await ids({ receiver: "Dana" })).toEqual([back]);
    expect(await ids({ receiver: "lead" })).toEqual([byAdmin, bySam]);
    expect(await ids({ caller: "lead", receiver: "Dana" })).toEqual([back]);
    // A person who placed a call cannot also have taken it: nothing fits both.
    expect(await ids({ caller: OWNER, receiver: "Dana" })).toEqual([]);
    // The totals keep to the same people.
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS, caller: ADMIN })).json as CallList).summary).toMatchObject({ total: 1, seconds: 40 });
    // Something that is not a person is ignored rather than trusted.
    expect(await ids({ caller: "'; drop" })).toHaveLength(3);
  });
});

describe("calling: recordings", () => {
  it("fetches the recording for an owner or admin, with the account's own key", async () => {
    const w = world();
    const id = await w.startCall();
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "30" }, { call: id });
    expect((await w.as(OWNER).get(`calls/${id}/recording`)).status).toBe(404);
    await w.hook("recording", { RecordingStatus: "completed", RecordingSid: REC_SID, RecordingDuration: "29" }, { call: id });

    const out = await w.as(ADMIN).get(`calls/${id}/recording`);
    expect(out.status).toBe(200);
    expect(out.media).toMatchObject({ type: "audio/mpeg", length: "9" });
    const [url, init] = w.fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${CONFIG.accountSid}/Recordings/${REC_SID}.mp3`);
    expect(init.headers.Authorization).toBe("Basic " + Buffer.from(`${CONFIG.accountSid}:${CONFIG.authToken}`).toString("base64"));
    expect((await w.as(MEMBER).get(`calls/${id}/recording`)).status).toBe(403);
  });

  it("ignores a recording id that is not one", async () => {
    const w = world();
    const id = await w.startCall();
    await w.hook("recording", { RecordingStatus: "completed", RecordingSid: "../../Calls", RecordingDuration: "5" }, { call: id });
    expect(w.calls.get(id)?.recordingSid).toBeNull();
  });
});

describe("calling: why a call ended", () => {
  const notes = (list: Array<Record<string, unknown>>) => new Response(JSON.stringify({ notifications: list }), { status: 200, headers: { "content-type": "application/json" } });
  const placed = async (w: ReturnType<typeof world>, to = "+1 415 555 0123") => {
    const id = await w.startCall(OWNER, { contactId: LEAD, to });
    await w.hook("twiml", { callId: id, From: "client:" + identityOf(OWNER), CallSid: CALL_SID });
    return id;
  };

  it("says nobody answered, with how long it rang", async () => {
    const w = world();
    const id = await placed(w);
    await w.hook("done", { DialCallStatus: "no-answer" }, { call: id });
    const out = await w.as(OWNER).get(`calls/${id}/result`);
    expect(out.status).toBe(200);
    expect(out.json).toEqual({ final: true, status: "no_answer", sentence: `Nobody answered within ${RING_SECONDS} seconds.`, detail: null });
    // Nothing is asked of the provider for an ordinary ending.
    expect(w.fetchMock).not.toHaveBeenCalled();
  });

  it("says the line was busy, and that the caller ended it", async () => {
    const w = world();
    const busy = await placed(w);
    await w.hook("done", { DialCallStatus: "busy" }, { call: busy });
    expect((await w.as(OWNER).get(`calls/${busy}/result`)).json).toMatchObject({ final: true, sentence: "The line was busy.", detail: null });
    const gone = await placed(w);
    await w.hook("done", { DialCallStatus: "canceled" }, { call: gone });
    expect((await w.as(OWNER).get(`calls/${gone}/result`)).json).toMatchObject({ final: true, sentence: "The call ended before it was answered.", detail: null });
  });

  it("is not final while the provider has not said how it ended", async () => {
    const w = world();
    const id = await placed(w);
    expect((await w.as(OWNER).get(`calls/${id}/result`)).json).toEqual({ final: false, status: "ringing", sentence: null, detail: null });
  });

  it("says the provider did not connect it, and asks the provider why", async () => {
    const w = world();
    w.fetchMock.mockImplementation(async () => notes([
      { error_code: "13227", log: "0", message_text: "Msg=Dial%3A+Geo+Permission+configuration+is+not+permitting+call&ErrorCode=13227&LogLevel=ERROR" },
    ]));
    const id = await placed(w);
    await w.hook("done", { DialCallStatus: "failed" }, { call: id });
    const out = (await w.as(ADMIN).get(`calls/${id}/result`)).json as { sentence: string; detail: string };
    expect(out.sentence).toBe("The phone company did not connect this call.");
    expect(out.detail).toContain("13227");
    expect(out.detail).toContain("Geo Permission configuration is not permitting call");
    expect(out.detail).toContain("Geo permissions");
    const [url, init] = w.fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${CONFIG.accountSid}/Calls/${CALL_SID}/Notifications.json?PageSize=20`);
    expect(init.headers.Authorization).toBe("Basic " + Buffer.from(`${CONFIG.accountSid}:${CONFIG.authToken}`).toString("base64"));
  });

  it("explains a trial account that may only call numbers verified in it", async () => {
    const w = world();
    w.fetchMock.mockImplementation(async () => notes([{ error_code: "21219", message_text: "The number is unverified. Trial accounts cannot call unverified numbers." }]));
    const id = await placed(w);
    await w.hook("done", { DialCallStatus: "failed" }, { call: id });
    const out = (await w.as(OWNER).get(`calls/${id}/result`)).json as { detail: string };
    expect(out.detail).toContain("21219");
    expect(out.detail).toContain("trial account");
  });

  it("explains a call the provider blocks: for a US or Canada number, the account's business profile is usually missing", async () => {
    const w = world();
    w.fetchMock.mockImplementation(async () => notes([{ error_code: "13225", message_text: "Phone number is blacklisted." }]));
    const id = await placed(w);
    await w.hook("done", { DialCallStatus: "failed" }, { call: id });
    const out = (await w.as(OWNER).get(`calls/${id}/result`)).json as { detail: string };
    expect(out.detail).toContain("Phone provider error 13225: Phone number is blacklisted. ");
    // One full stop, also when the provider's own words end with one.
    expect(out.detail).not.toContain("..");
    expect(out.detail).toContain("Trust Hub");
    expect(out.detail).toContain("Primary Customer Profile");
  });

  it("still answers when the provider gives no reason, or cannot be asked", async () => {
    const w = world();
    const id = await placed(w);
    await w.hook("done", { DialCallStatus: "failed" }, { call: id });
    for (const reply of [async () => notes([]), async () => new Response("no", { status: 500 }), async () => { throw new TypeError("fetch failed"); }, async () => new Response("<html>", { status: 200 })]) {
      w.fetchMock.mockImplementation(reply as never);
      const out = (await w.as(OWNER).get(`calls/${id}/result`)).json as { sentence: string; detail: string };
      expect(out.sentence).toBe("The phone company did not connect this call.");
      expect(out.detail).toBe(NO_REASON_DETAIL);
      expect(out.detail).not.toMatch(/fetch failed|html/);
    }
  });

  it("keeps the provider's words short and plain", async () => {
    const w = world();
    w.fetchMock.mockImplementation(async () => notes([{ error_code: "99999", message_text: "x".repeat(900) + "<script>" }]));
    const id = await placed(w);
    await w.hook("done", { DialCallStatus: "failed" }, { call: id });
    const out = (await w.as(OWNER).get(`calls/${id}/result`)).json as { detail: string };
    expect(out.detail.length).toBeLessThan(400);
    expect(out.detail).not.toContain("<");
    expect(out.detail).toContain("99999");
  });

  it("is only for an owner or admin of the call's organisation", async () => {
    const w = world();
    const id = await placed(w);
    expect((await w.as(MEMBER).get(`calls/${id}/result`)).status).toBe(403);
    expect((await w.as(OWNER).get("calls/not-an-id/result")).status).toBe(404);
  });
});

describe("calling: deleting a call", () => {
  const finished = async (w: ReturnType<typeof world>, recorded: boolean) => {
    const id = await w.startCall(ADMIN);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "60" }, { call: id });
    if (recorded) await w.hook("recording", { RecordingStatus: "completed", RecordingSid: REC_SID, RecordingDuration: "58" }, { call: id });
    return id;
  };

  it("lets the owner remove a call with its recording and its timeline entry", async () => {
    const w = world();
    const id = await finished(w, true);
    expect(w.activities.has(id)).toBe(true);
    w.fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await w.as(OWNER).del(`calls/${id}`)).toEqual({ status: 200, json: { ok: true } });
    const [url, init] = w.fetchMock.mock.calls[0] as unknown as [string, { method: string; headers: Record<string, string> }];
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${CONFIG.accountSid}/Recordings/${REC_SID}.json`);
    expect(init.method).toBe("DELETE");
    expect(init.headers.Authorization).toBe("Basic " + Buffer.from(`${CONFIG.accountSid}:${CONFIG.authToken}`).toString("base64"));
    expect(w.calls.has(id)).toBe(false);
    expect(w.activities.has(id)).toBe(false);
    expect(((await w.as(OWNER).get("calls", { workspaceId: WS })).json as CallList).calls).toEqual([]);
  });

  it("is for the owner only, not an admin, a member or an outsider", async () => {
    const w = world();
    const id = await finished(w, false);
    // Even the admin who placed the call cannot delete it.
    expect(await w.as(ADMIN).del(`calls/${id}`)).toEqual({ status: 403, json: { error: DELETE_OWNER_ONLY_MESSAGE } });
    expect(await w.as(MEMBER).del(`calls/${id}`)).toEqual({ status: 403, json: { error: DELETE_OWNER_ONLY_MESSAGE } });
    expect(await w.as("0c000000-0000-4000-8000-000000000099").del(`calls/${id}`)).toEqual({ status: 404, json: { error: CALL_NOT_FOUND_MESSAGE } });
    expect(await w.as(OWNER).del("calls/not-an-id")).toEqual({ status: 404, json: { error: CALL_NOT_FOUND_MESSAGE } });
    expect(w.calls.has(id)).toBe(true);
    expect(w.fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the call when its recording cannot be deleted, so no recording is left behind", async () => {
    const w = world();
    const id = await finished(w, true);
    w.fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await w.as(OWNER).del(`calls/${id}`)).toEqual({ status: 502, json: { error: RECORDING_NOT_DELETED_MESSAGE } });
    w.fetchMock.mockRejectedValueOnce(new Error("network down"));
    expect((await w.as(OWNER).del(`calls/${id}`)).status).toBe(502);
    expect(w.calls.has(id)).toBe(true);
    expect(w.activities.has(id)).toBe(true);
    // The provider no longer having it is fine: the call goes.
    w.fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    expect((await w.as(OWNER).del(`calls/${id}`)).status).toBe(200);
    expect(w.calls.has(id)).toBe(false);
  });

  it("deletes a call without a recording without asking the provider, and leaves a running call alone", async () => {
    const w = world();
    const id = await finished(w, false);
    expect((await w.as(OWNER).del(`calls/${id}`)).status).toBe(200);
    expect(w.fetchMock).not.toHaveBeenCalled();

    const live = await w.startCall(OWNER);
    await w.hook("twiml", { callId: live, From: "client:" + identityOf(OWNER), CallSid: CALL_SID });
    expect(await w.as(OWNER).del(`calls/${live}`)).toEqual({ status: 409, json: { error: CALL_IN_PROGRESS_MESSAGE } });
    // One whose end was never reported can be cleared away later.
    w.state.now = new Date(w.state.now.getTime() + 4 * 60 * 60_000);
    expect((await w.as(OWNER).del(`calls/${live}`)).status).toBe(200);
  });
});

describe("calling: the dialer (a number that is not on a record)", () => {
  it("rings any United Kingdom or United States number for the workspace, with no lead or company", async () => {
    const w = world();
    const out = await w.as(OWNER).post("calls", { workspaceId: WS, to: "+1 415 555 0199" });
    expect(out.status).toBe(200);
    const started = out.json as StartedCall;
    expect(started).toMatchObject({ to: "+14155550199", country: "US", contact: null });
    const call = w.calls.get(started.id) as Call;
    expect(call).toMatchObject({ organizationId: ORG, workspaceId: WS, userId: OWNER, contactId: null, companyId: null, toNumber: "+14155550199" });
  });

  it("puts the call on the lead when the number is a lead's, however it was typed on the lead", async () => {
    const w = world();
    // The lead has "020 7946 0958"; the same phone dialled the international way.
    const out = await w.as(ADMIN).post("calls", { workspaceId: WS, to: "+44 20 7946 0958" });
    const started = out.json as StartedCall;
    expect(started.contact).toEqual({ id: LEAD, name: "Elena Rossi" });
    expect((w.calls.get(started.id) as Call).contactId).toBe(LEAD);
  });

  it("lists a dialled call by its number, and leaves no timeline entry that belongs to nobody", async () => {
    const w = world();
    const id = ((await w.as(OWNER).post("calls", { workspaceId: WS, to: "+1 415 555 0199" })).json as StartedCall).id;
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "30" }, { call: id });
    await w.as(OWNER).post(`calls/${id}/end`, { outcome: "connected", note: "Asked for a brochure", seconds: 30, answered: true });
    expect(w.activities.has(id)).toBe(false);
    const listed = ((await w.as(OWNER).get("calls", { workspaceId: WS })).json as CallList).calls[0];
    expect(listed).toMatchObject({ id, display: "+1 (415) 555-0199", contact: null, company: null, note: "Asked for a brochure" });
  });

  it("still writes the timeline entry of a dialled call that turned out to be a lead's", async () => {
    const w = world();
    const id = ((await w.as(OWNER).post("calls", { workspaceId: WS, to: "020 7946 0958", country: "GB" })).json as StartedCall).id;
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "30" }, { call: id });
    expect(w.activities.get(id)?.contactId).toBe(LEAD);
  });

  it("is for the owner and admins of that workspace only, and needs a workspace", async () => {
    const w = world();
    const dial = { workspaceId: WS, to: "+1 415 555 0199" };
    expect(await w.as(MEMBER).post("calls", dial)).toEqual({ status: 403, json: { error: OWNER_ONLY_MESSAGE } });
    // Somebody outside the organisation learns nothing about the workspace.
    expect(await w.as("0c000000-0000-4000-8000-000000000099").post("calls", dial)).toEqual({ status: 403, json: { error: CHOOSE_WORKSPACE_MESSAGE } });
    expect(await w.as(OWNER).post("calls", { workspaceId: "0a000000-0000-4000-8000-0000000000ee", to: "+1 415 555 0199" })).toEqual({ status: 403, json: { error: CHOOSE_WORKSPACE_MESSAGE } });
    expect(await w.as(OWNER).post("calls", { to: "+1 415 555 0199" })).toEqual({ status: 404, json: { error: NOT_FOUND_MESSAGE } });
    expect(w.calls.size).toBe(0);
  });

  it("checks the number like any other call, and keeps to the listed organisations", async () => {
    const w = world();
    expect((await w.as(OWNER).post("calls", { workspaceId: WS, to: "+33 1 23 45 67 89" })).status).toBe(400);
    expect((await w.as(OWNER).post("calls", { workspaceId: WS, to: "12" })).status).toBe(400);
    w.deps.config = () => readConfig({ ...ENV, TWILIO_ALLOWED_ORGS: "0b000000-0000-4000-8000-0000000000ff" });
    expect(await w.as(OWNER).post("calls", { workspaceId: WS, to: "+1 415 555 0199" })).toEqual({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
  });

  it("still rings when the leads' numbers cannot be read: matching is a help, not a condition", async () => {
    const w = world();
    w.store.leadPhones = async () => { throw new Error("database down"); };
    const out = await w.as(OWNER).post("calls", { workspaceId: WS, to: "+44 20 7946 0958" });
    expect(out.status).toBe(200);
    expect((out.json as StartedCall).contact).toBeNull();
  });

  it("a call from a lead's own page is never matched to somebody else", async () => {
    const w = world();
    const started = (await w.as(OWNER).post("calls", { contactId: LEAD, to: "+1 415 555 0199" })).json as StartedCall;
    expect(started.contact).toBeNull();
    expect((w.calls.get(started.id) as Call).contactId).toBe(LEAD);
  });
});

describe("calling: only the organisations that are listed", () => {
  it("lets only the site owner's own organisations call while no list is set and credits are off", async () => {
    const w = world();
    expect(readConfig(ENV).config?.allowedOrgs).toEqual([]);
    expect(readConfig(ENV).config?.appOwners).toEqual([OWNER]);
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).status).toBe(200);
    // Somebody else's organisation (the site owner is not its owner): no.
    w.deps.config = () => readConfig({ ...ENV, VITE_APP_OWNER_USER_IDS: ADMIN });
    expect(await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).toEqual({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
    // No list and nobody named: nobody. An empty list no longer opens calling to everybody.
    w.deps.config = () => readConfig({ ...ENV, VITE_APP_OWNER_USER_IDS: "" });
    expect(await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).toEqual({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
    expect(w.calls.size).toBe(1);
  });

  it("opens calling to every organisation once credits are switched on, paid from the strict wallet", async () => {
    const w = world();
    w.deps.config = () => readConfig({ ...ENV, VITE_APP_OWNER_USER_IDS: "", TWILIO_ALLOWED_ORGS: "0b000000-0000-4000-8000-0000000000ff" });
    const strict = fakeCredits();
    const usual = fakeCredits();
    w.deps.credits = usual.credits;
    let on: boolean | Error = false;
    w.deps.everyTeam = { on: async () => { if (on instanceof Error) throw on; return on; }, credits: strict.credits };
    // Not the site owner's team now: it calls from a number of its own.
    w.store.orgNumber = async (org, country) => (org === ORG && country === "GB" ? "+442079460958" : null);
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).status).toBe(403);
    on = new Error("down");
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).status).toBe(403);
    on = true;
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).status).toBe(200);
    expect(strict.of("check")).toEqual([expect.objectContaining({ action: "call_minute_home", units: CALL_HOLD_MINUTES, organizationId: ORG })]);
    expect(usual.of("check")).toEqual([]);
    // Out of credits: refused before anything is dialled.
    strict.setEmpty(true);
    expect(await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).toEqual({ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } });
    expect(w.calls.size).toBe(1);
  });

  it("opens the call-backs line by the same rule", async () => {
    const w = world();
    w.deps.answerToken = (_config, userId) => `answer-pass-for-${userId}`;
    w.deps.config = () => readConfig({ ...ENV, VITE_APP_OWNER_USER_IDS: "" });
    expect(await w.as(OWNER).get("line", { organizationId: ORG })).toEqual({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
    w.deps.everyTeam = { on: async () => true, credits: fakeCredits().credits };
    expect((await w.as(OWNER).get("line", { organizationId: ORG })).status).toBe(200);
  });

  it("refuses an organisation that is not on the list, before anything is dialled", async () => {
    const w = world();
    const other = "0b000000-0000-4000-8000-0000000000ff";
    w.deps.config = () => readConfig({ ...ENV, TWILIO_ALLOWED_ORGS: other });
    expect(await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).toEqual({ status: 403, json: { error: ORG_NOT_ALLOWED_MESSAGE } });
    expect(w.calls.size).toBe(0);
  });

  it("lets a listed organisation call, however the list is typed", async () => {
    const w = world();
    w.deps.config = () => readConfig({ ...ENV, TWILIO_ALLOWED_ORGS: ` 0b000000-0000-4000-8000-0000000000ff , ${ORG.toUpperCase()} ,not-an-id,` });
    expect(readConfig({ ...ENV, TWILIO_ALLOWED_ORGS: `x, ${ORG.toUpperCase()}` }).config?.allowedOrgs).toEqual([ORG]);
    expect((await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).status).toBe(200);
  });

  it("stops calling and says so when the list holds no proper id, instead of opening it to everybody", () => {
    const state = readConfig({ ...ENV, TWILIO_ALLOWED_ORGS: "my company" });
    expect(state.config).toBeNull();
    expect(state.problem).toContain("TWILIO_ALLOWED_ORGS");
    expect(state.problem).toContain("organisation ids");
    expect(state.problem).not.toContain("my company");
  });
});

describe("calling: one person's calls", () => {
  const finished = async (w: ReturnType<typeof world>, recorded: boolean) => {
    const id = await w.startCall(ADMIN);
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "42" }, { call: id });
    if (recorded) await w.hook("recording", { RecordingStatus: "completed", RecordingSid: REC_SID, RecordingDuration: "40" }, { call: id });
    return id;
  };

  it("lists the calls made to a lead for the owner and admins, without the recording itself", async () => {
    const w = world();
    const id = await finished(w, true);
    const out = await w.as(ADMIN).get(`contacts/${LEAD}/calls`);
    expect(out.status).toBe(200);
    expect((out.json as PersonCalls).calls).toEqual([
      { id, at: w.state.now.toISOString(), to: "+447700900123", status: "completed", outcome: null, seconds: 42, note: "", recorded: true },
    ]);
    expect(JSON.stringify(out.json)).not.toContain(REC_SID);
    expect(await w.as(MEMBER).get(`contacts/${LEAD}/calls`)).toEqual({ status: 403, json: { error: CALLS_OWNER_ONLY_MESSAGE } });
    expect(await w.as("0c000000-0000-4000-8000-000000000099").get(`contacts/${LEAD}/calls`)).toEqual({ status: 404, json: { error: LEAD_NOT_FOUND_MESSAGE } });
    expect(await w.as(OWNER).get("contacts/not-an-id/calls")).toEqual({ status: 404, json: { error: LEAD_NOT_FOUND_MESSAGE } });
  });

  it("removes every call of a lead with its recording, for the owner only", async () => {
    const w = world();
    const first = await finished(w, true);
    const second = await finished(w, false);
    // A call to somebody else stays.
    const other = await w.startCall(OWNER, { companyId: COMPANY, to: "+44 7700 900999" });
    w.fetchMock.mockClear();

    expect(await w.as(ADMIN).del(`contacts/${LEAD}/calls`)).toEqual({ status: 403, json: { error: DELETE_OWNER_ONLY_MESSAGE } });
    expect(w.calls.has(first)).toBe(true);

    w.fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await w.as(OWNER).del(`contacts/${LEAD}/calls`)).toEqual({ status: 200, json: { deleted: 2 } });
    expect(w.fetchMock).toHaveBeenCalledTimes(1);
    expect((w.fetchMock.mock.calls[0] as unknown as [string])[0]).toContain(`/Recordings/${REC_SID}.json`);
    expect(w.calls.has(first)).toBe(false);
    expect(w.calls.has(second)).toBe(false);
    expect(w.activities.has(first)).toBe(false);
    expect(w.calls.has(other)).toBe(true);
  });

  it("stops when a recording cannot be deleted, so no recording is left without its call", async () => {
    const w = world();
    const id = await finished(w, true);
    w.fetchMock.mockClear();
    w.fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await w.as(OWNER).del(`contacts/${LEAD}/calls`)).toEqual({ status: 502, json: { error: RECORDING_NOT_DELETED_MESSAGE } });
    expect(w.calls.has(id)).toBe(true);
  });

  it("has nothing to tell while calling was never set up", async () => {
    const w = world();
    w.state.ready = false;
    expect(await w.as(OWNER).get(`contacts/${LEAD}/calls`)).toEqual({ status: 200, json: { calls: [] } });
    expect(await w.as(OWNER).del(`contacts/${LEAD}/calls`)).toEqual({ status: 200, json: { deleted: 0 } });
  });
});

describe("calling: the bundle a United Kingdom number is bought with", () => {
  it("is read from its setting when it has the right shape, and left out otherwise", () => {
    expect(readConfig({ ...ENV, TWILIO_UK_BUNDLE_SID: "BU" + HEX }).config).toMatchObject({ ukBundleSid: "BU" + HEX });
    expect(readConfig({ ...ENV, TWILIO_UK_BUNDLE_SID: "nonsense" }).config).toMatchObject({ ukBundleSid: null });
    expect(readConfig(ENV).config).toMatchObject({ ukBundleSid: null });
  });
});

describe("calling: the way in", () => {
  const SITE = "https://app.example.com";
  type Res = { statusCode: number; body: unknown; headers: Record<string, string>; status(c: number): Res; json(b: unknown): Res; send(b: unknown): Res; setHeader(k: string, v: string): Res };
  const res = (): Res => {
    const r: Res = {
      statusCode: 200,
      body: undefined,
      headers: {},
      status(c) {
        r.statusCode = c;
        return r;
      },
      json(b) {
        r.body = b;
        return r;
      },
      send(b) {
        r.body = b;
        return r;
      },
      setHeader(k, v) {
        r.headers[k.toLowerCase()] = v;
        return r;
      },
    };
    return r;
  };
  const handlerDeps = (over: Partial<VoiceHandlerDeps> = {}): VoiceHandlerDeps => ({
    signedIn: vi.fn(async () => ({ id: OWNER })),
    route: vi.fn(async () => ({ status: 200, json: { ok: true } })),
    webhook: vi.fn(async () => "<Response/>"),
    build: () => ({}) as VoiceDeps,
    authToken: () => ENV.TWILIO_AUTH_TOKEN,
    ...over,
  });
  const fields = { AccountSid: CONFIG.accountSid, CallSid: CALL_SID, From: "client:x", callId: "abc" };
  const providerReq = (url: string, signature: string, host = "app.example.com") =>
    ({ method: "POST", url, headers: { host, "x-twilio-signature": signature }, query: Object.fromEntries(new URL(SITE + url).searchParams), body: fields }) as never;

  const saved = { ...process.env };
  beforeEach(() => {
    process.env.PUBLIC_SITE_URL = SITE;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it("runs the searches that find leads by themselves only for the scheduler, by its secret", async () => {
    const cronReq = (authorization?: string, method = "GET") =>
      ({ method, url: "/api/voice?path=prospects/ops/run", headers: authorization ? { authorization } : {}, query: { path: "prospects/ops/run" }, body: {} }) as never;
    const prospectsCron = vi.fn(async () => ({ ran: 1, added: 4 }));
    const d = handlerDeps({ prospectsCron, cronSecret: () => "cron-secret-for-tests" } as never);

    // The scheduler sends no Origin and no sign-in: neither is asked for, and nobody is signed in for it.
    const ok = res();
    await voiceHandler(d)(cronReq("Bearer cron-secret-for-tests"), ok as never);
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toEqual({ ran: 1, added: 4 });
    expect(d.signedIn).not.toHaveBeenCalled();
    expect(d.route).not.toHaveBeenCalled();

    // Anybody else, signed in or not, with a wrong secret or none: nothing runs.
    for (const header of [undefined, "Bearer wrong", "cron-secret-for-tests", "Bearer "]) {
      prospectsCron.mockClear();
      const no = res();
      await voiceHandler(d)(cronReq(header), no as never);
      expect(no.statusCode, String(header)).toBe(401);
      expect(prospectsCron).not.toHaveBeenCalled();
    }

    // No secret set on the server: nobody can be the scheduler.
    const unset = handlerDeps({ prospectsCron, cronSecret: () => undefined } as never);
    const none = res();
    await voiceHandler(unset)(cronReq("Bearer undefined"), none as never);
    expect(none.statusCode).toBe(401);

    // A failure says nothing about why.
    const broken = handlerDeps({ prospectsCron: vi.fn(async () => { throw new Error("relation crm_lead_searches is on fire"); }), cronSecret: () => "cron-secret-for-tests" } as never);
    const failed = res();
    await voiceHandler(broken)(cronReq("Bearer cron-secret-for-tests", "POST"), failed as never);
    expect(failed.statusCode).toBe(500);
    expect(JSON.stringify(failed.body)).not.toContain("crm_lead_searches");
  });

  it("settles the teams' phone numbers only for the scheduler, by its secret, and sends the page's number requests to their own router", async () => {
    const cronReq = (authorization?: string) =>
      ({ method: "GET", url: "/api/voice?path=numbers/ops/run", headers: authorization ? { authorization } : {}, query: { path: "numbers/ops/run" }, body: {} }) as never;
    const numbersCron = vi.fn(async () => ({ charged: 2, unpaid: 1, released: 0 }));
    const numbers = vi.fn(async () => ({ status: 200, json: { numbers: [] } }));
    const d = handlerDeps({ numbers, numbersCron, cronSecret: () => "cron-secret-for-tests" } as never);
    const ok = res();
    await voiceHandler(d)(cronReq("Bearer cron-secret-for-tests"), ok as never);
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toEqual({ charged: 2, unpaid: 1, released: 0 });
    expect(d.signedIn).not.toHaveBeenCalled();
    for (const header of [undefined, "Bearer wrong"]) {
      numbersCron.mockClear();
      const no = res();
      await voiceHandler(d)(cronReq(header), no as never);
      expect(no.statusCode, String(header)).toBe(401);
      expect(numbersCron).not.toHaveBeenCalled();
    }
    const broken = handlerDeps({ numbersCron: vi.fn(async () => { throw new Error("relation org_phone_numbers is on fire"); }), cronSecret: () => "cron-secret-for-tests" } as never);
    const failed = res();
    await voiceHandler(broken)(cronReq("Bearer cron-secret-for-tests"), failed as never);
    expect(failed.statusCode).toBe(500);
    expect(JSON.stringify(failed.body)).not.toContain("org_phone_numbers");

    // From the page: signed in, from our own site, and to the numbers router.
    const page = res();
    await voiceHandler(d)(({ method: "GET", url: "/api/voice?path=numbers/search", headers: { origin: SITE, host: "app.example.com" }, query: { path: "numbers/search", workspaceId: WS, country: "US" }, body: {} }) as never, page as never);
    expect(page.body).toEqual({ numbers: [] });
    expect(numbers).toHaveBeenCalledWith(expect.anything(), { method: "GET", path: ["numbers", "search"], body: {}, query: { workspaceId: WS, country: "US" }, user: { id: OWNER } });
    expect(d.route).not.toHaveBeenCalled();
  });

  it("answers the provider only when its signature matches the address and the fields", async () => {
    const url = "/api/voice?path=twiml";
    const good = getExpectedTwilioSignature(ENV.TWILIO_AUTH_TOKEN, SITE + url, fields);
    const d = handlerDeps();
    const ok = res();
    await voiceHandler(d)(providerReq(url, good), ok as never);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toContain("text/xml");
    expect(ok.body).toBe("<Response/>");
    expect(d.webhook).toHaveBeenCalledWith(expect.anything(), { what: "twiml", base: SITE, query: {}, params: fields });
    expect(d.signedIn).not.toHaveBeenCalled();

    for (const bad of [getExpectedTwilioSignature("another-token-0123456789", SITE + url, fields), getExpectedTwilioSignature(ENV.TWILIO_AUTH_TOKEN, SITE + url, { ...fields, callId: "other" }), ""]) {
      const d2 = handlerDeps();
      const no = res();
      await voiceHandler(d2)(providerReq(url, bad), no as never);
      expect(no.statusCode).toBe(403);
      expect(d2.webhook).not.toHaveBeenCalled();
    }
  });

  it("checks the call id in the address too", async () => {
    const url = "/api/voice?path=done&call=one";
    const signature = getExpectedTwilioSignature(ENV.TWILIO_AUTH_TOKEN, SITE + url, fields);
    const d = handlerDeps();
    const ok = res();
    await voiceHandler(d)(providerReq(url, signature), ok as never);
    expect(d.webhook).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ what: "done", query: { call: "one" } }));
    // The same signature does not open another call's address.
    expect(signedOrigin(providerReq("/api/voice?path=done&call=two", signature), ENV.TWILIO_AUTH_TOKEN, fields)).toBeNull();
  });

  it("answers the provider 503 while calling is not set up", async () => {
    const out = res();
    await voiceHandler(handlerDeps({ authToken: () => null }))(providerReq("/api/voice?path=twiml", "x"), out as never);
    expect(out.statusCode).toBe(503);
  });

  it("refuses an Org admin who names a workspace that is not the one they run, before any route reads anything", async () => {
    const HOME = "0a000000-0000-4000-8000-0000000000aa";
    const OTHER = "0a000000-0000-4000-8000-0000000000bb";
    const store = (role: string, home: string | null) => ({
      workspaceOrg: async () => ORG, orgRole: async () => role, adminHome: async () => home,
    });
    const ask = async (role: string, home: string | null, over: Record<string, unknown>) => {
      const prospects = vi.fn(async () => ({ status: 200, json: { ready: true } }));
      const d = handlerDeps({ prospects, build: () => ({ store: store(role, home) }) as never } as never);
      const out = res();
      await voiceHandler(d)({ method: "GET", url: "/api/voice?path=prospects/setup", headers: { origin: SITE }, body: {}, ...over } as never, out as never);
      return { out, prospects, route: d.route };
    };
    const inQuery = (workspaceId: string) => ({ query: { path: "prospects/setup", workspaceId } });

    // A placed Org admin: their own workspace is open, another one is not, by the address or by the body.
    expect((await ask("admin", HOME, inQuery(HOME))).out.body).toEqual({ ready: true });
    const refused = await ask("admin", HOME, inQuery(OTHER));
    expect(refused.out.statusCode).toBe(403);
    expect(refused.out.body).toEqual({ error: "Choose a workspace." });
    expect(refused.prospects).not.toHaveBeenCalled();
    const byBody = await ask("admin", HOME, { method: "POST", url: "/api/voice?path=calls", query: { path: "calls" }, body: { workspaceId: OTHER } });
    expect(byBody.out.statusCode).toBe(403);
    expect(byBody.route).not.toHaveBeenCalled();
    // The owner, a member, and an Org admin who is not placed yet are not fenced.
    expect((await ask("owner", HOME, inQuery(OTHER))).out.body).toEqual({ ready: true });
    expect((await ask("member", HOME, inQuery(OTHER))).out.body).toEqual({ ready: true });
    expect((await ask("admin", null, inQuery(OTHER))).out.body).toEqual({ ready: true });
  });

  it("lets the page in only from our own site and signed in", async () => {
    const pageReq = (over: Record<string, unknown> = {}) => ({ method: "GET", url: "/api/voice?path=setup", headers: { origin: SITE }, query: { path: "setup" }, body: {}, ...over }) as never;
    const d = handlerDeps();
    const ok = res();
    await voiceHandler(d)(pageReq(), ok as never);
    expect(ok.body).toEqual({ ok: true });
    expect(d.route).toHaveBeenCalledWith(expect.anything(), { method: "GET", path: ["setup"], body: {}, query: {}, user: { id: OWNER } });

    const foreign = res();
    await voiceHandler(handlerDeps())(pageReq({ headers: { origin: "https://evil.example" } }), foreign as never);
    expect(foreign.statusCode).toBe(403);

    const signedOut = handlerDeps({ signedIn: vi.fn(async (_req, r) => (r.status(401).json({ error: "Please sign in to use this tool." }), null)) as never });
    const out = res();
    await voiceHandler(signedOut)(pageReq(), out as never);
    expect(out.statusCode).toBe(401);
    expect(signedOut.route).not.toHaveBeenCalled();

    // Finding leads shares this function: its paths go to their own router, behind the same checks.
    const prospects = vi.fn(async () => ({ status: 200, json: { ready: true } }));
    const d4 = handlerDeps({ prospects } as never);
    const found = res();
    await voiceHandler(d4)(pageReq({ url: "/api/voice?path=prospects/setup", query: { path: "prospects/setup", workspaceId: WS } }), found as never);
    expect(found.body).toEqual({ ready: true });
    expect(prospects).toHaveBeenCalledWith(expect.anything(), { method: "GET", path: ["prospects", "setup"], body: {}, query: { workspaceId: WS }, user: { id: OWNER } });
    expect(d4.route).not.toHaveBeenCalled();
    const notSignedIn = handlerDeps({ prospects, signedIn: vi.fn(async (_req, r) => (r.status(401).json({ error: "Please sign in to use this tool." }), null)) } as never);
    prospects.mockClear();
    await voiceHandler(notSignedIn)(pageReq({ query: { path: "prospects/search" } }), res() as never);
    expect(prospects).not.toHaveBeenCalled();

    // A provider path is never answered to a page: it has no signature.
    const d3 = handlerDeps();
    const twiml = res();
    await voiceHandler(d3)(pageReq({ method: "POST", url: "/api/voice?path=twiml", query: { path: "twiml" } }), twiml as never);
    expect(twiml.statusCode).toBe(403);
    expect(d3.webhook).not.toHaveBeenCalled();
  });
});

describe("vercel.json", () => {
  const v = JSON.parse(readFileSync(resolve(process.cwd(), "vercel.json"), "utf8"));

  it("settles the month of the teams' phone numbers once a day", () => {
    const cron = v.crons.find((c: { path: string }) => c.path === "/api/voice?path=numbers/ops/run");
    expect(cron).toBeTruthy();
    expect(cron.schedule).toMatch(/^\d+ \d+ \* \* \*$/);
  });

  it("sends /api/voice/* to the function, before the rewrite that serves the app", () => {
    const at = v.rewrites.findIndex((r: { source: string }) => r.source === "/api/voice/:path*");
    const spa = v.rewrites.findIndex((r: { destination: string }) => r.destination === "/index.html");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(v.rewrites[at].destination).toBe("/api/voice?path=:path*");
    expect(spa).toBeGreaterThan(at);
    // Long enough for buyer groups in Find leads, where the AI reads a business's own website before it answers.
    expect(v.functions["api/voice.ts"]).toEqual({ maxDuration: 300 });
  });
});

describe("migration 188", () => {
  const raw = readFileSync(resolve(process.cwd(), "supabase/migrations/188_crm_calls.sql"), "utf8");
  const code = raw.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");

  it("adds one table, can be run twice, and gives the browser no access", () => {
    expect([...code.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1])).toEqual(["crm_calls"]);
    expect(code).not.toMatch(/create table (?!if not exists)/);
    expect(code).not.toMatch(/create (unique )?index (?!if not exists)/i);
    expect(code).toContain("alter table public.crm_calls enable row level security");
    expect(code).toContain("revoke all on public.crm_calls from public, anon, authenticated");
    expect(code).not.toMatch(/create policy/i);
    expect(raw.toLowerCase()).toContain("safe to run more than once");
  });

  it("has a column for everything the server writes", () => {
    const store = readFileSync(resolve(process.cwd(), "api/_voice/store.ts"), "utf8");
    for (const col of ["organization_id", "workspace_id", "user_id", "contact_id", "company_id", "to_number", "from_number", "country", "status", "twilio_call_sid", "duration_seconds", "recording_sid", "recording_seconds", "outcome", "note", "created_at", "ended_at", "updated_at"]) {
      expect(code, col).toMatch(new RegExp(`\\n\\s+${col} `));
      expect(store, col).toContain(col);
    }
    expect(TABLES_MISSING_MESSAGE).toContain("188_crm_calls.sql");
  });
});

describe("calling: what a call costs the team", () => {
  const paid = () => {
    const w = world();
    const wallet = fakeCredits();
    w.deps.credits = wallet.credits;
    return { w, wallet };
  };

  it("looks whether the team can pay for five minutes before the call is written down", async () => {
    const { w, wallet } = paid();
    const id = await w.startCall();
    expect(CALL_HOLD_MINUTES).toBe(5);
    expect(wallet.entries).toEqual([expect.objectContaining({ verb: "check", action: "call_minute_home", units: 5, organizationId: ORG, workspaceId: WS, userId: OWNER })]);
    expect(w.calls.has(id)).toBe(true);

    wallet.setEmpty(true);
    const refused = await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" });
    expect(refused).toEqual({ status: 402, json: { error: OUT_OF_CREDITS_MESSAGE } });
    expect(w.calls.size).toBe(1);
  });

  it("charges the started minutes of an answered call when the provider reports it, once for that call", async () => {
    const { w, wallet } = paid();
    const id = await w.startCall();
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "184" }, { call: id });
    expect(wallet.of("settle")).toEqual([
      expect.objectContaining({ action: "call_minute_home", units: 4, ref: `call:${id}`, organizationId: ORG, workspaceId: WS, userId: OWNER }),
    ]);
    // The provider sending its report again asks for the same call again: the wallet takes it once.
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "184" }, { call: id });
    expect(new Set(wallet.of("settle").map((e) => ("ref" in e ? e.ref : "")))).toEqual(new Set([`call:${id}`]));
  });

  it("charges from the browser's count when the provider's report has not come, and nothing more when the report agrees", async () => {
    const { w, wallet } = paid();
    const id = await w.startCall();
    await w.as(OWNER).post(`calls/${id}/end`, { seconds: 75, answered: true, outcome: "connected" });
    expect(wallet.of("settle")).toEqual([expect.objectContaining({ action: "call_minute_home", units: 2, ref: `call:${id}` })]);
    // The report: 80 seconds, the same two started minutes. Nothing is added.
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "80" }, { call: id });
    expect(wallet.of("settle")).toHaveLength(1);
  });

  it("is billed by the provider's report, not by what the browser said first", async () => {
    const { w, wallet } = paid();
    const id = await w.startCall();
    // The browser says "one second" the moment the call connects; the call then goes on for an hour.
    await w.as(OWNER).post(`calls/${id}/end`, { seconds: 1, answered: true });
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "3600" }, { call: id });
    expect(wallet.of("settle")).toEqual([
      expect.objectContaining({ action: "call_minute_home", units: 1, ref: `call:${id}` }),
      // The rest, under a name of its own, so the first charge does not hide it.
      expect.objectContaining({ action: "call_minute_home", units: 59, ref: `call:${id}:provider`, organizationId: ORG, workspaceId: WS, userId: OWNER }),
    ]);
    // The report arriving again adds nothing.
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "3600" }, { call: id });
    expect(wallet.of("settle")).toHaveLength(2);
  });

  it("charges the whole call from the report when the browser said the call was not answered", async () => {
    const { w, wallet } = paid();
    const id = await w.startCall();
    await w.as(OWNER).post(`calls/${id}/end`, { seconds: 0, answered: false });
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "125" }, { call: id });
    expect(wallet.of("settle")).toEqual([expect.objectContaining({ units: 3, ref: `call:${id}` })]);
  });

  it("charges nothing for a call nobody answered, or that the caller only wrote a note on", async () => {
    const { w, wallet } = paid();
    const id = await w.startCall();
    await w.hook("done", { DialCallStatus: "no-answer" }, { call: id });
    await w.as(OWNER).post(`calls/${id}/end`, { outcome: "no_answer", note: "Try again tomorrow." });
    const hungUp = await w.startCall();
    await w.as(OWNER).post(`calls/${hungUp}/end`, { seconds: 9, answered: false });
    expect(wallet.of("settle")).toEqual([]);
  });

  it("charges nothing where no wallet was handed in", async () => {
    const w = world();
    const id = await w.startCall();
    await w.hook("done", { DialCallStatus: "completed", DialCallDuration: "60" }, { call: id });
    expect(w.calls.get(id)).toMatchObject({ status: "completed", seconds: 60 });
  });
});

describe("calling: the most a team may call in a day", () => {
  const earlier = (w: ReturnType<typeof world>, n: number, over: Partial<Call> = {}, hoursAgo = 1) => {
    for (let i = 0; i < n; i++) {
      const id = `0f100000-0000-4000-8000-${String(w.calls.size + 1).padStart(12, "0")}`;
      w.calls.set(id, {
        id, organizationId: ORG, workspaceId: WS, userId: ADMIN, contactId: LEAD, companyId: null, toNumber: "+447700900123", fromNumber: "+442079460000",
        country: "GB", status: "completed", callSid: null, seconds: 0, recordingSid: null, recordingSeconds: 0, outcome: null, note: "",
        createdAt: new Date(w.state.now.getTime() - hoursAgo * 3600_000).toISOString(), endedAt: null, updatedAt: "t0", ...over,
      } as Call);
    }
  };
  const call = (w: ReturnType<typeof world>) => w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" });

  it("are 100 calls and 300 minutes", () => {
    expect(ORG_CALLS_PER_DAY).toBe(100);
    expect(ORG_CALL_MINUTES_PER_DAY).toBe(300);
    expect(DAILY_CAP_MESSAGE).toBe("Your team has made the most calls allowed today. Try again tomorrow.");
  });

  it("refuses the 101st call of the last 24 hours, and counts neither older calls nor calls that came in", async () => {
    const w = world();
    earlier(w, ORG_CALLS_PER_DAY - 1);
    earlier(w, 5, {}, 25);
    earlier(w, 5, { direction: "in" });
    expect((await call(w)).status).toBe(200);
    expect(await call(w)).toEqual({ status: 429, json: { error: DAILY_CAP_MESSAGE } });
    expect(w.calls.size).toBe(ORG_CALLS_PER_DAY + 10);
  });

  it("refuses a call once the team talked 300 minutes in the last 24 hours, calls that came in too", async () => {
    const w = world();
    earlier(w, 4, { seconds: 70 * 60 }); // 280 minutes
    earlier(w, 1, { seconds: 19 * 60 + 1, direction: "in" }); // 20 started minutes: 300
    const wallet = fakeCredits();
    w.deps.credits = wallet.credits;
    expect(await call(w)).toEqual({ status: 429, json: { error: DAILY_CAP_MESSAGE } });
    // Refused before the wallet is asked or anything is written.
    expect(wallet.entries).toEqual([]);
    expect(w.calls.size).toBe(5);
  });

  it("lets a team call again when the oldest calls are more than a day old", async () => {
    const w = world();
    earlier(w, ORG_CALLS_PER_DAY, {}, 23);
    expect((await call(w)).status).toBe(429);
    w.state.now = new Date(w.state.now.getTime() + 2 * 3600_000);
    expect((await call(w)).status).toBe(200);
  });
});

describe("finding leads for every team: how the site is wired", () => {
  const site = (enforce: unknown, spent: { data: unknown; error: unknown }) => {
    const rpc = vi.fn(async () => spent);
    const maybeSingle = vi.fn(async () => ({ data: enforce === undefined ? null : { enforce }, error: null }));
    const from = vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }));
    return { sb: { rpc, from } as never, from, rpc };
  };

  it("is on only while credits are switched on, and is asked from the one switch", async () => {
    const on = site(true, { data: { ok: true, enforced: true }, error: null });
    expect(await everyTeamPays(on.sb)!.on()).toBe(true);
    expect(on.from).toHaveBeenCalledWith("credit_settings");
    expect(await everyTeamPays(site(false, { data: { ok: true }, error: null }).sb)!.on()).toBe(false);
    expect(await everyTeamPays(site(undefined, { data: { ok: true }, error: null }).sb)!.on()).toBe(false);
  });

  it("pays from the wallet that refuses when it cannot be asked", async () => {
    const down = site(true, { data: null, error: { code: "57014" } });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(everyTeamPays(down.sb)!.credits.charge({ organizationId: ORG, action: "lead_found", units: 10, ref: "leads:x" })).rejects.toMatchObject({ status: 503 });
    logged.mockRestore();
  });

  it("is nothing without the database: only the named teams then", () => {
    expect(everyTeamPays(null)).toBeUndefined();
  });
});

describe("the site owner's own numbers are for the site owner's own team only", () => {
  const C_US = "+12125550147";
  const C_GB = "+442071234567";
  /** Credits are switched on, so the customer team (CORG) may call, paying with its own credits. */
  const customers = (lines: TeamLine[] = [], env: Record<string, string> = ENV) => {
    const w = world();
    const strict = fakeCredits();
    w.deps.config = () => readConfig(env);
    w.deps.everyTeam = { on: async () => true, credits: strict.credits };
    w.store.orgNumbers = async (org) => (org === CORG ? lines : []);
    w.store.orgNumber = async (org, country) => (org === CORG ? lines.find((l) => l.country === country && l.status === "active")?.number ?? null : null);
    return { w, strict };
  };
  const line = (number: string, country: "US" | "GB", status: "active" | "unpaid" = "active"): TeamLine => ({ number, country, status, providerSid: `PN${"c".repeat(32)}` });

  it("knows the site owner's own teams: the listed ones, or with no list the ones the people who run the site own", async () => {
    const roleOf = (role: string | null) => async () => role;
    expect(await usesHouseNumbers({ allowedOrgs: [ORG], appOwners: [] }, ORG.toUpperCase())).toBe(true);
    expect(await usesHouseNumbers({ allowedOrgs: [ORG], appOwners: [OWNER] }, CORG, roleOf("owner"))).toBe(false);
    expect(await usesHouseNumbers({ allowedOrgs: [], appOwners: [OWNER] }, ORG, roleOf("owner"))).toBe(true);
    expect(await usesHouseNumbers({ allowedOrgs: [], appOwners: [OWNER] }, CORG, roleOf("admin"))).toBe(false);
    expect(await usesHouseNumbers({ allowedOrgs: [], appOwners: [] }, ORG, roleOf("owner"))).toBe(false);
    expect(await usesHouseNumbers({ allowedOrgs: [], appOwners: [OWNER] }, ORG, async () => { throw new Error("down"); })).toBe(false);
    expect(await usesHouseNumbers({ allowedOrgs: [], appOwners: [OWNER] }, ORG)).toBe(false);
  });

  it("the site owner's team still calls from the site's numbers when it has none of its own", async () => {
    const { w } = customers();
    await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" });
    await w.as(OWNER).post("calls", { companyId: COMPANY, to: "(415) 555-0132" });
    expect([...w.calls.values()].map((c) => c.fromNumber)).toEqual(["+442079460000", "+14155550100"]);
  });

  it("refuses a customer team without its own number of that country, in plain words, before anything is spent or rung", async () => {
    const { w, strict } = customers([line(C_GB, "GB")]);
    expect(noTeamNumberMessage("US")).toBe("Your team has no United States number yet. Buy one in Calls → Phone numbers.");
    expect(noTeamNumberMessage("GB")).toBe("Your team has no United Kingdom number yet. Buy one in Calls → Phone numbers.");
    expect(await w.as(C_OWNER).post("calls", { contactId: CLEAD, to: "(415) 555-0132" })).toEqual({ status: 409, json: { error: noTeamNumberMessage("US") } });
    expect(await w.as(C_OWNER).post("calls", { workspaceId: CWS, to: "+1 415 555 0132" })).toEqual({ status: 409, json: { error: noTeamNumberMessage("US") } });
    expect(strict.entries).toEqual([]);
    expect(w.calls.size).toBe(0);
    // A team with no number at all: the same, for either country.
    const none = customers();
    expect(await none.w.as(C_OWNER).post("calls", { contactId: CLEAD, to: "+44 7700 900123" })).toEqual({ status: 409, json: { error: noTeamNumberMessage("GB") } });
    expect(none.w.calls.size).toBe(0);
  });

  it("a customer team with its own United States number calls from it, and the person called sees that number", async () => {
    const { w } = customers([line(C_US, "US")]);
    const out = await w.as(C_OWNER).post("calls", { contactId: CLEAD, to: "(415) 555-0132" });
    expect(out.status).toBe(200);
    const call = [...w.calls.values()][0];
    expect(call).toMatchObject({ organizationId: CORG, fromNumber: C_US });
    const twiml = await w.hook("twiml", { callId: call.id, From: `client:${identityOf(C_OWNER)}`, CallSid: CALL_SID });
    expect(twiml).toContain(`callerId="${C_US}"`);
    expect(twiml).not.toContain("+14155550100");
  });

  it("a paused number is not called from, and the team is told why", async () => {
    const { w, strict } = customers([line(C_US, "US", "unpaid")]);
    expect(pausedNumberMessage("US")).toBe("Your United States number is paused until the monthly credits are paid. Top up to use it again.");
    expect(await w.as(C_OWNER).post("calls", { contactId: CLEAD, to: "(415) 555-0132" })).toEqual({ status: 409, json: { error: pausedNumberMessage("US") } });
    expect(strict.entries).toEqual([]);
    expect(w.calls.size).toBe(0);
  });

  it("works for a customer team with its own number when the site owner has no number of that country", async () => {
    const { w } = customers([line(C_US, "US")], { ...ENV, TWILIO_NUMBER_US: "", TWILIO_NUMBER_UK: "" });
    expect((await w.as(C_OWNER).post("calls", { contactId: CLEAD, to: "(415) 555-0132" })).status).toBe(200);
    expect([...w.calls.values()][0].fromNumber).toBe(C_US);
    expect((await w.as(C_OWNER).get("setup", { workspaceId: CWS })).json).toMatchObject({ ready: true, numbers: { US: true, GB: false } });
  });

  it("tells the page, per team, which countries it can call from", async () => {
    const { w } = customers([line(C_US, "US"), line(C_GB, "GB", "unpaid")]);
    // The customer team: only its own number that is in use; the paused one is named as paused.
    expect((await w.as(C_OWNER).get("setup", { workspaceId: CWS })).json).toMatchObject({ numbers: { US: true, GB: false }, paused: { US: false, GB: true } });
    expect((await w.as(C_OWNER).get("setup", { organizationId: CORG })).json).toMatchObject({ numbers: { US: true, GB: false }, paused: { US: false, GB: true } });
    // The site owner's team: the site's own numbers.
    expect((await w.as(OWNER).get("setup", { organizationId: ORG })).json).toMatchObject({ numbers: { US: true, GB: true }, paused: { US: false, GB: false } });
    // Somebody asking about a team that is not theirs learns nothing.
    expect((await w.as(OWNER).get("setup", { organizationId: CORG })).json).toMatchObject({ numbers: { US: false, GB: false } });
    // A customer team without numbers never sees the site's own.
    const none = customers();
    expect((await none.w.as(C_OWNER).get("setup", { workspaceId: CWS })).json).toMatchObject({ numbers: { US: false, GB: false }, paused: { US: false, GB: false } });
  });
});

describe("one long call cannot pass the day's minutes", () => {
  const earlier = (w: ReturnType<typeof world>, seconds: number) => {
    const id = `0f200000-0000-4000-8000-${String(w.calls.size + 1).padStart(12, "0")}`;
    w.calls.set(id, {
      id, organizationId: ORG, workspaceId: WS, userId: ADMIN, contactId: LEAD, companyId: null, toNumber: "+447700900123", fromNumber: "+442079460000",
      country: "GB", status: "completed", callSid: null, seconds, recordingSid: null, recordingSeconds: 0, outcome: null, note: "",
      createdAt: new Date(w.state.now.getTime() - 3600_000).toISOString(), endedAt: null, updatedAt: "t0", direction: "out", answeredBy: null,
    } as Call);
  };

  it("refuses a call when fewer minutes are left today than the five a call starts with", async () => {
    const w = world();
    earlier(w, (ORG_CALL_MINUTES_PER_DAY - CALL_HOLD_MINUTES + 1) * 60); // 296 minutes: 4 left
    expect(await w.as(OWNER).post("calls", { contactId: LEAD, to: "+44 7700 900123" })).toEqual({ status: 429, json: { error: DAILY_CAP_MESSAGE } });
    expect(w.calls.size).toBe(1);
  });

  it("ends a call when the day's minutes are used up", async () => {
    const w = world();
    earlier(w, 280 * 60); // 20 minutes left
    const id = await w.startCall();
    const twiml = await w.hook("twiml", { callId: id, From: `client:${identityOf(OWNER)}`, CallSid: CALL_SID });
    expect(twiml).toContain('timeLimit="1200"');
    // With the whole day left, the longest call stays two hours.
    const fresh = world();
    const other = await fresh.startCall();
    expect(await fresh.hook("twiml", { callId: other, From: `client:${identityOf(OWNER)}`, CallSid: CALL_SID })).toContain('timeLimit="7200"');
  });
});
