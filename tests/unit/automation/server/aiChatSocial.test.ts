// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AGENT_CLOSED_MESSAGE, agentOpen, checkedReply, mediaOpen, outputSchemaOf, systemOf } from "../../../../api/_automation/aiChat";
import type { AiChatStore } from "../../../../api/_automation/aiChatStore";
import {
  AGENT_PARTS, AI_KEYS, CAREFUL_KINDS, MEDIA_CLOSED_MESSAGE, agentOf, routeAgents, type AiTurnReply, type AiTurnRequest,
} from "../../../../api/_automation/shared/aiChat";
import { fakeCredits } from "../../credits/fakeCredits";
import { MEMBER, MEMBER2, ORG, OWNER, VIEWER, WS, world, type World } from "./helpers";

/**
 * The Social agent on the server ("AI · Social"). It is given on the Team page
 * like the other agents, and it needs the Social page too, the way Email &
 * marketing needs the Email page. It is the home of reels and pictures. It may
 * plan a post on the calendar, but that is a careful change: it starts
 * unticked and nothing goes out without the person's yes.
 */

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  logged.mockRestore();
});

function setUp(access: Record<string, Record<string, string>> = {}) {
  const w = world();
  w.setNow("2026-12-07T10:00:00.000Z");
  const wallet = fakeCredits();
  const org = {
    owner_id: OWNER.id,
    members: [
      { userId: MEMBER.id, role: "member", status: "active" },
      { userId: MEMBER2.id, role: "admin", status: "active" },
      { userId: VIEWER.id, role: "viewer", status: "active" },
    ],
  };
  const store: AiChatStore = {
    async org(id) {
      return id === ORG ? structuredClone(org) : null;
    },
    async access(id, userId) {
      return id === ORG ? { ...(access[userId] ?? {}) } : {};
    },
  };
  w.deps.aiChat = store;
  w.deps.credits = wallet.credits;
  return { w, wallet };
}

const body = (over: Partial<AiTurnRequest> = {}): AiTurnRequest => ({
  organizationId: ORG,
  workspaceId: WS,
  agent: "social",
  message: "Write a post about our new spin class at Kestrel Gym",
  history: [],
  data: [{ name: "social_accounts", lines: ["SA1 Facebook Kestrel Gym (connected)"] }],
  timeZone: "Europe/London",
  ...over,
});

const turn = (w: World, user = OWNER, b: Record<string, unknown> = body()) => w.call(user, "POST", "ai/turn", b);
const errorOf = (out: { json: unknown }) => (out.json as { error?: string }).error;

/** A member the owner gave the AI page, the Social agent and the Social page. */
const SOCIAL = { action_ai: "use", ai_social: "use", social: "use" };
const draft = { type: "draft_social_post", title: "Spin class", text: "New spin class every Monday at 7am. Come and try it!" };
const schedule = { type: "schedule_social_post", post: "A1", accounts: "SA1", date: "2026-12-11", time: "09:00" };
const reel = { type: "make_media", media: "video", seconds: 8, speaks: false, about: "Spin class at Kestrel Gym", caption: "Spin with us." };

describe("the Social agent", () => {
  it("is listed with its line, its own switch, and the Social page as its part of the app", () => {
    const social = agentOf("social");
    expect(social.name).toBe("Social");
    expect(social.line).toBe("Writes posts, makes pictures and reels, plans your social calendar and explains how your posts did.");
    expect(social.area).toBe("social");
    expect(AGENT_PARTS.social).toBe("ai_social");
    expect(AI_KEYS).toContain("ai_social");
    expect(social.kinds).toEqual(expect.arrayContaining(["draft_social_post", "make_media", "schedule_social_post"]));
    // Putting a post on the calendar or posting it is careful: in red, unticked, only after the person's yes.
    expect(CAREFUL_KINDS).toContain("schedule_social_post");
    // Reels and social posts moved home: the Email agent keeps only email drafts.
    expect(agentOf("email").kinds).toEqual(["draft_template", "draft_campaign"]);
  });

  it("agentOpen: the owner always; an admin unless the owner closed it or the Social page; a member only with both given; never a viewer", () => {
    expect(agentOpen("social", "owner", { social: "off", ai_social: "off", action_ai: "off" })).toBe(true);
    expect(agentOpen("social", "admin", {})).toBe(true);
    expect(agentOpen("social", "admin", { ai_social: "off" })).toBe(false);
    expect(agentOpen("social", "admin", { social: "off" })).toBe(false);
    expect(agentOpen("social", "admin", { action_ai: "off" })).toBe(false);
    expect(agentOpen("social", "member", {})).toBe(false);
    expect(agentOpen("social", "member", SOCIAL)).toBe(true);
    expect(agentOpen("social", "member", { ...SOCIAL, social: "manage" })).toBe(true);
    // Needs the Social page, as Email & marketing needs the Email page.
    expect(agentOpen("social", "member", { action_ai: "use", ai_social: "use" })).toBe(false);
    expect(agentOpen("social", "member", { action_ai: "use", social: "use" })).toBe(false);
    expect(agentOpen("social", "member", { ...SOCIAL, social: "off" })).toBe(false);
    expect(agentOpen("social", "viewer", { ...SOCIAL, social: "manage" })).toBe(false);
  });

  it("reels and pictures go with the Social agent now: the marketing (Email) agent alone gives none", () => {
    expect(mediaOpen("owner", {})).toBe(true);
    expect(mediaOpen("admin", {})).toBe(true);
    expect(mediaOpen("admin", { ai_social: "off" })).toBe(false);
    expect(mediaOpen("member", SOCIAL)).toBe(true);
    expect(mediaOpen("member", { action_ai: "use", ai_email: "use", email: "use", social: "use" })).toBe(false);
    expect(mediaOpen("member", { ...SOCIAL, social_studio: "off" })).toBe(false);
    expect(MEDIA_CLOSED_MESSAGE).not.toMatch(/runway|post for me/i);
  });

  it("a message about social posts, reels or how posts did goes to the Social agent", () => {
    const all = ["projects", "sales", "email", "social", "hr", "money", "reports"] as const;
    expect(routeAgents("Make a reel about our spin class", [...all])).toEqual(["social"]);
    expect(routeAgents("Write an Instagram post about the open day", [...all])).toEqual(["social"]);
    expect(routeAgents("How did my posts do this month?", [...all])).toEqual(["social"]);
    expect(routeAgents("Schedule the post for Friday at 9", [...all])).toEqual(["social"]);
    expect(routeAgents("Draft an email campaign for the winter offer", [...all])).toEqual(["email"]);
  });
});

describe("POST ai/turn with the Social agent", () => {
  it("refuses a member who was not given the Social agent, before anything is asked or charged", async () => {
    const { w, wallet } = setUp({ [MEMBER.id]: { action_ai: "use", ai_email: "use", email: "use", social: "use" } });
    const out = await turn(w, MEMBER);
    expect(out.status).toBe(403);
    expect(errorOf(out)).toBe(AGENT_CLOSED_MESSAGE);
    expect(w.ai.calls).toHaveLength(0);
    expect(wallet.entries).toEqual([]);
  });

  it("refuses a member given the agent but not the Social page, and an admin whose Social page is closed", async () => {
    const noPage = setUp({ [MEMBER.id]: { action_ai: "use", ai_social: "use" } });
    expect(errorOf(await turn(noPage.w, MEMBER))).toBe(AGENT_CLOSED_MESSAGE);
    const admin = setUp({ [MEMBER2.id]: { social: "off" } });
    const out = await turn(admin.w, MEMBER2);
    expect(out.status).toBe(403);
    expect(errorOf(out)).toBe(AGENT_CLOSED_MESSAGE);
    // A viewer never has it.
    const viewer = setUp({ [VIEWER.id]: { ...SOCIAL, social: "manage" } });
    expect((await turn(viewer.w, VIEWER)).status).toBe(403);
  });

  it("a member given it gets a draft and a schedule; the schedule waits for their yes", async () => {
    const { w, wallet } = setUp({ [MEMBER.id]: SOCIAL });
    w.ai.agent("the Social agent", {
      reply: "I wrote the post and put it on the calendar for Friday 9:00. Tick it and say yes to schedule it.",
      question: null,
      actions: [draft, schedule],
    });
    const out = await turn(w, MEMBER);
    expect(out.status).toBe(200);
    const reply = out.json as AiTurnReply;
    expect(reply.actions).toEqual([draft, schedule]);
    expect(wallet.entries.map((e) => ("action" in e ? e.action : e.verb))).toEqual(["ai_assistant"]);
    const system = String(w.ai.calls[0].params.system);
    expect(system).toContain("You are the Social agent");
    expect(system).toContain("- schedule_social_post:");
    expect(system).toMatch(/nothing goes out until the person ticks it and says yes/i);
    expect(system).toMatch(/never post or spend by yourself/i);
    // No provider names and no set-up words for the customer.
    expect(JSON.stringify(w.ai.calls[0].params)).not.toMatch(/runway|post for me|api key|vercel/i);
  });

  it("a reel from the Social agent is planned only for somebody who may have one made; credits are said in the plan, never by the AI", async () => {
    const { w } = setUp();
    w.ai.agent("the Social agent", { reply: "An 8 second reel.", question: null, actions: [reel] });
    const out = await turn(w, OWNER, body({ message: "Make a reel about our spin class" }));
    expect((out.json as AiTurnReply).actions).toHaveLength(1);
    const system = String(w.ai.calls[0].params.system);
    expect(system).toContain("- make_media:");
    expect(system).toMatch(/Never name a number of credits/);
    expect(system).toMatch(/nothing is made or charged until they press "Yes, do it"/);

    const closed = setUp({ [MEMBER.id]: { ...SOCIAL, social_studio: "off" } });
    closed.w.ai.agent("the Social agent", { reply: "A reel.", question: null, actions: [reel, draft] });
    const shut = (await turn(closed.w, MEMBER, body({ message: "Make a reel and a post" }))).json as AiTurnReply;
    expect(shut.actions).toEqual([draft]);
    expect(shut.reply).toContain(MEDIA_CLOSED_MESSAGE);
  });

  it("the shape of a schedule, and the rules: results of this workspace only, autopilot and trends", () => {
    expect(outputSchemaOf("social").safeParse({ reply: "x", question: null, actions: [schedule] }).success).toBe(true);
    expect(outputSchemaOf("social").safeParse({ reply: "x", question: null, actions: [{ ...schedule, date: null, time: null, accounts: null }] }).success).toBe(true);
    // The Email agent may not plan one.
    expect(checkedReply({ reply: "x", question: null, actions: [schedule] }, "email", false)).toMatchObject({ actions: [], dropped: 1 });
    const system = systemOf("social", false, { media: true });
    expect(system).toMatch(/best days and hours/);
    expect(system).toMatch(/ads/);
    expect(system).toMatch(/trends/);
    expect(system).toMatch(/workspace they are in now/);
    expect(system).not.toMatch(/runway|post for me|api key|vercel|secret/i);
  });
});
