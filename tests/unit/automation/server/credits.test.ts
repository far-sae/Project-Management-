// @vitest-environment node
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OUT_OF_CREDITS_MESSAGE } from "../../../../api/_credits/shared/actions";
import { AppError } from "../../../../api/_signroom/errors";
import type { Run, WorkspaceRules } from "../../../../api/_automation/shared/types";
import { fakeCredits } from "../../credits/fakeCredits";
import { answer, errorOf, HOUR, leadArrives, ORG, OWNER, ready, reply, runOf, WS, world } from "./helpers";

/**
 * What the AI agents cost a team: one charge for each step an agent thinks
 * through, given back when the AI gave nothing, and a run that waits (not
 * fails) when the team is out of credits.
 */

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  logged.mockRestore();
});

describe("credits for the agents' work", () => {
  it("charges one agent step for each step, to the workspace's organisation, before the AI is asked", async () => {
    const w = world();
    const wallet = fakeCredits();
    w.deps.credits = wallet.credits;
    await ready(w);
    w.ai.agent("Researcher", answer({ handoff: "Looked up." }));
    w.ai.agent("Qualifier", answer({ outcome: "stop", decided: "Not a fit." }));
    const { run } = await leadArrives(w);
    const charged = wallet.of("charge");
    // The Researcher may look the company up on the web: that look-up is charged as its own action.
    expect(charged).toEqual([
      expect.objectContaining({ action: "ai_agent_step", units: 1, organizationId: ORG, workspaceId: WS, ref: `agent:${run.id}:1:0` }),
      expect.objectContaining({ action: "ai_agent_web", units: 1, organizationId: ORG, workspaceId: WS, ref: `agent:${run.id}:1:0:web` }),
      expect.objectContaining({ action: "ai_agent_step", units: 1, organizationId: ORG, workspaceId: WS, ref: `agent:${run.id}:2:0` }),
    ]);
    expect(wallet.of("refund")).toEqual([]);
  });

  it("charges the web look-up once, before it is made, and only when a step really looks the company up", async () => {
    const w = world();
    const wallet = fakeCredits();
    w.deps.credits = wallet.credits;
    await ready(w);
    let chargedBeforeLookUp = false;
    w.ai.web(() => {
      chargedBeforeLookUp = wallet.of("charge").some((c) => "action" in c && c.action === "ai_agent_web");
      return reply({ content: [{ type: "text", text: "A design studio." }] });
    });
    w.ai.agent("Researcher", answer({ handoff: "Looked up." }));
    w.ai.agent("Qualifier", answer({ outcome: "stop", decided: "Not a fit." }));
    await leadArrives(w);
    expect(w.ai.lookups()).toHaveLength(1);
    expect(chargedBeforeLookUp).toBe(true);
    expect(wallet.of("charge").filter((c) => "action" in c && c.action === "ai_agent_web")).toHaveLength(1);
    expect(wallet.of("refund")).toEqual([]);
  });

  it("charges no web look-up when the workspace does not allow look-ups", async () => {
    const w = world();
    const wallet = fakeCredits();
    w.deps.credits = wallet.credits;
    await ready(w);
    const rules = await w.ok<WorkspaceRules>(OWNER, "GET", "rules");
    await w.ok(OWNER, "POST", "rules", { ...rules, webResearch: false });
    w.ai.agent("Researcher", answer({ handoff: "Looked up." }));
    w.ai.agent("Qualifier", answer({ outcome: "stop", decided: "Not a fit." }));
    await leadArrives(w);
    expect(w.ai.lookups()).toHaveLength(0);
    expect(wallet.of("charge").map((c) => "action" in c && c.action)).toEqual(["ai_agent_step", "ai_agent_step"]);
  });

  it("gives the web look-up back when the look-up fails, and the step still goes on", async () => {
    const w = world();
    const wallet = fakeCredits();
    w.deps.credits = wallet.credits;
    await ready(w);
    w.ai.web(new Anthropic.APIError(529, { error: "overloaded" }, "overloaded", new Headers()));
    w.ai.agent("Researcher", answer({ handoff: "Looked up." }));
    w.ai.agent("Qualifier", answer({ outcome: "stop", decided: "Not a fit." }));
    const { run } = await leadArrives(w);
    expect(wallet.of("charge").filter((c) => "action" in c && c.action === "ai_agent_web")).toHaveLength(1);
    expect(wallet.of("refund")).toEqual([{ verb: "refund", ref: `agent:${run.id}:1:0:web` }]);
    // The step was not given back: the agent worked without the look-up.
    expect(runOf(w, run.id).position).toBeGreaterThan(0);
  });

  it("a team that cannot pay for the look-up: the step goes on without it", async () => {
    const w = world();
    const wallet = fakeCredits();
    const charge = wallet.credits.charge;
    wallet.credits.charge = async (c) => {
      if (c.action === "ai_agent_web") throw new AppError(OUT_OF_CREDITS_MESSAGE, 402);
      return charge(c);
    };
    w.deps.credits = wallet.credits;
    await ready(w);
    w.ai.agent("Researcher", answer({ handoff: "Looked up." }));
    w.ai.agent("Qualifier", answer({ outcome: "stop", decided: "Not a fit." }));
    const { run } = await leadArrives(w);
    expect(w.ai.lookups()).toHaveLength(0);
    expect(runOf(w, run.id).position).toBeGreaterThan(0);
    expect(wallet.of("refund")).toEqual([]);
  });

  it("gives the credits back when the AI gave nothing, and charges the next try as its own", async () => {
    const w = world();
    const wallet = fakeCredits();
    w.deps.credits = wallet.credits;
    await ready(w);
    w.ai.agent("Researcher", new Anthropic.APIError(529, { error: "overloaded" }, "overloaded", new Headers()));
    const { run } = await leadArrives(w);
    // The look-up worked, but the step gave nothing: both are given back.
    expect(wallet.of("charge").map((e) => "ref" in e && e.ref)).toEqual([`agent:${run.id}:1:0`, `agent:${run.id}:1:0:web`]);
    expect(wallet.of("refund")).toEqual([{ verb: "refund", ref: `agent:${run.id}:1:0:web` }, { verb: "refund", ref: `agent:${run.id}:1:0` }]);
    await w.cron();
    expect(wallet.of("charge").map((e) => "ref" in e && e.ref)).toEqual([`agent:${run.id}:1:0`, `agent:${run.id}:1:0:web`, `agent:${run.id}:1:1`, `agent:${run.id}:1:1:web`]);
    expect(wallet.of("refund")).toHaveLength(4);
  });

  it("a team out of credits: the run waits and says why, the AI is not asked, nothing counts as a failure", async () => {
    const w = world();
    const wallet = fakeCredits({ empty: true });
    w.deps.credits = wallet.credits;
    await ready(w);
    w.ai.agent("Researcher", answer());
    const { run } = await leadArrives(w);
    expect(w.ai.parses()).toHaveLength(0);
    expect(runOf(w, run.id)).toMatchObject({ status: "waiting", waitingOn: "budget", position: 0, attempts: 0, wakeAt: new Date(w.now().getTime() + HOUR).toISOString() });
    expect((await w.ok<Run>(OWNER, "GET", `runs/${run.id}`)).waitingFor).toBe(OUT_OF_CREDITS_MESSAGE);
    expect(wallet.of("charge")).toEqual([]);

    // Topped up: an hour later the run goes on by itself.
    wallet.setEmpty(false);
    w.advance(HOUR);
    await w.cron();
    expect(w.ai.parses().length).toBeGreaterThan(0);
    expect(runOf(w, run.id).position).toBeGreaterThan(0);
  });

  it("credits that run out between the look and the charge make the run wait too", async () => {
    const w = world();
    const wallet = fakeCredits();
    // The look says yes, the charge says no.
    const charge = wallet.credits.charge;
    wallet.credits.check = async () => undefined;
    w.deps.credits = wallet.credits;
    await ready(w);
    w.ai.agent("Researcher", answer());
    wallet.setEmpty(true);
    const { run } = await leadArrives(w);
    expect(charge).toBeDefined();
    expect(runOf(w, run.id)).toMatchObject({ status: "waiting", waitingOn: "budget", attempts: 0 });
    expect(w.ai.parses()).toHaveLength(0);
  });

  it("a test run charges each step to the person's team, and a team out of credits is told so", async () => {
    const w = world();
    const wallet = fakeCredits();
    w.deps.credits = wallet.credits;
    const { automation } = await ready(w);
    w.ai.agent("Researcher", answer());
    const lead = w.store.personAddsLead({ workspaceId: WS, firstName: "Elena", lastName: "Rossi", email: "elena@northwind.example" });
    wallet.clear();
    const out = await w.call(OWNER, "POST", `automations/${automation.id}/test`, { contactId: lead.id });
    expect(out.status).toBe(200);
    const charged = wallet.of("charge");
    expect(charged.length).toBeGreaterThan(0);
    for (const c of charged) expect(c).toMatchObject({ action: expect.stringMatching(/^ai_agent_(step|web)$/), organizationId: ORG, workspaceId: WS, userId: OWNER.id });
    expect(charged.filter((c) => "action" in c && c.action === "ai_agent_step").length).toBeGreaterThan(0);
    expect(new Set(charged.map((c) => "ref" in c && c.ref)).size).toBe(charged.length);

    wallet.setEmpty(true);
    const refused = await w.call(OWNER, "POST", `automations/${automation.id}/test`, { contactId: lead.id });
    expect(refused.status).toBe(402);
    expect(errorOf(refused)).toBe(OUT_OF_CREDITS_MESSAGE);
  });

  it("the assistant charges one big document, gives it back when the AI gave nothing, and tells a team out of credits", async () => {
    const w = world();
    const wallet = fakeCredits();
    w.deps.credits = wallet.credits;
    await ready(w);
    const ask = () => w.call(OWNER, "POST", "assistant", { messages: [{ role: "user", text: "Build me a chain for new leads." }], draft: null });

    w.ai.next({ reply: "Here is a draft.", assumptions: [], draft: null });
    expect((await ask()).status).toBe(200);
    expect(wallet.of("charge")).toEqual([expect.objectContaining({ action: "ai_big", units: 1, organizationId: ORG, workspaceId: WS, userId: OWNER.id })]);
    expect(wallet.of("refund")).toEqual([]);

    w.ai.next(new Anthropic.APIError(529, { error: "overloaded" }, "overloaded", new Headers()));
    expect((await ask()).status).toBe(503);
    const [, second] = wallet.of("charge");
    expect(wallet.of("refund")).toEqual([{ verb: "refund", ref: "ref" in second ? second.ref : "" }]);

    wallet.setEmpty(true);
    const refused = await ask();
    expect(refused.status).toBe(402);
    expect(errorOf(refused)).toBe(OUT_OF_CREDITS_MESSAGE);
  });
});
