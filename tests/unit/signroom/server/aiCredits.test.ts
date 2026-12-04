// @vitest-environment node
// What Signroom's AI costs a team: a draft is one big document, the questions
// and a receipt are short writing. The charge comes after every check that can
// refuse for free, and comes back when the person got nothing.
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OUT_OF_CREDITS_MESSAGE } from "../../../../api/_credits/shared/actions";
import { draftAgreement, draftQuestions, REQUIREMENTS_MESSAGE, type DraftClaude, type DraftDeps } from "../../../../api/_signroom/aiDraft";
import { agreementAction, createAgreement } from "../../../../api/_signroom/agreements";
import { readReceipt } from "../../../../api/_signroom/receiptReader";
import type { Agreement } from "../../../../api/_signroom/shared/types";
import { fakeCredits } from "../../credits/fakeCredits";
import { mailSetup, newClient, OWNER, SR_CONTENT } from "./agreementFixtures";
import { WS } from "./helpers";

const REQS = "A website redesign for a florist, paid monthly over six months.";
const DRAFT = "This agreement is made between the two parties named above. ".repeat(4);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const down = () => new Anthropic.APIError(529, { error: "overloaded" }, "overloaded", new Headers());

function claudeSaying(text: string | Error, over: Record<string, unknown> = {}) {
  let asked = 0;
  const claude: DraftClaude = {
    beta: { messages: { stream() {
      asked++;
      return { finalMessage: async () => {
        if (text instanceof Error) throw text;
        return { model: "claude-opus-5-5", stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 20 }, ...over } as never;
      } };
    } } },
  };
  return { claude, asked: () => asked };
}

async function setUp(text: string | Error, over: Record<string, unknown> = {}) {
  const m = mailSetup();
  const client = await newClient(m.store);
  const made = await createAgreement(m.store, OWNER, { clientId: client.id, type: "Service agreement", title: "T" });
  const id = ((await agreementAction(m.store, OWNER, made.id, "save", { ...made, content: SR_CONTENT })) as Agreement).id;
  const wallet = fakeCredits();
  const fake = claudeSaying(text, over);
  const ai: DraftDeps = { claude: fake.claude, saveUsage: vi.fn(), credits: wallet.credits };
  return { m, id, wallet, fake, ai };
}

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => { logged = vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { logged.mockRestore(); });

describe("credits for Signroom's AI", () => {
  it("a draft is one big document, charged to the workspace's team and the person, before the AI is asked", async () => {
    const s = await setUp(DRAFT);
    await draftAgreement(s.m.deps, s.ai, OWNER, s.id, { requirements: REQS });
    expect(s.wallet.entries).toEqual([expect.objectContaining({ verb: "charge", action: "ai_big", units: 1, workspaceId: WS, userId: OWNER.id })]);
  });

  it("the questions and a receipt are short writing", async () => {
    const q = await setUp(JSON.stringify({ questions: [{ key: "fee", question: "How much is the fee?", example: "" }] }));
    await draftQuestions(q.m.deps, q.ai, OWNER, q.id, { requirements: REQS });
    expect(q.wallet.entries).toEqual([expect.objectContaining({ verb: "charge", action: "ai_short", workspaceId: WS, userId: OWNER.id })]);

    const r = await setUp('{"found":true,"amount":"40","currency":"GBP"}');
    await readReceipt(r.m.deps, r.ai, OWNER, { bytes: PNG, name: "receipt.png" });
    expect(r.wallet.entries).toEqual([expect.objectContaining({ verb: "charge", action: "ai_short", workspaceId: WS, userId: OWNER.id })]);
  });

  it("gives the credits back, once, when the person got nothing", async () => {
    for (const run of [
      async () => { const s = await setUp(down()); await expect(draftAgreement(s.m.deps, s.ai, OWNER, s.id, { requirements: REQS })).rejects.toMatchObject({ status: 503 }); return s; },
      // A reply that was cut off is no draft either.
      async () => { const s = await setUp(DRAFT, { stop_reason: "max_tokens" }); await expect(draftAgreement(s.m.deps, s.ai, OWNER, s.id, { requirements: REQS })).rejects.toBeTruthy(); return s; },
      async () => { const s = await setUp(down()); await expect(draftQuestions(s.m.deps, s.ai, OWNER, s.id, { requirements: REQS })).rejects.toMatchObject({ status: 503 }); return s; },
      async () => { const s = await setUp(down()); await expect(readReceipt(s.m.deps, s.ai, OWNER, { bytes: PNG, name: "r.png" })).rejects.toBeTruthy(); return s; },
    ]) {
      const s = await run();
      const [charge] = s.wallet.of("charge");
      expect(s.wallet.of("refund")).toEqual([{ verb: "refund", ref: "ref" in charge ? charge.ref : "" }]);
    }
  });

  it("charges nothing for a request that is refused for another reason first", async () => {
    const s = await setUp(DRAFT);
    await expect(draftAgreement(s.m.deps, s.ai, OWNER, s.id, { requirements: "too short" })).rejects.toMatchObject({ message: REQUIREMENTS_MESSAGE });
    await expect(draftAgreement(s.m.deps, { ...s.ai, claude: null }, OWNER, s.id, { requirements: REQS })).rejects.toMatchObject({ status: 503 });
    s.m.deps.spend = async () => ({ ok: false, minutesLeft: 12 });
    await expect(draftAgreement(s.m.deps, s.ai, OWNER, s.id, { requirements: REQS })).rejects.toMatchObject({ status: 429 });
    await expect(readReceipt(s.m.deps, s.ai, OWNER, { bytes: new Uint8Array(Buffer.from("not a picture")), name: "x.txt" })).rejects.toBeTruthy();
    expect(s.wallet.entries).toEqual([]);
    expect(s.fake.asked()).toBe(0);
  });

  it("a team out of credits is told so, and the AI is not asked", async () => {
    const s = await setUp(DRAFT);
    s.wallet.setEmpty(true);
    for (const tried of [
      draftAgreement(s.m.deps, s.ai, OWNER, s.id, { requirements: REQS }),
      draftQuestions(s.m.deps, s.ai, OWNER, s.id, { requirements: REQS }),
      readReceipt(s.m.deps, s.ai, OWNER, { bytes: PNG, name: "r.png" }),
    ]) {
      await expect(tried).rejects.toMatchObject({ status: 402, message: OUT_OF_CREDITS_MESSAGE });
    }
    expect(s.fake.asked()).toBe(0);
    expect(s.wallet.of("refund")).toEqual([]);
  });

  it("charges nothing where no wallet was handed in", async () => {
    const s = await setUp(DRAFT);
    await expect(draftAgreement(s.m.deps, { claude: s.fake.claude, saveUsage: vi.fn() }, OWNER, s.id, { requirements: REQS })).resolves.toMatchObject({ content: expect.any(String) });
  });
});
