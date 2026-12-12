// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkedReply, mediaOpen, outputSchemaOf, sentShapeOf, systemOf } from "../../../../api/_automation/aiChat";
import type { AiChatStore } from "../../../../api/_automation/aiChatStore";
import { MEDIA_CLOSED_MESSAGE, MEDIA_PER_PLAN_MAX, type AiTurnReply, type AiTurnRequest } from "../../../../api/_automation/shared/aiChat";
import { fakeCredits } from "../../credits/fakeCredits";
import { MEMBER, MEMBER2, ORG, OWNER, VIEWER, WS, world, type World } from "./helpers";

/**
 * "Make a reel for me" on the AI page, on the server: the Social agent (its
 * home since the Social agent came) may plan it only for the owner, an Org
 * admin, and a member who has the AI page, the Social agent and Social media. The server makes nothing
 * here and charges nothing for the reel: the page asks the AI Studio's own
 * routes after "Yes, do it", and those check and charge again.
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
  message: "Make a reel about our December whitening offer",
  history: [],
  data: [{ name: "social_accounts", lines: ["No accounts connected yet."] }],
  timeZone: "Europe/London",
  ...over,
});

const okTurn = async (w: World, user = OWNER, b: Record<string, unknown> = body()) => {
  const out = await w.call(user, "POST", "ai/turn", b);
  if (out.status !== 200) throw new Error(`answered ${out.status}: ${JSON.stringify(out.json)}`);
  return out.json as AiTurnReply;
};

const reel = { type: "make_media", media: "video", seconds: 8, speaks: false, about: "December whitening offer at Harbour Dental", caption: "A brighter smile for Christmas." };
const campaign = { type: "draft_social_post", title: "Winter", text: "Our winter offer." };
/** A member who has the AI page, the Social agent and the Social page. */
const MARKETING = { action_ai: "use", ai_social: "use", social: "use" };

describe("mediaOpen: who may have a reel made", () => {
  it("the owner always", () => {
    expect(mediaOpen("owner", {})).toBe(true);
    expect(mediaOpen("owner", { social: "off", ai_social: "off", action_ai: "off" })).toBe(true);
  });

  it("an Org admin, unless the owner closed the AI page, the Social agent, or Social media for them", () => {
    expect(mediaOpen("admin", {})).toBe(true);
    expect(mediaOpen("admin", { action_ai: "off" })).toBe(false);
    expect(mediaOpen("admin", { ai_social: "off" })).toBe(false);
    // The Email page and the Email agent have nothing to do with it any more.
    expect(mediaOpen("admin", { email: "off", ai_email: "off" })).toBe(true);
    expect(mediaOpen("admin", { social: "off" })).toBe(false);
    expect(mediaOpen("admin", { social_studio: "off" })).toBe(false);
  });

  it("a member only with the AI page, the Social agent and Social media (posts)", () => {
    expect(mediaOpen("member", {})).toBe(false);
    expect(mediaOpen("member", MARKETING)).toBe(true);
    expect(mediaOpen("member", { ...MARKETING, social: "manage" })).toBe(true);
    const without = (key: string) => Object.fromEntries(Object.entries(MARKETING).filter(([k]) => k !== key));
    expect(mediaOpen("member", without("social"))).toBe(false);
    expect(mediaOpen("member", without("ai_social"))).toBe(false);
    expect(mediaOpen("member", { action_ai: "use", ai_email: "use", email: "use", social: "use" })).toBe(false);
    expect(mediaOpen("member", without("action_ai"))).toBe(false);
    expect(mediaOpen("member", { ...MARKETING, social: "off" })).toBe(false);
    expect(mediaOpen("member", { ...MARKETING, social_studio: "off" })).toBe(false);
  });

  it("a viewer never, and nobody who is not in the team", () => {
    expect(mediaOpen("viewer", MARKETING)).toBe(false);
    expect(mediaOpen("viewer", { ...MARKETING, social: "manage" })).toBe(false);
    expect(mediaOpen(null, MARKETING)).toBe(false);
  });
});

describe("POST ai/turn: make a reel", () => {
  it("the owner gets the plan: what to make, checked and cut to size; nothing is made and no media is charged", async () => {
    const { w, wallet } = setUp();
    w.ai.agent("the Social agent", {
      reply: "I will make an 8 second reel about the December whitening offer. The plan shows what it costs.",
      question: null,
      actions: [{ ...reel, seconds: 12, speaks: true, about: `  December whitening offer ${"x".repeat(900)}` }],
    });
    const out = await okTurn(w);
    expect(out.dropped).toBe(0);
    expect(out.actions).toHaveLength(1);
    expect(out.actions[0]).toMatchObject({ type: "make_media", media: "video", seconds: 15, speaks: false, caption: "A brighter smile for Christmas." });
    expect((out.actions[0] as { about: string }).about.length).toBe(500);
    // Only the agent's own turn is paid here.
    expect(wallet.entries.map((e) => ("action" in e ? e.action : e.verb))).toEqual(["ai_assistant"]);
    const system = String(w.ai.calls[0].params.system);
    expect(system).toContain("make_media");
    expect(system).toMatch(/8, 15, 20 or 30/);
    expect(system).toMatch(/Never name a number of credits/);
    expect(system).toMatch(/never post/i);
    expect(system).not.toContain(MEDIA_CLOSED_MESSAGE);
    expect(JSON.stringify(w.ai.calls[0].params)).not.toMatch(/runway/i);
  });

  it("a member with the AI page, the Social agent and Social media gets the plan too", async () => {
    const { w } = setUp({ [MEMBER.id]: MARKETING });
    w.ai.agent("the Social agent", { reply: "I will make a picture.", question: null, actions: [{ ...reel, media: "image", seconds: 0 }] });
    const out = await okTurn(w, MEMBER);
    expect(out.actions).toEqual([{ type: "make_media", media: "image", seconds: 0, speaks: false, about: reel.about, caption: reel.caption }]);
  });

  it("a member with the Social agent but the AI Studio closed is told so, and nothing is planned, whatever the AI wrote", async () => {
    const { w } = setUp({ [MEMBER.id]: { ...MARKETING, social_studio: "off" } });
    w.ai.agent("the Social agent", { reply: "I will make the reel.", question: null, actions: [reel] });
    const out = await okTurn(w, MEMBER);
    expect(out.actions).toEqual([]);
    expect(out.reply).toBe(MEDIA_CLOSED_MESSAGE);
    expect(out.dropped).toBe(0);
    // The AI is told not to plan it, and cannot write it in its answer's shape.
    const system = String(w.ai.calls[0].params.system);
    expect(system).toContain(MEDIA_CLOSED_MESSAGE);
    expect(system).not.toContain("- make_media:");
    expect(JSON.stringify(w.ai.calls[0].params.output_config ?? w.ai.calls[0].params)).not.toContain('"make_media"');
  });

  it("an Org admin has it until the owner closes the AI Studio for them; their other drafts still come", async () => {
    const open = setUp();
    open.w.ai.agent("the Social agent", { reply: "A reel.", question: null, actions: [reel] });
    expect((await okTurn(open.w, MEMBER2)).actions).toHaveLength(1);

    const closed = setUp({ [MEMBER2.id]: { social_studio: "off" } });
    closed.w.ai.agent("the Social agent", { reply: "A post and a reel.", question: null, actions: [campaign, reel] });
    const out = await okTurn(closed.w, MEMBER2, body({ message: "write a winter post and make a reel" }));
    expect(out.actions).toEqual([campaign]);
    expect(out.reply).toBe(`A post and a reel.\n\n${MEDIA_CLOSED_MESSAGE}`);
  });

  it("the shape: no field that may be nothing, and at most a few reels in one plan", () => {
    expect(outputSchemaOf("social").safeParse({ reply: "x", question: null, actions: [reel] }).success).toBe(true);
    expect(sentShapeOf("social").safeParse({ reply: "x", question: null, actions: [{ ...reel, media: "hologram" }] }).success).toBe(false);
    expect(sentShapeOf("social", ["make_media"]).safeParse({ reply: "x", question: null, actions: [reel] }).success).toBe(false);
    const many = checkedReply({ reply: "Five reels.", question: null, actions: Array.from({ length: 5 }, () => reel) }, "social", false, { media: true });
    expect(many.actions).toHaveLength(MEDIA_PER_PLAN_MAX);
    expect(many.dropped).toBe(5 - MEDIA_PER_PLAN_MAX);
    // A reel that says nothing to make is left out and counted.
    const empty = checkedReply({ reply: "A reel.", question: null, actions: [{ ...reel, about: " ", caption: "" }] }, "social", false, { media: true });
    expect(empty).toMatchObject({ actions: [], dropped: 1 });
  });

  it("the rules never ask the person for a key or a set-up step", () => {
    for (const media of [true, false]) {
      const system = systemOf("social", false, { media });
      expect(system).not.toMatch(/runway|api key|vercel|secret/i);
    }
  });
});
